import type { ProjectResources } from './sharedEditor/projectResources'
import { signInDesktop, usesDesktopIdentity } from './collaboration/oidcDesktop'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CollaborationAccessPanel } from './CollaborationAccessPanel'
import { CollaborationReviewPanel } from './CollaborationReviewPanel'
import { ReviewerInvitations } from './ReviewerInvitations'
import { ProjectFilesPanel, type ProjectFilesPanelProps } from './ProjectFilesPanel'
import {
  CollaborationServiceClient,
  type CollaborationAccessToken,
  type WorkspaceSummary,
} from './collaboration/serviceClient'
import {
  readCollaborationInvitationLink,
  storePendingCollaborationInvitation,
  takePendingCollaborationInvitation,
} from './collaboration/invitationLink'
import { cleanOidcCallbackUrl, completeOidcAuthorization, hasOidcCallback, prepareOidcAuthorization } from './collaboration/oidcBrowser'
import type { CollaborationSessionProfile, WorkspaceProject, WorkspaceRole } from './collaboration/workspaceService'
import type { CollaborationProjectLaunch } from './collaboration/sessionContext'
import { Icon } from './Icon'
import { PaperLoading } from './PaperOpening'
import {
  HocuspocusCollaborationClient,
  workingReviewSource,
  type ActiveCollaborator,
  type CollaborationCheckpoint,
  type CollaborationClientStatus,
  type CollaborativeEditorBinding,
} from './sharedEditor'
import { DEFAULT_USER_SETTINGS, type LocalAuthorIdentity } from './userSettings'

export type CollaborationFileService = ProjectFilesPanelProps

export interface CollaborationDialogProps {
  open: boolean
  source: string
  onClose: () => void
  onRemoteSource: (source: string) => void
  onStatus: (status: CollaborationClientStatus) => void
  onSessionStateChange?: (active: boolean) => void
  onRoleChange?: (role: WorkspaceRole | null) => void
  onEditorBindingChange?: (binding: CollaborativeEditorBinding | null) => void
  onCheckpoint: (checkpoint: CollaborationCheckpoint) => Promise<void>
  onCheckpointStateChange?: (uncheckpointed: boolean) => void
  checkpointMode: 'working-tree' | 'download'
  checkpointTarget: string
  loadResources?: (preferLocal?: boolean) => Promise<ProjectResources>
  resourceRevision?: unknown
  onResources?: (resources: ProjectResources) => void
  /** Exact live source last materialized by guarded local synchronization. */
  localSyncSource?: string
  onSaveGuardChange?: (guard: (() => Promise<boolean>) | null) => void
  prepareCheckpointSource?: (source: string) => string
  canUseBrowserSignIn?: boolean
  onRequestOpen?: () => void
  navigateToIdentity?: (url: string) => void
  localAuthor?: LocalAuthorIdentity
  launch?: CollaborationProjectLaunch
  onConnected?: () => void
  onKeepLocalSeparate?: () => void
  onFileServiceChange?: (service: CollaborationFileService | null) => void
  onOpenProjectFiles?: () => void
}

function portableId(value: string, fallback: string) {
  const normalized = value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_.:-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return /^[a-z]/.test(normalized) ? normalized : fallback
}

function accountPresence(profile: CollaborationSessionProfile) {
  return { userId: profile.userId, name: profile.displayName?.trim() || profile.email?.trim() || profile.userId }
}

export function CollaborationDialog({
  open,
  source,
  onClose,
  onRemoteSource,
  onStatus,
  onSessionStateChange,
  onRoleChange,
  onEditorBindingChange,
  onCheckpoint,
  onCheckpointStateChange,
  checkpointMode,
  checkpointTarget,
  loadResources,
  onResources,
  localSyncSource,
  onSaveGuardChange,
  prepareCheckpointSource,
  canUseBrowserSignIn = true,
  onRequestOpen,
  navigateToIdentity,
  localAuthor = DEFAULT_USER_SETTINGS.author,
  launch,
  onConnected,
  onKeepLocalSeparate,
  onFileServiceChange,
  onOpenProjectFiles,
}: CollaborationDialogProps) {
  const [url, setUrl] = useState('https://')
  const [workspaceId, setWorkspaceId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [token, setToken] = useState('')
  const [userId, setUserId] = useState(localAuthor.id)
  const [name, setName] = useState(localAuthor.name)
  const [status, setStatus] = useState<CollaborationClientStatus>('disconnected')
  const [connectionReady, setConnectionReady] = useState(false)
  const [renewingSession, setRenewingSession] = useState(false)
  const [activeRole, setActiveRole] = useState<WorkspaceRole | null>(null)
  const [detail, setDetail] = useState('')
  const [collaborators, setCollaborators] = useState<ActiveCollaborator[]>([])
  const [uncheckpointed, setUncheckpointed] = useState(false)
  const [checkpointing, setCheckpointing] = useState(false)
  const [sharingResources, setSharingResources] = useState(false)
  const [recoveryWarning, setRecoveryWarning] = useState('')
  const [serviceClient, setServiceClient] = useState<CollaborationServiceClient | null>(null)
  const [serviceState, setServiceState] = useState<'idle' | 'loading' | 'ready'>('idle')
  const [profile, setProfile] = useState<CollaborationSessionProfile | null>(null)
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  const [projects, setProjects] = useState<WorkspaceProject[]>([])
  const [createMode, setCreateMode] = useState<'workspace' | 'project' | null>(null)
  const [newWorkspaceName, setNewWorkspaceName] = useState('')
  const [newWorkspaceId, setNewWorkspaceId] = useState('')
  const [newProjectName, setNewProjectName] = useState(checkpointTarget.replace(/\.(qmd|md)$/i, ''))
  const [newProjectId, setNewProjectId] = useState(() => portableId(checkpointTarget.replace(/\.(qmd|md)$/i, ''), 'manuscript'))
  const [invitationToken, setInvitationToken] = useState('')
  const [bootstrapCollision, setBootstrapCollision] = useState(false)
  const [openRemoteWithoutBootstrap, setOpenRemoteWithoutBootstrap] = useState(false)
  const clientRef = useRef<HocuspocusCollaborationClient | null>(null)
  const accessTokenRef = useRef<CollaborationAccessToken | null>(null)
  const oidcCallbackStartedRef = useRef(false)
  const launchStartedRef = useRef('')
  const [finishedLaunch, setFinishedLaunch] = useState('')
  const launchKey = launch ? JSON.stringify([launch.serviceUrl, launch.profile.userId, launch.workspaceId, launch.projectId]) : ''
  const checkpointedSourceRef = useRef(source)
  const connectionPendingRef = useRef(false)
  const pendingConnection = useRef<AbortController | null>(null)
  const changingAccountRef = useRef(false)
  const mountedRef = useRef(true)
  const onFileServiceChangeRef = useRef(onFileServiceChange)
  onFileServiceChangeRef.current = onFileServiceChange
  const connected = status === 'connected' && connectionReady
  const activeWorkspace = workspaces.find((workspace) => workspace.id === workspaceId)
  const activeProject = projects.find((project) => project.id === projectId)
  const projectRole = activeRole ?? activeProject?.role ?? activeWorkspace?.role
  const activeProjectWorkspace = useMemo(() => activeWorkspace && projectRole ? {
    id: activeWorkspace.id, name: activeWorkspace.name, createdAt: activeWorkspace.createdAt, role: projectRole, reviewOnly: activeWorkspace.reviewOnly,
  } : undefined, [activeWorkspace?.id, activeWorkspace?.name, activeWorkspace?.createdAt, activeWorkspace?.reviewOnly, projectRole])
  const fileService = useMemo<CollaborationFileService | null>(() => connected && serviceClient && activeProjectWorkspace && profile && activeRole ? {
    client: serviceClient, workspace: activeProjectWorkspace, currentUserId: profile.userId, projectId,
  } : null, [connected, serviceClient, activeProjectWorkspace, profile?.userId, projectId, activeRole])

  useEffect(() => {
    onFileServiceChangeRef.current?.(fileService)
  // Callback identity may change on every parent render; the service identity must stay stable.
  }, [fileService, Boolean(onFileServiceChange)])

  useEffect(() => {
    if (!launch) return
    setUrl(launch.serviceUrl)
    accessTokenRef.current = launch.token
    setServiceClient(launch.client)
    setProfile(launch.profile)
    setUserId(launch.profile.userId)
    setName(accountPresence(launch.profile).name)
    setWorkspaces(launch.workspaces)
    setWorkspaceId(launch.workspaceId)
    setProjects(launch.projects)
    setProjectId(launch.projectId)
    setServiceState('ready')
  }, [launch])

  useEffect(() => {
    if (launch || profile || status !== 'disconnected') return
    setUserId(localAuthor.id)
    setName(localAuthor.name)
  }, [launch, localAuthor.id, localAuthor.name, profile, status])

  const updateCheckpointState = (next: boolean) => {
    setUncheckpointed(next)
    onCheckpointStateChange?.(next)
  }

  useEffect(() => {
    if (localSyncSource === undefined || localSyncSource !== source || !clientRef.current) return
    checkpointedSourceRef.current = localSyncSource
    updateCheckpointState(false)
  }, [localSyncSource, source])

  const updateStatus = (next: CollaborationClientStatus, message = '') => {
    setStatus(next)
    setDetail(message)
    onStatus(next)
  }

  const hydrateServiceClient = async (client: CollaborationServiceClient, preferredWorkspaceId = workspaceId) => {
    const [nextProfile, available] = await Promise.all([client.getSession(), client.listWorkspaces()])
    setServiceClient(client)
    setProfile(nextProfile)
    setUserId(nextProfile.userId)
    setName(accountPresence(nextProfile).name)
    setWorkspaces(available)
    const nextWorkspaceId = available.some((workspace) => workspace.id === preferredWorkspaceId) ? preferredWorkspaceId : available[0]?.id ?? ''
    setWorkspaceId(nextWorkspaceId)
    if (nextWorkspaceId) await loadProjects(client, nextWorkspaceId)
    else {
      setProjects([])
      setProjectId('')
    }
    setServiceState('ready')
  }

  const loadProjects = async (client: CollaborationServiceClient, nextWorkspaceId: string, preferredProjectId = projectId) => {
    const available = await client.listProjects(nextWorkspaceId)
    setProjects(available)
    setProjectId(available.some((project) => project.id === preferredProjectId) ? preferredProjectId : available[0]?.id ?? '')
    return available
  }

  const discoverWorkspaces = async () => {
    if (serviceState === 'loading') return
    setServiceState('loading')
    setDetail('')
    try {
      const client = new CollaborationServiceClient(url, accessTokenRef.current ?? '')
      await hydrateServiceClient(client)
    } catch (error) {
      setServiceClient(null)
      setServiceState('idle')
      setDetail(error instanceof Error ? error.message : String(error))
    }
  }

  const signIn = async () => {
    if (!canUseBrowserSignIn || serviceState === 'loading') return
    setServiceState('loading')
    setDetail('')
    try {
      if (usesDesktopIdentity()) {
        const result = await signInDesktop(url)
        accessTokenRef.current = result.token
        await hydrateServiceClient(new CollaborationServiceClient(result.serviceUrl, result.token), '')
        return
      }
      const request = await prepareOidcAuthorization(url, window.location.href, sessionStorage)
      if (invitationToken.trim()) {
        storePendingCollaborationInvitation(sessionStorage, { token: invitationToken.trim(), serviceUrl: request.serviceUrl })
      }
      ;(navigateToIdentity ?? ((nextUrl: string) => window.location.assign(nextUrl)))(request.authorizationUrl)
    } catch (error) {
      setServiceState('idle')
      setDetail(error instanceof Error ? error.message : String(error))
    }
  }

  const chooseWorkspace = async (nextWorkspaceId: string) => {
    if (!serviceClient) return
    setWorkspaceId(nextWorkspaceId)
    setProjectId('')
    setDetail('')
    try {
      await loadProjects(serviceClient, nextWorkspaceId, '')
    } catch (error) {
      setProjects([])
      setDetail(error instanceof Error ? error.message : String(error))
    }
  }

  const createWorkspace = async () => {
    if (!serviceClient) return
    setDetail('')
    try {
      const created = await serviceClient.createWorkspace({
        id: newWorkspaceId || portableId(newWorkspaceName, 'workspace'),
        name: newWorkspaceName,
      })
      setWorkspaces((current) => [...current, created])
      setWorkspaceId(created.id)
      setProjects([])
      setProjectId('')
      setCreateMode('project')
    } catch (error) {
      setDetail(error instanceof Error ? error.message : String(error))
    }
  }

  const createProject = async () => {
    if (!serviceClient || !workspaceId) return
    setDetail('')
    try {
      const created = await serviceClient.createProject(workspaceId, {
        id: newProjectId || portableId(newProjectName, 'manuscript'),
        name: newProjectName,
      })
      setProjects((current) => [...current, created])
      setProjectId(created.id)
      setCreateMode(null)
    } catch (error) {
      setDetail(error instanceof Error ? error.message : String(error))
    }
  }

  const acceptInvitation = async () => {
    if (!serviceClient || !invitationToken.trim()) return
    setDetail('')
    try {
      const membership = await serviceClient.acceptInvitation(invitationToken.trim())
      setInvitationToken('')
      const linkedInvitation = readCollaborationInvitationLink(window.location.href)
      if (linkedInvitation) window.history.replaceState({}, '', linkedInvitation.cleanUrl)
      const available = await serviceClient.listWorkspaces()
      setWorkspaces(available)
      setWorkspaceId(membership.workspaceId)
      await loadProjects(serviceClient, membership.workspaceId, membership.projectId ?? '')
    } catch (error) {
      setDetail(error instanceof Error ? error.message : String(error))
    }
  }

  useEffect(() => {
    const invitation = readCollaborationInvitationLink(window.location.href)
    if (!invitation) return
    setUrl(invitation.serviceUrl)
    setInvitationToken(invitation.token)
    window.history.replaceState({}, '', invitation.cleanUrl)
    onRequestOpen?.()
  // Invitation fragments are consumed only on initial application entry.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const client = clientRef.current
    if (!client) {
      checkpointedSourceRef.current = source
      return
    }
    const canonicalSource = client.publishPortableSource(source)
    updateCheckpointState(canonicalSource !== checkpointedSourceRef.current)
  }, [source])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      pendingConnection.current?.abort()
      onSaveGuardChange?.(null)
      onEditorBindingChange?.(null)
      clientRef.current?.destroy()
      onSessionStateChange?.(false)
      onRoleChange?.(null)
      onCheckpointStateChange?.(false)
      onFileServiceChangeRef.current?.(null)
    }
  }, [])

  useEffect(() => {
    if (!hasOidcCallback(window.location.href) || oidcCallbackStartedRef.current) return
    oidcCallbackStartedRef.current = true
    const callbackUrl = window.location.href
    window.history.replaceState({}, '', cleanOidcCallbackUrl(callbackUrl))
    onRequestOpen?.()
    setServiceState('loading')
    setDetail('Completing secure sign-in…')
    void completeOidcAuthorization(callbackUrl, sessionStorage).then(async (result) => {
      if (!result) return
      const pendingInvitation = takePendingCollaborationInvitation(sessionStorage)
      setUrl(result.serviceUrl)
      setToken('')
      accessTokenRef.current = result.token
      if (pendingInvitation?.serviceUrl === result.serviceUrl) setInvitationToken(pendingInvitation.token)
      setDetail('')
      await hydrateServiceClient(new CollaborationServiceClient(result.serviceUrl, result.token), '')
    }).catch((error) => {
      setServiceState('idle')
      setDetail(error instanceof Error ? error.message : String(error))
    })
  }, [])

  const connect = async () => {
    if (clientRef.current || connectionPendingRef.current) return
    connectionPendingRef.current = true
    const controller = new AbortController()
    pendingConnection.current = controller
    onSaveGuardChange?.(async () => {
      setDetail('Wait for collaboration to finish connecting before leaving this manuscript.')
      return false
    })
    onSessionStateChange?.(true)
    onRoleChange?.(null)
    updateStatus('connecting')
    try {
      const accessToken = accessTokenRef.current
      if (!accessToken) throw new Error('A short-lived collaboration token is required.')
      const apiClient = serviceClient ?? new CollaborationServiceClient(url, accessToken)
      const urls = apiClient.urls
      let availableProjects = projects
      let role = availableProjects.find((project) => project.id === projectId)?.role
        ?? workspaces.find((workspace) => workspace.id === workspaceId)?.role
      if (!role) {
        availableProjects = await apiClient.listProjects(workspaceId)
        setProjects(availableProjects)
        role = availableProjects.find((project) => project.id === projectId)?.role
      }
      if (!role) throw new Error('The collaboration service did not return an effective role for this manuscript.')
      setActiveRole(role)
      const canBootstrap = openRemoteWithoutBootstrap ? false : launch ? launch.canBootstrap === true : role === 'owner'
      let connectionEstablished = false
      let connectedClient: HocuspocusCollaborationClient | null = null
      const isCurrentConnection = () => mountedRef.current && (!connectionEstablished || clientRef.current === connectedClient)
      const client = await HocuspocusCollaborationClient.connect({
        url: urls.websocketUrl,
        signal: controller.signal,
        workspaceId,
        projectId,
        token: accessToken,
        resourceProvider: canBootstrap && loadResources ? () => loadResources(true) : undefined,
        onResources: (resources) => { if (isCurrentConnection()) onResources?.(resources) },
        onRecoveryWarning: (message) => { if (isCurrentConnection()) setRecoveryWarning(message) },
        bootstrapSource: launch?.bootstrapSource ?? source,
        canBootstrap,
        requireEmptyForBootstrap: openRemoteWithoutBootstrap ? false : launch?.requireEmptyForBootstrap,
        presence: { ...(profile ? accountPresence(profile) : { userId, name }), color: '#617f73' },
        onStatus: (next, message) => {
          if (!isCurrentConnection()) return
          updateStatus(next, message)
          if (next !== 'connected' || !connectionEstablished) return
          void apiClient.listProjects(workspaceId).then((nextProjects) => {
            if (!isCurrentConnection()) return
            setProjects(nextProjects)
            const nextRole = nextProjects.find((project) => project.id === projectId)?.role
            if (!nextRole) throw new Error('Your access to this manuscript is no longer available.')
            setActiveRole(nextRole)
            onRoleChange?.(nextRole)
          }).catch((error) => {
            if (!isCurrentConnection()) return
            setActiveRole(null)
            onRoleChange?.(null)
            setDetail(error instanceof Error ? error.message : String(error))
          })
        },
        onPortableSource: (nextSource) => {
          if (!isCurrentConnection()) return
          updateCheckpointState(nextSource !== checkpointedSourceRef.current)
          onRemoteSource(nextSource)
        },
        onCollaborators: (people) => { if (isCurrentConnection()) setCollaborators(people) },
      })
      if (!mountedRef.current) { client.destroy(); return }
      connectedClient = client
      connectionEstablished = true
      clientRef.current = client
      setConnectionReady(true)
      setRenewingSession(false)
      onSaveGuardChange?.(() => client.flushRecovery())
      onRoleChange?.(role)
      onEditorBindingChange?.(client.editorBinding)
      if (!serviceClient) setServiceClient(apiClient)
      setToken('')
      setBootstrapCollision(false)
      updateStatus('connected')
      onConnected?.()
    } catch (error) {
      if (!mountedRef.current) return
      onSaveGuardChange?.(null)
      onEditorBindingChange?.(null)
      setActiveRole(null)
      setConnectionReady(false)
      onRoleChange?.(null)
      onSessionStateChange?.(false)
      const message = error instanceof Error ? error.message : String(error)
      setBootstrapCollision(Boolean(launch?.requireEmptyForBootstrap && message.includes('did not overwrite')))
      updateStatus('error', message)
    } finally {
      pendingConnection.current = null
      connectionPendingRef.current = false
    }
  }

  useEffect(() => {
    if (!open || !launch || !serviceClient || serviceState !== 'ready' || status !== 'disconnected') return
    if (launchStartedRef.current === launchKey) return
    launchStartedRef.current = launchKey
    void connect().finally(() => setFinishedLaunch(launchKey))
  // connect intentionally reads the state hydrated from this launch.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launch, launchKey, open, serviceClient, serviceState, status])

  useEffect(() => {
    if (!openRemoteWithoutBootstrap || status !== 'error') return
    launchStartedRef.current = ''
    setFinishedLaunch('')
    updateStatus('disconnected')
  // Changing the collision policy deliberately retries the same linked room.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRemoteWithoutBootstrap, status])

  const disconnect = async () => {
    if (clientRef.current?.flushRecovery && !await clientRef.current.flushRecovery()) return
    if (uncheckpointed && !window.confirm('Leave this live session without checkpointing its latest changes?')) return
    onSaveGuardChange?.(null)
    onEditorBindingChange?.(null)
    clientRef.current?.destroy()
    clientRef.current = null
    setConnectionReady(false)
    setRenewingSession(false)
    setCollaborators([])
    setActiveRole(null)
    onRoleChange?.(null)
    checkpointedSourceRef.current = source
    onSessionStateChange?.(false)
    updateCheckpointState(false)
    updateStatus('disconnected')
  }

  const changeAccount = async () => {
    if (connectionPendingRef.current || changingAccountRef.current) return
    changingAccountRef.current = true
    const previous = clientRef.current
    const previousServiceState = serviceState
    setServiceState('loading')
    try {
      if (previous?.flushRecovery && !await previous.flushRecovery()) {
        setDetail('Your offline recovery could not be saved. Keep this session open and retry before changing accounts.')
        setServiceState(previousServiceState)
        return
      }
      if (!mountedRef.current || clientRef.current !== previous) return
      // Clear the identity before destroying its transport so late callbacks
      // cannot reactivate the expired session. Its durable journal is retained.
      clientRef.current = null
      previous?.destroy()
      if (previous) setRenewingSession(true)
      onSaveGuardChange?.(null)
      onEditorBindingChange?.(null)
      setConnectionReady(false)
      setCollaborators([])
      setActiveRole(null)
      onRoleChange?.(null)
      // Keep the manuscript in collaboration mode while renewing credentials:
      // returning to ordinary local autosave is an explicit Leave operation.
      updateStatus('disconnected')
      setServiceClient(null)
      setServiceState('idle')
      setProfile(null)
      setWorkspaces([])
      setProjects([])
      setToken('')
      accessTokenRef.current = null
    } catch (error) {
      if (mountedRef.current) {
        setDetail(error instanceof Error ? error.message : String(error))
        setServiceState(previousServiceState)
      }
    } finally { changingAccountRef.current = false }
  }

  const shareUpdatedResources = async () => {
    const client = clientRef.current
    if (!client || !loadResources || sharingResources || (activeRole !== 'owner' && activeRole !== 'editor')) return
    setSharingResources(true)
    setDetail('')
    try {
      const resources = await loadResources(true)
      if (clientRef.current !== client) throw new Error('The collaboration session changed before resources could be shared.')
      client.publishResources(resources)
      if (client.flushRecovery) await client.flushRecovery()
      setDetail('Updated figures and references shared with this manuscript.')
    } catch (error) { setDetail(error instanceof Error ? error.message : String(error)) }
    finally { setSharingResources(false) }
  }

  const checkpoint = async () => {
    const client = clientRef.current
    if (!client || checkpointing || activeRole !== 'owner') return
    setCheckpointing(true)
    setDetail('')
    try {
      if (prepareCheckpointSource) {
        const current = client.createCheckpoint()
        const working = workingReviewSource(current.source)
        const prepared = prepareCheckpointSource(working)
        if (prepared !== working) {
          const canonical = client.publishPortableSource(prepared)
          onRemoteSource(canonical)
        }
      }
      const next = client.createCheckpoint()
      await onCheckpoint(next)
      checkpointedSourceRef.current = workingReviewSource(next.source)
      updateCheckpointState(client.collaboration.revisionToken() !== next.revision)
    } catch (error) {
      setDetail(error instanceof Error ? error.message : String(error))
    } finally {
      setCheckpointing(false)
    }
  }

  if (!open) return null
  if (launch && finishedLaunch !== launchKey && !connectionReady) {
    const paper = launch.projects.find(project => project.id === launch.projectId)
    return <PaperLoading modal title={paper?.name} message="Syncing your paper…" />
  }
  const canCheckpoint = activeRole === 'owner'

  return (
    <div className="modal-backdrop collaboration-backdrop" onMouseDown={onClose}>
      <div className="collaboration-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="Online collaboration">
        <header className="collaboration-head">
          <div><span className="eyebrow">DraftMatter Cloud beta</span><h2>{connected ? 'Working together' : 'Join a workspace'}</h2><p>Live review stays portable. Browser collaborators cannot run code, access local files, use Git, or invoke desktop renderers.</p></div>
          <button className="icon-button" onClick={onClose} aria-label="Close collaboration"><Icon name="close" /></button>
        </header>

        {connected ? (
          <div className="collaboration-connected">
            <div className="collaboration-room"><span className="collaboration-live-dot" /><span><strong>{workspaceId} / {projectId}</strong><small>{activeRole ? `${activeRole[0].toUpperCase()}${activeRole.slice(1)} access · ` : ''}{uncheckpointed ? 'Live changes are waiting for an owner checkpoint' : 'Live state matches the latest owner checkpoint'}</small></span></div>
            <section aria-label="People in this manuscript">
              <span className="collaboration-section-label">Here now · {collaborators.length}</span>
              <div className="collaboration-people">
                {collaborators.map((collaborator) => (
                  <div key={`${collaborator.userId}:${collaborator.clientId}`}><i style={{ background: collaborator.color ?? '#617f73' }}>{collaborator.name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2)}</i><span><strong>{collaborator.name}</strong><small>{collaborator.userId === userId ? `You · ${activeRole ?? 'online'}` : 'Online'}</small></span></div>
                ))}
              </div>
            </section>
            <div className="collaboration-note"><Icon name="check" size={16} /><span>Offline edits reconnect through Yjs. Incompatible review decisions pause checkpointing until they are explicitly resolved.</span></div>
            {loadResources && (activeRole === 'owner' || activeRole === 'editor') && <div className="collaboration-checkpoint"><span><strong>Figures and references</strong><small>Share an updated local snapshot explicitly. Joining and typing keep the existing shared resources.</small></span><button onClick={() => void shareUpdatedResources()} disabled={sharingResources}>{sharingResources ? 'Sharing…' : 'Share updated figures & references'}</button></div>}
            {serviceClient && activeProjectWorkspace && profile && <CollaborationReviewPanel client={serviceClient} workspace={activeProjectWorkspace} projectId={projectId} currentUserId={profile.userId} />}
            {serviceClient && activeWorkspace?.role === 'owner' && activeProject && profile &&
              <ReviewerInvitations client={serviceClient} workspace={activeWorkspace} paper={activeProject} currentUserId={profile.userId} inEditor />}
            {fileService && (onOpenProjectFiles
              ? <div className="collaboration-checkpoint"><span><strong>Project files</strong><small>Browse shared data and saved file versions in the project workspace.</small></span><button onClick={onOpenProjectFiles}>Browse project files</button></div>
              : <ProjectFilesPanel {...fileService} />)}
            {serviceClient && activeWorkspace?.role === 'owner' && profile && <CollaborationAccessPanel client={serviceClient} workspace={activeWorkspace} projectId={projectId} currentUserId={profile.userId} projects={projects} />}
            <div className={`collaboration-checkpoint ${uncheckpointed ? 'pending' : ''}`}>
              <span><strong>{checkpointMode === 'working-tree' ? 'Owner-controlled working tree' : 'Portable owner copy'}</strong><small>{canCheckpoint ? (checkpointMode === 'working-tree' ? `Write deterministic review state to ${checkpointTarget}. Git remains a separate explicit action.` : `Download deterministic review state as ${checkpointTarget}.`) : 'Only this manuscript’s owner can materialize the live state as a portable checkpoint.'}</small></span>
              <button onClick={() => void checkpoint()} disabled={!canCheckpoint || !uncheckpointed || checkpointing}>{checkpointing ? 'Checkpointing…' : !canCheckpoint ? 'Owner checkpoint only' : uncheckpointed ? (checkpointMode === 'working-tree' ? 'Checkpoint to project' : 'Download checkpoint') : 'Checkpoint current'}</button>
            </div>
            {detail && <div className="collaboration-error" role="alert">{detail}</div>}
            {recoveryWarning && <div className="collaboration-error" role="alert">{recoveryWarning}</div>}
            <footer><button className="secondary" onClick={() => void disconnect()}>Leave session</button><button onClick={onClose}>{activeRole === 'viewer' ? 'Continue reading' : activeRole === 'commenter' ? 'Continue reviewing' : 'Continue writing'}</button></footer>
          </div>
        ) : (
          <form onSubmit={(event) => { event.preventDefault(); void connect() }}>
            <div className="collaboration-service-fields"><label><span>Service URL</span><input value={url} onChange={(event) => { setUrl(event.target.value); setServiceClient(null); setServiceState('idle') }} placeholder="https://collab.example.org" inputMode="url" autoCapitalize="none" spellCheck={false} required disabled={serviceState === 'ready'} /><small>Remote services require encrypted HTTPS/WSS transport.</small></label><label><span>Short-lived access token</span><input type="password" value={token} onChange={(event) => { setToken(event.target.value); accessTokenRef.current = event.target.value; setServiceClient(null); setServiceState('idle') }} autoComplete="one-time-code" required={false} disabled={serviceState === 'ready'} /><small>Advanced fallback · held in memory and cleared from this form after connection.</small></label><button type="button" className="collaboration-discover" onClick={() => void discoverWorkspaces()} disabled={!token || serviceState === 'loading'}>{serviceState === 'loading' ? 'Checking account…' : serviceState === 'ready' ? 'Account ready' : 'Use access token'}</button></div>
            {invitationToken && !serviceClient && <div className="collaboration-invitation-pending"><Icon name="message" size={16} /><span><strong>Guest invitation ready</strong><small>Sign in to verify your identity, then accept the one-use invitation.</small></span></div>}
            {canUseBrowserSignIn && !serviceClient && <div className="collaboration-oidc"><span><Icon name="users" size={16} /><span><strong>Workspace account</strong><small>Authorization Code + PKCE · no password is shared with DraftMatter</small></span></span><button type="button" onClick={() => void signIn()} disabled={serviceState === 'loading' || url === 'https://' || url === 'wss://'}>{serviceState === 'loading' ? 'Opening sign-in…' : 'Sign in securely'}</button></div>}

            {serviceClient ? <div className="collaboration-workspace-browser">
              <div className="collaboration-account"><Icon name="check" size={15} /><span><strong>{profile?.displayName ?? profile?.email ?? profile?.userId ?? 'Authenticated account'}</strong><small>{workspaces.length ? `${workspaces.length} accessible workspace${workspaces.length === 1 ? '' : 's'}` : 'No workspace yet · create one below'}</small></span><button type="button" disabled={serviceState === 'loading' || connectionPendingRef.current} onClick={() => void changeAccount()}>Change</button></div>
              {workspaces.length > 0 && <div className="collaboration-fields"><label><span>Workspace</span><select value={workspaceId} onChange={(event) => void chooseWorkspace(event.target.value)} required>{workspaces.map((workspace) => <option value={workspace.id} key={workspace.id}>{workspace.name} · {workspace.reviewOnly ? 'External review' : workspace.role}</option>)}</select></label><label><span>Project</span><select value={projectId} onChange={(event) => setProjectId(event.target.value)} required>{projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select><small>{projects.length ? 'Joining synchronizes this portable manuscript.' : 'Create a project to publish this manuscript.'}</small></label></div>}
              <div className="collaboration-browser-actions"><button type="button" onClick={() => setCreateMode(createMode === 'workspace' ? null : 'workspace')}><Icon name="plus" size={13} />Workspace</button><button type="button" onClick={() => setCreateMode(createMode === 'project' ? null : 'project')} disabled={!workspaceId || activeWorkspace?.reviewOnly}><Icon name="plus" size={13} />Project</button></div>
              {createMode === 'workspace' && <div className="collaboration-create-row"><label><span>Workspace name</span><input value={newWorkspaceName} onChange={(event) => { setNewWorkspaceName(event.target.value); setNewWorkspaceId(portableId(event.target.value, 'workspace')) }} placeholder="Forest systems lab" /></label><label><span>Portable ID</span><input value={newWorkspaceId} onChange={(event) => setNewWorkspaceId(event.target.value)} autoCapitalize="none" spellCheck={false} /></label><button type="button" onClick={() => void createWorkspace()} disabled={!newWorkspaceName.trim()}>Create</button></div>}
              {createMode === 'project' && <div className="collaboration-create-row"><label><span>Project name</span><input value={newProjectName} onChange={(event) => { setNewProjectName(event.target.value); setNewProjectId(portableId(event.target.value, 'manuscript')) }} /></label><label><span>Portable ID</span><input value={newProjectId} onChange={(event) => setNewProjectId(event.target.value)} autoCapitalize="none" spellCheck={false} /></label><button type="button" onClick={() => void createProject()} disabled={!newProjectName.trim() || !workspaceId}>Create</button></div>}
              <div className="collaboration-accept"><input value={invitationToken} onChange={(event) => setInvitationToken(event.target.value)} placeholder="Have an invitation token?" aria-label="Invitation token" /><button type="button" onClick={() => void acceptInvitation()} disabled={!invitationToken.trim()}>Accept</button></div>
            </div> : <div className="collaboration-fields"><label><span>Workspace ID</span><input value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)} placeholder="forest-lab" autoCapitalize="none" spellCheck={false} required /></label><label><span>Project ID</span><input value={projectId} onChange={(event) => setProjectId(event.target.value)} placeholder="canopy-paper" autoCapitalize="none" spellCheck={false} required /></label></div>}

            <div className="collaboration-fields"><label><span>Your name</span><input value={name} onChange={(event) => setName(event.target.value)} required /></label><label><span>Author ID</span><input value={userId} onChange={(event) => setUserId(event.target.value)} autoCapitalize="none" spellCheck={false} required readOnly={Boolean(profile)} /><small>{profile ? 'Bound to the authenticated account.' : 'Used for portable review attribution.'}</small></label></div>
            {detail && <div className="collaboration-error" role="alert">{detail}</div>}
            {bootstrapCollision && <div className="collaboration-bootstrap-recovery"><strong>Choose which draft to keep open</strong><p>The remote draft already contains content. The local manuscript was not uploaded or replaced.</p><div><button type="button" onClick={() => setOpenRemoteWithoutBootstrap(true)}>Open remote draft</button><button type="button" onClick={() => { onKeepLocalSeparate?.(); onClose() }}>Keep local project separate</button></div></div>}
            <footer><button type="button" className="secondary" onClick={onClose}>Cancel</button>{(clientRef.current || renewingSession) && <button type="button" className="secondary" disabled={serviceState === 'loading' || connectionPendingRef.current} onClick={() => void disconnect()}>Leave session</button>}<button type="submit" disabled={status === 'connecting' || !workspaceId || !projectId || (!token && !serviceClient)}>{status === 'connecting' ? 'Connecting…' : projects.length === 0 && serviceClient ? 'Create a project first' : 'Join workspace'}</button></footer>
          </form>
        )}
      </div>
    </div>
  )
}
