// @vitest-environment jsdom
import { Blob } from 'node:buffer'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import App from './App'
import { desktopHost, projectAssetHash, type ProjectSnapshot, type ProjectSyncStateSnapshot } from './desktopHost'
import { sourceHash } from './document'
import { initialSyncFiles, persistSyncSelection, selectedSyncResources } from './initialSyncFiles'
import { PROJECT_FILE_CHUNK_BYTES, PROJECT_FILE_QUOTA_BYTES } from './collaboration/projectFiles'
import { initializeCollaborationSource } from './sharedEditor/hocuspocusClient'
import { CollaborativeDocument } from './sharedEditor/collaboration'
import { projectCollaborationPortableSource } from './sharedEditor/collaborationCheckpoint'
import { CollaborationServiceClient } from './collaboration/serviceClient'
import type { CollaborationDialogProps, CollaborationFileService } from './CollaborationDialog'
import type { CollaborativeEditorBinding } from './sharedEditor'
import type { ProjectSyncRemoteOptions } from './projectSyncRemote'
import { publishProjectResources, readProjectResources, sharedImage } from './sharedEditor/projectResources'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const originalSource = '# A selectively synchronized paper\n\nThe common manuscript version.\n'
const onlineSource = '# A selectively synchronized paper\n\nA collaborator updated this manuscript online.\n'
const scope = { serviceUrl: 'https://collab.example.test', workspaceId: 'lab', projectId: 'paper' }
const project: ProjectSnapshot = {
  root: '/research/selective-app',
  config: { schemaVersion: 1, name: 'Selective paper', mainDocument: 'paper.qmd', citationStyle: 'draftmatter-author-date', citationLocale: 'en-US', collaboration: { schemaVersion: 1, ...scope } },
  documents: [{ path: 'paper.qmd', kind: 'manuscript', bytes: encoder.encode(originalSource).length, hash: sourceHash(originalSource), modifiedMs: 1 }],
  bibliographies: [],
}
let local = new Map<string, Uint8Array>()
let remote = new Map<string, { bytes: Uint8Array; versionId: string }>()
let stored: ProjectSyncStateSnapshot
let stateRevision = 0
let version = 10
let liveSource: string
let binding: CollaborativeEditorBinding
let awareness: Awareness
let fileService: CollaborationFileService
let remoteWrites: Array<{ path: string; bytes: Uint8Array; expectedVersionId: string | null }>
let syncOptions: ProjectSyncRemoteOptions
let dialogProps: CollaborationDialogProps

vi.mock('./ProjectFilesPanel', () => ({ ProjectFilesPanel: () => <div>Shared data file versions</div> }))
vi.mock('./CollaborationDialog', () => ({ CollaborationDialog: (props: CollaborationDialogProps) => { dialogProps = props; return props.open ? <button onClick={() => {
  props.onSessionStateChange?.(true)
  props.onRoleChange?.('editor')
  props.onStatus('connected')
  props.onRemoteSource(liveSource)
  props.onEditorBindingChange?.(binding)
  props.onFileServiceChange?.(fileService)
  props.onConnected?.()
}}>Connect test collaboration</button> : null } }))
// Keep the real live-text revisions and preview checks. Only the file server is in memory.
async function fileVersion(path: string, { versionId, bytes }: { versionId: string; bytes: Uint8Array }) {
  return {
    id: versionId, path, size: bytes.length, mediaType: 'application/octet-stream',
    createdAt: '2026-11-13T10:00:00Z', createdBy: 'alice', chunkSize: PROJECT_FILE_CHUNK_BYTES,
    parts: [{ partNumber: 1, size: bytes.length, sha256: (await projectAssetHash(bytes)).slice(7) }],
  }
}
const fileApi: ProjectSyncRemoteOptions['api'] = {
  currentUserId: 'alice',
  async catalogue() {
    const files = await Promise.all([...remote].map(([path, file]) => fileVersion(path, file)))
    return { files, uploads: [], heads: files.map(({ path, id }) => ({ path, versionId: id, deleted: false })),
      quota: { limitBytes: PROJECT_FILE_QUOTA_BYTES, usedBytes: 0, reservedBytes: 0 } }
  },
  async readPart({ path, id }) {
    const file = remote.get(path)
    if (!file || file.versionId !== id) throw new Error('The online version changed.')
    return Uint8Array.from(file.bytes)
  },
  async transfer(source, path, { expectedVersionId = null } = {}) {
    const bytes = new Uint8Array(await source.slice(0, source.size).arrayBuffer())
    if ((remote.get(path)?.versionId ?? null) !== expectedVersionId) throw new Error('The online version changed.')
    remoteWrites.push({ path, bytes, expectedVersionId })
    const file = { bytes, versionId: `file-${++version}` }
    remote.set(path, file)
    return fileVersion(path, file)
  },
  cancel: vi.fn(),
}
vi.mock(import('./projectSyncRemote'), async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, ProjectSyncRemoteAdapter: class extends actual.ProjectSyncRemoteAdapter {
    constructor(options: ProjectSyncRemoteOptions) {
      super({ ...options, api: fileApi })
      syncOptions = options
    }
  } }
})

async function until(predicate: () => boolean, timeout = 4000) {
  const limit = Date.now() + timeout
  while (!predicate()) {
    if (Date.now() >= limit) throw new Error('Sync panel: ' + document.querySelector('[aria-label="Selective synchronization"]')?.textContent)
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 10)) })
  }
}

describe('selective synchronization in the actual app', () => {
  let container: HTMLDivElement
  let root: Root
  let availability: boolean
  beforeEach(async () => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    // jsdom's TextEncoder returns Node arrays. Match their realm for the real
    // transport's byte checks and provide Blob.arrayBuffer for file uploads.
    vi.stubGlobal('Uint8Array', encoder.encode().constructor)
    vi.stubGlobal('Blob', Blob)
    localStorage.clear()
    availability = desktopHost.available; desktopHost.available = true
    local = new Map([['paper.qmd', encoder.encode(originalSource)], ['data/input.csv', encoder.encode('common data')]])
    remote = new Map([['data/input.csv', { bytes: encoder.encode('common data'), versionId: 'file-data-common' }]])
    remoteWrites = []; version = 10; stateRevision = 0; liveSource = originalSource
    const paperHash = await projectAssetHash(encoder.encode(originalSource))
    stored = { revision: null, state: { schemaVersion: 1, scope, paused: false, trackedPaths: ['data/input.csv', 'paper.qmd'], excludedPaths: [], baselines: { 'paper.qmd': { localHash: paperHash, remoteVersionId: `live-text:${paperHash.slice(7)}` }, 'data/input.csv': { localHash: await projectAssetHash(encoder.encode('common data')), remoteVersionId: 'file-data-common' } } } }
    const sharedDocument = new Y.Doc()
    awareness = new Awareness(sharedDocument)
    binding = { document: sharedDocument, awareness, user: { id: 'alice', name: 'Alice', color: '#617f73' }, publishPortableSource: (source) => source }
    const client = new CollaborationServiceClient(scope.serviceUrl, async () => 'token')
    fileService = { client, workspace: { id: 'lab', name: 'Lab', role: 'editor', createdAt: '2026-11-13T10:00:00Z' }, projectId: 'paper', currentUserId: 'alice' }
    vi.spyOn(desktopHost, 'readDocument').mockImplementation(async (_root, path) => { const bytes = local.get(path)!; return { path, content: decoder.decode(bytes), hash: sourceHash(decoder.decode(bytes)), modifiedMs: 1 } })
    vi.spyOn(desktopHost, 'readCitationLock').mockResolvedValue(null)
    vi.spyOn(desktopHost, 'readCitationCache').mockResolvedValue(null)
    vi.spyOn(desktopHost, 'readExecutionManifests').mockResolvedValue([])
    vi.spyOn(desktopHost, 'readProjectAssets').mockResolvedValue([])
    vi.spyOn(desktopHost, 'terminateKernel').mockResolvedValue(true)
    vi.spyOn(desktopHost, 'documentStatus').mockImplementation(async (_root, path) => ({ kind: 'current', hash: sourceHash(decoder.decode(local.get(path)!)), modifiedMs: 1 }))
    vi.spyOn(desktopHost, 'assistantConnectionsStatus').mockResolvedValue({ ok: true, scope: 'device', clients: [] })
    vi.spyOn(desktopHost, 'agentIntegrationStatus').mockResolvedValue({ schemaVersion: 2, protocolVersion: '1.0', projectEnabled: false, instructionsReady: false, portableSkillReady: false, portableSkillFallback: false, manifestReady: false, localAdapters: [], repairCommand: '', doctorCommand: '', notes: [] })
    vi.spyOn(desktopHost, 'executionTrustStatus').mockResolvedValue({ trusted: false, scope: 'session', warning: 'No code runs in this test.' })
    vi.spyOn(desktopHost, 'listProjectFiles').mockImplementation(async () => ({ files: [...local].map(([path, bytes]) => ({ path, bytes: bytes.length, modifiedMs: 1 })), truncated: false }))
    vi.spyOn(desktopHost, 'readProjectSyncState').mockImplementation(async () => structuredClone(stored))
    vi.spyOn(desktopHost, 'saveProjectSyncState').mockImplementation(async (request) => {
      if (request.expectedRevision !== stored.revision) throw new Error('The synchronization state changed.')
      stored = { state: structuredClone(request.state), revision: `sha256:${(++stateRevision).toString(16).padStart(64, '0')}` }
      return structuredClone(stored)
    })
    vi.spyOn(desktopHost, 'inspectProjectSyncFiles').mockImplementation(async (_root, paths) => Promise.all(paths.map(async (path) => {
      const bytes = local.get(path)
      return { path, exists: Boolean(bytes), bytes: bytes?.length ?? 0, hash: bytes ? await projectAssetHash(bytes) : null, tooLarge: false, modifiedMs: bytes ? 1 : null }
    })))
    vi.spyOn(desktopHost, 'readProjectSyncFile').mockImplementation(async (_root, path, expectedHash) => {
      const bytes = local.get(path)
      if (!bytes || await projectAssetHash(bytes) !== expectedHash) throw new Error('The local file changed before upload.')
      return { path, bytes: [...bytes], hash: expectedHash }
    })
    vi.spyOn(desktopHost, 'applyProjectSyncFile').mockImplementation(async (request) => {
      const existing = local.get(request.path)
      if ((existing ? await projectAssetHash(existing) : null) !== request.expectedHash) throw new Error('The local file changed before replacement.')
      const bytes = Uint8Array.from(request.bytes); local.set(request.path, bytes)
      return { path: request.path, bytes: bytes.length, hash: await projectAssetHash(bytes), recoveryPath: existing ? '.draftmatter/sync-recovery/original' : null }
    })
    vi.spyOn(desktopHost, 'saveDocument').mockImplementation(async (request) => {
      const previous = local.get(request.path)
      if ((previous ? sourceHash(decoder.decode(previous)) : null) !== request.expectedHash) throw new Error('The manuscript changed.')
      const bytes = encoder.encode(request.content); local.set(request.path, bytes)
      return { path: request.path, bytes: bytes.length, hash: sourceHash(decoder.decode(bytes)), recoveryPath: null }
    })
    container = document.createElement('div'); document.body.append(container); root = createRoot(container)
  })
  afterEach(async () => { await act(async () => root.unmount()); awareness.destroy(); binding.document.destroy(); desktopHost.available = availability; vi.unstubAllGlobals(); vi.restoreAllMocks(); container.remove() })
  const button = (label: string, scope: ParentNode = container) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.getAttribute('aria-label') === label || button.textContent?.trim() === label)!
  async function connectAndOpenFiles(launch = project) {
    await act(async () => root.render(<App desktopProjectLaunch={launch} />))
    await until(() => container.querySelector('.project-switcher-name small')?.textContent === launch.config.mainDocument)
    await act(async () => button('Open online collaboration').click())
    await act(async () => button('Connect test collaboration').click())
    await act(async () => button('Files', container.querySelector('[aria-label="Workspace navigation"]')!).click())
    await until(() => Boolean(container.querySelector('[aria-label="Selective synchronization"]')))
    await act(async () => container.querySelector<HTMLElement>('.project-file-explorer-transfers > summary')!.click())
  }

  it('converts a BibTeX paper once, reopens it, syncs a phone addition and still detects concurrent YAML edits', async () => {
    let source = '---\nbibliography: references.bib\n---\n\nA finding [@sample].\n'
    const bib = '@article{sample, title={A finding}, author={Smith, Sam}, year={2026}}\n@book{uncited, title={Untouched}, year={2020}}\n'
    local = new Map([['paper.md', encoder.encode(source)], ['references.bib', encoder.encode(bib)]])
    remote.clear()
    stored.state = { ...stored.state, trackedPaths: [], baselines: {} }
    const launch: ProjectSnapshot = {
      ...project, config: { ...project.config, mainDocument: 'paper.md' },
      documents: [{ path: 'paper.md', kind: 'manuscript', bytes: source.length, hash: sourceHash(source), modifiedMs: 1 }],
      bibliographies: [{ path: 'references.bib', kind: 'bibliography', bytes: bib.length, hash: sourceHash(bib), modifiedMs: 1 }],
    }
    vi.spyOn(desktopHost, 'readBibliography').mockImplementation(async (_root, path) => {
      if (!local.has(path)) throw new Error('Missing bibliography')
      const content = decoder.decode(local.get(path))
      return { path, content, hash: sourceHash(content), modifiedMs: 1 }
    })
    vi.spyOn(desktopHost, 'acquireCitations').mockImplementation(async request => {
      expect(request.expectedDocumentHash).toBe(sourceHash(source))
      expect(request.expectedBibliographyHash).toBeNull()
      expect(request.bibliographyPath).toBe('references.json')
      expect(request.migrationSources).toEqual([{ path: 'references.bib', hash: sourceHash(bib) }])
      expect(request.bibliographyRecords.map(record => record.id)).toEqual(['sample', 'uncited'])
      const json = JSON.stringify(request.bibliographyRecords, null, 2) + '\n'
      local.set(request.bibliographyPath, encoder.encode(json))
      local.set(request.documentPath, encoder.encode(request.documentContent))
      return { documentHash: sourceHash(request.documentContent), bibliographyHash: sourceHash(json),
        lockHash: 'lock', cacheHash: 'cache', bibliographyPath: request.bibliographyPath, acquired: 2, unchanged: 0 }
    })
    await act(async () => root.render(<App desktopProjectLaunch={{ ...launch, config: { ...launch.config, collaboration: undefined } }} />))
    await until(() => Boolean(button('Convert bibliography…')))
    await act(async () => button('Convert bibliography…').click())
    expect(container.querySelector('.bibliography-dialog')?.textContent).toContain('2 total')
    expect(desktopHost.acquireCitations).not.toHaveBeenCalled()
    await act(async () => button('Convert bibliography').click())
    expect(container.querySelector('.bibliography-dialog')).toBeNull()
    expect(desktopHost.acquireCitations).toHaveBeenCalledOnce()
    expect(decoder.decode(local.get('paper.md'))).toBe(source.replace('references.bib', 'references.json'))
    source = decoder.decode(local.get('paper.md'))
    await act(async () => root.unmount())
    root = createRoot(container)
    launch.bibliographies.push({ path: 'references.json', kind: 'bibliography', bytes: local.get('references.json')!.length, hash: sourceHash(decoder.decode(local.get('references.json'))), modifiedMs: 2 })
    launch.config.citationBibliography = 'references.json'
    const selected = initialSyncFiles(await desktopHost.listProjectFiles(launch.root), source, 'paper.md')
      .filter(file => file.suggested).map(file => file.path)
    expect(selected).toEqual(['paper.md', 'references.json'])
    await persistSyncSelection(launch.root, scope, selected, [])
    const openRoom = async (saved?: Uint8Array) => {
      awareness.destroy()
      binding.document.destroy()
      const room = new CollaborativeDocument()
      if (saved) room.applyUpdate(saved, 'reconnect')
      const created = await initializeCollaborationSource(room, {
        source, canBootstrap: true, requireEmpty: !saved,
        resourceProvider: () => selectedSyncResources(launch.root, scope, source, 'paper.md'),
      })
      expect(created).toBe(!saved)
      expect(readProjectResources(room.doc).citations.map(record => record.citekey)).toEqual(['sample', 'uncited'])
      liveSource = projectCollaborationPortableSource(room)
      awareness = room.awareness
      binding = { ...binding, document: room.doc, awareness, publishPortableSource: (next) => {
        room.reconcilePortableSource(next)
        liveSource = projectCollaborationPortableSource(room)
        return liveSource
      } }
      return room
    }
    const room = await openRoom()
    const row = () => container.querySelector('input[aria-label="Follow paper.md"]')?.closest('li')
    await connectAndOpenFiles(launch)
    const ready = () => Boolean(row()) && button('Sync now')?.disabled === false
    await until(ready)
    expect(row()?.textContent).toContain('Up to date')
    const hash = await projectAssetHash(encoder.encode(source))
    expect(stored.state.baselines['paper.md']).toEqual({ localHash: hash, remoteVersionId: `live-text:${hash.slice(7)}` })
    expect(desktopHost.applyProjectSyncFile).not.toHaveBeenCalled()
    expect(remote.has('references.bib')).toBe(false)
    expect(stored.state.trackedPaths).toEqual(['paper.md', 'references.json'])
    expect(local.has('references.json')).toBe(true)
    expect(liveSource).toBe(source)

    await act(async () => root.unmount())
    await openRoom(room.encodeUpdate())
    root = createRoot(container)
    await connectAndOpenFiles(launch)
    await until(ready)
    expect(row()?.textContent).toContain('Up to date')
    const phone = { citekey: 'phone', type: 'book', source: 'csl-json' as const, title: 'Added from phone', authors: ['Jones'], year: '2026' }
    await act(async () => {
      publishProjectResources(binding.document, { images: [], citations: [phone] })
      dialogProps.onResources?.(readProjectResources(binding.document))
      button('Sync now').click()
    })
    await until(ready)
    const keys = () => JSON.parse(decoder.decode(local.get('references.json'))).map((record: { id: string }) => record.id).sort()
    expect(keys()).toEqual(['phone', 'sample', 'uncited'])
    expect(decoder.decode(local.get('references.bib'))).toBe(bib)
    const updated = source + '\nNew local text.\n'
    local.set('paper.md', encoder.encode(updated))
    await act(async () => button('Sync now').click())
    const updatedHash = await projectAssetHash(encoder.encode(updated))
    await until(ready)
    expect(stored.state.baselines['paper.md'].localHash).toBe(updatedHash)
    expect(liveSource).toBe(updated)

    const shared = updated + '\nNew online text.\n'
    await act(async () => { dialogProps.onRemoteSource(binding.publishPortableSource!(shared)!) })
    await act(async () => button('Sync now').click())
    await until(ready)
    const sharedHash = await projectAssetHash(encoder.encode(shared))
    expect(decoder.decode(local.get('paper.md'))).toBe(shared)
    expect(stored.state.baselines['paper.md'].localHash).toBe(sharedHash)

    const localEdit = shared.replace('references.json', 'local.bib')
    const onlineEdit = shared.replace('references.json', 'online.bib')
    local.set('paper.md', encoder.encode(localEdit))
    await act(async () => { dialogProps.onRemoteSource(binding.publishPortableSource!(onlineEdit)!) })
    await act(async () => button('Sync now').click())
    await until(ready)
    expect(row()?.classList.contains('conflict')).toBe(true)
    expect(liveSource).toBe(onlineEdit)
    expect(decoder.decode(local.get('paper.md'))).toBe(localEdit)
    expect(decoder.decode(local.get('references.bib'))).toBe(bib)
    expect(stored.state.baselines['paper.md'].localHash).toBe(sharedHash)
  })

  it.each([false, true])('converts an already linked project, sharing the full library only with consent (%s)', async share => {
    const source = '---\nbibliography: saved.bib\n---\n\nMy text [@old].\n'
    const bib = '@article{old,title={Older study}, author={Smith, Sam}, year={2026}}\n@book{extra,title={Uncited book}}'
    const launch: ProjectSnapshot = {
      ...project, documents: [{ ...project.documents[0], hash: sourceHash(source) }],
      bibliographies: [{ path: 'saved.bib', kind: 'bibliography', hash: sourceHash(bib), bytes: bib.length, modifiedMs: 1 }],
    }
    liveSource = source
    local = new Map([['paper.qmd', encoder.encode(source)], ['saved.bib', encoder.encode(bib)]])
    remote.clear()
    stored.state = { ...stored.state, trackedPaths: ['paper.qmd', 'saved.bib'], baselines: {} }
    vi.spyOn(desktopHost, 'readBibliography').mockImplementation(async (_, path) => {
      if (!local.has(path)) throw new Error('Missing bibliography')
      const content = decoder.decode(local.get(path))
      return { path, content, hash: sourceHash(content), modifiedMs: 1 }
    })
    vi.spyOn(desktopHost, 'acquireCitations').mockImplementation(async request => {
      const json = JSON.stringify(request.bibliographyRecords, null, 2) + '\n'
      local.set(request.bibliographyPath, encoder.encode(json))
      local.set(request.documentPath, encoder.encode(request.documentContent))
      return { documentHash: sourceHash(request.documentContent), bibliographyHash: sourceHash(json),
        lockHash: 'lock', cacheHash: 'cache', bibliographyPath: request.bibliographyPath, acquired: 2, unchanged: 0 }
    })
    binding.publishPortableSource = next => { liveSource = next; return next }
    await connectAndOpenFiles(launch)
    await until(() => button('Sync now')?.disabled === false)
    await act(async () => button('Convert bibliography…').click())
    const optIn = container.querySelector<HTMLInputElement>('.library-share input')!
    expect(optIn.checked).toBe(false)
    if (share) await act(async () => optIn.click())
    await act(async () => button('Convert bibliography').click())
    expect(container.querySelector('.bibliography-dialog [role=alert]')?.textContent).toBeUndefined()
    expect(desktopHost.acquireCitations).toHaveBeenCalledOnce()
    await until(() => button('Sync now')?.disabled === false)
    expect(liveSource).toBe(source.replace('saved.bib', 'references.json'))
    expect(decoder.decode(local.get('saved.bib'))).toBe(bib)
    expect(JSON.parse(decoder.decode(local.get('references.json')))).toHaveLength(2)
    expect(stored.state.trackedPaths).toEqual(share ? ['paper.qmd', 'references.json'] : ['paper.qmd'])
    expect(readProjectResources(binding.document).citations).toHaveLength(share ? 2 : 0)
    expect(remote.has('saved.bib')).toBe(false)
    if (!share) expect(remote.has('references.json')).toBe(false)
  })

  it('imports the first online library and materializes it in a linked project with no local references', async () => {
    binding.publishPortableSource = next => { liveSource = next; return next }
    vi.spyOn(desktopHost, 'readBibliography').mockImplementation(async (_, path) => {
      if (!local.has(path)) throw new Error('No library yet')
      const content = decoder.decode(local.get(path))
      return { path, content, hash: sourceHash(content), modifiedMs: 1 }
    })
    await connectAndOpenFiles()
    await until(() => button('Sync now')?.disabled === false)
    await act(async () => container.querySelector<HTMLButtonElement>('.project-switcher')!.click())
    await act(async () => button('Bibliography').click())
    const input = container.querySelector<HTMLInputElement>('.bibliography-dialog input[type=file]')!
    const file = new File(['@article{first,title={The first reference}}'], 'from-manager.bib')
    Object.defineProperty(file, 'arrayBuffer', { value: async () => encoder.encode('@article{first,title={The first reference}}').buffer })
    Object.defineProperty(input, 'files', { value: [file] })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => button('Import references').click())
    expect(liveSource).toContain('bibliography: references.json')
    expect(liveSource).toContain(originalSource)
    expect(readProjectResources(binding.document).citations.map(record => record.citekey)).toEqual(['first'])
    await act(async () => button('Sync now').click())
    await until(() => button('Sync now')?.disabled === false)
    expect(decoder.decode(local.get('paper.qmd'))).toBe(liveSource)
    expect(stored.state.trackedPaths).toContain('references.json')
    expect(JSON.parse(decoder.decode(local.get('references.json')))).toMatchObject([{ id: 'first', title: 'The first reference' }])
    expect(local.has('from-manager.bib')).toBe(false)
  })

  it('automatically pulls the shared manuscript into its unchanged local default without creating a second text authority', async () => {
    liveSource = onlineSource
    await connectAndOpenFiles()
    const onlineHash = await projectAssetHash(encoder.encode(onlineSource))
    // The data row can already say "Up to date" while the manuscript transfer
    // has written its bytes but is still persisting its synchronization baseline.
    await until(() => decoder.decode(local.get('paper.qmd')) === onlineSource
      && stored.state.baselines['paper.qmd'].localHash === onlineHash && container.textContent?.includes('Up to date') === true)
    expect(container.querySelector('.structured-manuscript-editor')?.textContent).toContain('A collaborator updated this manuscript online.')
    expect(desktopHost.applyProjectSyncFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'paper.qmd', expectedHash: await projectAssetHash(encoder.encode(originalSource)) }))
    expect(remoteWrites.some((write) => write.path === 'paper.qmd')).toBe(false)
    expect(stored.state.baselines['paper.qmd'].localHash).toBe(onlineHash)
  })

  it('keeps live editing visible when folder transfers pause and offers an unlinked copy', async () => {
    stored.state.paused = true
    liveSource = onlineSource
    await connectAndOpenFiles()
    await until(() => container.querySelector('.topbar-sync-status')?.textContent === 'Live editing on · File sync paused')
    expect(container.querySelector('.structured-manuscript-editor')?.textContent).toContain('A collaborator updated this manuscript online.')
    expect(decoder.decode(local.get('paper.qmd'))).toBe(originalSource)
    expect(button('Save a private copy')).toBeTruthy()
    expect(desktopHost.applyProjectSyncFile).not.toHaveBeenCalled()
  })

  it('pauses a file changed on both sides and keeps both versions when the app user resolves it', async () => {
    local.set('data/input.csv', encoder.encode('a new local analysis'))
    remote.set('data/input.csv', { bytes: encoder.encode('a new online analysis'), versionId: 'file-data-online' })
    await connectAndOpenFiles()
    const row = () => container.querySelector<HTMLInputElement>('input[aria-label="Follow data/input.csv"]')?.closest('li')
    await until(() => Boolean(row()?.querySelector('.selective-sync-resolve')) && button('Keep both', row()!)?.disabled === false)
    expect(decoder.decode(local.get('data/input.csv'))).toBe('a new local analysis')
    expect(decoder.decode(remote.get('data/input.csv')!.bytes)).toBe('a new online analysis')
    await act(async () => button('Keep both', row()!).click())
    await until(() => decoder.decode(local.get('data/input.csv')) === 'a new online analysis' && [...local.keys()].some((path) => /input\.conflict-local-[a-f0-9]+\.csv$/.test(path)))
    const copy = [...local.keys()].find((path) => /input\.conflict-local-[a-f0-9]+\.csv$/.test(path))!
    expect(decoder.decode(local.get(copy))).toBe('a new local analysis')
    expect(decoder.decode(remote.get(copy)!.bytes)).toBe('a new local analysis')
    expect(decoder.decode(remote.get('data/input.csv')!.bytes)).toBe('a new online analysis')
    expect(stored.state.trackedPaths).toContain(copy)
  })

  it('rejects references exceeding the combined resource limit before removing existing shared references', async () => {
    await connectAndOpenFiles()
    await until(() => !container.querySelector('[aria-label="Selective synchronization"]')?.textContent?.includes('Synchronizing…'))
    const old = { citekey: 'original', title: 'Preserve this reference', type: 'article', authors: [], source: 'csl-json' as const }
    publishProjectResources(binding.document, {
      images: [1, 2, 3].map((index) => sharedImage(`figures/large-${index}.png`, new Uint8Array(1_800_000).fill(index))),
      citations: [old],
    })
    const preview = (await syncOptions.getPreviews!()).find((file) => file.path === 'references.json')!
    const bytes = encoder.encode(JSON.stringify(Array.from({ length: 20 }, (_, index) => ({ id: `new${index}`, title: 'x'.repeat(60_000), type: 'article' }))))
    await expect(syncOptions.publishPreview!('references.json', bytes, await projectAssetHash(preview.bytes))).rejects.toThrow('8 MB project limit')
    expect(readProjectResources(binding.document).citations).toEqual([old])
    expect(readProjectResources(binding.document).images).toHaveLength(3)
  })

  it('prevents an explicit checkpoint from bypassing an unresolved manuscript conflict', async () => {
    const localSource = '# A local change that must survive\n'
    local.set('paper.qmd', encoder.encode(localSource))
    liveSource = onlineSource
    await connectAndOpenFiles()
    await until(() => Boolean(container.querySelector<HTMLInputElement>('input[aria-label="Follow paper.qmd"]')?.closest('li')?.classList.contains('conflict')))
    await expect(dialogProps.onCheckpoint({ source: onlineSource, bytes: encoder.encode(onlineSource), contentHash: sourceHash(onlineSource), revision: 'test', recordCount: 0 })).rejects.toThrow('Review selective synchronization in Files')
    expect(decoder.decode(local.get('paper.qmd'))).toBe(localSource)
    expect(remoteWrites.some((write) => write.path === 'paper.qmd')).toBe(false)
  })
})
