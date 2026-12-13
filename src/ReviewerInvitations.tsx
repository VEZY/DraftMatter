import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import { InvitationCopy, InvitationDialog } from './WorkspaceInvitations'
import { ProjectFileClient } from './collaboration/projectFileClient'
import { isVisibleSyncPath, type ProjectFile } from './collaboration/projectFiles'
import type { CollaborationServiceClient, WorkspaceSummary } from './collaboration/serviceClient'
import type { ProjectReviewerInvitation, WorkspaceProject } from './collaboration/workspaceService'
import { projectFileSize } from './ProjectFilesPanel'
import './workspaces.css'

type Props = {
  client: CollaborationServiceClient
  workspace: WorkspaceSummary
  paper: Pick<WorkspaceProject, 'id' | 'name'>
  currentUserId: string
  inEditor?: boolean
}

type Created = { invitation: ProjectReviewerInvitation; token: string }

function reviewFiles(catalogue: Awaited<ReturnType<ProjectFileClient['catalogue']>>) {
  // A grant refers to an immutable version, never a path that someone could replace.
  const heads = new Map(catalogue.heads?.filter(head => !head.deleted).map(head => [head.path, head.versionId]))
  return catalogue.files.filter(file => heads.get(file.path) === file.id && isVisibleSyncPath(file.path))
    .sort((a, b) => a.path.localeCompare(b.path))
}

function ReviewerForm({ client, workspace, paper, currentUserId, busy, disabled, onCreate }: Props & {
  busy: boolean; disabled: boolean; onCreate: (email: string, days: number, ids: string[]) => void
}) {
  const [email, setEmail] = useState('')
  const [days, setDays] = useState(30)
  const [files, setFiles] = useState<ProjectFile[] | 'failed'>()
  const [selected, setSelected] = useState<string[]>([])
  useEffect(() => {
    const abort = new AbortController()
    const api = new ProjectFileClient(client, workspace.id, paper.id, currentUserId)
    void api.catalogue(abort.signal).then(result => {
      if (!abort.signal.aborted) setFiles(reviewFiles(result))
    }).catch(() => { if (!abort.signal.aborted) setFiles('failed') })
    return () => abort.abort()
  }, [client, workspace.id, paper.id, currentUserId])

  const ready = !busy && !disabled && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  return <form className="dm-reviewer-form" onSubmit={event => {
    event.preventDefault()
    if (ready) onCreate(email.trim(), days, selected)
  }}>
    <div className="collaboration-invite-row">
      <label><span>Reviewer email</span>
        <input required type="email" placeholder="reviewer@example.org" maxLength={320} value={email}
          disabled={busy} onChange={event => setEmail(event.target.value)} />
      </label>
      <label><span>Access for</span>
        <select value={days} disabled={busy} onChange={event => setDays(Number(event.target.value))}>
          {[7, 14, 30, 60, 90].map(value => <option key={value} value={value}>{value} days</option>)}
        </select>
      </label>
    </div>
    <p>Access starts when the reviewer accepts with this verified email.</p>
    {files === 'failed' ? <p role="status">Could not load additional files. This invitation will share the manuscript only.</p>
      : !files ? <p role="status">Checking shared files…</p>
      : files.length > 0 && <details>
        <summary>Additional files <span>{selected.length} of {files.length} selected</span></summary>
        <p>Only the selected versions will be shared. Later updates stay private.</p>
        <div className="dm-reviewer-files">{files.map(file => <label key={file.id}>
          <input type="checkbox" checked={selected.includes(file.id)} disabled={busy} onChange={event => {
            const checked = event.target.checked
            setSelected(ids => checked ? [...ids, file.id] : ids.filter(id => id !== file.id))
          }} />
          <span>{file.path}</span><small>{projectFileSize(file.size)}</small>
        </label>)}</div>
      </details>}
    <button type="submit" disabled={!ready}>{busy ? 'Creating…' : 'Create review invitation'}</button>
  </form>
}

function ReviewerAccess({ client, workspace, paper, currentUserId, inEditor }: Props) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [created, setCreated] = useState<Created>()
  const [entries, setEntries] = useState<ProjectReviewerInvitation[]>([])
  const [unavailable, setUnavailable] = useState(false)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (inEditor && !open) return
    let current = true
    setLoading(true)
    void client.listReviewerInvitations(workspace.id, paper.id).then(result => {
      if (!current) return
      setEntries(result.filter(item => item.workspaceId === workspace.id && item.projectId === paper.id))
      setUnavailable(false)
    }).catch(() => { if (current) setUnavailable(true) })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [client, workspace.id, paper.id, inEditor, open])

  function close() {
    setOpen(false)
    setCreated(undefined)
    setError('')
  }

  async function create(email: string, accessDays: number, fileIds: string[]) {
    if (busy || loading || unavailable) return
    setBusy('creating')
    setError('')
    try {
      const result = await client.createReviewerInvitation(workspace.id, paper.id, { email, accessDays, fileIds })
      setCreated(result)
      setEntries(items => [result.invitation, ...items])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create the review invitation.')
    } finally { setBusy('') }
  }

  async function revoke(item: ProjectReviewerInvitation) {
    if (busy || loading) return
    if (item.acceptedAt && !window.confirm(`End review access for ${item.email} on “${paper.name}” now?`)) return
    setBusy(item.id)
    setError('')
    try {
      await client.revokeReviewerInvitation(workspace.id, paper.id, item.id)
      setEntries(items => items.filter(entry => entry.id !== item.id))
      if (created?.invitation.id === item.id) setCreated(undefined)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not revoke review access.')
    } finally { setBusy('') }
  }

  const active = entries.filter(entry => !entry.revokedAt && Date.parse(entry.accessExpiresAt ?? entry.expiresAt) > Date.now())
  const reviewers = active.length > 0 && <ul className="dm-reviewer-list">{active.map(item => <li key={item.id}>
    <span><strong>{item.email}</strong>
      <small>{item.accessExpiresAt ? 'Commenter until ' : 'Pending · Accept by '}
        {new Date(item.accessExpiresAt ?? item.expiresAt).toLocaleDateString()}
        {item.fileIds?.length ? ' · ' + item.fileIds.length + (item.fileIds.length === 1 ? ' file' : ' files') : ''}</small>
    </span>
      <button disabled={Boolean(busy) || loading} onClick={() => void revoke(item)} aria-label={'Revoke review access for ' + item.email}>Revoke</button>
  </li>)}</ul>
  const message = (error || unavailable) && <p role="alert">{error || 'Could not load external reviewers. Reopen to retry.'}</p>
  return <section className="dm-reviewers" aria-label="External reviewers">
    <div className="dm-ws-people-heading">
      <div><h3>External reviewers</h3><p>Commenter · This paper only</p></div>
      <button className="dm-ws-invite" aria-haspopup="dialog" disabled={Boolean(busy)}
        onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(true) }}>
        <Icon name="plus" size={16}/>Invite reviewer
      </button>
    </div>
    {!open && !inEditor && <>{message}{reviewers}</>}
    {open && <InvitationDialog title="Invite reviewer" busy={Boolean(busy)} onClose={close}>
      <section className="collaboration-invitation-scope" aria-label="Review scope">
        <strong>{paper.name}</strong>
        <p>The reviewer can read and comment on this paper, including its embedded content and existing comments. They cannot edit the text or browse other papers.</p>
      </section>
      {created ? <>
        <InvitationCopy {...created} serviceUrl={client.urls.apiUrl} />
        <div className="dm-ws-invite-actions">
          <button disabled={Boolean(busy)} onClick={() => setCreated(undefined)}>Invite another</button>
          <button disabled={Boolean(busy)} onClick={close}>Done</button>
        </div>
      </> : <ReviewerForm client={client} workspace={workspace} paper={paper} currentUserId={currentUserId}
        busy={Boolean(busy)} disabled={loading || unavailable} onCreate={create}/>}
      {message}
      {reviewers}
    </InvitationDialog>}
  </section>
}

export function ReviewerInvitations(props: Props) {
  if (props.workspace.role !== 'owner' || !props.paper.id) return null
  return <ReviewerAccess key={JSON.stringify([props.client.urls.apiUrl, props.currentUserId, props.workspace.id, props.paper.id])} {...props} />
}
