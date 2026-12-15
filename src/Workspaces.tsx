import { PaperActions } from './PaperActions'
import { useEffect, useRef, useState } from 'react'
import { AccountMenu } from './AccountSettings'
import { DesktopUpdateButton } from './DesktopUpdateNotice'
import { Icon } from './Icon'
import { InviteMemberDialog } from './WorkspaceInvitations'
import { ReviewerInvitations } from './ReviewerInvitations'
import { useCollaborationSession, type CatalogueDraft, type CollaborationProjectLaunch } from './collaboration/sessionContext'
import type { CollaborationServiceClient, WorkspaceSummary } from './collaboration/serviceClient'
import type { WorkspaceProjectAccess, WorkspaceRole } from './collaboration/workspaceService'
import './workspaces.css'

type Props = {
  workspaceId?: string
  onSelect: (workspaceId: string) => void
  onHome: () => void
  onSettings: () => void
  onOpenDraft: (launch: CollaborationProjectLaunch) => void
}

const roles: Record<WorkspaceRole, string> = {
  owner: 'Owner', editor: 'Editor', commenter: 'Commenter', viewer: 'Viewer',
}

type Person = Pick<WorkspaceProjectAccess, 'userId'> & Partial<WorkspaceProjectAccess>
type MemberRole = Exclude<WorkspaceRole, 'owner'>
type RoleChoice = MemberRole | 'inherit'
type Scope = 'workspace' | 'paper'

function RoleSelect({ label, scope, value, workspaceRole, disabled, onChange }: {
  label: string
  scope: Scope
  value: RoleChoice
  workspaceRole: MemberRole
  disabled: boolean
  onChange: (choice: RoleChoice) => void
}) {
  const inherited = value === 'inherit'
  const role = roles[inherited ? workspaceRole : value]
  return <label className="dm-ws-role">
    <span className="dm-ws-mobile-label" aria-hidden="true">{scope === 'workspace' ? 'Workspace' : 'This paper'}</span>
    <span className="dm-ws-role-field">
      <select aria-label={`${scope === 'workspace' ? 'Workspace' : 'Paper'} role for ${label}`}
        value={value} disabled={disabled} onChange={event => onChange(event.target.value as RoleChoice)}>
        {scope === 'paper' && <option value="inherit">Use workspace ({roles[workspaceRole]})</option>}
        <option value="editor">Editor</option>
        <option value="commenter">Commenter</option>
        <option value="viewer">Viewer</option>
      </select>
      <span className="dm-ws-role-value" aria-hidden="true">
        <span>{role}{inherited && <small>Inherited</small>}</span>
        <Icon name="chevronDown" size={14} />
      </span>
    </span>
  </label>
}

// Only load the selected paper. The review endpoint exposes a subset of the
// people who can read it and is never a substitute for an owner's member list.
async function readPeople(client: CollaborationServiceClient, workspace: WorkspaceSummary, userId: string, paper?: CatalogueDraft): Promise<Person[]> {
  if (workspace.role !== 'owner') {
    if (!paper) return []
    const participants = await client.listReviewParticipants(workspace.id, paper.id)
    return participants.map(person => ({ ...person, effectiveRole: person.role }))
  }
  if (paper) {
    const people = await client.listProjectAccess(workspace.id, paper.id)
    if (!people.some(person => person.userId === userId && person.workspaceRole === 'owner')) throw new Error('Membership changed.')
    return people
  }
  const members = await client.listMembers(workspace.id)
  if (!members.some(person => person.userId === userId && person.role === 'owner')) throw new Error('Membership changed.')
  return members.map(person => ({ userId: person.userId, displayName: person.displayName, workspaceRole: person.role }))
}

function PeoplePanel({ workspace, paper, saving, setSaving }: {
  workspace: WorkspaceSummary; paper?: CatalogueDraft; saving: boolean; setSaving: (value: boolean) => void
}) {
  const { client, profile } = useCollaborationSession()
  const [revision, retry] = useState(0)
  const [result, setResult] = useState<Person[] | 'failed'>()
  const owner = workspace.role === 'owner'
  const [inviting, setInviting] = useState(false)
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>()
  const nameCounts = new Map<string, number>()
  if (Array.isArray(result)) for (const person of result) {
    const name = person.displayName?.trim()
    if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  }
  useEffect(() => {
    if (!client || !profile) return
    let current = true
    setResult(undefined)
    void readPeople(client, workspace, profile.userId, paper).then(
      people => { if (current) setResult(people) },
      () => { if (current) setResult('failed') },
    )
    return () => { current = false }
  }, [client, profile?.userId, workspace, paper, revision])

  async function changeRole(person: Person, label: string, scope: Scope, choice: RoleChoice) {
    if (!client || !profile || saving || !owner || person.userId === profile.userId || person.workspaceRole === 'owner') return
    if ((scope === 'workspace' && choice === 'inherit') || (scope === 'paper' && !paper)) return
    const next = choice === 'inherit' ? person.workspaceRole : choice
    const current = scope === 'workspace' ? person.workspaceRole : person.effectiveRole
    if (current !== 'viewer' && next === 'viewer') {
      const warning = scope === 'workspace'
        ? `Make ${label} a viewer in ${workspace.name}? This cancels their open review assignments on papers that inherit the workspace role.`
        : `Make ${label} a viewer on this paper? This cancels their open review assignments for this paper.`
      if (!window.confirm(warning)) return
    }
    setSaving(true)
    setNotice({ message: `Saving ${label}’s role…` })
    try {
      let updated: Person
      if (scope === 'workspace' && choice !== 'inherit') {
        const member = await client.setWorkspaceRole(workspace.id, person.userId, choice)
        if (member.workspaceId !== workspace.id || member.userId !== person.userId || member.role !== choice) throw Error()
        // A paper can have an explicit role that happens to match the old default.
        updated = { ...person, workspaceRole: member.role, effectiveRole: person.projectRole ?? member.role }
      } else {
        if (!paper) return
        const access = choice === 'inherit'
          ? await client.clearProjectRole(workspace.id, paper.id, person.userId)
          : await client.setProjectRole(workspace.id, paper.id, person.userId, choice)
        if (access.userId !== person.userId || (access.projectRole ?? 'inherit') !== choice) throw Error()
        updated = { ...access, displayName: access.displayName ?? person.displayName }
      }
      setResult(people => Array.isArray(people) ? people.map(row => row.userId === person.userId ? updated : row) : people)
      setNotice({ message: scope === 'workspace' ? `Workspace role saved for ${label}.` :
        choice === 'inherit' ? `${label} now uses the workspace role on this paper.` : `Paper role saved for ${label}.` })
    } catch {
      // The write may have succeeded even if its response was lost.
      setNotice({ error: true, message: `Could not confirm ${label}’s role change. Check the current roles before trying again.` })
      retry(value => value + 1)
    } finally {
      setSaving(false)
    }
  }

  return <section className="dm-ws-people" aria-labelledby="dm-ws-people-title">
    <div className="dm-ws-people-heading">
      <div>
        <h3 id="dm-ws-people-title">{owner || !paper ? 'Who has access' : 'Who can review'}</h3>
        {paper && <p>{paper.name}</p>}
      </div>
      {owner && client && Array.isArray(result) && <>
        <button className="dm-ws-invite" aria-haspopup="dialog" disabled={saving} onClick={event => {
          // WebKit does not focus a clicked button before a modal opens.
          event.currentTarget.focus({ preventScroll: true })
          setInviting(true)
        }}>
          <Icon name="plus" size={16}/>Invite member
        </button>
        {inviting && <InviteMemberDialog client={client} workspace={workspace} onClose={() => setInviting(false)} />}
      </>}
    </div>
    {!owner && <p className="dm-ws-limits">
      {paper?.participantCount && paper.participantCount > 0 ? (paper.participantCount === 1 ? 'One member has access. ' : paper.participantCount + ' members have access. ') : null}
      {workspace.reviewOnly ? 'Your review access is limited to the papers you were invited to review.' :
        <>Only workspace owners can see the full member list.{paper ? ' This list leaves out viewers, who can still read the paper.' : ''}</>}
    </p>}
    {!result ? <p role="status">Checking access…</p> : result === 'failed' ? <div role="alert">
      <p>Could not verify {owner ? 'member access' : 'review participants'}. Refresh the workspace if your role has changed.</p>
      <button onClick={() => retry(value => value + 1)}>Retry</button>
    </div> : result.length ? <table className={owner ? 'dm-ws-owner-table' : undefined} aria-labelledby="dm-ws-people-title" aria-busy={saving}>
      <thead><tr>
        <th scope="col">{owner ? 'Member' : 'Participant'}</th>
        {owner && <th scope="col">Workspace</th>}
        {paper && <th scope="col">This paper</th>}
      </tr></thead>
      <tbody>{result.map(person => {
        const me = person.userId === profile?.userId
        const name = person.displayName?.trim() || (me ? profile?.displayName : undefined)
        const duplicate = name && (nameCounts.get(name) ?? 0) > 1
        const label = duplicate ? `${name} (${person.userId})` : name || person.userId
        const editableRole = owner && !me && person.workspaceRole !== 'owner' ? person.workspaceRole : undefined
        return <tr key={person.userId}>
          <th scope="row">{name || person.userId}{me && ' (you)'}{duplicate && <small>{person.userId}</small>}</th>
          {owner && <td>{editableRole
            ? <RoleSelect label={label} scope="workspace" workspaceRole={editableRole} value={editableRole} disabled={saving}
                onChange={role => void changeRole(person, label, 'workspace', role)} />
            : person.workspaceRole && roles[person.workspaceRole]}</td>}
          {paper && <td>{editableRole
            ? <RoleSelect label={label} scope="paper" workspaceRole={editableRole} value={person.projectRole ?? 'inherit'} disabled={saving}
                onChange={role => void changeRole(person, label, 'paper', role)} />
            : person.effectiveRole && roles[person.effectiveRole]}</td>}
        </tr>
      })}</tbody>
    </table> : paper && <p>No review participants were returned.</p>}
    {owner && Array.isArray(result) && <p className="dm-ws-note">Workspace roles apply to all papers unless you set a role for a specific paper.{paper && <> Choose <strong>Use workspace</strong> to restore the default.</>}</p>}
    {notice && <p className="dm-ws-feedback" role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    {owner && client && profile && paper && Array.isArray(result) &&
      <ReviewerInvitations client={client} workspace={workspace} paper={paper} currentUserId={profile.userId}/>}
  </section>
}

function WorkspaceDetails({ workspace, papers, failed, onOpenDraft }: {
  workspace: WorkspaceSummary; papers: CatalogueDraft[]; failed: boolean; onOpenDraft: Props['onOpenDraft']
}) {
  const session = useCollaborationSession()
  const [saving, setSaving] = useState(false)
  const [selected, setSelected] = useState<string>()
  const paper = papers.find(candidate => candidate.id === selected) ?? papers[0]
  const access = useRef<HTMLDivElement>(null)
  const open = (draft: CatalogueDraft) => {
    const launch = session.launchFor(workspace.id, draft.id, { canBootstrap: false })
    if (launch) onOpenDraft(launch)
  }
  return <section className="dm-ws-detail" aria-labelledby="dm-ws-name">
    <div className="dm-ws-heading">
      <h2 id="dm-ws-name">{workspace.name}</h2>
      <span>{workspace.reviewOnly ? 'External reviewer' : roles[workspace.role] + ' in this workspace'}</span>
    </div>
    <div className="dm-ws-columns">
      <section aria-labelledby="dm-ws-papers-title">
        <h3 id="dm-ws-papers-title">Papers{!failed && <span> · {papers.length}</span>}</h3>
        {failed ? <div role="alert"><p>Could not load the papers in this workspace.</p><button onClick={() => void session.refresh()}>Retry</button></div>
          : papers.length === 0 ? <p>No papers in this workspace yet.</p>
          : <>
            <p className="dm-ws-subtitle">{workspace.role === 'owner' ? 'Select a paper to manage access.' : 'Select a title to check access.'}</p>
            <ul className="dm-ws-papers">{papers.map(item => <li key={item.id}>
              <button disabled={saving} aria-pressed={paper?.id === item.id} aria-controls="dm-ws-access" onClick={() => {
                setSelected(item.id)
                if (window.matchMedia?.('(max-width: 760px)').matches) access.current?.focus()
              }}>
                <Icon name="document" size={17} />
                <span>{item.name}<small>{roles[item.role]} on this paper</small></span>
              </button>
              <PaperActions paper={item}/>
              <button aria-label={'Open ' + item.name} onClick={() => open(item)}>Open <Icon name="arrowRight" size={14}/></button>
            </li>)}</ul>
          </>}
      </section>
      <div id="dm-ws-access" ref={access} tabIndex={-1}>
        <PeoplePanel key={paper?.id ?? ''} workspace={workspace} paper={paper} saving={saving} setSaving={setSaving} />
      </div>
    </div>
  </section>
}

export function Workspaces({ workspaceId, onSelect, onOpenDraft, onHome, onSettings }: Props) {
  const session = useCollaborationSession()
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { title.current?.focus() }, [])
  const { workspaces, drafts, profile, workspaceFailures } = session
  const current = workspaceId ? workspaces.find(workspace => workspace.id === workspaceId) : workspaces[0]
  const failed = new Set(workspaceFailures.map(failure => failure.workspaceId))
  const counts = new Map<string, number>()
  const names = new Map<string, number>()
  for (const draft of drafts) counts.set(draft.workspaceId, (counts.get(draft.workspaceId) ?? 0) + 1)
  for (const workspace of workspaces) names.set(workspace.name, (names.get(workspace.name) ?? 0) + 1)
  if (!profile || !session.client) return null
  return <main className="home-catalogue home-app-home dm-workspaces">
    <header className="home-catalogue-bar">
      <a className="home-brand" href="/" aria-label="DraftMatter home" onClick={event => { event.preventDefault(); onHome() }}><img src={import.meta.env.BASE_URL + 'draftmatter-pencil-mark.svg'} alt=""/><span>DraftMatter</span></a>
      <button className="home-link-button" onClick={onHome}>← Drafts</button>
      <AccountMenu onSettings={onSettings} />
      <DesktopUpdateButton />
    </header>
    <div className="home-catalogue-content">
      <div className="home-catalogue-heading">
        <h1 tabIndex={-1} ref={title}>Workspaces</h1>
        <button className="dm-ws-refresh" onClick={() => void session.refresh()} disabled={session.state === 'loading'}><Icon name="update" size={16}/>Refresh</button>
        <p>{current?.reviewOnly ? 'You can read and comment on the papers shared with you for review.' :
          'Current and future members can read every paper and shared file in a workspace, including papers added later.'}</p>
      </div>
      {session.state === 'loading' ? <p role="status">Loading workspaces…</p> : workspaces.length === 0
        ? <section className="home-empty"><h2>No workspaces yet</h2><p>Create a draft in a new private workspace or accept an invitation to join a team.</p><button onClick={onHome}>Return to Drafts</button></section>
        : <div className="dm-ws-layout">
          <nav aria-label="Your workspaces" className="dm-ws-list">
            <label>Workspace
              <select value={current?.id ?? ''} onChange={event => onSelect(event.target.value)}>
                {!current && <option value="" disabled>Choose a workspace</option>}
                {workspaces.map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.name}{names.get(workspace.name)! > 1 && ' · ' + workspace.id}</option>)}
              </select>
            </label>
            <h2>Your workspaces · {workspaces.length}</h2>
            {workspaces.map(workspace => {
              const count = counts.get(workspace.id) ?? 0
              const duplicate = names.get(workspace.name)! > 1
              return <button key={workspace.id} aria-current={current?.id === workspace.id ? 'page' : undefined} onClick={() => onSelect(workspace.id)}>
                <span>{workspace.name}{duplicate && <small>{workspace.id}</small>}
                  <small>{workspace.reviewOnly ? 'External reviewer' : roles[workspace.role]} · {failed.has(workspace.id) ? 'Papers unavailable' : count + (count === 1 ? ' paper' : ' papers')}</small>
                </span><Icon name="arrowRight" size={15}/>
              </button>
            })}
          </nav>
          {current ? <WorkspaceDetails key={JSON.stringify([session.serviceUrl, profile.userId, current.id, current.role])} workspace={current}
            papers={drafts.filter(draft => draft.workspaceId === current.id)} failed={failed.has(current.id)} onOpenDraft={onOpenDraft}/>
            : <p role="alert">This workspace is unavailable to your account. Choose another workspace.</p>}
        </div>}
      <details className="dm-ws-roles"><summary>What can each role do?</summary>
        <p>Viewers can read. Commenters can also comment. Editors can edit the text and decide on suggestions. Owners can also manage members and change workspace and paper roles.</p>
        <p>A paper role can change who may edit or comment. External reviewers can comment only on the papers they were invited to review and see only the additional files chosen for them.</p>
      </details>
    </div>
  </main>
}
