import { useEffect, useMemo, useRef, useState } from 'react'
import { desktopHost, type ProjectCollaborationLink, type ProjectFileInventory, type ProjectSnapshot } from './desktopHost'
import { Icon } from './Icon'
import { portableDraftId } from './newDraftTemplates'
import { useCollaborationSession, type CollaborationProjectLaunch } from './collaboration/sessionContext'
import { useWorkspaceDestination } from './WorkspaceDestination'
import { initialSyncFiles, persistSyncSelection } from './initialSyncFiles'
import { projectFileByteSize } from './projectFileInventory'
import { isSyncProjectFilePath, PROJECT_FILE_QUOTA_BYTES } from './collaboration/projectFiles'
import './startCollaboration.css'

export type LocalCollaborationState =
  | 'local-only'
  | 'starting'
  | 'synchronized'
  | 'offline'
  | 'reconnecting'
  | 'synchronization-error'

export interface StartCollaborationResult {
  project: ProjectSnapshot
  launch: CollaborationProjectLaunch
}

export function StartCollaborationDialog({
  open,
  project,
  source,
  onClose,
  onLinked,
  onUnlinked,
}: {
  open: boolean
  project: ProjectSnapshot
  source: string
  onClose: () => void
  onLinked: (result: StartCollaborationResult) => void
  onUnlinked: (project: ProjectSnapshot) => void
}) {
  const session = useCollaborationSession()
  const dialogRef = useRef<HTMLDivElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const [state, setState] = useState<LocalCollaborationState>(project.config.collaboration ? 'reconnecting' : 'local-only')
  const [draftName, setDraftName] = useState(project.config.name)
  const [projectId, setProjectId] = useState(() => portableDraftId(project.config.name))
  const destination = useWorkspaceDestination(open, draftName)
  const [inventory, setInventory] = useState<ProjectFileInventory>()
  const [choices, setChoices] = useState<Map<string, boolean>>(new Map())
  const [problem, setProblem] = useState('')
  const files = useMemo(() => open && inventory && isSyncProjectFilePath(project.config.mainDocument)
    ? initialSyncFiles(inventory, source, project.config.mainDocument) : [], [open, inventory, source, project.config.mainDocument])

  useEffect(() => { setChoices(new Map()) }, [project.root, project.config.mainDocument])
  useEffect(() => {
    // Reopening, signing in or switching accounts never silently opts a file back in.
    setChoices(previous => new Map([...previous].filter(([, checked]) => !checked)))
  }, [open, session.profile?.userId])

  useEffect(() => {
    if (!open) return
    returnFocusRef.current = document.activeElement as HTMLElement | null
    setState(project.config.collaboration ? 'reconnecting' : 'local-only')
    setProblem('')
    setDraftName(project.config.name)
    setProjectId(portableDraftId(project.config.name))
    setInventory(undefined)
    let cancelled = false
    if (!project.config.collaboration && !isSyncProjectFilePath(project.config.mainDocument)) {
      setProblem('Choose a manuscript with a supported file name inside the project folder before syncing.')
    } else if (!project.config.collaboration) {
      void desktopHost.listProjectFiles(project.root).then(result => {
        if (!cancelled) setInventory(result)
      }).catch(() => { if (!cancelled) setProblem('Could not list this folder. Reopen Sync online to try again.') })
    }
    requestAnimationFrame(() => dialogRef.current?.focus())
    return () => { cancelled = true }
  }, [open, project.config.collaboration, project.config.name, project.config.mainDocument, project.root])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || state === 'starting') return
      event.preventDefault()
      onClose()
      requestAnimationFrame(() => returnFocusRef.current?.focus())
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open, state])

  if (!open) return null
  const existingLink = project.config.collaboration
  const busy = state === 'starting'
  const selected = files.filter(file => choices.get(file.path) ?? file.suggested)
  const total = selected.reduce((sum, file) => sum + file.bytes, 0)
  const excluded = [...choices].filter(([, checked]) => !checked).map(([path]) => path)
  const overLimit = total > PROJECT_FILE_QUOTA_BYTES || selected.length > 1000
  const canStart = Boolean(selected.length && !overLimit && destination.ready && draftName.trim())

  const close = () => {
    if (busy) return
    onClose()
    requestAnimationFrame(() => returnFocusRef.current?.focus())
  }

  const launchForLink = async (link: ProjectCollaborationLink, updatedProject = project) => {
    if (!session.client || !session.profile || !session.token) throw new Error('Sign in before reconnecting this collaborative project.')
    if (session.serviceUrl !== link.serviceUrl) {
      throw new Error(`This project is linked to ${link.serviceUrl}. Sign in to that configured collaboration service before reconnecting.`)
    }
    const [workspaces, projects] = await Promise.all([
      session.client.listWorkspaces(),
      session.client.listProjects(link.workspaceId),
    ])
    if (!projects.some((candidate) => candidate.id === link.projectId)) {
      throw new Error('The linked collaborative draft is missing or is not accessible to this account.')
    }
    return {
      project: updatedProject,
      launch: {
        serviceUrl: link.serviceUrl,
        token: session.token,
        client: session.client,
        profile: session.profile,
        workspaces,
        projects,
        workspaceId: link.workspaceId,
        projectId: link.projectId,
        canBootstrap: false,
      },
    } satisfies StartCollaborationResult
  }

  const start = async () => {
    setProblem('')
    if (!session.profile) {
      await session.signIn()
      return
    }
    setState('starting')
    try {
      if (existingLink) {
        onLinked(await launchForLink(existingLink))
        setState('synchronized')
        return
      }
      if (!canStart) throw new Error('Review access and the files to sync before continuing.')
      if (!session.client || !session.token || !session.profile) throw new Error('The collaboration session is unavailable. Sign in and retry.')
      if (!draftName.trim()) throw new Error('Enter a collaborative draft name.')
      if (!/^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(projectId.trim())) throw new Error('Enter a valid portable project ID.')

      const remote = await destination.createProject(projectId.trim())
      const nextWorkspaceId = remote.workspaceId
      const scope = { serviceUrl: session.serviceUrl, workspaceId: nextWorkspaceId, projectId: remote.id }
      await persistSyncSelection(project.root, scope, selected.map(file => file.path), excluded)
      const [workspaces, projects] = await Promise.all([
        session.client.listWorkspaces(),
        session.client.listProjects(nextWorkspaceId),
      ])
      const updatedProject = await desktopHost.setCollaborationLink(project.root, { schemaVersion: 1, ...scope })
      void session.refresh()
      onLinked({
        project: updatedProject,
        launch: {
          serviceUrl: session.serviceUrl,
          token: session.token,
          client: session.client,
          profile: session.profile,
          workspaces,
          projects,
          workspaceId: nextWorkspaceId,
          projectId: remote.id,
          bootstrapSource: source,
          canBootstrap: true,
          requireEmptyForBootstrap: true,
        },
      })
      setState('synchronized')
    } catch (error) {
      setState('synchronization-error')
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }

  const unlinkBroken = async () => {
    setState('starting')
    setProblem('')
    try {
      const updated = await desktopHost.setCollaborationLink(project.root, null)
      onUnlinked(updated)
      setState('local-only')
      setProblem('The unavailable collaboration link was removed. The local manuscript was not changed.')
    } catch (error) {
      setState('synchronization-error')
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <div className="start-collaboration-backdrop" onMouseDown={close}>
      <div ref={dialogRef} className="start-collaboration-dialog" role="dialog" aria-modal="true" aria-labelledby="start-collaboration-title" tabIndex={-1} onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <span className="start-collaboration-icon"><Icon name="users" size={21} /></span>
          <div><span className="home-kicker">{existingLink ? 'Linked local project' : 'Local project'}</span><h1 id="start-collaboration-title">{existingLink ? 'Reconnect collaboration' : 'Sync this draft online?'}</h1></div>
          <button onClick={close} aria-label="Close Start collaboration"><Icon name="close" size={17} /></button>
        </header>

        {existingLink ? (
          <div className="start-collaboration-existing">
            <p>This folder is already linked to one collaborative draft. DraftMatter will reconnect it; it will never create a second remote project silently.</p>
            <dl><div><dt>Service</dt><dd>{existingLink.serviceUrl}</dd></div><div><dt>Workspace</dt><dd>{existingLink.workspaceId}</dd></div><div><dt>Draft</dt><dd>{existingLink.projectId}</dd></div></dl>
          </div>
        ) : (
          <>
            <p>Keep a copy on DraftMatter. Your local folder stays on this computer.</p>
            <div className="start-collaboration-fields">
              {destination.fields(busy)}
              <details><summary>Draft name and ID · {draftName}</summary>
                <label><span>Collaborative draft name</span><input disabled={busy} value={draftName} onChange={(event) => { setDraftName(event.target.value); if (!projectId || projectId === portableDraftId(draftName)) setProjectId(portableDraftId(event.target.value)) }} /></label>
                <label><span>Project ID</span><input disabled={busy} value={projectId} onChange={(event) => setProjectId(event.target.value)} autoCapitalize="none" spellCheck={false} /></label>
              </details>
              {inventory ? <>
                <details className="sync-selection">
                  <summary>Files to sync · {selected.length} of {files.length} selected</summary>
                  {files.map(file => <label key={file.path} className="sync-selection-row">
                    <input type="checkbox" aria-label={`Sync ${file.path}`} checked={choices.get(file.path) ?? file.suggested} disabled={busy || file.disabled}
                      onChange={event => setChoices(new Map(choices).set(file.path, event.target.checked))} />
                    <span>{file.path}<small>{file.hint}</small></span>
                    <small title={`${file.bytes} bytes`}>{projectFileByteSize(file.bytes)}</small>
                  </label>)}
                </details>
                <div className="sync-storage" aria-live="polite">
                  <span>Estimated project storage · {projectFileByteSize(total)} of 1 GB</span>
                  <meter aria-label="Project storage" max={PROJECT_FILE_QUOTA_BYTES} value={total} />
                  <small>Includes review history and retained results in the manuscript. Add other files later in Files.</small>
                  {inventory.truncated && <small>The folder list is incomplete. Only the files selected above will sync.</small>}
                  {overLimit && <small role="alert">Select at most 1,000 files totaling up to 1 GB.</small>}
                </div>
              </> : !problem && <small>Reading the project file list…</small>}
            </div>
          </>
        )}

        <div className={`start-collaboration-state state-${state}`} role="status" aria-live="polite"><span />{state === 'local-only' ? 'Local only' : state === 'starting' ? 'Starting collaboration…' : state === 'synchronized' ? 'Linked · connecting…' : state === 'reconnecting' ? 'Ready to reconnect' : state === 'offline' ? 'Collaborative · offline' : 'Synchronization error'}</div>
        {problem && <p className="start-collaboration-problem" role="alert">{problem}</p>}

        <footer>
          {existingLink && state === 'synchronization-error' ? <button onClick={() => void unlinkBroken()} disabled={busy}>Remove broken link</button> : <button onClick={close} disabled={busy}>Cancel</button>}
          <button className="home-primary" onClick={() => void start()} disabled={busy || Boolean(session.profile && !existingLink && !canStart)}>{busy ? 'Please wait…' : !session.profile ? 'Sign in to continue' : existingLink ? 'Reconnect' : destination.workspace ? `Sync with ${destination.workspace.name}` : 'Sync online'}</button>
        </footer>
      </div>
    </div>
  )
}
