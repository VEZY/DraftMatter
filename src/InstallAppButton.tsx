import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { copyPlainText } from './clipboard'
import { desktopHost } from './desktopHost'
import { Icon } from './Icon'
import { getInstallState, mobilePlatform, requestAppInstall, subscribeToInstall } from './webAppInstall'
import './installApp.css'

function InstallSteps() {
  const [copied, setCopied] = useState<boolean>()
  const platform = mobilePlatform()
  const ua = navigator.userAgent
  const embedded = /FBAN|FBAV|Instagram|Line\/|; wv\)|Gmail|GoogleApp|GSA\//i.test(ua)
  const needsBrowser = embedded || (platform === 'ios' && (!/Safari\//.test(ua) || /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua)))
  // Never put a sign-in transaction, invite token or private project URL on the clipboard.
  const home = new URL('/', window.location.origin)
  return <>
    {needsBrowser && <div className="dm-install-switch">
      <p>First open <strong>{home.host}</strong> in {platform === 'ios' ? 'Safari' : 'Chrome'}.</p>
      <button type="button" onClick={async () => setCopied(await copyPlainText(home.href))}>
        <Icon name="link" size={16}/> {copied ? 'Link copied' : 'Copy app link'}
      </button>
      {copied === false && <small role="status">Copy this link manually: {home.href}</small>}
    </div>}
    {platform === 'ios' ? <ol>
      <li>In Safari, tap <strong>Share</strong> <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 14V2m-5 5 5-5 5 5M7 10H4v12h16V10h-3"/></svg>. It may be under <strong>More</strong> (…).</li>
      <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
      <li>Turn on <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.</li>
    </ol> : platform === 'android' ? <ol>
      <li>In {needsBrowser ? 'Chrome' : 'your browser'}, open the <strong>menu</strong> (⋮).</li>
      <li>Choose <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li>
      <li>Confirm with <strong>Install</strong> or <strong>Add</strong>. If only a shortcut is offered, it opens in your browser.</li>
    </ol> : <p>Open your browser menu and choose <strong>Install DraftMatter</strong> if available. In Safari on Mac, choose <strong>File → Add to Dock</strong>.</p>}
  </>
}

export function InstallAppButton({ className }: { className?: string }) {
  const state = useSyncExternalStore(subscribeToInstall, getInstallState)
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const [instructions, setInstructions] = useState(false)
  const [busy, setBusy] = useState(false)
  const close = () => {
    if (dialog.current?.close) dialog.current.close()
    else setInstructions(false)
  }
  useEffect(() => {
    const element = dialog.current
    if (!element || !instructions) return
    if (element.showModal) element.showModal()
    else element.open = true
  }, [instructions])

  if (desktopHost.available || state === 'installed') return null
  async function install() {
    if (busy) return
    if (state === 'manual') {
      setInstructions(true)
      return
    }
    setBusy(true)
    const result = await requestAppInstall()
    setBusy(false)
    setInstructions(result === 'manual')
  }
  return <>
    <button type="button" className={className} disabled={busy} onClick={install} aria-haspopup="dialog">
      <Icon name="download" size={16} />Install DraftMatter
    </button>
    {instructions && createPortal(<dialog className="dm-install" ref={dialog} aria-labelledby={heading}
      onClose={() => setInstructions(false)} onClick={event => {
        event.stopPropagation()
        if (event.target === event.currentTarget) close()
      }} onKeyDown={event => event.stopPropagation()}>
      <div className="dm-install-body">
        <div className="dm-install-heading">
          <img width={38} height={38} src="/apple-touch-icon.png" alt="" />
          <h2 id={heading}>Install DraftMatter</h2>
          <button type="button" aria-label="Close install instructions" onClick={close}><Icon name="x" /></button>
        </div>
        <InstallSteps />
        <small>You may need to sign in again when you open the app. Use the same account to find your online papers.</small>
        {state === 'native' && <button type="button" disabled={busy} onClick={install}>Install now</button>}
      </div>
    </dialog>, document.body)}
  </>
}
