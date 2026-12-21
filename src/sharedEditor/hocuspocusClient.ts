import { collaborationJournalKey, createCollaborationJournal, retainCollaborativeDocument, type CollaborationJournal } from './collaborationJournal'
import { publishProjectResources, readProjectResources, type ProjectResources } from './projectResources'
import { HocuspocusProvider, type WebSocketStatus } from '@hocuspocus/provider'
import {
  CollaborativeDocument,
  type ActiveCollaborator,
  type CollaboratorPresence,
} from './collaboration'
import {
  createCollaborationCheckpoint,
  projectCollaborationPortableSource,
  type CollaborationCheckpoint,
} from './collaborationCheckpoint'
import {
  COLLABORATIVE_PROSEMIRROR_ROOT,
  reconcileCollaborativeProseMirrorDocument,
  setCollaborativeEditorPresence,
  type CollaborativeEditorBinding,
} from './prosemirrorCollaboration'
import { COLLABORATIVE_REVIEW_ORIGIN, CollaborativeReviewBinding } from './collaborativeReview'
import { collaborationSocketCredential } from './collaborationProtocol'
import { parseStructuredManuscript } from '../structuredManuscript'

export type CollaborationClientStatus = 'connecting' | 'connected' | 'disconnected' | 'error'

export interface CollaborationClientOptions {
  url: string
  workspaceId: string
  projectId: string
  token: string | (() => string | Promise<string>)
  bootstrapSource: string
  canBootstrap?: boolean
  requireEmptyForBootstrap?: boolean
  presence: CollaboratorPresence
  timeoutMs?: number
  signal?: AbortSignal
  onStatus?: (status: CollaborationClientStatus, detail?: string) => void
  onPortableSource?: (source: string) => void
  resources?: ProjectResources
  /** Read local files only after an empty room has been confirmed and bootstrap authorized. */
  resourceProvider?: () => Promise<ProjectResources>
  onResources?: (resources: ProjectResources) => void
  onRecoveryWarning?: (message: string) => void
  journal?: CollaborationJournal
  onCollaborators?: (collaborators: ActiveCollaborator[]) => void
}

const SAFE_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/
const LOCAL_ORIGIN = 'draftmatter-local-portable-source'

// Peers receive each other's cursors from the server. Echoing those updates
// after its batching delay can republish a cursor after its owner has left.
class AuthenticatedPresenceProvider extends HocuspocusProvider {
  override awarenessUpdateHandler(changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) {
    const ownId = this.document.clientID
    for (const kind of ['added', 'updated', 'removed'] as const) {
      if (changes[kind].includes(ownId)) {
        super.awarenessUpdateHandler({ added: [], updated: [], removed: [], [kind]: [ownId] }, origin)
        return
      }
    }
  }
}

export function validateCollaborationServiceUrl(value: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('Enter a valid collaboration WebSocket URL.')
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && loopback)) {
    throw new Error('Collaboration requires wss://, except for a localhost development service.')
  }
  url.hash = ''
  url.search = ''
  return url.toString().replace(/\/$/, '')
}

function documentName(workspaceId: string, projectId: string) {
  if (!SAFE_ID.test(workspaceId) || !SAFE_ID.test(projectId)) throw new Error('Workspace and project IDs must use safe portable identifiers.')
  return `${workspaceId}:${projectId}`
}

export function bootstrapCollaborationSource(collaboration: CollaborativeDocument, source: string, canBootstrap = true, requireEmpty = false) {
  if (collaboration.source || collaboration.snapshot().authors.length > 0) {
    if (requireEmpty) throw new Error('The collaborative draft already contains content. DraftMatter did not overwrite it.')
    return false
  }
  if (!canBootstrap) throw new Error('The manuscript has not been initialized by its owner yet.')
  collaboration.reconcilePortableSource(source, 'collaboration-bootstrap')
  return true
}

export async function initializeCollaborationSource(collaboration: CollaborativeDocument, options: {
  source: string
  canBootstrap: boolean
  requireEmpty?: boolean
  resources?: ProjectResources
  resourceProvider?: () => Promise<ProjectResources>
}) {
  const initialized = Boolean(collaboration.source || collaboration.snapshot().authors.length)
  if (initialized || !options.canBootstrap) return bootstrapCollaborationSource(collaboration, options.source, options.canBootstrap, options.requireEmpty)
  const resources = await options.resourceProvider?.() ?? options.resources
  // Validate before mutating the room: a failed resource import must leave it empty.
  if (resources) {
    const staging = new CollaborativeDocument()
    try { publishProjectResources(staging.doc, resources) } finally { staging.destroy() }
  }
  let bootstrapped = false
  collaboration.doc.transact(() => {
    // A peer may have initialized the room while the filesystem read was pending.
    bootstrapped = bootstrapCollaborationSource(collaboration, options.source, options.canBootstrap, options.requireEmpty)
    if (bootstrapped && resources) publishProjectResources(collaboration.doc, resources)
  }, 'collaboration-bootstrap')
  return bootstrapped
}

export class HocuspocusCollaborationClient {
  readonly collaboration: CollaborativeDocument
  readonly editorBinding: CollaborativeEditorBinding
  private readonly provider: HocuspocusProvider
  private readonly stopUpdate: () => void
  private readonly awarenessHandler: () => void
  private lastPortableSource = ''
  private resourceHandler?: () => void
  private beforeUnload?: (event: BeforeUnloadEvent) => void
  private recovery?: Awaited<ReturnType<typeof retainCollaborativeDocument>>
  private readonly onRecoveryWarning?: (message: string) => void

  private constructor(collaboration: CollaborativeDocument, provider: HocuspocusProvider, options: CollaborationClientOptions) {
    this.collaboration = collaboration
    this.onRecoveryWarning = options.onRecoveryWarning
    this.editorBinding = {
      document: collaboration.doc,
      awareness: collaboration.awareness,
      user: { id: options.presence.userId, name: options.presence.name, color: options.presence.color ?? '#617f73' },
      publishPortableSource: (source) => this.publishPortableSource(source),
      flushPendingUpdates: () => provider.flushPendingUpdates(),
      portableSourceIsProjection: true,
      review: new CollaborativeReviewBinding(
        collaboration,
        (source, operation) => {
          // The deciding writer publishes the editor text and the review decision atomically.
          // Otherwise every peer can independently insert the same accepted wording into Yjs.
          // Message edits update the projection cache only. Even a round-trip
          // through the parser can change the protected rich-text fragment.
          if (operation === 'decision' && collaboration.doc.getXmlFragment(COLLABORATIVE_PROSEMIRROR_ROOT).length) {
            reconcileCollaborativeProseMirrorDocument(this.editorBinding, parseStructuredManuscript(source).document)
          }
          this.lastPortableSource = source
        },
        () => provider.flushPendingUpdates(),
      ),
    }
    this.provider = provider
    this.stopUpdate = collaboration.onPortableUpdate((origin) => {
      if (origin === LOCAL_ORIGIN || origin === COLLABORATIVE_REVIEW_ORIGIN || origin === 'collaboration-bootstrap') return
      try {
        const source = projectCollaborationPortableSource(collaboration)
        this.lastPortableSource = source
        options.onPortableSource?.(source)
      } catch (error) {
        options.onStatus?.('error', error instanceof Error ? error.message : String(error))
      }
    })
    this.awarenessHandler = () => options.onCollaborators?.(collaboration.activeCollaborators())
    collaboration.awareness.on('change', this.awarenessHandler)
  }

  static async connect(options: CollaborationClientOptions) {
    options.signal?.throwIfAborted()
    const url = validateCollaborationServiceUrl(options.url)
    const name = documentName(options.workspaceId, options.projectId)
    if (typeof options.token === 'string' && (!options.token.trim() || options.token.length > 16_384)) throw new Error('A valid short-lived collaboration token is required.')
    const collaboration = new CollaborativeDocument()
    const journal = options.journal ?? createCollaborationJournal(collaborationJournalKey(url, options.workspaceId, options.projectId, options.presence.userId))
    let recovery: Awaited<ReturnType<typeof retainCollaborativeDocument>>
    try {
      recovery = await retainCollaborativeDocument(collaboration.doc, journal, (message) => {
        if (options.onRecoveryWarning) options.onRecoveryWarning(message)
        else options.onStatus?.('error', message)
      })
    } catch (error) {
      collaboration.destroy()
      throw error
    }
    if (options.signal?.aborted) {
      recovery.close()
      collaboration.destroy()
      options.signal.throwIfAborted()
    }
    collaboration.setLocalPresence(options.presence)
    setCollaborativeEditorPresence(collaboration.awareness, {
      id: options.presence.userId,
      name: options.presence.name,
      color: options.presence.color ?? '#617f73',
    })
    options.onStatus?.('connecting')

    let resolveSync!: () => void
    let rejectSync!: (error: Error) => void
    const synced = new Promise<void>((resolve, reject) => {
      resolveSync = resolve
      rejectSync = reject
    })
    let roomSynced = false
    let initialized = false
    let roomCloseReason: string | undefined
    const requireRoom = () => {
      options.signal?.throwIfAborted()
      if (!roomSynced) throw new Error(roomCloseReason || 'The collaborative room disconnected before initialization completed. Your local recovery is preserved.')
    }
    const providerOptions = {
      url,
      name,
      token: async () => collaborationSocketCredential(typeof options.token === 'function' ? await options.token() : options.token),
      document: collaboration.doc,
      awareness: collaboration.awareness,
      flushDelay: 120,
      onSynced: ({ state }: { state: boolean }) => {
        roomSynced = state
        if (state) {
          roomCloseReason = undefined
          resolveSync()
          if (initialized) options.onStatus?.('connected')
        } else options.onStatus?.('connecting')
      },
      onAuthenticationFailed: ({ reason }: { reason: string }) => {
        const message = !reason || reason === 'permission-denied'
          ? 'Shared editing was denied. Check your sign-in, project access, and that the app and collaboration server are up to date.'
          : reason
        roomSynced = false
        options.onStatus?.('error', message)
        rejectSync(new Error(message))
      },
      // Hocuspocus can close one room while its multiplexed WebSocket stays open.
      // Keep the document and journal alive, but stop advertising a usable session.
      onClose: ({ event }: { event: { reason?: string } }) => {
        roomSynced = false
        roomCloseReason = event.reason || 'The collaborative room disconnected. Your local changes remain in offline recovery.'
        options.onStatus?.('disconnected', roomCloseReason)
        if (!initialized) rejectSync(new Error(roomCloseReason))
      },
      onStatus: ({ status }: { status: WebSocketStatus }) => {
        if (status === 'connected') options.onStatus?.(initialized && roomSynced ? 'connected' : 'connecting')
        else {
          roomSynced = false
          options.onStatus?.(status === 'disconnected' ? 'disconnected' : 'connecting')
        }
      },
    } as ConstructorParameters<typeof HocuspocusProvider>[0]
    const provider = new AuthenticatedPresenceProvider(providerOptions)
    const client = new HocuspocusCollaborationClient(collaboration, provider, options)
    client.recovery = recovery
    client.beforeUnload = (event) => {
      if (recovery.unsafeToClose || provider.hasUnsyncedChanges) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', client.beforeUnload)
    client.resourceHandler = () => {
      try { options.onResources?.(readProjectResources(collaboration.doc)) } catch (error) { options.onStatus?.('error', error instanceof Error ? error.message : String(error)) }
    }
    collaboration.doc.getMap('draftmatter:resources').observe(client.resourceHandler)
    const timeout = window.setTimeout(() => rejectSync(new Error('The collaboration service did not synchronize in time.')), options.timeoutMs ?? 10_000)
    const abort = () => {
      provider.disconnect()
      rejectSync(new Error('The collaboration session ended.'))
    }
    options.signal?.addEventListener('abort', abort)
    try {
      await synced
      window.clearTimeout(timeout)
      requireRoom()
      await initializeCollaborationSource(collaboration, {
        source: options.bootstrapSource,
        canBootstrap: options.canBootstrap === true,
        requireEmpty: !recovery.recovered && options.requireEmptyForBootstrap === true,
        resources: options.resources,
        resourceProvider: options.resourceProvider,
      })
      requireRoom()
      client.resourceHandler()
      await recovery.flush()
      requireRoom()
      options.onRecoveryWarning?.(recovery.unsafeToClose ? 'Offline recovery could not be saved. Keep this window open until your changes synchronize.' : '')
      const source = projectCollaborationPortableSource(collaboration)
      client.lastPortableSource = source
      options.onPortableSource?.(source)
      options.onCollaborators?.(collaboration.activeCollaborators())
      initialized = true
      options.onStatus?.('connected')
      return client
    } catch (error) {
      window.clearTimeout(timeout)
      client.destroy()
      options.onStatus?.('error', error instanceof Error ? error.message : String(error))
      throw error
    } finally { options.signal?.removeEventListener('abort', abort) }
  }

  publishPortableSource(source: string) {
    if (source === this.lastPortableSource) return this.lastPortableSource
    this.collaboration.reconcilePortableSource(source, LOCAL_ORIGIN)
    this.lastPortableSource = projectCollaborationPortableSource(this.collaboration)
    return this.lastPortableSource
  }

  publishResources(resources: ProjectResources) { publishProjectResources(this.collaboration.doc, resources) }

  async flushRecovery() {
    await this.recovery?.flush()
    const safe = !this.recovery?.unsafeToClose
    this.onRecoveryWarning?.(safe ? '' : 'Offline recovery could not be saved. Keep this window open until your changes synchronize.')
    return safe
  }

  createCheckpoint(): CollaborationCheckpoint {
    const checkpoint = createCollaborationCheckpoint(this.collaboration)
    return checkpoint
  }

  disconnect() {
    this.provider.disconnect()
  }

  destroy() {
    this.stopUpdate()
    if (this.beforeUnload) window.removeEventListener('beforeunload', this.beforeUnload)
    if (this.resourceHandler) this.collaboration.doc.getMap('draftmatter:resources').unobserve(this.resourceHandler)
    this.recovery?.close()
    this.collaboration.awareness.off('change', this.awarenessHandler)
    this.provider.destroy()
    this.collaboration.destroy()
  }
}
