import { useEffect, useRef, useState } from 'react'
import { AuthorProfileSettings } from './AuthorDirectory'
import { ZenodoAccountSettings } from './ZenodoConnection'
import { Icon } from './Icon'
import type { SettingsSection } from './applicationRoute'
import { useCollaborationSession } from './collaboration/sessionContext'
import { desktopHost } from './desktopHost'
import { legalConfiguration } from './legalConfig'
import './accountSettings.css'

export function AccountMenu({ onSettings, onSignOut, onWorkspaces }: { onSettings?: () => void; onSignOut?: () => void; onWorkspaces?: () => void }) {
  const session = useCollaborationSession()
  const name = session.accountIdentity?.displayName || session.accountIdentity?.email || 'Account'
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])
  return <div ref={root} className="dm-account-menu" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={event => {
    if (open && event.key === 'Escape') { setOpen(false); trigger.current?.focus() }
  }}>
    <button ref={trigger} className="dm-account-trigger" aria-expanded={open} aria-label={`Account menu for ${name}`} onClick={() => setOpen(!open)}>
      <span className="dm-account-avatar" aria-hidden="true">{name.slice(0,1).toUpperCase()}</span>
      <strong>{name}</strong><Icon name="chevronDown" size={14} />
    </button>
    {open && <div className="dm-account-panel">
      {onWorkspaces && session.profile && <button onClick={() => { setOpen(false); onWorkspaces() }}><Icon name="users" size={16}/>Workspaces</button>}
      <button onClick={() => { setOpen(false); onSettings?.() }}><Icon name="settings" size={16}/>Settings</button>
      <button onClick={() => { setOpen(false); (onSignOut ?? session.signOut)() }}><Icon name="signOut" size={16}/>Sign out</button>
    </div>}
  </div>
}

const sections = {profile: 'Author profile', security: 'Password and connections', data: 'My account data'} as const

export function AccountSettings({section, navigate, onHome, onBackToManuscript, onSignOut, onWorkspaces}: {
  section: SettingsSection
  navigate: (section: SettingsSection) => void
  onHome: () => void
  onBackToManuscript?: () => void
  onSignOut?: () => void
  onWorkspaces?: () => void
}) {
  const session = useCollaborationSession()
  const signedIn = Boolean(session.accountIdentity || session.accountClient || session.profile)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { title.current?.focus() }, [section])
  return <main className="home-catalogue home-app-home">
    <header className="home-catalogue-bar">
      <a className="home-brand" href="/" onClick={event => { event.preventDefault(); onHome() }}><img src={`${import.meta.env.BASE_URL}draftmatter-pencil-mark.svg`} alt="" /><span>DraftMatter</span></a>
      {onBackToManuscript && <button className="home-link-button" onClick={onBackToManuscript}><span aria-hidden="true">←</span>Back to manuscript</button>}
      {signedIn && <AccountMenu onSettings={() => navigate('profile')} onSignOut={onSignOut} onWorkspaces={onWorkspaces} />}
    </header>
    <div className="dm-settings">
      <h1>Settings</h1>
      <div className="dm-settings-layout">
        <nav aria-label="Settings sections">{(Object.keys(sections) as SettingsSection[]).map(key =>
          <a key={key} href={`/settings/${key}`} aria-current={key === section ? 'page' : undefined} onClick={event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            if (key !== section) navigate(key)
          }}>{sections[key]}</a>)}</nav>
        <section className="dm-settings-content">
          <h2 tabIndex={-1} ref={title}>{sections[section]}</h2>
          {section === 'profile' && <>{!signedIn && <AccountSignInNotice purpose="Sign in to retrieve your saved author profile and keep it available on your other devices. You can also use an author profile on this device without an account." />}<AuthorProfileSettings /></>}
          {section === 'data' && (signedIn ? <AccountDataControls /> : <AccountSignInNotice purpose="Sign in to download your hosted account data or close your account. Your local projects stay on this device." />)}
          {section === 'security' && (!signedIn ? <AccountSignInNotice purpose="Sign in to manage your password, connected accounts and signed-in devices. Signing in is optional for local writing." /> : session.accountUrl ? <div className="settings-fields settings-security">
            {session.accountIdentity?.email && <p>Signed in as <strong>{session.accountIdentity.email}</strong></p>}
            {desktopHost.available ? <a href={new URL('account-security/signing-in', session.accountUrl).href} target="_blank" rel="noreferrer">Change password</a>
              : <button onClick={() => void session.changePassword?.()}>Change password</button>}
            <a href={new URL('account-security/device-activity', session.accountUrl).href} target="_blank" rel="noreferrer">Manage signed-in devices</a>
            <a href={session.accountUrl} target="_blank" rel="noreferrer">Edit sign-in name and email</a>
            {session.orcidAccountUrl && <a href={session.orcidAccountUrl} target="_blank" rel="noreferrer">Connect your ORCID iD</a>}
            <p>Your identity provider handles these changes securely.</p>
          </div> : <p>Identity settings are unavailable for this connection.</p>)}
          {section === 'security' && session.accountClient && <ZenodoAccountSettings client={session.accountClient} />}
        </section>
      </div>
    </div>
  </main>
}

function AccountSignInNotice({ purpose }: { purpose: string }) {
  const session = useCollaborationSession()
  return <div className="settings-fields settings-sign-in">
    <p>{purpose}</p>
    {session.serviceUrl
      ? <button onClick={() => void session.signIn()} disabled={session.state === 'signing-in' || session.state === 'loading'}>{session.state === 'signing-in' ? 'Signing in…' : 'Sign in'}</button>
      : <p>A connected account can be configured from the home page whenever you need it.</p>}
    {session.error && <p role="alert">{session.error}</p>}
  </div>
}

function AccountDataControls() {
  const { accountIdentity: profile, accountClient: client } = useCollaborationSession()
  const [notice,setNotice] = useState('')
  const [confirmEmail,setConfirmEmail] = useState('')
  const contact = `mailto:${legalConfiguration.contactEmail}`
  const downloadProfile = async () => {
    if (!client) return
    let data: Blob
    try { data = await client.exportAccount() }
    catch { setNotice('Export failed. Try again or request a full export by email.'); return }
    const url = URL.createObjectURL(data)
    const link = document.createElement('a')
    link.href = url
    link.download = 'draftmatter-account.ndjson'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section className="settings-fields"><h3>Download your data</h3>
    {client && <button type="button" onClick={downloadProfile}>Download my account archive</button>}
    {client && <details><summary>Close my account</summary>
      <p>Transfer shared workspaces first. Confirming schedules permanent deletion of every hosted workspace where you are the only member, including manuscripts and files. Download your work first. DraftMatter will remove the account and end its sessions.</p>
      <label>Confirm your account email<input value={confirmEmail} onChange={event => setConfirmEmail(event.target.value)} /></label>
      <button disabled={!confirmEmail.trim() || Boolean(profile?.email && confirmEmail !== profile.email)} onClick={async () => {
        try { await client.requestAccountClosure(confirmEmail); setConfirmEmail(''); setNotice('Account deletion scheduled.') }
        catch (error) { setNotice(error instanceof Error ? error.message : 'Deletion request failed.') }
      }}>Request deletion</button>
    </details>}
    {notice && <p role="status">{notice}</p>}
    <p>For a full personal data export or account deletion, send a request from your registered address.
      DraftMatter will verify your identity and review any shared papers with you.</p>
    <p><a href={contact + '?subject=Request%20my%20DraftMatter%20personal%20data%20export'}>Request full data export by email</a>
      {' · '}<a href={contact + '?subject=Request%20deletion%20of%20my%20DraftMatter%20account%20and%20personal%20data'}>Request account deletion by email</a></p>
  </section>
}
