import { removeLegacySharedDraft } from '../legacySharedDraft'
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import {
  CollaborationServiceClient,
  CollaborationServiceError,
  normalizeCollaborationServiceUrl,
  type CollaborationAccessToken,
  type WorkspaceSummary,
  type ZenodoAccountClient,
} from './serviceClient'
import {
  readCollaborationInvitationLink,
  storePendingCollaborationInvitation,
  takePendingCollaborationInvitation,
  type CollaborationInvitationLink,
} from './invitationLink'
import {
  completeOidcAuthorization,
  discardOidcAuthorization,
  cleanOidcCallbackUrl,
  hasOidcCallback,
  prepareOidcAuthorization,
  readOidcAccountCapabilities,
  recoverOidcSession,
  relayRecoverySignIn,
  submitOidcLogout,
  OidcSignInRequiredError,
  OidcSessionExpiredError,
  type OidcLoginResult,
} from './oidcBrowser'
import type {
  CollaborationSessionProfile,
  WorkspaceMembership,
  WorkspaceProject,
  WorkspaceRole,
} from './workspaceService'

import { signInDesktop, signOutDesktop, usesDesktopIdentity } from './oidcDesktop'
import { hasInterruptedEdits } from './interruptedEdits'
import { publicRuntimeEnvironment } from '../publicRuntimeConfiguration'

const WEB_SESSION_HINT = 'draftmatter.web-session-service'
// A fresh nonce distinguishes a new login by the same author after logout.
// This marker never authenticates a request or supplies an identity to the UI.
const webSessionKey = (service: string) => 'draftmatter.web-session.v1:' + service
type WebSession = { key: string; marker: string }
const DEVELOPMENT_SERVICE_KEY = 'draftmatter.collaboration.development-service.v1'
// Packaged desktop builds do not load the hosted web configuration. Keep
// sign-in optional, but give their account button an application-owned service.
const DEFAULT_DESKTOP_SERVICE_URL = 'https://sync.draftmatter.eu'

export type CollaborationAccountState = 'signed-out' | 'sign-in-required' | 'signing-in' | 'loading' | 'ready' | 'pending-approval' | 'error'

export interface CatalogueDraft extends WorkspaceProject {
  role: WorkspaceRole
  reviewOnly?: boolean
  workspaceName: string
  workspaceRole: WorkspaceRole
}

export interface WorkspaceCatalogueFailure {
  workspaceId: string
  workspaceName: string
  message: string
}

export interface CollaborationProjectLaunch {
  serviceUrl: string
  token: CollaborationAccessToken
  client: CollaborationServiceClient
  profile: CollaborationSessionProfile
  workspaces: WorkspaceSummary[]
  projects: WorkspaceProject[]
  workspaceId: string
  projectId: string
  bootstrapSource?: string
  canBootstrap?: boolean
  requireEmptyForBootstrap?: boolean
}

type AccountClient = Pick<CollaborationServiceClient, 'exportAccount' | 'requestAccountClosure' | 'authorProfile' | 'saveAuthorProfile'> & ZenodoAccountClient

interface CollaborationSessionContextValue {
  state: CollaborationAccountState
  serviceUrl: string
  registrationEnabled: boolean
  accountIdentity?: CollaborationSessionProfile | null
  accountUrl?: string
  orcidAccountUrl?: string
  profile: CollaborationSessionProfile | null
  workspaces: WorkspaceSummary[]
  drafts: CatalogueDraft[]
  workspaceFailures: WorkspaceCatalogueFailure[]
  pendingInvitation: CollaborationInvitationLink | null
  error: string
  accountClient?: AccountClient | null
  client: CollaborationServiceClient | null
  token: CollaborationAccessToken | null
  configureDevelopmentService: (serviceUrl: string) => void
  signIn: () => Promise<void>
  recoverSignIn?: () => Promise<void>
  changePassword?: () => Promise<void>
  register: () => Promise<void>
  useAccessToken: (serviceUrl: string, token: string) => Promise<void>
  signOut: () => void
  captureOnLockRef?: RefObject<(() => void) | null>
  refresh: () => Promise<void>
  acceptInvitation: () => Promise<WorkspaceMembership>
  dismissInvitation: () => void
  createWorkspace: (request: { id: string; name: string }) => Promise<WorkspaceSummary>
  createProject: (workspaceId: string, request: { id: string; name: string }) => Promise<WorkspaceProject>
  projectsForWorkspace: (workspaceId: string) => WorkspaceProject[]
  launchFor: (workspaceId: string, projectId: string, options?: Pick<CollaborationProjectLaunch, 'bootstrapSource' | 'canBootstrap' | 'requireEmptyForBootstrap'>) => CollaborationProjectLaunch | null
}

const CollaborationSessionContext = createContext<CollaborationSessionContextValue | null>(null)

function readableError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function configuredServiceUrl(storage: Pick<Storage, 'getItem'>, includeDevelopmentOverride = true) {
  const configured = publicRuntimeEnvironment()?.VITE_DRAFTMATTER_COLLABORATION_URL ?? import.meta.env.VITE_DRAFTMATTER_COLLABORATION_URL
  const environment = typeof configured === 'string'
    ? configured.trim()
    : ''
  const metadata = typeof document === 'undefined'
    ? ''
    : document.querySelector<HTMLMetaElement>('meta[name="draftmatter-collaboration-service"]')?.content.trim() ?? ''
  const candidate = environment || metadata
    || (includeDevelopmentOverride ? storage.getItem(DEVELOPMENT_SERVICE_KEY)?.trim() : '')
    || (usesDesktopIdentity() ? DEFAULT_DESKTOP_SERVICE_URL : '')
  if (!candidate) return ''
  try {
    return normalizeCollaborationServiceUrl(candidate).apiUrl
  } catch {
    return ''
  }
}

export interface CollaborationSessionProviderProps {
  children: ReactNode
  initialServiceUrl?: string
  navigateToIdentity?: (url: string) => void
  /** Anonymous examples must never consume account callbacks, invitations or tokens. */
  disabledNetwork?: boolean
}

export function CollaborationSessionProvider({
  children,
  initialServiceUrl,
  navigateToIdentity,
  disabledNetwork = false,
}: CollaborationSessionProviderProps) {
  const initialInvitation = useMemo(() => disabledNetwork ? null : readCollaborationInvitationLink(window.location.href), [disabledNetwork])
  // Only operator/application configuration establishes the hosted trust boundary.
  // A fragment supplied by an inviter must not redirect a real account's tokens.
  const [trustedServiceUrl] = useState(() => {
    if (disabledNetwork) return ''
    if (initialServiceUrl) {
      try { return normalizeCollaborationServiceUrl(initialServiceUrl).apiUrl } catch { return '' }
    }
    // A native user may have explicitly configured an alternate service. Bind
    // this session to that choice (or the desktop default), never an invite URL.
    // Hosted deployments retain their operator-only configuration boundary.
    return configuredServiceUrl(localStorage, usesDesktopIdentity())
  })
  const invitationRejected = Boolean(initialInvitation && trustedServiceUrl && initialInvitation.serviceUrl !== trustedServiceUrl)
  const [serviceUrl, setServiceUrl] = useState(() => {
    if (disabledNetwork) return ''
    if (trustedServiceUrl) return trustedServiceUrl
    if (initialInvitation) return initialInvitation.serviceUrl
    return configuredServiceUrl(localStorage)
  })
  const [state, setState] = useState<CollaborationAccountState>('signed-out')
  const [profile, setProfile] = useState<CollaborationSessionProfile | null>(null)
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  const [drafts, setDrafts] = useState<CatalogueDraft[]>([])
  const [workspaceFailures, setWorkspaceFailures] = useState<WorkspaceCatalogueFailure[]>([])
  const [pendingInvitation, setPendingInvitation] = useState<CollaborationInvitationLink | null>(invitationRejected ? null : initialInvitation)
  const [error, setError] = useState(invitationRejected ? 'This invitation belongs to a different collaboration server. Ask the sender for a link to this DraftMatter service.' : '')
  const [client, setClient] = useState<CollaborationServiceClient | null>(null)
  const [accountCapabilities, setAccountCapabilities] = useState<{
    serviceUrl: string; registrationEnabled: boolean; accountUrl?: string; orcidAccountUrl?: string
  }>()
  const capabilities = !disabledNetwork && accountCapabilities?.serviceUrl === serviceUrl ? accountCapabilities : undefined
  const registrationEnabled = capabilities?.registrationEnabled === true
  const orcidAccountUrl = capabilities?.orcidAccountUrl
  const [pendingIdentity, setPendingIdentity] = useState<CollaborationSessionProfile | null>(null)
  const [pendingAccount, setPendingAccount] = useState<AccountClient | null>(null)
  const tokenRef = useRef<CollaborationAccessToken | null>(null)
  const clientRef = useRef<CollaborationServiceClient | null>(null)
  const callbackStartedRef = useRef(false)
  const sessionGenerationRef = useRef(0)
  const endIdentitySessionRef = useRef<OidcLoginResult['endSession']>(undefined)
  const webSession = useRef<WebSession | null>(null)
  const captureOnLockRef = useRef<(() => void) | null>(null)
  const [lockVersion, setLockVersion] = useState(0)

  const endSession = useCallback((reason: 'sign-out' | 'changed' | 'expired') => {
    const active = webSession.current
    const voluntary = reason === 'sign-out'
    sessionGenerationRef.current++
    const logout = endIdentitySessionRef.current?.()
    endIdentitySessionRef.current = undefined
    webSession.current = null
    tokenRef.current = null
    clientRef.current = null
    // Never let an old tab remove a newer account's session or log it out.
    const ownsSession = !active || localStorage.getItem(active.key) === active.marker
    if (reason !== 'changed' && ownsSession) {
      localStorage.removeItem(WEB_SESSION_HINT)
      if (active) localStorage.removeItem(active.key)
    }
    if (!voluntary) {
      try { captureOnLockRef.current?.() } catch { /* Recovery must never prevent locking. */ }
    }
    discardOidcAuthorization(sessionStorage)
    takePendingCollaborationInvitation(sessionStorage)
    setPendingInvitation(null)
    setPendingAccount(null)
    setPendingIdentity(null)
    setClient(null)
    setProfile(null)
    setWorkspaces([])
    setDrafts([])
    setWorkspaceFailures([])
    setState('signed-out')
    setError(voluntary ? '' : 'This session ended. Sign in again to continue.')
    if (!usesDesktopIdentity()) {
      window.history.replaceState({}, '', '/')
      setLockVersion(version => version + 1)
    }
    if (voluntary && ownsSession && logout) {
      if (usesDesktopIdentity()) {
        void signOutDesktop(logout).catch(() => setError('DraftMatter is disconnected, but the identity browser could not open. Close its sign-in session on shared computers.'))
      } else submitOidcLogout(logout)
    }
  }, [])

  const bindWebSession = useCallback((service: string, userId: string, expected?: string | null) => {
    if (usesDesktopIdentity()) return true
    const key = webSessionKey(service)
    const previous = localStorage.getItem(key)
    const account = JSON.stringify(userId) + ':'
    const alreadyActive = webSession.current
    const superseded = expected !== undefined && expected !== previous
    // Two tabs may finish their first login to the same account together.
    // A replacement nonce after logout must still invalidate an old callback.
    const simultaneousLogin = expected === null && previous?.startsWith(account)
    if ((alreadyActive && (alreadyActive.marker !== previous || !previous?.startsWith(account)))
      || (superseded && !simultaneousLogin)) {
      endSession('changed')
      return false
    }
    const marker = previous?.startsWith(account) ? previous : account + crypto.randomUUID()
    if (marker !== previous) localStorage.setItem(key, marker)
    webSession.current = { key, marker }
    return true
  }, [endSession])

  useEffect(() => {
    if (disabledNetwork || usesDesktopIdentity()) return
    const checkMarker = () => {
      const active = webSession.current
      if (!active || localStorage.getItem(active.key) === active.marker) return true
      // The DOM and live editor must be gone before the returning tab paints.
      flushSync(() => endSession('changed'))
      return false
    }
    const storageChanged = (event: StorageEvent) => {
      if (event.key === null || event.key === webSession.current?.key) checkMarker()
    }
    let checking = false
    const resume = async () => {
      if (!checkMarker() || document.visibilityState === 'hidden' || checking) return
      const current = clientRef.current
      if (!current || !profile) return
      checking = true
      try {
        const identity = await current.getSession()
        if (clientRef.current === current && identity.userId !== profile.userId) endSession('expired')
      } catch (error) {
        // Network failures alone must not end an offline editing session.
        if (clientRef.current === current && (error instanceof OidcSessionExpiredError ||
          error instanceof CollaborationServiceError && [401, 403].includes(error.status))) endSession('expired')
      } finally { checking = false }
    }
    window.addEventListener('storage', storageChanged)
    window.addEventListener('pageshow', resume)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('storage', storageChanged)
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [disabledNetwork, endSession, profile])

  useEffect(() => {
    // Merely opening an invitation must not contact an inviter-selected server.
    if (disabledNetwork || !serviceUrl || (initialInvitation && !trustedServiceUrl) || invitationRejected) return
    let active = true
    void readOidcAccountCapabilities(serviceUrl).then((options) => {
      if (active) setAccountCapabilities({ serviceUrl, ...options })
    }).catch(() => {
      if (active) setAccountCapabilities(undefined)
    })
    return () => { active = false }
  }, [disabledNetwork, initialInvitation, invitationRejected, serviceUrl, trustedServiceUrl])

  const checkedService = useCallback((candidate: string) => {
    if (disabledNetwork) throw new Error('The interactive example does not connect to collaboration accounts.')
    const normalized = normalizeCollaborationServiceUrl(candidate).apiUrl
    if (trustedServiceUrl && normalized !== trustedServiceUrl) throw new Error('This DraftMatter deployment only connects to its configured collaboration server.')
    return normalized
  }, [disabledNetwork, trustedServiceUrl])

  const loadCatalogue = useCallback(async (nextClient: CollaborationServiceClient, generation = sessionGenerationRef.current, marker?: string | null) => {
    if (generation !== sessionGenerationRef.current || nextClient !== clientRef.current) return
    setState('loading')
    setError('')
    // Approval is checked before any catalogue request or user-facing identity.
    const nextProfile = await nextClient.getSession()
    if (generation !== sessionGenerationRef.current || nextClient !== clientRef.current) return
    if (!bindWebSession(nextClient.urls.apiUrl, nextProfile.userId, marker)) return
    const nextWorkspaces = await nextClient.listWorkspaces()
    if (generation !== sessionGenerationRef.current) return
    const results = await Promise.allSettled(nextWorkspaces.map((workspace) => nextClient.listProjects(workspace.id)))
    const nextDrafts: CatalogueDraft[] = []
    const failures: WorkspaceCatalogueFailure[] = []
    results.forEach((result, index) => {
      const workspace = nextWorkspaces[index]
      if (result.status === 'rejected') {
        failures.push({ workspaceId: workspace.id, workspaceName: workspace.name, message: readableError(result.reason) })
        return
      }
      for (const project of result.value) {
        nextDrafts.push({
          ...project,
          role: project.role ?? workspace.role,
          workspaceName: workspace.name,
          workspaceRole: workspace.role,
          ...(workspace.reviewOnly ? { reviewOnly: true } : {}),
        })
      }
    })
    if (generation !== sessionGenerationRef.current) return
    removeLegacySharedDraft(localStorage, nextDrafts)
    setProfile(nextProfile)
    setWorkspaces(nextWorkspaces)
    setDrafts(nextDrafts)
    setWorkspaceFailures(failures)
    setState('ready')
  }, [bindWebSession])

  const clearFailedAccount = useCallback((nextError: unknown, generation: number, marker?: string | null) => {
    if (generation !== sessionGenerationRef.current) return
    if (webSession.current && (nextError instanceof OidcSessionExpiredError ||
      nextError instanceof CollaborationServiceError && [401, 403].includes(nextError.status))) {
      endSession('expired')
      return
    }
    const previousClient = clientRef.current
    tokenRef.current = null
    clientRef.current = null
    setClient(null)
    setProfile(null)
    setWorkspaces([])
    setDrafts([])
    setWorkspaceFailures([])
    const pending = nextError instanceof CollaborationServiceError && nextError.status === 403 && nextError.code === 'alpha_access_pending'
    setPendingIdentity(null)
    setPendingAccount(pending && previousClient ? {
      zenodoStatus: () => previousClient.zenodoStatus(),
      connectZenodo: () => previousClient.connectZenodo(),
      completeZenodo: (state, code) => previousClient.completeZenodo(state, code),
      disconnectZenodo: () => previousClient.disconnectZenodo(),
      authorProfile: () => previousClient.authorProfile(),
      saveAuthorProfile: (details, published) => previousClient.saveAuthorProfile(details, published),
      exportAccount: () => previousClient.exportAccount(),
      requestAccountClosure: email => previousClient.requestAccountClosure(email),
    } : null)
    if (pending && previousClient) {
      void previousClient.getAccountIdentity().then(identity => {
        if (generation === sessionGenerationRef.current && bindWebSession(previousClient.urls.apiUrl, identity.userId, marker)) setPendingIdentity(identity)
      }).catch(() => { /* Keep account actions available if the display name cannot load. */ })
    }
    setState(pending ? 'pending-approval' : 'error')
    setError(pending ? '' : readableError(nextError))
  }, [bindWebSession, endSession])

  const activate = useCallback(async (nextServiceUrl: string, token: CollaborationAccessToken, endSession?: OidcLoginResult['endSession'], generation = ++sessionGenerationRef.current, marker?: string | null) => {
    if (generation !== sessionGenerationRef.current) { endSession?.(); return }
    const normalized = checkedService(nextServiceUrl)
    if (marker === undefined && !usesDesktopIdentity()) marker = localStorage.getItem(webSessionKey(normalized))
    endIdentitySessionRef.current?.()
    endIdentitySessionRef.current = endSession
    setPendingAccount(null)
    const nextClient = new CollaborationServiceClient(normalized, token)
    tokenRef.current = token
    clientRef.current = nextClient
    setServiceUrl(normalized)
    setClient(nextClient)
    setProfile(null)
    setWorkspaces([])
    setDrafts([])
    setWorkspaceFailures([])
    try {
      await loadCatalogue(nextClient, generation, marker)
    } catch (nextError) {
      clearFailedAccount(nextError, generation, marker)
    }
  }, [checkedService, clearFailedAccount, loadCatalogue])

  useEffect(() => {
    if (!initialInvitation) return
    window.history.replaceState({}, '', initialInvitation.cleanUrl)
  }, [initialInvitation])

  useEffect(() => {
    if (disabledNetwork || !hasOidcCallback(window.location.href) || callbackStartedRef.current) return
    callbackStartedRef.current = true
    const generation = ++sessionGenerationRef.current
    setState('signing-in')
    setError('')
    const callbackUrl = window.location.href
    if (relayRecoverySignIn(callbackUrl)) {
      setState('signed-out')
      setError('Return to the original DraftMatter window to finish signing in.')
      return
    }
    window.history.replaceState({}, '', cleanOidcCallbackUrl(callbackUrl))
    void completeOidcAuthorization(callbackUrl, sessionStorage, undefined, undefined, trustedServiceUrl || undefined).then(async (result) => {
      if (generation !== sessionGenerationRef.current) { result?.endSession?.(); return }
      if (!result) {
        localStorage.removeItem(WEB_SESSION_HINT)
        setState('signed-out')
        return
      }
      window.history.replaceState({}, '', result.cleanUrl)
      const retainedInvitation = takePendingCollaborationInvitation(sessionStorage)
      if (retainedInvitation?.serviceUrl === result.serviceUrl) {
        setPendingInvitation({
          ...retainedInvitation,
          cleanUrl: result.cleanUrl,
        })
      }
      await activate(result.serviceUrl, result.token, result.endSession, generation, result.sessionMarker)
      if (generation === sessionGenerationRef.current && trustedServiceUrl === result.serviceUrl) localStorage.setItem(WEB_SESSION_HINT, trustedServiceUrl)
    }).catch((nextError) => {
      if (generation !== sessionGenerationRef.current) return
      if (nextError instanceof OidcSignInRequiredError && serviceUrl) {
        setState('sign-in-required')
        return
      }
      setState('error')
      setError(nextError instanceof OidcSignInRequiredError
        ? 'Sign-in is unavailable until a collaboration service is configured.'
        : readableError(nextError))
    })
  }, [activate, disabledNetwork, serviceUrl, trustedServiceUrl])

  const configureDevelopmentService = (nextServiceUrl: string) => {
    try {
      const normalized = checkedService(nextServiceUrl)
      if (!trustedServiceUrl) localStorage.setItem(DEVELOPMENT_SERVICE_KEY, normalized)
      setServiceUrl(normalized)
      setError('')
    } catch (nextError) { setError(readableError(nextError)) }
  }

  const beginAuthorization = async (intent: 'sign-in' | 'register' | 'restore' | 'password' | 'recover') => {
    if (disabledNetwork || !serviceUrl || state === 'signing-in') {
      if (!serviceUrl) {
        setState('error')
        setError('This DraftMatter deployment has not configured a collaboration service.')
      }
      return
    }
    if (intent === 'register' && (!registrationEnabled || usesDesktopIdentity())) {
      setError('Registration is not available for this DraftMatter service yet.')
      return
    }
    const generation = ++sessionGenerationRef.current
    setState('signing-in')
    setError('')
    try {
      if (usesDesktopIdentity()) {
        const result = await signInDesktop(serviceUrl)
        await activate(result.serviceUrl, result.token, result.endSession, generation)
        return
      }
      if (intent === 'recover') {
        const result = await recoverOidcSession(serviceUrl, localStorage.getItem(webSessionKey(serviceUrl)))
        if (!result) throw new Error('Sign in again from the original window to recover your edits.')
        await activate(result.serviceUrl, result.token, result.endSession, generation, result.sessionMarker)
        if (generation === sessionGenerationRef.current && trustedServiceUrl === result.serviceUrl) localStorage.setItem(WEB_SESSION_HINT, trustedServiceUrl)
        return
      }
      const transactionStorage = {
        setItem: (key: string, value: string) => {
          if (generation === sessionGenerationRef.current) sessionStorage.setItem(key, value)
        },
      }
      const request = await prepareOidcAuthorization(serviceUrl, window.location.href, transactionStorage, undefined, undefined, undefined, intent, localStorage.getItem(webSessionKey(serviceUrl)))
      if (generation !== sessionGenerationRef.current) {
        discardOidcAuthorization(sessionStorage, new URL(request.authorizationUrl).searchParams.get('state') ?? undefined)
        return
      }
      if (pendingInvitation) {
        storePendingCollaborationInvitation(sessionStorage, pendingInvitation)
      }
      ;(navigateToIdentity ?? ((url: string) => window.location.assign(url)))(request.authorizationUrl)
    } catch (nextError) {
      if (generation !== sessionGenerationRef.current) return
      setState('error')
      setError(readableError(nextError))
    }
  }

  const restoreStarted = useRef(false)
  useEffect(() => {
    if (restoreStarted.current || callbackStartedRef.current || disabledNetwork || usesDesktopIdentity()) return
    const entry = new URL(window.location.href)
    if (serviceUrl && entry.pathname === '/' && entry.searchParams.get('signin') === '1') {
      restoreStarted.current = true
      entry.searchParams.delete('signin')
      window.history.replaceState({}, '', entry)
      void beginAuthorization('sign-in')
      return
    }
    if (!trustedServiceUrl || trustedServiceUrl !== localStorage.getItem(WEB_SESSION_HINT)) return
    restoreStarted.current = true
    void beginAuthorization('restore')
  }, [trustedServiceUrl, serviceUrl, disabledNetwork])

  const signIn = () => beginAuthorization('sign-in')
  const register = () => beginAuthorization('register')

  const useAccessToken = async (nextServiceUrl: string, accessToken: string) => {
    const generation = ++sessionGenerationRef.current
    setState('loading')
    setError('')
    try {
      await activate(nextServiceUrl, accessToken, undefined, generation)
    } catch (nextError) {
      if (generation !== sessionGenerationRef.current) return
      setState('error')
      setError(readableError(nextError))
    }
  }

  const signOut = () => {
    removeLegacySharedDraft(localStorage, drafts)
    endSession('sign-out')
  }

  const refresh = async () => {
    const current = clientRef.current
    if (!current) return
    const generation = sessionGenerationRef.current
    try {
      await loadCatalogue(current, generation)
    } catch (nextError) {
      clearFailedAccount(nextError, generation)
    }
  }

  const acceptInvitation = async () => {
    const current = clientRef.current
    if (!current || !pendingInvitation) throw new Error('Sign in before accepting this invitation.')
    try {
      const membership = await current.acceptInvitation(pendingInvitation.token)
      setPendingInvitation(null)
      await loadCatalogue(current)
      return membership
    } catch (nextError) {
      setError(readableError(nextError))
      throw nextError
    }
  }

  const dismissInvitation = () => {
    setPendingInvitation(null)
    takePendingCollaborationInvitation(sessionStorage)
    setError('')
    if (state === 'error') setState(profile ? 'ready' : 'signed-out')
  }

  const createWorkspace = async (request: { id: string; name: string }) => {
    const current = clientRef.current
    if (!current) throw new Error('Sign in before creating a workspace.')
    const created = await current.createWorkspace(request)
    await loadCatalogue(current)
    return created
  }

  const createProject = async (workspaceId: string, request: { id: string; name: string }) => {
    const current = clientRef.current
    if (!current) throw new Error('Sign in before creating a draft.')
    const created = await current.createProject(workspaceId, request)
    await loadCatalogue(current)
    return created
  }

  const projectsForWorkspace = useCallback((workspaceId: string) => (
    drafts.filter((draft) => draft.workspaceId === workspaceId)
  ), [drafts])

  const launchFor = useCallback((
    workspaceId: string,
    projectId: string,
    options: Pick<CollaborationProjectLaunch, 'bootstrapSource' | 'canBootstrap' | 'requireEmptyForBootstrap'> = {},
  ) => {
    const currentClient = clientRef.current
    const token = tokenRef.current
    if (!currentClient || !token || !profile) return null
    const workspaceProjects = drafts.filter((draft) => draft.workspaceId === workspaceId)
    if (!workspaceProjects.some((project) => project.id === projectId)) return null
    return {
      serviceUrl,
      token,
      client: currentClient,
      profile,
      workspaces,
      projects: workspaceProjects,
      workspaceId,
      projectId,
      ...options,
    }
  }, [drafts, profile, serviceUrl, workspaces])

  const value = useMemo<CollaborationSessionContextValue>(() => ({
    state,
    serviceUrl,
    registrationEnabled,
    accountUrl: capabilities?.accountUrl,
    orcidAccountUrl,
    profile,
    workspaces,
    drafts,
    workspaceFailures,
    pendingInvitation,
    error,
    client,
    accountIdentity: state === 'pending-approval' ? pendingIdentity : profile,
    accountClient: client ?? pendingAccount,
    token: tokenRef.current,
    configureDevelopmentService,
    changePassword: () => beginAuthorization('password'),
    signIn,
    recoverSignIn: !profile && !disabledNetwork && !usesDesktopIdentity() && hasInterruptedEdits(serviceUrl)
      ? () => beginAuthorization('recover') : undefined,
    register,
    useAccessToken,
    signOut,
    captureOnLockRef,
    refresh,
    acceptInvitation,
    dismissInvitation,
    createWorkspace,
    createProject,
    projectsForWorkspace,
    launchFor,
  }), [client, pendingAccount, pendingIdentity, drafts, error, launchFor, pendingInvitation, profile, projectsForWorkspace, registrationEnabled, capabilities?.accountUrl, orcidAccountUrl, serviceUrl, state, workspaceFailures, workspaces])

  return <CollaborationSessionContext.Provider value={value}><Fragment key={lockVersion}>{children}</Fragment></CollaborationSessionContext.Provider>
}

export function useCollaborationSession() {
  const value = useContext(CollaborationSessionContext)
  if (!value) throw new Error('Collaboration session state is unavailable outside the application shell.')
  return value
}

export function useOptionalCollaborationSession() {
  return useContext(CollaborationSessionContext)
}
