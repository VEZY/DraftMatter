import type { ZenodoAccountClient, ZenodoStatus } from './collaboration/serviceClient'

// The originating window retains the DraftMatter session and manuscript.
// The callback carries a single-use provider code, never a service credential.
export async function authorizeZenodo(client: ZenodoAccountClient, environment: ZenodoStatus['environment'], signal: AbortSignal) {
  const popup = window.open('about:blank', '_blank', 'popup,width=700,height=720')
  if (!popup) throw new Error('Allow the Zenodo sign-in window, then try again.')
  popup.opener = null
  let channel: BroadcastChannel | undefined
  try {
    const {url} = await client.connectZenodo()
    signal.throwIfAborted()
    const authorization = new URL(url)
    const provider = environment === 'production' ? 'https://zenodo.org' : 'https://sandbox.zenodo.org'
    const state = authorization.searchParams.get('state')
    if (authorization.origin !== provider || authorization.pathname !== '/oauth/authorize' || !state ||
      authorization.searchParams.get('redirect_uri') !== location.origin + '/settings/zenodo/callback') {
      throw new Error('Connect Zenodo from your DraftMatter web account settings.')
    }
    const callback = new BroadcastChannel('draftmatter-zenodo-' + state)
    channel = callback
    const code = await new Promise<string>((resolve, reject) => {
      const stop = () => reject(new Error('Zenodo connection cancelled.'))
      // A provider with an opener-isolation policy can make popup.closed
      // true while the authorization window is still active.
      const timer = window.setTimeout(() => { dispose(); stop() }, 10 * 60_000)
      const abort = () => { dispose(); stop() }
      function dispose() { clearTimeout(timer); signal.removeEventListener('abort', abort); callback.onmessage = null }
      signal.addEventListener('abort', abort, {once: true})
      callback.onmessage = ({data}) => {
        dispose()
        if (typeof data?.code === 'string' && data.code) resolve(data.code)
        else stop()
      }
      popup.location.replace(authorization.href)
    })
    signal.throwIfAborted()
    await client.completeZenodo(state, code)
  } finally { channel?.close(); popup.close() }
}

export function relayZenodoCallback() {
  const params = new URLSearchParams(location.search)
  history.replaceState(null, '', location.pathname)
  const state = params.get('state')
  if (state) {
    const callback = new BroadcastChannel('draftmatter-zenodo-' + state)
    callback.postMessage({code: params.get('code')})
    callback.close()
    window.setTimeout(() => window.close(), 150)
  }
  document.title = 'Zenodo · DraftMatter'
  document.body.textContent = 'Return to your DraftMatter window to finish connecting Zenodo.'
}
