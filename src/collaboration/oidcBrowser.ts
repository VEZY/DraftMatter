import { normalizeCollaborationServiceUrl } from './serviceClient'

const TRANSACTION_KEY = 'draftmatter.collaboration.oidc.v1'
const TRANSACTION_TTL_MS = 10 * 60_000
const RECOVERY_STATE_PREFIX = 'dm-recover-'

interface OidcPublicConfig {
  oidc: { issuer: string; clientId: string; registrationEnabled?: boolean; orcidLinkingEnabled?: boolean }
}

interface OidcDiscovery {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  end_session_endpoint?: string
  code_challenge_methods_supported?: string[]
}

interface OidcTransaction {
  restore?: boolean
  sessionMarker?: string | null
  version: 1
  state: string
  verifier: string
  serviceUrl: string
  clientId: string
  tokenEndpoint: string
  redirectUri: string
  createdAt: number
  issuer?: string
  logoutEndpoint?: string
}

export interface OidcAuthorizationRequest {
  authorizationUrl: string
  serviceUrl: string
}

export interface OidcLoginResult {
  sessionMarker?: string | null
  accessToken: string
  token: () => Promise<string>
  expiresAt?: number
  serviceUrl: string
  cleanUrl: string
  endSession?: () => OidcLogoutRequest | undefined
}

export interface OidcLogoutRequest { endpoint: string; clientId: string; idToken?: string }

/** A new sign-in in this tab can continue the flow without reusing the callback. */
export class OidcSignInRequiredError extends Error {
  constructor() {
    super('Sign in again in this tab to continue with your account.')
  }
}

export class OidcSessionExpiredError extends Error {}

interface OidcTokenPayload {
  access_token?: string
  refresh_token?: string
  id_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

class OidcTokenSession {
  private refreshInFlight?: Promise<string>
  private closed = false

  constructor(
    private accessToken: string,
    private refreshToken: string | undefined,
    private expiresAt: number | undefined,
    private readonly tokenEndpoint: string,
    private readonly clientId: string,
    private readonly request: typeof fetch,
    private readonly clock: () => number,
    private readonly logoutEndpoint?: string,
    private idToken?: string,
  ) {}

  async getAccessToken() {
    if (this.closed) throw new Error('The collaboration session has been signed out.')
    if (!this.expiresAt || this.expiresAt > this.clock() + 30_000) return this.accessToken
    if (!this.refreshToken) throw new OidcSessionExpiredError('The collaboration session expired. Sign in again to continue.')
    if (!this.refreshInFlight) this.refreshInFlight = this.refresh().finally(() => { this.refreshInFlight = undefined })
    return this.refreshInFlight
  }

  private async refresh() {
    const form = new URLSearchParams({ grant_type: 'refresh_token', client_id: this.clientId, refresh_token: this.refreshToken! })
    const request = this.request
    const response = await request(this.tokenEndpoint, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: form.toString(),
    })
    const payload = await response.json() as OidcTokenPayload
    if (this.closed) throw new Error('The collaboration session has been signed out.')
    if (!response.ok || !payload.access_token || payload.access_token.length > 16_384) {
      if (payload.error === 'invalid_grant' || response.status === 401) throw new OidcSessionExpiredError('The collaboration session expired. Sign in again to continue.')
      throw new Error(payload.error_description || payload.error || 'The collaboration session could not be refreshed. Sign in again.')
    }
    this.accessToken = payload.access_token
    this.refreshToken = payload.refresh_token ?? this.refreshToken
    this.expiresAt = typeof payload.expires_in === 'number' && payload.expires_in > 0 ? this.clock() + payload.expires_in * 1_000 : undefined
    return this.accessToken
  }

  endSession(): OidcLogoutRequest | undefined {
    if (this.closed) return undefined
    this.closed = true
    const logout = this.logoutEndpoint ? { endpoint: this.logoutEndpoint, clientId: this.clientId, ...(this.idToken ? { idToken: this.idToken } : {}) } : undefined
    this.accessToken = ''
    this.refreshToken = undefined
    this.idToken = undefined
    return logout
  }
}

/** POST the identity hint: never put account tokens in history, URLs or storage. */
export function submitOidcLogout(logout: OidcLogoutRequest, target: Document = document) {
  const form = target.createElement('form')
  form.method = 'POST'
  form.action = secureEndpoint(logout.endpoint, 'OIDC logout endpoint')
  form.hidden = true
  for (const [name, value] of Object.entries({ client_id: logout.clientId, ...(logout.idToken ? { id_token_hint: logout.idToken } : {}) })) {
    const input = target.createElement('input')
    input.type = 'hidden'; input.name = name; input.value = value
    form.append(input)
  }
  target.body.append(form)
  try { form.submit() } finally { form.remove() }
}

function base64Url(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function secureEndpoint(value: string, label: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${label} is not an absolute URL.`)
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.username || url.password || url.hash) throw new Error(`${label} cannot contain credentials or a fragment.`)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error(`${label} must use HTTPS outside localhost development.`)
  return url.toString().replace(/\/$/, '')
}

function secureIssuer(value: string, label: string) {
  secureEndpoint(value, label)
  // An issuer is an exact identifier, independently of the URL used to locate
  // its discovery document. Preserve its trailing slash and original spelling.
  return value
}

async function json<T>(request: typeof fetch, url: string, init?: RequestInit) {
  const response = await request(url, init)
  if (!response.ok) throw new Error(`Identity sign-in returned ${response.status}.`)
  return response.json() as Promise<T>
}

function callbackUri(locationUrl: string) {
  const url = new URL(locationUrl)
  url.hash = ''
  url.search = ''
  return url.toString()
}

export function cleanOidcCallbackUrl(locationUrl: string) {
  const url = new URL(locationUrl)
  for (const key of ['code', 'state', 'session_state', 'iss', 'error', 'error_description', 'kc_action_status', 'kc_action']) url.searchParams.delete(key)
  return url.toString()
}

function readTransaction(storage: Pick<Storage, 'getItem'>): OidcTransaction | null {
  const raw = storage.getItem(TRANSACTION_KEY)
  if (!raw) return null
  try {
    const transaction = JSON.parse(raw) as OidcTransaction
    return transaction.version === 1 ? transaction : null
  } catch {
    return null
  }
}

export function discardOidcAuthorization(storage: Pick<Storage, 'getItem' | 'removeItem'>, expectedState?: string) {
  if (!expectedState || readTransaction(storage)?.state === expectedState) storage.removeItem(TRANSACTION_KEY)
}

export function hasOidcCallback(locationUrl: string) {
  const url = new URL(locationUrl)
  return url.searchParams.has('code') || url.searchParams.has('error')
}

/** Read only public capability metadata; account credentials are never sent. */
export async function readOidcAccountCapabilities(serviceUrl: string, request: typeof fetch = fetch) {
  const urls = normalizeCollaborationServiceUrl(serviceUrl)
  const configuration = await json<OidcPublicConfig>(request, `${urls.apiUrl}/config`, { credentials: 'omit', redirect: 'error' })
  const oidc = configuration.oidc
  let accountUrl: string | undefined
  let orcidAccountUrl: string | undefined
  if (typeof oidc?.issuer === 'string') {
    try {
      const issuer = new URL(secureEndpoint(oidc.issuer, 'OIDC issuer'))
      if (!issuer.search) {
        issuer.pathname = issuer.pathname.replace(/\/$/, '') + '/account/'
        accountUrl = issuer.href
        if (oidc.orcidLinkingEnabled === true) orcidAccountUrl = new URL('account-security/linked-accounts', accountUrl).href
      }
    } catch {
      // Only offer the optional link when the service supplies a usable issuer.
    }
  }
  return { registrationEnabled: oidc?.registrationEnabled === true, accountUrl, orcidAccountUrl }
}

export async function prepareOidcAuthorization(
  serviceUrl: string,
  locationUrl: string,
  storage: Pick<Storage, 'setItem'>,
  request: typeof fetch = fetch,
  webCrypto: Crypto = crypto,
  clock: () => number = Date.now,
  intent: 'sign-in' | 'register' | 'restore' | 'password' | 'recover' = 'sign-in',
  sessionMarker?: string | null,
): Promise<OidcAuthorizationRequest> {
  const urls = normalizeCollaborationServiceUrl(serviceUrl)
  const publicConfig = await json<OidcPublicConfig>(request, `${urls.apiUrl}/config`, { credentials: 'omit' })
  if (intent === 'register' && publicConfig.oidc?.registrationEnabled !== true) {
    throw new Error('Registration is not available for this DraftMatter service yet.')
  }
  const issuer = secureIssuer(publicConfig.oidc.issuer, 'OIDC issuer')
  if (!publicConfig.oidc.clientId.trim()) throw new Error('The collaboration service did not publish an OIDC client ID.')
  const discovery = await json<OidcDiscovery>(request, `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, { credentials: 'omit' })
  if (secureIssuer(discovery.issuer, 'OIDC discovery issuer') !== issuer) throw new Error('The identity discovery issuer does not match the collaboration service.')
  if (discovery.code_challenge_methods_supported && !discovery.code_challenge_methods_supported.includes('S256')) {
    throw new Error('The identity provider does not support secure S256 PKCE sign-in.')
  }
  const authorizationEndpoint = secureEndpoint(discovery.authorization_endpoint, 'OIDC authorization endpoint')
  const tokenEndpoint = secureEndpoint(discovery.token_endpoint, 'OIDC token endpoint')
  const logoutEndpoint = discovery.end_session_endpoint ? secureEndpoint(discovery.end_session_endpoint, 'OIDC logout endpoint') : undefined
  const verifierBytes = webCrypto.getRandomValues(new Uint8Array(48))
  const stateBytes = webCrypto.getRandomValues(new Uint8Array(32))
  const verifier = base64Url(verifierBytes)
  const state = (intent === 'recover' ? RECOVERY_STATE_PREFIX : '') + base64Url(stateBytes)
  const challenge = base64Url(new Uint8Array(await webCrypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  const redirectUri = callbackUri(locationUrl)
  const transaction: OidcTransaction = {
    version: 1,
    sessionMarker,
    ...(intent === 'restore' ? { restore: true } : {}),
    state,
    verifier,
    serviceUrl: urls.apiUrl,
    clientId: publicConfig.oidc.clientId,
    tokenEndpoint,
    redirectUri,
    createdAt: clock(),
    issuer,
    ...(logoutEndpoint ? { logoutEndpoint } : {}),
  }
  storage.setItem(TRANSACTION_KEY, JSON.stringify(transaction))

  const authorization = new URL(authorizationEndpoint)
  authorization.searchParams.set('client_id', publicConfig.oidc.clientId)
  authorization.searchParams.set('redirect_uri', redirectUri)
  authorization.searchParams.set('response_type', 'code')
  authorization.searchParams.set('scope', 'openid profile email')
  authorization.searchParams.set('state', state)
  authorization.searchParams.set('code_challenge', challenge)
  authorization.searchParams.set('code_challenge_method', 'S256')
  if (intent === 'restore') authorization.searchParams.set('prompt', 'none')
  if (intent === 'password') authorization.searchParams.set('kc_action', 'UPDATE_PASSWORD')
  if (intent === 'register') authorization.searchParams.set('prompt', 'create')
  return { authorizationUrl: authorization.toString(), serviceUrl: urls.apiUrl }
}

/** Only the opener can finish PKCE. Notify it without sending a code or token. */
export function relayRecoverySignIn(callbackUrl: string) {
  const state = new URL(callbackUrl).searchParams.get('state')
  if (!state?.startsWith(RECOVERY_STATE_PREFIX)) return false
  const clean = () => window.history.replaceState({}, '', cleanOidcCallbackUrl(callbackUrl))
  if (!window.opener) { clean(); return true }
  window.opener.postMessage(state, window.location.origin)
  // The opener normally clears and closes this page as soon as it reads the
  // return URL. Also clean it if the original page went away in the meantime.
  window.setTimeout(clean, 3000)
  return true
}

/** Keep the page holding isolated edits alive during the normal OIDC exchange.
 * The PKCE verifier remains in this page alone, including if the popup is lost. */
export async function recoverOidcSession(serviceUrl: string, marker: string | null) {
  const popup = window.open('about:blank', '_blank', 'popup,width=700,height=720')
  if (!popup) throw new Error('Allow the sign-in window and try again. Keep this page open to preserve unsaved edits.')
  let transaction: string | null = null
  const storage = {
    setItem: (_key: string, value: string) => { transaction = value },
    getItem: () => transaction,
    removeItem: () => { transaction = null },
  }
  try {
    const request = await prepareOidcAuthorization(serviceUrl, window.location.href, storage, undefined, undefined, undefined, 'recover', marker)
    const state = new URL(request.authorizationUrl).searchParams.get('state')
    const callback = await new Promise<string>((resolve, reject) => {
      const cancel = () => {
        dispose()
        reject(new Error('The sign-in window closed or could not reconnect. Keep this page open and try again.'))
      }
      const timeout = window.setTimeout(cancel, TRANSACTION_TTL_MS)
      const closed = window.setInterval(() => { if (popup.closed) cancel() }, 500)
      function dispose() {
        window.clearTimeout(timeout)
        window.clearInterval(closed)
        window.removeEventListener('message', returned)
      }
      const returned = (event: MessageEvent) => {
        if (event.origin !== window.location.origin || event.source !== popup || event.data !== state) return
        try {
          if (popup.opener !== window) return
          const href = popup.location.href
          if (new URL(href).searchParams.get('state') !== state) return
          popup.history.replaceState({}, '', cleanOidcCallbackUrl(href))
          dispose()
          resolve(href)
        } catch { cancel() }
      }
      window.addEventListener('message', returned)
      try { popup.location.replace(request.authorizationUrl) } catch { cancel() }
    })
    return await completeOidcAuthorization(callback, storage, undefined, undefined, serviceUrl)
  } finally { popup.close() }
}

export async function completeOidcAuthorization(
  locationUrl: string,
  storage: Pick<Storage, 'getItem' | 'removeItem'>,
  request: typeof fetch = fetch,
  clock: () => number = Date.now,
  expectedServiceUrl?: string,
): Promise<OidcLoginResult | null> {
  if (!hasOidcCallback(locationUrl)) return null
  const callback = new URL(locationUrl)
  const code = callback.searchParams.get('code')
  const error = callback.searchParams.get('error')
  const state = callback.searchParams.get('state')
  if (!state || Boolean(code) === Boolean(error)) {
    throw new Error('The sign-in response is incomplete or invalid. Sign in again to continue.')
  }
  const transaction = readTransaction(storage)
  if (!transaction) throw new OidcSignInRequiredError()
  if (state !== transaction.state) {
    // This callback may be from an older attempt. Keep the current one usable.
    throw new Error('This sign-in response does not match the sign-in started in this tab. Sign in again to continue.')
  }
  if (expectedServiceUrl && normalizeCollaborationServiceUrl(transaction.serviceUrl).apiUrl !== normalizeCollaborationServiceUrl(expectedServiceUrl).apiUrl) {
    storage.removeItem(TRANSACTION_KEY)
    throw new Error('The identity sign-in belongs to a different collaboration server.')
  }
  if (callbackUri(locationUrl) !== transaction.redirectUri) {
    storage.removeItem(TRANSACTION_KEY)
    throw new Error('The identity sign-in returned to an unexpected application address.')
  }
  if (callback.searchParams.has('iss') && callback.searchParams.get('iss') !== transaction.issuer) {
    storage.removeItem(TRANSACTION_KEY)
    throw new Error('The identity sign-in response issuer does not match this session.')
  }
  if (!Number.isFinite(transaction.createdAt) || transaction.createdAt + TRANSACTION_TTL_MS <= clock()) {
    storage.removeItem(TRANSACTION_KEY)
    throw new OidcSignInRequiredError()
  }
  if (!code) {
    storage.removeItem(TRANSACTION_KEY)
    if (transaction.restore && ['login_required', 'interaction_required', 'account_selection_required'].includes(error ?? '')) return null
    throw new Error(callback.searchParams.get('error_description') || `Identity sign-in was not completed (${error}).`)
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: transaction.clientId,
    code,
    code_verifier: transaction.verifier,
    redirect_uri: transaction.redirectUri,
  })
  const response = await request(transaction.tokenEndpoint, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: form.toString(),
  })
  let payload: OidcTokenPayload = {}
  try {
    payload = await response.json() as typeof payload
  } catch {
    // The actionable status fallback below avoids exposing an intermediary page.
  }
  if (!response.ok || !payload.access_token || payload.access_token.length > 16_384) {
    discardOidcAuthorization(storage, transaction.state)
    throw new Error(payload.error_description || payload.error || `Identity token exchange returned ${response.status}.`)
  }
  discardOidcAuthorization(storage, transaction.state)
  const expiresAt = typeof payload.expires_in === 'number' && payload.expires_in > 0 ? clock() + payload.expires_in * 1_000 : undefined
  const tokenSession = new OidcTokenSession(payload.access_token, payload.refresh_token, expiresAt, transaction.tokenEndpoint, transaction.clientId, request, clock, transaction.logoutEndpoint, typeof payload.id_token === 'string' && payload.id_token.length <= 32_768 ? payload.id_token : undefined)
  return {
    accessToken: payload.access_token,
    sessionMarker: transaction.sessionMarker,
    token: () => tokenSession.getAccessToken(),
    ...(expiresAt ? { expiresAt } : {}),
    serviceUrl: transaction.serviceUrl,
    cleanUrl: cleanOidcCallbackUrl(locationUrl),
    endSession: () => tokenSession.endSession(),
  }
}
