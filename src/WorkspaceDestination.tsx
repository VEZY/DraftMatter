import { useEffect, useRef, useState } from 'react'
import { useCollaborationSession } from './collaboration/sessionContext'
import type { WorkspaceMembership, WorkspaceProject } from './collaboration/workspaceService'
import { portableDraftId } from './newDraftTemplates'
import './workspaceDestination.css'

function membershipKey(members: WorkspaceMembership[]) {
  return JSON.stringify(members.map(({ userId, role }) => [userId, role]).sort())
}

/** A new workspace is always a POST. Only successful responses from this attempt can be resumed. */
export function useWorkspaceDestination(open: boolean, draftName: string) {
  const { client, profile, workspaces, serviceUrl } = useCollaborationSession()
  const [selectedId, setSelectedId] = useState('')
  const [name, setName] = useState<string>()
  const [customId, setCustomId] = useState('')
  const [suffix, setSuffix] = useState(() => crypto.randomUUID().slice(0, 8))
  const [members, setMembers] = useState<WorkspaceMembership[]>()
  const [unavailable, setUnavailable] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const created = useRef<{ id: string; name: string } | null>(null)
  const createdProject = useRef<WorkspaceProject | null>(null)
  const writable = workspaces.filter(({ role }) => role === 'owner' || role === 'editor')
  const workspace = writable.find(({ id }) => id === selectedId)
  const privateName = name ?? (draftName.trim().slice(0, 200) || 'Private workspace')
  const suggestedId = `${portableDraftId(privateName)}-${suffix}`
  const privateId = customId.trim() || suggestedId
  const collision = workspaces.some(({ id }) => id === privateId) && created.current?.id !== privateId
  const ready = selectedId ? Boolean(workspace && accepted && (members || workspace.role === 'editor'))
    : Boolean(privateName.trim() && !collision && /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(privateId))

  useEffect(() => {
    setSelectedId('')
    setName(undefined)
    setCustomId('')
    setSuffix(crypto.randomUUID().slice(0, 8))
    setAccepted(false)
    created.current = null
    createdProject.current = null
  }, [open, profile?.userId, serviceUrl])

  useEffect(() => {
    setAccepted(false)
    setMembers(undefined)
    setUnavailable(false)
    if (!open || !client || !workspace || workspace.role !== 'owner') return
    let cancelled = false
    void client.listMembers(workspace.id).then((list) => {
      if (cancelled) return
      if (!list?.some(member => member.userId === profile?.userId)) setUnavailable(true)
      else setMembers(list)
    }).catch(() => { if (!cancelled) setUnavailable(true) })
    return () => { cancelled = true }
  }, [open, client, workspace?.id, workspace?.role, profile?.userId])

  async function createProject(projectId: string) {
    if (!client || !profile || !ready) throw new Error('Review the workspace and confirm who can access this draft.')
    let workspaceId = selectedId
    if (!selectedId) {
      if (created.current?.id === privateId && created.current.name === privateName.trim()) {
        const current = await client.listMembers(privateId)
        if (current.length !== 1 || current[0].userId !== profile.userId || current[0].role !== 'owner') {
          throw new Error('This workspace is no longer private. Choose a new workspace ID.')
        }
      } else {
        const result = await client.createWorkspace({ id: privateId, name: privateName.trim() })
        if (result.id !== privateId) throw new Error('The service did not confirm the requested new workspace.')
        created.current = { id: result.id, name: result.name }
      }
      workspaceId = privateId
    } else if (members) {
      const current = await client.listMembers(selectedId)
      if (membershipKey(current) !== membershipKey(members)) {
        setMembers(current)
        setAccepted(false)
        throw new Error('The workspace members changed. Review access again before sharing.')
      }
    }
    const previous = createdProject.current
    if (previous?.workspaceId === workspaceId && previous.id === projectId && previous.name === draftName.trim()) {
      const projects = await client.listProjects(workspaceId)
      if (projects.some(project => project.id === previous.id && project.createdAt === previous.createdAt)) return previous
      throw new Error('The draft created earlier is unavailable. Choose a different project ID.')
    }
    const project = await client.createProject(workspaceId, { id: projectId, name: draftName.trim() })
    if (project.workspaceId !== workspaceId || project.id !== projectId) throw new Error('The service did not confirm the requested draft.')
    createdProject.current = project
    return project
  }

  return {
    ready, createProject, workspace,
    fields: (busy: boolean) => <div className="workspace-destination">
      <label><span>Workspace</span>
        <select value={selectedId} disabled={busy} onChange={(event) => { setSelectedId(event.target.value); setAccepted(false) }}>
          <option value="">New private workspace</option>
          {writable.map(item => <option key={item.id} value={item.id}>{item.name} · {item.id} · {item.role}</option>)}
        </select>
      </label>
      {!selectedId ? <>
        <div className="workspace-audience" role="status"><strong>Only you</strong><small>Invite collaborators later if you choose.</small></div>
        <details open={collision || !ready || undefined}>
          <summary>New workspace details</summary>
          <label><span>Workspace name</span><input disabled={busy} maxLength={200} value={privateName} onChange={event => { setName(event.target.value); setCustomId('') }} /></label>
          <label><span>Workspace ID</span><input disabled={busy} value={privateId} onChange={event => setCustomId(event.target.value)} autoCapitalize="none" spellCheck={false} /></label>
          {!collision && !ready && <small role="alert">Enter a name and a valid ID starting with a letter.</small>}
          {collision && <small role="alert">This ID is already in use. <button type="button" disabled={busy} onClick={() => { setCustomId(''); setSuffix(crypto.randomUUID().slice(0, 8)) }}>Use a new ID</button></small>}
        </details>
      </> : <>
        <div className="workspace-audience shared" role="status">
          <strong>{members ? `Shared with ${members.length} ${members.length === 1 ? 'member' : 'members'}` : 'Shared workspace'}</strong>
          {members && <small>{members.map(member => member.userId === profile?.userId ? 'You' : member.userId).join(', ')}</small>}
          {!workspace ? <small>This workspace is unavailable. Choose another workspace.</small>
            : workspace.role === 'editor' ? <small>Only the owner can see the member list.</small>
            : !members && <small>{unavailable ? 'Could not verify access. Select the workspace again or choose a private workspace.' : 'Checking members…'}</small>}
          <small>Current and future members can access the manuscript, comments, suggestions and selected files.</small>
        </div>
        <label className="workspace-consent"><input type="checkbox" disabled={busy || (!members && workspace?.role !== 'editor')} checked={accepted} onChange={event => setAccepted(event.target.checked)} /><span>Share this project with {workspace?.name}</span></label>
      </>}
    </div>,
  }
}
