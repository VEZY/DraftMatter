import { initializePublicRuntimeConfiguration } from './publicRuntimeConfiguration'
import { installBrowserDemoStorage, isBrowserDemoLocation } from './browserDemo'
import { captureAppInstallPrompt } from './webAppInstall'

async function startApplication() {
  if (window.location.pathname === '/settings/zenodo/callback') {
    const { relayZenodoCallback } = await import('./zenodoAuthorization')
    relayZenodoCallback()
    return
  }
  if (window.location.hostname === 'papers.draftmatter.eu' || /^\/10\.\d{4,9}\//.test(window.location.pathname) || window.location.pathname === '/papers') {
    await import('./PaperReader')
    return
  }
  // Install before importing anything that might read a manuscript, profile or
  // pending sign-in. A public example must never borrow a visitor's real draft.
  if (isBrowserDemoLocation(window.location)) installBrowserDemoStorage()
  captureAppInstallPrompt()
  await initializePublicRuntimeConfiguration(import.meta.env.VITE_DM_RUNTIME_PUBLIC_CONFIG === 'true')
  await import('./renderApplication')
}

void startApplication().catch(() => {
  const root = document.getElementById('root')
  if (!root) return
  root.replaceChildren()
  const message = document.createElement('p')
  message.setAttribute('role', 'alert')
  message.textContent = 'DraftMatter cannot start because its public site configuration is unavailable. Please contact the site operator.'
  root.append(message)
})
