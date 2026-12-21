import { PaperActions } from './PaperActions'
import { DesktopUpdateButton } from './DesktopUpdateNotice'
import { AccountMenu } from './AccountSettings'
import { InstallAppButton } from './InstallAppButton'
import { mobilePlatform } from './webAppInstall'
import { discardInterruptedEdit, interruptedEditsFor } from './collaboration/interruptedEdits'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AssistantConnectionsDialog } from './AssistantConnectionsDialog'
import { desktopHost } from './desktopHost'
import { Icon } from './Icon'
import {
  useCollaborationSession,
  type CatalogueDraft,
  type CollaborationProjectLaunch,
} from './collaboration/sessionContext'
import type { WorkspaceRole } from './collaboration/workspaceService'
import type { LocalProjectRecent } from './localProjectCatalogue'
import { HomeLearningGuide } from './HomeLearningGuide'
import { LegalLinks } from './LegalDocuments'
import { legalConfiguration, type LegalDocumentId } from './legalConfig'

interface HomeProps {
  onSettings?: (section?: 'profile' | 'security') => void
  onWorkspaces?: (workspaceId?: string) => void
  preferredWorkspaceId?: string
  onOpenDraft: (launch: CollaborationProjectLaunch) => void
  onNewDraft: () => void
  onNewLocalDraft: () => void
  onClonePaper?: () => void
  onOpenLocalPaper: () => void
  onOpenLocalProject: () => void
  onOpenLocalRecent: (project: LocalProjectRecent) => void
  onForgetLocalRecent: (project: LocalProjectRecent) => void
  onStartLocalCollaboration: (project: LocalProjectRecent) => void
  localProjects: LocalProjectRecent[]
  localProblem?: string
  onOpenExample: () => void
  onOpenBrowserDraft: () => void
  onOpenLearn: () => void
  onOpenAiLearn: () => void
  onOpenLanguages: () => void
  onOpenTutorial: () => void
  onRegister?: () => void
  onOpenLegal?: (documentId: LegalDocumentId) => void
}

function roleLabel(role: WorkspaceRole) {
  return role[0].toUpperCase() + role.slice(1)
}

function createdLabel(createdAt: string) {
  const created = new Date(createdAt)
  if (Number.isNaN(created.getTime())) return 'Created date unavailable'
  return `Created ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(created)}`
}

function activityLabel(draft: CatalogueDraft) {
  const value = draft.lastActivityAt ?? draft.createdAt
  const activity = new Date(value)
  if (Number.isNaN(activity.getTime())) return createdLabel(draft.createdAt)
  return `Active ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(activity)}`
}

function DraftRow({
  draft,
  onOpen,
}: {
  draft: CatalogueDraft
  onOpen: () => void
}) {
  return (
    <div className="paper-list-row"><button className="home-draft-row" onClick={onOpen}>
      <span className="home-draft-icon"><Icon name="document" size={18} /></span>
      <span className="home-draft-copy">
        <strong>{draft.name}</strong>
        <small>{draft.reviewOnly && 'External review · '}{draft.workspaceName} · {activityLabel(draft)}</small>
        {(draft.reviewRequested || draft.participantCount !== undefined) && <em>{draft.reviewRequested ? 'Review requested' : ''}{draft.reviewRequested && draft.participantCount !== undefined ? ' · ' : ''}{draft.participantCount !== undefined ? `${draft.participantCount} ${draft.participantCount === 1 ? 'person' : 'people'}` : ''}</em>}
      </span>
      <span className={`home-role home-role-${draft.role}`}>{roleLabel(draft.role)}</span>
      <Icon name="arrowRight" size={16} />
    </button><PaperActions paper={draft}/></div>
  )
}

function AdvancedConnectionSetup() {
  const session = useCollaborationSession()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [serviceUrl, setServiceUrl] = useState(session.serviceUrl || 'https://')
  const [accessToken, setAccessToken] = useState('')

  return (
    <section id="home-account-setup" className="home-advanced home-app-account">
      <button className="home-disclosure" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((open) => !open)}>
        Collaboration account setup
        <Icon name="chevronDown" size={15} />
      </button>
      {advancedOpen && (
        <form onSubmit={(event) => {
          event.preventDefault()
          session.configureDevelopmentService(serviceUrl)
          if (accessToken.trim()) void session.useAccessToken(serviceUrl, accessToken.trim())
        }}>
          <p>Connect to a DraftMatter collaboration service. Access tokens are held in memory only.</p>
          <label><span>Collaboration service</span><input value={serviceUrl} onChange={(event) => setServiceUrl(event.target.value)} inputMode="url" autoCapitalize="none" spellCheck={false} /></label>
          <label><span>Short-lived access token</span><input type="password" value={accessToken} onChange={(event) => setAccessToken(event.target.value)} autoComplete="one-time-code" /></label>
          <button type="submit">Use this service</button>
        </form>
      )}
    </section>
  )
}

function AlphaAccountNotice({ onOpenLegal }: Pick<HomeProps, 'onOpenLegal'>) {
  return (
    <div className="alpha-account-notice">
      <p>Before using the hosted alpha, read the terms of use and privacy policy.</p>
      <p>Pre-production: data loss is possible. Keep independent backups of your work outside DraftMatter.</p>
      <LegalLinks onNavigate={onOpenLegal} target={onOpenLegal ? undefined : '_blank'} />
    </div>
  )
}

function AlphaLegalFooter({ onOpenLegal }: Pick<HomeProps, 'onOpenLegal'>) {
  return <footer className="legal-footer"><p>Closed alpha · DraftMatter</p><LegalLinks onNavigate={onOpenLegal} /></footer>
}

function HomeFeedback({ localProblem }: { localProblem?: string }) {
  const { error, state, signIn, recoverSignIn } = useCollaborationSession()
  const needsSignIn = state === 'sign-in-required'
  const feedback = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const page = feedback.current?.closest('main')
    if (page) page.scrollTop = 0
  }, [error, localProblem, needsSignIn])

  if (!recoverSignIn && !needsSignIn && !error && !localProblem) return null
  return (
    <div ref={feedback} className="home-feedback">
      {needsSignIn && <div className="home-sign-in-notice">
        <p role="status">This tab needs a new sign-in. If you just verified your email, use the account you registered.</p>
        <button className="home-primary" onClick={() => void signIn()}>Sign in to continue</button>
      </div>}
      {error && <p className="home-account-error" role="alert">{error}</p>}
      {recoverSignIn && <div className="home-sign-in-notice">
        <p>Unsaved edits are held only in this page. Use the separate sign-in window with the original account to recover them. Regular sign-in, reloading or closing this page will discard them.</p>
        <button className="home-primary" onClick={() => void recoverSignIn()}>Sign in to recover edits</button>
      </div>}
      {localProblem && <p className="home-account-error" role="alert">{localProblem}</p>}
    </div>
  )
}

function InterruptedEdits() {
  const { state, profile, serviceUrl, drafts } = useCollaborationSession()
  const [revision, setRevision] = useState(0)
  const edits = useMemo(() => state === 'ready' && profile
    ? interruptedEditsFor(drafts.map(({ workspaceId, id }) => ({ serviceUrl, profile, workspaceId, projectId: id })))
    : [], [state, serviceUrl, profile, drafts, revision])
  if (!edits.length) return null
  return <section className="settings-fields home-interrupted-edits" aria-label="Recover unsaved edits">
    <h2>Recover unsaved edits</h2>
    <p>Copy the text you want to keep before closing or reloading this page. No files have been overwritten.</p>
    {edits.map(edit => <details key={edit.key}>
      <summary>{edit.path}</summary>
      <textarea readOnly aria-label={'Recovered text of ' + edit.path} value={edit.content} rows={8} onFocus={event => event.currentTarget.select()} />
      <button onClick={() => {
        if (!window.confirm('Discard this recovery copy? Your project files will stay unchanged.')) return
        discardInterruptedEdit(edit.key)
        setRevision(value => value + 1)
      }}>Discard recovery copy</button>
    </details>)}
  </section>
}

function InstallAction() {
  if (desktopHost.available) return null
  if (mobilePlatform()) return <InstallAppButton />
  return <a href="https://www.draftmatter.eu/#download" target="_blank" rel="noopener noreferrer"><Icon name="download" size={16} />Download desktop app</a>
}

function PendingAlphaHome({ onOpenLegal, onSettings }: Pick<HomeProps, 'onOpenLegal' | 'onSettings'>) {
  const session = useCollaborationSession()
  return (
    <main className="home-catalogue home-app-home">
      <header className="home-catalogue-bar">
        <a className="home-brand" href="/" aria-label="DraftMatter home"><img src={`${import.meta.env.BASE_URL}draftmatter-pencil-mark.svg`} alt="" /><span>DraftMatter</span></a>
        <AccountMenu onSettings={onSettings} />
            <DesktopUpdateButton />
      </header>
      <div className="home-catalogue-content">
        <HomeFeedback />
        <section className="home-catalogue-heading home-app-heading">
          <div><span className="home-kicker">Closed alpha</span><h1>Awaiting an invitation</h1><p role="status">Your account is on the alpha waiting list.{session.registrationEnabled ? ' We’ll email you when access is granted.' : ''}</p>{!session.registrationEnabled && <p>For updates, contact <a href={`mailto:${legalConfiguration.contactEmail}`}>{legalConfiguration.contactEmail}</a>.</p>}</div>
          <div className="home-app-heading-actions"><InstallAction /></div>
        </section>
        {session.accountClient && <p>Planning to publish a preprint? <a href="/settings/security" onClick={event => { if (!onSettings || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onSettings('security') }}>Connect Zenodo in settings</a> when you’re ready.</p>}
        <section className="home-browser-actions" aria-label="Try DraftMatter"><a href="/demo"><span><Icon name="spark" size={19} /></span><strong>Try the example while you wait</strong><small>No account needed. Your example is private and resets when you reload.</small><Icon name="arrowRight" size={16} /></a></section>
        <AlphaAccountNotice onOpenLegal={onOpenLegal} />
      </div>
      <AlphaLegalFooter onOpenLegal={onOpenLegal} />
    </main>
  )
}

function AppHome({
  onOpenLocalPaper,
  onOpenLocalProject,
  onOpenLocalRecent,
  onForgetLocalRecent,
  onStartLocalCollaboration,
  onNewLocalDraft,
  onClonePaper,
  localProjects,
  localProblem,
  onOpenBrowserDraft,
  onOpenLearn,
  onOpenLanguages,
  onOpenTutorial,
  onConnectAssistants,
  onOpenAiLearn,
  onRegister,
  onOpenLegal,
  onSettings,
}: Pick<HomeProps, 'onOpenLocalPaper' | 'onOpenLocalProject' | 'onOpenLocalRecent' | 'onForgetLocalRecent' | 'onStartLocalCollaboration' | 'onNewLocalDraft' | 'onClonePaper' | 'localProjects' | 'localProblem' | 'onOpenExample' | 'onOpenBrowserDraft' | 'onOpenLearn' | 'onOpenAiLearn' | 'onOpenLanguages' | 'onOpenTutorial' | 'onRegister' | 'onOpenLegal' | 'onSettings'> & { onConnectAssistants: () => void }) {
  const session = useCollaborationSession()
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const hostedBrowser = !desktopHost.available && Boolean(session.serviceUrl)
  const pendingAccount = session.state === 'pending-approval'
  const visibleProjects = useMemo(() => localProjects.filter((project) => (
    !normalizedQuery || `${project.name} ${project.root}`.toLocaleLowerCase().includes(normalizedQuery)
  )), [localProjects, normalizedQuery])
  const scrollToSetup = () => {
    const setup = document.getElementById('home-setup')
    if (!setup) return
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    setup.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
  }

  return (
    <main className="home-catalogue home-app-home">
      <header className="home-catalogue-bar">
        <a className="home-brand" href="/" aria-label="DraftMatter home">
          <img src={`${import.meta.env.BASE_URL}draftmatter-pencil-mark.svg`} alt="" />
          <span>DraftMatter</span>
        </a>
        {desktopHost.available && (
          <label className="home-search">
            <Icon name="search" size={16} />
            <span className="sr-only">Search recent projects</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search papers on this computer" />
          </label>
        )}
        {!hostedBrowser && <nav className="home-app-nav" aria-label="DraftMatter help">
          <button className="home-link-button" onClick={() => onSettings?.('profile')}><Icon name="users" size={15} />Author profile</button>
          {session.serviceUrl && !pendingAccount && <button className="home-link-button" onClick={() => void session.signIn()} disabled={session.state === 'signing-in'} title="Sign in to retrieve your saved author profile">Sign in</button>}
          {desktopHost.available && <button className="home-link-button" onClick={onConnectAssistants}><Icon name="spark" size={15} />AI connections</button>}
          <button className="home-link-button" onClick={scrollToSetup}><Icon name="settings" size={15} />Set up DraftMatter</button>
        </nav>}
        {pendingAccount && <AccountMenu onSettings={() => onSettings?.('profile')} />}
            <DesktopUpdateButton />
      </header>

      <div className="home-catalogue-content">
        <HomeFeedback localProblem={desktopHost.available ? localProblem : undefined} />
        <section className="home-catalogue-heading home-app-heading">
          <div>
            <span className="home-kicker">{desktopHost.available ? 'Your research workspace' : hostedBrowser ? 'Closed alpha' : 'Browser workspace'}</span>
            <h1>{hostedBrowser ? 'Welcome to DraftMatter' : 'Your papers'}</h1>
            <p>{desktopHost.available
              ? 'Open a Markdown or Quarto manuscript, or start a new paper on this computer.'
              : hostedBrowser
                ? 'Write scientific papers with citations, reproducible results, and collaborative review. Try an editable example without an account.'
                : 'Start a portable browser draft or try an editable example without an account.'}</p>
          </div>
          <div className="home-app-heading-actions">
            {hostedBrowser && <>
              <a className="home-primary" href="/demo"><Icon name="spark" size={16} />Try it</a>
              {session.state !== 'sign-in-required' && <button onClick={() => void session.signIn()} disabled={session.state === 'signing-in'}><Icon name="users" size={16} />{session.state === 'signing-in' ? 'Signing in…' : 'Sign in'}</button>}
            </>}
            {desktopHost.available
              ? <button className="home-primary" onClick={onOpenLocalPaper}><Icon name="document" size={16} />Open existing paper</button>
              : !hostedBrowser && <button className="home-primary" onClick={onOpenBrowserDraft}><Icon name="plus" size={16} />New browser draft</button>}
            {!desktopHost.available && !hostedBrowser && <a href="/demo"><Icon name="spark" size={16} />Try it</a>}
            <InstallAction />
            {desktopHost.available && <button onClick={onOpenLocalProject}><Icon name="folder" size={16} />Open project folder</button>}
            {desktopHost.available && <div className="home-paper-create-actions">
              <button onClick={onNewLocalDraft}><Icon name="plus" size={16} />New paper</button>
              {onClonePaper && <button onClick={onClonePaper}><Icon name="branch" size={16} />Clone a paper</button>}
            </div>}
          </div>
        </section>

        {hostedBrowser && <section className="home-alpha-access" aria-label="Alpha access">
          <p><strong>New to DraftMatter?</strong> {onRegister
            ? 'Choose Sign in, then create an account to join the waiting list. This is a closed alpha: we’ll email you when you’re invited to use the service.'
            : 'This is a closed alpha. Registration is being prepared. Please check back soon.'}</p>
          <p>Have a project invitation? Open the link your colleague sent, then sign in with the invited email address.</p>
          <AlphaAccountNotice onOpenLegal={onOpenLegal} />
        </section>}

        {desktopHost.available ? (
          <>
            {normalizedQuery && (
              <div className="home-app-filter-status" role="status">
                <span>{visibleProjects.length} matching paper{visibleProjects.length === 1 ? '' : 's'}</span>
                <button onClick={() => setQuery('')}>Clear search</button>
              </div>
            )}
            <LocalProjectsSection
              projects={visibleProjects}
              onOpen={onOpenLocalRecent}
              onForget={onForgetLocalRecent}
              onStartCollaboration={onStartLocalCollaboration}
              onOpenPaper={onOpenLocalPaper} onOpenFolder={onOpenLocalProject}
              onCreate={onNewLocalDraft}
              kicker="On this computer"
              title={normalizedQuery ? 'Search results' : 'Recent papers'}
              showActions={false}
              canStartCollaboration={!pendingAccount}
            />
          </>
        ) : !hostedBrowser && (
          <section className="home-browser-actions" aria-label="Browser paper actions">
            <button onClick={onOpenTutorial}><span><Icon name="book" size={19} /></span><strong>Take the guided tour</strong><small>Learn writing, citations, results, and review inside one paper.</small><Icon name="arrowRight" size={16} /></button>
          </section>
        )}

        {!desktopHost.available && !hostedBrowser && <p className="home-browser-storage-note">Browser drafts stay in this browser until you share them. Export a copy to keep an independent backup. Opening folders and cloning Git repositories require the desktop app.</p>}

        {!hostedBrowser && <section id="home-setup" className="home-app-setup" aria-labelledby="home-setup-title">
          <div className="home-section-title"><h2 id="home-setup-title">Set up DraftMatter</h2></div>
          <div className="home-app-setup-grid">
            <article>
              <span><Icon name="book" size={19} /></span>
              <div><h3>Learn the workflow</h3><p>Use the short guide, tour the complete example, or review supported programming languages.</p></div>
              <div className="home-app-setup-actions"><button onClick={onOpenLearn}>How to use DraftMatter</button><button onClick={onOpenTutorial}>Start guided tour</button><button onClick={onOpenLanguages}>Languages</button></div>
            </article>
            <article>
              <span><Icon name="spark" size={19} /></span>
              <div><h3>AI connections</h3><p>DraftMatter works without AI. On desktop, connect assistants once, then enable them separately for each project.</p></div>
              <div className="home-app-setup-actions">{desktopHost.available && <button onClick={onConnectAssistants}>Manage AI connections</button>}<button onClick={onOpenAiLearn}>How AI access works</button></div>
            </article>
            <article>
              <span><Icon name="users" size={19} /></span>
              <div><h3>Account &amp; collaboration</h3><p>{pendingAccount ? 'Your account is awaiting an invitation for shared papers. Local writing and your author profile remain available.' : session.serviceUrl ? 'Sign in to retrieve your saved author profile and access shared papers. You can keep writing locally without an account.' : 'You are working locally. Add an account when you want to sync your author profile or work on shared papers.'}</p></div>
              <AlphaAccountNotice onOpenLegal={onOpenLegal} />
              <div className="home-app-setup-actions">{session.serviceUrl && desktopHost.available && !pendingAccount && <button onClick={() => void session.signIn()} disabled={session.state === 'signing-in'}>Sign in</button>}{(!session.serviceUrl || import.meta.env.DEV) && <button onClick={() => document.getElementById('home-account-setup')?.querySelector<HTMLButtonElement>('.home-disclosure')?.click()}>Configure collaboration</button>}</div>
            </article>
          </div>
        </section>}

        {!hostedBrowser && (!session.serviceUrl || import.meta.env.DEV) && <AdvancedConnectionSetup />}
      </div>
      <AlphaLegalFooter onOpenLegal={onOpenLegal} />
    </main>
  )
}

function Catalogue({
  onSettings,
  onWorkspaces,
  preferredWorkspaceId,
  onOpenDraft,
  onNewDraft,
  onNewLocalDraft,
  onClonePaper,
  onOpenLocalPaper,
  onOpenLocalProject,
  onOpenLocalRecent,
  onForgetLocalRecent,
  onStartLocalCollaboration,
  localProjects,
  localProblem,
  onOpenLearn,
  onOpenLanguages,
  onOpenTutorial,
  onConnectAssistants,
  onOpenLegal,
}: Pick<HomeProps, 'onSettings' | 'onWorkspaces' | 'preferredWorkspaceId' | 'onOpenDraft' | 'onNewDraft' | 'onNewLocalDraft' | 'onClonePaper' | 'onOpenLocalPaper' | 'onOpenLocalProject' | 'onOpenLocalRecent' | 'onForgetLocalRecent' | 'onStartLocalCollaboration' | 'localProjects' | 'localProblem' | 'onOpenLearn' | 'onOpenLanguages' | 'onOpenTutorial' | 'onOpenLegal'> & { onConnectAssistants: () => void }) {
  const session = useCollaborationSession()
  const [query, setQuery] = useState('')
  const [workspaceId, setWorkspaceId] = useState(() => (
    preferredWorkspaceId && session.workspaces.some((workspace) => workspace.id === preferredWorkspaceId)
      ? preferredWorkspaceId
      : 'all'
  ))
  const [roleFilter, setRoleFilter] = useState<WorkspaceRole | 'all'>('all')
  const [sort, setSort] = useState<'activity' | 'title' | 'created'>('activity')
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const filtersActive = Boolean(normalizedQuery || workspaceId !== 'all' || roleFilter !== 'all')
  const visibleDrafts = useMemo(() => session.drafts.filter((draft) => (
    (workspaceId === 'all' || draft.workspaceId === workspaceId)
    && (roleFilter === 'all' || draft.role === roleFilter)
    && (!normalizedQuery || `${draft.name} ${draft.workspaceName}`.toLocaleLowerCase().includes(normalizedQuery))
  )).sort((left, right) => {
    if (sort === 'title') return left.name.localeCompare(right.name)
    const leftDate = new Date(sort === 'created' ? left.createdAt : left.lastActivityAt ?? left.createdAt).getTime()
    const rightDate = new Date(sort === 'created' ? right.createdAt : right.lastActivityAt ?? right.createdAt).getTime()
    return rightDate - leftDate || left.name.localeCompare(right.name)
  }), [normalizedQuery, roleFilter, session.drafts, sort, workspaceId])
  const continueWriting = visibleDrafts.slice(0, 3)
  const owned = visibleDrafts.filter((draft) => draft.role === 'owner')
  const shared = visibleDrafts.filter((draft) => draft.role !== 'owner')
  const accountName = session.profile?.displayName ?? session.profile?.email ?? session.profile?.userId ?? 'Account'
  const browseWorkspaces = onWorkspaces ? () => onWorkspaces(workspaceId === 'all' ? undefined : workspaceId) : undefined
  const openDraft = (draft: CatalogueDraft) => {
    const launch = session.launchFor(draft.workspaceId, draft.id, { canBootstrap: false })
    if (launch) onOpenDraft(launch)
  }

  return (
    <main className="home-catalogue home-app-home">
      <header className="home-catalogue-bar">
        <a className="home-brand" href="/" aria-label="DraftMatter home">
          <img src={`${import.meta.env.BASE_URL}draftmatter-pencil-mark.svg`} alt="" />
          <span>DraftMatter</span>
        </a>
        <label className="home-search">
          <Icon name="search" size={16} />
          <span className="sr-only">Search drafts</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search drafts" />
        </label>
        <button className="home-link-button" onClick={onOpenLanguages}>Languages</button>
        {desktopHost.available && <button className="home-link-button" onClick={onConnectAssistants}>Connect AI</button>}
        <button className="home-link-button" onClick={onOpenLearn}>Help</button>
        <AccountMenu onSettings={onSettings} onWorkspaces={browseWorkspaces} />
            <DesktopUpdateButton />
      </header>

      <div className="home-catalogue-content">
        <HomeFeedback localProblem={desktopHost.available ? localProblem : undefined} />
        <InterruptedEdits />
        {session.workspaceFailures.length > 0 && (
          <section className="home-partial-failure" role="status" aria-label="Some workspaces could not be loaded">
            <Icon name="info" size={17} />
            <span><strong>Some workspaces could not be loaded.</strong><small>{session.workspaceFailures.map((failure) => failure.workspaceName).join(', ')}</small></span>
            <button onClick={() => void session.refresh()}>Retry</button>
          </section>
        )}

        <section className="home-catalogue-heading">
          <div><span className="home-kicker">Your research workspace</span><h1>Drafts</h1><p>Every manuscript you can access, across all of your workspaces.</p><p className="home-signed-in-note" aria-label="Signed-in account">Signed in as <strong>{session.profile?.email ?? accountName}</strong>.</p></div>
          <div className="home-app-heading-actions">
            {!desktopHost.available && <a href="/demo" target="_blank" rel="noopener"><Icon name="spark" size={16} />Try the demo</a>}
            <PaperActions />
            <button className="home-primary" onClick={onNewDraft}><Icon name="plus" size={16} />New draft</button>
            <InstallAction />
          </div>
        </section>

        <div className="home-catalogue-tools">
          {browseWorkspaces && <button className="dm-browse-workspaces" onClick={browseWorkspaces}><Icon name="users" size={16}/>Browse workspaces</button>}
          <label><span>Workspace</span><select value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)}><option value="all">All workspaces</option>{session.workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label>
          <label><span>Role</span><select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value as WorkspaceRole | 'all')}><option value="all">All roles</option><option value="owner">Owner</option><option value="editor">Editor</option><option value="commenter">Commenter</option><option value="viewer">Viewer</option></select></label>
          <label><span>Sort</span><select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="activity">Recent activity</option><option value="created">Created</option><option value="title">Title</option></select></label>
          <span>{visibleDrafts.length} draft{visibleDrafts.length === 1 ? '' : 's'}</span>
        </div>

        {session.state === 'loading' ? (
          <div className="home-loading" role="status">Loading your drafts…</div>
        ) : visibleDrafts.length === 0 ? (
          <section className="home-empty">
            <span><Icon name="document" size={24} /></span>
            <h2>{filtersActive ? 'No matching drafts' : 'No drafts here yet'}</h2>
            <p>{filtersActive ? 'Try a different title, workspace, or role filter.' : 'Create a manuscript, then use Collaborate in the editor to invite a colleague by email. Already invited to a project? Open its invitation link while signed in with the invited address.'}</p>
            {filtersActive
              ? <button onClick={() => { setQuery(''); setWorkspaceId('all'); setRoleFilter('all') }}>Clear filters</button>
              : <button className="home-primary" onClick={onNewDraft}>Create your first draft</button>}
          </section>
        ) : (
          <div className="home-draft-sections">
            {continueWriting.length > 0 && <section aria-labelledby="continue-drafts-title"><div className="home-section-title"><h2 id="continue-drafts-title">Continue writing</h2><span>{continueWriting.length}</span></div><div className="home-draft-list">{continueWriting.map((draft) => <DraftRow key={`continue:${draft.workspaceId}:${draft.id}`} draft={draft} onOpen={() => openDraft(draft)} />)}</div></section>}
            {shared.length > 0 && <section aria-labelledby="shared-drafts-title"><div className="home-section-title"><h2 id="shared-drafts-title">Shared with me</h2><span>{shared.length}</span></div><div className="home-draft-list">{shared.map((draft) => <DraftRow key={`${draft.workspaceId}:${draft.id}`} draft={draft} onOpen={() => openDraft(draft)} />)}</div></section>}
            {owned.length > 0 && <section aria-labelledby="owned-drafts-title"><div className="home-section-title"><h2 id="owned-drafts-title">My drafts</h2><span>{owned.length}</span></div><div className="home-draft-list">{owned.map((draft) => <DraftRow key={`${draft.workspaceId}:${draft.id}`} draft={draft} onOpen={() => openDraft(draft)} />)}</div></section>}
          </div>
        )}

        {desktopHost.available && <LocalProjectsSection projects={localProjects} onOpen={onOpenLocalRecent} onForget={onForgetLocalRecent} onStartCollaboration={onStartLocalCollaboration} onOpenPaper={onOpenLocalPaper} onOpenFolder={onOpenLocalProject} onCreate={onNewLocalDraft} onClone={onClonePaper} />}
        <HomeLearningGuide onStartTour={onOpenTutorial} />
      </div>
      <AlphaLegalFooter onOpenLegal={onOpenLegal} />
    </main>
  )
}

function openedLabel(lastOpenedAt: string) {
  const opened = new Date(lastOpenedAt)
  if (Number.isNaN(opened.getTime())) return 'Last opened date unavailable'
  return `Last opened ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(opened)}`
}

function LocalProjectsSection({
  projects,
  onOpen,
  onForget,
  onStartCollaboration,
  onOpenPaper,
  onOpenFolder,
  onCreate,
  onClone,
  kicker = 'Desktop',
  title = 'On this computer',
  showActions = true,
  canStartCollaboration = true,
}: {
  projects: LocalProjectRecent[]
  onOpen: (project: LocalProjectRecent) => void
  onForget: (project: LocalProjectRecent) => void
  onStartCollaboration: (project: LocalProjectRecent) => void
  onOpenPaper: () => void
  onOpenFolder: () => void
  onCreate: () => void
  onClone?: () => void
  kicker?: string
  title?: string
  showActions?: boolean
  canStartCollaboration?: boolean
}) {
  return (
    <section className="home-local-projects" aria-labelledby="local-projects-title">
      <div className="home-local-heading">
        <div><span className="home-kicker">{kicker}</span><h2 id="local-projects-title">{title}</h2></div>
        {showActions && <div><button onClick={onOpenPaper}><Icon name="document" size={15} />Open existing paper</button><button onClick={onOpenFolder}><Icon name="folder" size={15} />Open project folder</button><button onClick={onCreate}><Icon name="plus" size={15} />New local draft</button>{onClone && <button onClick={onClone}><Icon name="branch" size={15} />Clone a paper</button>}</div>}
      </div>
      {projects.length ? (
        <div className="home-local-list">
          {projects.map((project) => (
            <div key={project.root} className="home-local-row">
              <button className="home-local-open" onClick={() => onOpen(project)} title={project.root}>
                <span className="home-draft-icon"><Icon name="folder" size={18} /></span>
                <span className="home-draft-copy"><strong>{project.name}</strong><small>On this computer · {openedLabel(project.lastOpenedAt)}</small></span>
                <span className="home-local-state">{project.collaboration ? 'Collaborative · linked' : 'Local only'}</span>
                <Icon name="arrowRight" size={16} />
              </button>
              {!project.collaboration && canStartCollaboration && <button className="home-local-collaborate" onClick={() => onStartCollaboration(project)}><Icon name="users" size={14} />Sync online</button>}
              <button className="home-local-forget" onClick={() => onForget(project)} aria-label={`Forget ${project.name} from recent projects`} title="Forget recent project"><Icon name="close" size={14} /></button>
            </div>
          ))}
        </div>
      ) : (
        <div className="home-local-empty"><Icon name="folder" size={20} /><span><strong>No local projects yet</strong><small>Open an existing DraftMatter folder or create a new project on this computer.</small></span></div>
      )}
    </section>
  )
}

function HomeSketchDefinitions() {
  return (
    <svg className="home-sketch-defs" aria-hidden="true">
      <defs>
        <filter id="home-pencil-wobble" x="-8%" y="-8%" width="116%" height="116%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".012 .18" numOctaves="1" seed="17" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale=".55" xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <filter id="home-pencil-wobble-deep" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".009 .11" numOctaves="2" seed="29" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.15" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
  )
}

export function Home(props: HomeProps) {
  const session = useCollaborationSession()
  const [assistantConnectionsOpen, setAssistantConnectionsOpen] = useState(false)
  return (
    <>
      <HomeSketchDefinitions />
      {(session.state === 'signing-in' || session.state === 'loading') && !session.profile
        ? <main className="home-route-status" role="status">Checking your account…</main>
        : session.state === 'pending-approval' && !desktopHost.available
        ? <PendingAlphaHome onSettings={props.onSettings} onOpenLegal={props.onOpenLegal} />
        : session.profile
        ? <Catalogue {...props} onConnectAssistants={() => setAssistantConnectionsOpen(true)} />
        : <AppHome {...props} onConnectAssistants={() => setAssistantConnectionsOpen(true)} />}
      <AssistantConnectionsDialog
        open={assistantConnectionsOpen}
        onClose={() => setAssistantConnectionsOpen(false)}
        onOpenLearn={() => {
          setAssistantConnectionsOpen(false)
          props.onOpenAiLearn()
        }}
      />
    </>
  )
}
