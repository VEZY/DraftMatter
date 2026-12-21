// The install prompt can arrive while configuration or the user's session is
// loading, well before Home or the manuscript menu mounts. Keep it in memory
// for this tab only. Chromium lets us consume each prompt just once.
interface InstallPrompt extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' } | undefined>
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

type InstallNavigator = Navigator & { standalone?: boolean; install?: () => Promise<unknown> }
type InstallState = 'installed' | 'manual' | 'native'

let pending: InstallPrompt | undefined
let installed = false
let installUnavailable = false
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())

export function mobilePlatform() {
  if (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)) return 'ios'
  if (/Android/.test(navigator.userAgent)) return 'android'
  return null
}

export function getInstallState(): InstallState {
  const nav = navigator as InstallNavigator
  if (installed || nav.standalone || window.matchMedia?.('(display-mode: standalone)')?.matches) return 'installed'
  return pending || (!installUnavailable && typeof nav.install === 'function') ? 'native' : 'manual'
}

export function subscribeToInstall(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function markInstalled() {
  pending = undefined
  installed = true
  notify()
}

export function captureAppInstallPrompt() {
  const before = (event: Event) => {
    // Leave the native desktop download and browser's default UI alone.
    if (!mobilePlatform() || typeof (event as InstallPrompt).prompt !== 'function') return
    event.preventDefault()
    pending = event as InstallPrompt
    notify()
  }
  const mode = window.matchMedia?.('(display-mode: standalone)')
  mode?.addEventListener?.('change', notify)
  window.addEventListener('beforeinstallprompt', before)
  window.addEventListener('appinstalled', markInstalled)
  return () => {
    mode?.removeEventListener?.('change', notify)
    window.removeEventListener('beforeinstallprompt', before)
    window.removeEventListener('appinstalled', markInstalled)
    pending = undefined
    installed = false
    installUnavailable = false
  }
}

// Invoke the browser API synchronously from the tap. Both APIs still require
// the user's approval. A cancellation must not trigger a second prompt.
export async function requestAppInstall() {
  const nav = navigator as InstallNavigator
  try {
    if (!installUnavailable && typeof nav.install === 'function') {
      await nav.install()
      markInstalled()
    } else if (pending) {
      const event = pending
      pending = undefined
      notify()
      const result = await event.prompt() ?? await event.userChoice
      if (result?.outcome === 'accepted') markInstalled()
    } else return 'manual'
    return 'handled'
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return 'handled'
    installUnavailable = true
    notify()
    return 'manual'
  }
}
