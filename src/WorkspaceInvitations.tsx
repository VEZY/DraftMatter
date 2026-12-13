import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import type { CollaborationServiceClient, WorkspaceSummary } from './collaboration/serviceClient'
import type { CreatedInvitation, WorkspaceInvitation } from './collaboration/workspaceService'
import { createCollaborationInvitationLink } from './collaboration/invitationLink'
import { copyPlainText } from './clipboard'
import { Icon } from './Icon'
import './collaborationInvitation.css'

type Role = WorkspaceInvitation['role']

// Both entry points invite a workspace member. A paper selection never narrows this grant.
export function useWorkspaceInvitations(
  client: CollaborationServiceClient, workspace: WorkspaceSummary, busy: string,
  setBusy: (value: string) => void, setProblem: (value: string) => void,
) {
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([])
  const [created, setCreated] = useState<CreatedInvitation>()
  const pending = invitations.filter(item => item.workspaceId === workspace.id && !item.revokedAt &&
    !item.acceptedAt && Date.parse(item.expiresAt) > Date.now())

  async function create(role: Role, email?: string) {
    if (busy || workspace.role !== 'owner') return false
    setBusy('invite')
    setProblem('')
    try {
      const result = await client.createInvitation(workspace.id, { role, ...(email ? { email } : {}), expiresInMs: 7 * 24 * 60 * 60_000 })
      setInvitations(current => [result.invitation, ...current.filter(item => item.id !== result.invitation.id)])
      setCreated(result)
      return true
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not create the invitation.')
      return false
    } finally {
      setBusy('')
    }
  }

  async function revoke(id: string) {
    if (busy || workspace.role !== 'owner') return
    setBusy(id)
    setProblem('')
    try {
      await client.revokeInvitation(workspace.id, id)
      setInvitations(current => current.filter(item => item.id !== id))
      if (created?.invitation.id === id) setCreated(undefined)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not revoke the invitation.')
    } finally {
      setBusy('')
    }
  }

  return { workspace, client, busy, pending, setInvitations, create, revoke,
    created: created?.invitation.workspaceId === workspace.id ? created : undefined,
    reset: () => setCreated(undefined) }
}

type Invites = ReturnType<typeof useWorkspaceInvitations>

export function InvitationCopy({ invitation, token, serviceUrl }: CreatedInvitation & { serviceUrl: string }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  // Never send a self-hosted invitation secret to the hosted app.
  const app = isTauri() ? (serviceUrl === 'https://sync.draftmatter.eu' ? 'https://app.draftmatter.eu' : null) : window.location.href
  const link = app && createCollaborationInvitationLink(app, serviceUrl, token)
  const copy = async () => setCopyState(await copyPlainText(link || token) ? 'copied' : 'failed')
  return <div className="collaboration-invite-token">
    <span role="status">
      <strong>{link ? 'Invitation link ready' : 'Invitation token ready'}</strong>
      <small>{invitation.email ? `For ${invitation.email}. ` : 'Any signed-in account with this link can join the workspace. '}
        No email has been sent. Copy and share this one-use {link ? 'link' : 'token'} before closing. It expires in 7 days and requires an activated alpha account.</small>
    </span>
    <input value={link || token} readOnly aria-label={link ? 'Invitation link' : 'Invitation token'} onFocus={event => event.currentTarget.select()} />
    <button type="button" onClick={() => void copy()}>{copyState === 'copied' ? 'Copied' : 'Copy'}</button>
    {copyState === 'failed' && <small role="alert">Select the {link ? 'link' : 'token'} and copy it manually.</small>}
  </div>
}

export function WorkspaceInvitationForm({ invites, standalone = false }: { invites: Invites; standalone?: boolean }) {
  const { workspace, busy, created } = invites
  const [email, setEmail] = useState('')
  const [allowUnbound, setAllowUnbound] = useState(false)
  const [role, setRole] = useState<Role>('editor')
  const ready = !busy && (allowUnbound || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
  const submit = async () => {
    if (!ready) return
    if (await invites.create(role, allowUnbound ? undefined : email.trim())) {
      setEmail('')
      setAllowUnbound(false)
    }
  }
  const action = <button type="submit" disabled={!ready}>{busy === 'invite' ? 'Creating…' : 'Create invitation'}</button>
  return <>
    <section className="collaboration-invitation-scope" aria-label="Invitation scope">
      <strong>{standalone ? workspace.name : `Invite to workspace: ${workspace.name}`}</strong>
      <p>This grants access to all current and future papers and shared files in this workspace. For one paper, choose <strong>Invite reviewer</strong>.</p>
    </section>
    {(!standalone || !created) && <form className="collaboration-invite-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="collaboration-invite-row">
        <label><span>Invitee email</span>
          <input type="email" value={allowUnbound ? '' : email} onChange={event => setEmail(event.target.value)}
            placeholder={allowUnbound ? 'No email restriction' : 'coauthor@example.org'}
            required={!allowUnbound} disabled={allowUnbound || Boolean(busy)} maxLength={320} />
        </label>
        <label><span>Role</span>
          <select value={role} onChange={event => setRole(event.target.value as Role)} disabled={Boolean(busy)}>
            <option value="editor">Editor</option><option value="commenter">Commenter</option><option value="viewer">Viewer</option>
          </select>
        </label>
        {!standalone && action}
      </div>
      <div className="collaboration-invitation-options">
        <p>{role === 'editor' ? 'Editors can read, edit and comment.' : role === 'commenter' ? 'Commenters can read and comment.' : 'Viewers can read.'}
          {!standalone && ' The workspace role applies unless you set a different role for a paper.'}</p>
        <label><input type="checkbox" checked={allowUnbound} onChange={event => setAllowUnbound(event.target.checked)} disabled={Boolean(busy)} />
          <span>Let any signed-in user accept this link</span></label>
        <small>{allowUnbound ? 'The first signed-in person to accept joins the entire workspace, even if the link was forwarded.' : 'Only the person who verifies the email above can join.'}</small>
      </div>
      {standalone && action}
    </form>}
    {created && <InvitationCopy key={created.invitation.id} {...created} serviceUrl={invites.client.urls.apiUrl} />}
  </>
}

export function PendingInvitations({ invites }: { invites: Invites }) {
  return <section className="collaboration-pending-invitations">
    <span className="collaboration-section-label">Open invitations · {invites.pending.length}</span>
    {invites.pending.map(item => <div className="collaboration-admin-item" key={item.id}>
      <span><strong>{item.email ?? 'Share link'}</strong><small>{item.role} · expires {new Date(item.expiresAt).toLocaleDateString()}</small></span>
      <button type="button" onClick={() => void invites.revoke(item.id)} disabled={Boolean(invites.busy)}>Revoke</button>
    </div>)}
  </section>
}

export function InvitationDialog({ title, busy, onClose, children }: {
  title: string; busy: boolean; onClose: () => void; children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector('input')?.focus()
    return () => element.close()
  }, [])
  return <dialog ref={dialog} className="dm-ws-invite-dialog" aria-labelledby={id}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <header>
      <h2 id={id}>{title}</h2>
      <button aria-label="Close invitations" disabled={busy} onClick={onClose}><Icon name="close" size={18}/></button>
    </header>
    {children}
  </dialog>
}

export function InviteMemberDialog({ client, workspace, onClose }: {
  client: CollaborationServiceClient; workspace: WorkspaceSummary; onClose: () => void
}) {
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  const [loading, setLoading] = useState(true)
  const invites = useWorkspaceInvitations(client, workspace, busy, setBusy, setProblem)
  const { setInvitations } = invites

  useEffect(() => {
    let current = true
    void client.listInvitations(workspace.id).then(
      entries => {
        // A slow initial list may arrive after the owner has created a link.
        if (current) setInvitations(latest => [...latest, ...entries.filter(entry => !latest.some(item => item.id === entry.id))])
      },
      () => { if (current) setProblem('Could not load open invitations. Close and reopen this window to retry.') },
    ).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [client, workspace.id, setInvitations])

  return <InvitationDialog title="Invite member" busy={Boolean(busy)} onClose={onClose}>
    <WorkspaceInvitationForm invites={invites} standalone />
    {invites.created && <div className="dm-ws-invite-actions">
      <button disabled={Boolean(busy)} onClick={invites.reset}>Invite another</button>
      <button onClick={onClose} disabled={Boolean(busy)}>Done</button>
    </div>}
    {problem && <p role="alert">{problem}</p>}
    {loading ? <p role="status">Loading invitations…</p> : invites.pending.length > 0 && <PendingInvitations invites={invites} />}
  </InvitationDialog>
}
