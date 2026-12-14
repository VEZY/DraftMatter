import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { useCollaborationSession } from './collaboration/sessionContext'
import './paperOpening.css'

function Brand() {
  return <div className="paper-opening-brand"><img src="/draftmatter-pencil-mark.svg" alt="" />DraftMatter</div>
}

export function PaperSignIn({ onBack }: { onBack: () => void }) {
  const session = useCollaborationSession()
  const waiting = session.state === 'signing-in'
  return <main className="paper-opening paper-sign-in">
    <section aria-labelledby="paper-sign-in-title">
      <Brand />
      <h1 id="paper-sign-in-title">{waiting ? 'Continue in your browser' : 'Sign in to open this paper'}</h1>
      <p>{waiting
        ? 'Once you sign in, your paper will open here automatically.'
        : 'Use the same account you use on the web. DraftMatter will open your paper here and keep your edits in sync.'}</p>
      {session.error && <p role="alert">{session.error}</p>}
      {waiting
        ? <div role="status"><span className="visually-hidden">Waiting for sign-in</span><div className="paper-opening-track" /></div>
        : <button className="paper-sign-in-action" onClick={() => void session.signIn()}>Sign in with browser <Icon name="external" size={16} /></button>}
      <button className="paper-sign-in-back" onClick={onBack}>Back to Home</button>
    </section>
  </main>
}

// Keep the editor inert during the automatic connection, even after the socket
// opens, until the shared manuscript has actually been loaded.
export function PaperLoading({ message = 'Opening your paper…', title, modal = false }: {
  message?: string
  title?: string
  modal?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const current = dialog.current
    current?.showModal?.()
    return () => current?.close?.()
  }, [modal])
  const content = <div className="paper-opening paper-loading" role="status">
    <div>
      <Brand />
      <h2>{title || message}</h2>
      {title && <p>{message}</p>}
      <div className="paper-opening-track" aria-hidden="true" />
    </div>
  </div>
  return modal
    ? <dialog ref={dialog} className="paper-opening-dialog" aria-label={message} onCancel={event => event.preventDefault()}>{content}</dialog>
    : content
}

export function DesktopHandoff({ href }: { href: string }) {
  const [requested, setRequested] = useState(false)
  const handoffLink = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (!requested) return
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !handoffLink.current?.parentElement?.contains(event.target)) setRequested(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setRequested(false)
      handoffLink.current?.focus()
    }
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('focusin', dismiss)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('focusin', dismiss)
      window.removeEventListener('keydown', escape)
    }
  }, [requested])
  return <div className="desktop-handoff">
    <a className="desktop-handoff-link" ref={handoffLink} href={href}
      aria-label="Open in Desktop" title="Open this paper in DraftMatter Desktop"
      onClick={() => setRequested(true)}>
      <Icon name="desktop" size={16} /><span>Open in Desktop</span>
    </a>
    {requested && <div className="desktop-handoff-help" role="status">
      <span>Allow your browser to open DraftMatter. If asked, sign in with the same account.</span>
      <a href="https://www.draftmatter.eu/#download" target="_blank" rel="noopener noreferrer">Download the desktop app <Icon name="external" size={13} /></a>
      <button type="button" className="compact-tool" aria-label="Dismiss desktop instructions" onClick={() => { setRequested(false); handoffLink.current?.focus() }}><Icon name="close" size={15} /></button>
    </div>}
  </div>
}
