import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { desktopHost, type ProjectSyncFileSnapshot } from './desktopHost'
import { createProjectSyncRemote } from './projectSyncRemote'
import { canonicalizeSyncPreview } from './projectSyncReferences'
import type { ProjectFileSource, ProjectFileTransferOptions } from './collaboration/projectFileClient'
import { PROJECT_FILE_CHUNK_BYTES, PROJECT_FILE_QUOTA_BYTES, type ProjectFile } from './collaboration/projectFiles'
import type { ProjectSyncState, ProjectSyncStateSnapshot } from './desktopHost'
import { ProjectSyncController, type ProjectSyncControllerHost, type ProjectSyncRemote, type ProjectSyncRemoteFile } from './projectSyncController'

const root = '/research/sync'
const scope = { serviceUrl: 'https://sync.example.test', workspaceId: 'workspace', projectId: 'paper' }
const encode = (text: string) => new TextEncoder().encode(text)
const decode = (bytes?: Uint8Array) => bytes && new TextDecoder().decode(bytes)
const hash = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`
const path = 'paper.qmd'

function fixture({ defaults = [path], local: initialLocal = {}, remote: initialRemote = {}, baseline = false, paused = false, writable = true }:
  { defaults?: string[]; local?: Record<string, string>; remote?: Record<string, string>; baseline?: boolean; paused?: boolean; writable?: boolean } = {}) {
  const local = new Map(Object.entries(initialLocal).map(([path, text]) => [path, encode(text)]))
  const heads = new Map<string, ProjectSyncRemoteFile>()
  const versions = new Map<string, Uint8Array>()
  const recovery = new Map<string, Uint8Array>()
  const events: string[] = []
  let number = 0
  let revision = 0
  let state: ProjectSyncState = { schemaVersion: 1, scope, trackedPaths: [...defaults].sort(), excludedPaths: [], paused, baselines: {} }
  let saveFailure = false
  const unreadable = new Set<string>()
  const putRemote = (path: string, text: string, versionId = `version-${++number}`) => {
    const bytes = encode(text)
    heads.set(path, { path, versionId, size: bytes.length })
    versions.set(versionId, bytes)
    return versionId
  }
  for (const [path, text] of Object.entries(initialRemote)) putRemote(path, text)
  if (baseline) for (const [path, bytes] of local) state.baselines[path] = { localHash: hash(bytes), remoteVersionId: heads.get(path)?.versionId ?? null }
  const stateSnapshot = (): ProjectSyncStateSnapshot => ({ state: structuredClone(state), revision: revision ? `state-${revision}` : null })
  const inspect = (path: string) => {
    if (unreadable.has(path)) throw new Error(`Cannot read ${path}`)
    const bytes = local.get(path)
    return { path, exists: Boolean(bytes), bytes: bytes?.length ?? 0, hash: bytes ? hash(bytes) : null, modifiedMs: bytes ? 1 : null, tooLarge: false }
  }
  const host: ProjectSyncControllerHost = {
    readProjectSyncState: vi.fn(async () => stateSnapshot()),
    saveProjectSyncState: vi.fn(async (request) => {
      if (saveFailure || request.expectedRevision !== stateSnapshot().revision) throw new Error('State conflict')
      state = structuredClone(request.state); revision += 1
      return stateSnapshot()
    }),
    listProjectFiles: vi.fn(async () => ({ files: [...local].map(([path, bytes]) => ({ path, bytes: bytes.length, modifiedMs: 1 })), truncated: false })),
    inspectProjectSyncFiles: vi.fn(async (_root, paths) => paths.map(inspect)),
    readProjectSyncFile: vi.fn(async (_root, path, expectedHash) => {
      const bytes = local.get(path)
      if (!bytes || hash(bytes) !== expectedHash) throw new Error('Local file changed')
      return { path, bytes: [...bytes], hash: hash(bytes) }
    }),
    applyProjectSyncFile: vi.fn(async (request) => {
      const previous = local.get(request.path)
      if ((previous ? hash(previous) : null) !== request.expectedHash) throw new Error('Local file changed')
      const bytes = Uint8Array.from(request.bytes)
      events.push(`apply:${request.path}`)
      if (previous) recovery.set(request.path, previous)
      local.set(request.path, bytes)
      return { path: request.path, bytes: bytes.length, hash: hash(bytes), recoveryPath: previous ? `.draftmatter/recovery/${request.path}` : null }
    }),
  }
  let onWrite: ((path: string) => void) | undefined
  const remote: ProjectSyncRemote = {
    canWrite: () => writable,
    list: vi.fn(async () => [...heads.values()].map((head) => ({ ...head }))),
    read: vi.fn(async (_path, versionId) => { const bytes = versions.get(versionId); if (!bytes) throw new Error('Missing remote version'); return Uint8Array.from(bytes) }),
    write: vi.fn(async (path, bytes, expectedVersionId) => {
      if (!writable) throw new Error('Read-only')
      if ((heads.get(path)?.versionId ?? null) !== expectedVersionId) throw new Error('Online version changed')
      events.push(`write:${path}`)
      const versionId = `version-${++number}`
      heads.set(path, { path, versionId, size: bytes.length })
      versions.set(versionId, Uint8Array.from(bytes))
      onWrite?.(path)
      return { versionId }
    }),
  }
  const applied = vi.fn()
  const controller = new ProjectSyncController({ root, scope, manuscriptPath: path, host, remote, getDefaultPaths: () => defaults, canUpload: () => writable, onLocalApplied: applied })
  return { controller, host, remote, local, heads, versions, recovery, events, unreadable, applied, putRemote, get state() { return state }, set saveFailure(value: boolean) { saveFailure = value }, set onWrite(value: ((path: string) => void) | undefined) { onWrite = value } }
}

describe('selective project synchronization controller', () => {
  it('retires old bibliography imports without removing either copy or silently selecting the new library', async () => {
    const old = 'library/references.bib'
    const f = fixture({ defaults: [old], local: { [old]: 'saved', 'references.json': '[]' }, remote: { [old]: 'saved' }, baseline: true })
    const previous = f.state.baselines[old]
    await f.controller.sync()
    expect(f.state.trackedPaths).toEqual([])
    expect(f.state.baselines[old]).toEqual(previous)
    expect(f.controller.snapshot.rows).toMatchObject([{ path: 'references.json', tracked: false }])
    expect(f.events).toEqual([])
    expect(() => f.controller.setTracked(old, true)).toThrow('Import this bibliography')
  })

  it('downloads the first web citation for an initially empty project, then follows that library on reconnect', async () => {
    const defaults = [path]
    const f = fixture({ defaults, local: { [path]: 'Paper without references' } })
    await f.controller.sync()
    const library = 'references.json', first = '[{"id":"mobile","title":"From my phone"}]'
    defaults.push(library)
    f.putRemote(library, first, 'live-preview:none:' + hash(encode(first)).slice(7))
    await f.controller.sync()
    expect(decode(f.local.get(library))).toBe(first)
    expect(f.state.trackedPaths).toEqual([path, library])
    expect(f.host.applyProjectSyncFile).toHaveBeenCalledWith(expect.objectContaining({ path: library, expectedHash: null }))
    const reopen = new ProjectSyncController({ root, scope, manuscriptPath: path, host: f.host, remote: f.remote, getDefaultPaths: () => [path], canUpload: () => true })
    await reopen.sync()
    expect(reopen.snapshot.rows.find(row => row.path === library)?.state).toBe('current')
    expect(f.host.applyProjectSyncFile).toHaveBeenCalledOnce()
  })

  it.each(['excluded', 'local', 'alias', 'race', 'not-declared'] as const)('never follows a first web citation over an unshared library (%s)', async mode => {
    const library = 'references.json', first = '[{"id":"mobile","title":"From my phone"}]'
    const defaults = [path]
    const f = fixture({ defaults, local: { [path]: 'Paper without references' } })
    await f.controller.sync()
    if (mode !== 'not-declared') defaults.push(library)
    if (mode === 'excluded') await f.controller.setTracked(library, false)
    if (mode === 'local' || mode === 'alias') f.local.set(mode === 'local' ? library : 'References.json', encode('private'))
    if (mode === 'race') {
      const apply = f.host.applyProjectSyncFile
      f.host.applyProjectSyncFile = async request => { f.local.set(library, encode('private')); return apply(request) }
    }
    f.putRemote(library, first, 'live-preview:none:' + hash(encode(first)).slice(7))
    await f.controller.sync()
    await f.controller.sync()
    expect(f.state.trackedPaths).toEqual([path])
    expect(f.state.baselines[library]).toBeUndefined()
    expect(decode(f.local.get(mode === 'alias' ? 'References.json' : library))).toBe(mode === 'excluded' || mode === 'not-declared' ? undefined : 'private')
    expect(decode(f.versions.get(f.heads.get(library)!.versionId))).toBe(first)
  })

  it('reopens the same library after a phone edit and combines concurrent desktop additions with the live preview', async () => {
    const path = 'references.json'
    const base = { id: 'existing', title: 'Existing', custom: { keep: true } }
    const phone = { id: 'phone', title: 'From mobile' }
    const desktop = { id: 'desktop', title: 'From this device' }
    const library = (...items: unknown[]) => encode(JSON.stringify(items))
    const f = fixture({ defaults: [path], local: { [path]: JSON.stringify([base]) } })
    const versions = new Map<string, { file: ProjectFile; bytes: Uint8Array }>()
    let head: string | null = null
    let preview = await canonicalizeSyncPreview(path, library(base))
    const api = {
      currentUserId: 'owner',
      catalogue: async () => ({
        files: [...versions.values()].map(item => item.file), uploads: [],
        heads: head ? [{ path, versionId: head, deleted: false }] : [],
        quota: { limitBytes: PROJECT_FILE_QUOTA_BYTES, usedBytes: 0, reservedBytes: 0 },
      }),
      cancel: vi.fn(),
      readPart: async (file: ProjectFile) => versions.get(file.id)!.bytes,
      transfer: async (source: ProjectFileSource, name: string, options: ProjectFileTransferOptions = {}) => {
        expect([name, options.expectedVersionId]).toEqual([path, head])
        const bytes = new Uint8Array(await source.slice(0, source.size).arrayBuffer())
        head = 'file-' + (versions.size + 1)
        const file: ProjectFile = { path, id: head, createdBy: 'owner', createdAt: '', mediaType: 'application/json',
          size: bytes.length, chunkSize: PROJECT_FILE_CHUNK_BYTES, parts: [{ partNumber: 1, size: bytes.length, sha256: hash(bytes).slice(7) }] }
        versions.set(head, { file, bytes })
        return file
      },
    }
    const reopen = () => new ProjectSyncController({ root, scope, manuscriptPath: 'paper.md', host: f.host, getDefaultPaths: () => [path], canUpload: () => true,
      remote: createProjectSyncRemote({ api, canUpload: () => true, canonicalizePreview: canonicalizeSyncPreview,
        getPreviews: async () => [{ path, bytes: preview }],
        publishPreview: async (name, bytes, expectedHash) => {
          expect([name, expectedHash]).toEqual([path, hash(preview)])
          preview = await canonicalizeSyncPreview(path, bytes)
          return preview
        } }),
    })
    await reopen().sync()
    expect(f.state.baselines[path]?.remoteVersionId).toBe('file-1')
    expect(versions.get('file-1')?.bytes).toEqual(library(base))
    expect(f.host.applyProjectSyncFile).not.toHaveBeenCalled()
    preview = await canonicalizeSyncPreview(path, library(base, phone))
    await reopen().sync()
    expect(JSON.parse(decode(f.local.get(path))!)).toEqual([base, phone])
    expect(f.state.baselines[path]?.remoteVersionId).toBe('file-2')

    f.local.set(path, library(base, phone, desktop))
    const other = { id: 'online', title: 'Another phone edit' }
    preview = await canonicalizeSyncPreview(path, library({ id: base.id, title: base.title }, phone, other))
    await reopen().sync()
    expect(JSON.parse(decode(f.local.get(path))!)).toEqual([base, phone, desktop, other])
    expect(versions.get('file-3')?.bytes).toEqual(f.local.get(path))
    expect(preview).toEqual(await canonicalizeSyncPreview(path, f.local.get(path)!))
    const next = reopen()
    await next.sync()
    expect(next.snapshot.rows).toMatchObject([{ state: 'current' }])
    expect(versions.size).toBe(3)

    // Both people edit the same title before reconnecting. Neither version wins automatically.
    const offline = library({ ...base, title: 'Offline' }, phone, desktop, other)
    f.local.set(path, offline)
    preview = await canonicalizeSyncPreview(path, library({ ...base, title: 'Online' }, phone, desktop, other))
    await next.sync()
    expect(next.snapshot.rows).toMatchObject([{ state: 'conflict' }])
    expect(f.local.get(path)).toEqual(offline)
    expect(versions.size).toBe(3)
  })

  it('publishes a large replacement against its exact head without a buffered read', async () => {
    const path = 'data/large.csv'
    const f = fixture({ defaults: [path], local: { [path]: 'initial' }, remote: { [path]: 'initial' }, baseline: true })
    const size = 4 * PROJECT_FILE_CHUNK_BYTES + 19
    const tail = new Uint8Array(19).fill(11)
    const snapshot: ProjectSyncFileSnapshot = { path, exists: true, hash: hash(encode('new')), bytes: size, modifiedMs: 42, tooLarge: false, partHashes: [...Array(4).fill('a'.repeat(64)), hash(tail).slice(7)] }
    vi.mocked(f.host.inspectProjectSyncFiles).mockResolvedValue([snapshot])
    const chunkHost = { ...desktopHost, available: true, readProjectSyncPart: vi.fn(async () => tail) }
    const previous = f.state.baselines[path].remoteVersionId
    f.remote.writeSource = vi.fn(async (name, source, expected, onProgress) => {
      expect([name, source.size, expected]).toEqual([path, size, previous])
      expect(new Uint8Array(await source.slice(size - 19, size).arrayBuffer())).toEqual(tail)
      onProgress?.(size, size)
      f.heads.set(path, { path, versionId: 'published', size })
      return { versionId: 'published' }
    })
    const controller = new ProjectSyncController({ root, scope, manuscriptPath: 'paper.qmd', host: f.host, chunkHost, remote: f.remote, getDefaultPaths: () => [path], canUpload: () => true })
    await controller.sync()
    expect(chunkHost.readProjectSyncPart).toHaveBeenCalledWith(root, path, size, 42, 5, hash(tail).slice(7))
    expect(f.state.baselines[path]).toEqual({ localHash: snapshot.hash, remoteVersionId: 'published' })
    expect(f.host.readProjectSyncFile).not.toHaveBeenCalled()
    expect(f.remote.write).not.toHaveBeenCalled()
    expect(controller.snapshot.transfer).toBeUndefined()
  })

  it('compares large manifests without reading payloads and resumes missing parts into a guarded native download', async () => {
    const path = 'data/measurements.bin'
    const f = fixture({ defaults: [path] })
    const chunk = PROJECT_FILE_CHUNK_BYTES
    const size = 4 * chunk + 19
    const part = (number: number) => new Uint8Array(number === 5 ? 19 : chunk).fill(number)
    const whole = createHash('sha256')
    const parts = [1, 2, 3, 4, 5].map(partNumber => {
      const bytes = part(partNumber)
      whole.update(bytes)
      return { partNumber, size: bytes.length, sha256: hash(bytes).slice(7) }
    })
    const digest = 'sha256:' + whole.digest('hex')
    const file: ProjectFile = { path, id: 'large-file', size, mediaType: 'application/octet-stream', chunkSize: chunk, createdAt: '', createdBy: 'alice', parts }
    const catalogue = { heads: [{ path, versionId: file.id, deleted: false }], files: [file], uploads: [], quota: { limitBytes: PROJECT_FILE_QUOTA_BYTES, usedBytes: size, reservedBytes: 0 } }
    const requests: number[] = []
    let changed = false
    const api = {
      currentUserId: 'alice',
      catalogue: vi.fn(async () => catalogue),
      readPart: vi.fn(async (_file: ProjectFile, number: number) => {
        requests.push(number)
        if (changed) catalogue.heads[0].versionId = 'new-version'
        return part(number)
      }),
      transfer: vi.fn(), cancel: vi.fn(),
    }
    const remote = createProjectSyncRemote({ api, canUpload: () => true })
    const snapshot: ProjectSyncFileSnapshot = { path, exists: true, hash: digest, bytes: size, modifiedMs: 42, tooLarge: false, partHashes: parts.map(p => p.sha256) }
    let local = false
    vi.mocked(f.host.inspectProjectSyncFiles).mockImplementation(async () => [local ? snapshot : { path, exists: false, hash: null, bytes: 0, modifiedMs: null, tooLarge: false }])
    const completed = [1, 2]
    const chunkHost = {
      ...desktopHost, available: true,
      beginProjectFileDownload: vi.fn(async () => ({ operationId: 'download', completedParts: [...completed], completedBytes: completed.length * chunk, totalBytes: size })),
      writeProjectFileDownloadBytes: vi.fn(async (_operation, number, bytes) => {
        expect(bytes.length).toBe(parts[number - 1].size)
        completed.push(number)
      }),
      applyProjectSyncDownload: vi.fn(async () => {
        local = true
        return { path, bytes: size, hash: digest, recoveryPath: null }
      }),
      cancelProjectFileDownload: vi.fn(async () => {}),
    }
    const controller = new ProjectSyncController({ root, scope, manuscriptPath: 'paper.qmd', host: f.host, chunkHost, remote, getDefaultPaths: () => [path], canUpload: () => true })
    await controller.refresh()
    expect(requests).toEqual([])
    changed = true
    catalogue.files.push({ ...file, id: 'new-version' })
    await controller.sync()
    expect(requests).toEqual([3, 4, 5])
    expect(chunkHost.applyProjectSyncDownload).not.toHaveBeenCalled()
    expect(f.state.baselines[path]).toBeUndefined()
    catalogue.heads[0].versionId = file.id
    changed = false
    await controller.sync()
    expect(chunkHost.applyProjectSyncDownload).toHaveBeenCalledWith(expect.objectContaining({ root, path, expectedHash: null, spec: expect.objectContaining({ size, parts }) }))
    expect(chunkHost.cancelProjectFileDownload).toHaveBeenCalledTimes(2)
    expect(requests).toEqual([3, 4, 5])
    expect(f.state.baselines[path]).toEqual({ localHash: digest, remoteVersionId: file.id })
    delete f.state.baselines[path]
    await controller.sync()
    expect(f.state.baselines[path]).toEqual({ localHash: digest, remoteVersionId: file.id })
    expect(requests).toEqual([3, 4, 5])
    expect(f.host.applyProjectSyncFile).not.toHaveBeenCalled()
    expect(f.host.readProjectSyncFile).not.toHaveBeenCalled()
    expect(api.transfer).not.toHaveBeenCalled()
  })

  it('retires old dotfile selections while preserving both copies and their baselines', async () => {
    const hidden = ['.Rprofile', 'data/.config/notes.txt', 'data/.draft.csv']
    const f = fixture({
      defaults: [path, ...hidden],
      local: { [path]: 'Paper', [hidden[0]]: 'Original', [hidden[1]]: 'Local' },
      remote: { [hidden[0]]: 'Original', [hidden[2]]: 'Online' },
      baseline: true,
    })
    const previous = f.state.baselines[hidden[0]]
    f.local.set(hidden[0], encode('Changed locally'))
    f.putRemote(hidden[0], 'Changed online')
    await f.controller.sync()
    expect(f.state.trackedPaths).toEqual([path])
    expect(f.controller.snapshot.rows.map(row => row.path)).toEqual([path])
    expect(f.state.baselines[hidden[0]]).toEqual(previous)
    expect(vi.mocked(f.remote.list).mock.calls.every(([, tracked]) => tracked?.length === 1 && tracked[0] === path)).toBe(true)
    expect(vi.mocked(f.host.inspectProjectSyncFiles).mock.calls.every(([, paths]) => paths.length === 1 && paths[0] === path)).toBe(true)
    expect(f.remote.read).not.toHaveBeenCalled()
    expect(f.remote.write).toHaveBeenCalledOnce()
    expect(f.remote.write).toHaveBeenCalledWith(path, encode('Paper'), null)
    expect(f.host.applyProjectSyncFile).not.toHaveBeenCalled()
    expect(decode(f.local.get(hidden[0]))).toBe('Changed locally')
    expect(decode(f.versions.get(f.heads.get(hidden[0])!.versionId))).toBe('Changed online')
    expect(() => f.controller.setTracked(hidden[1], true)).toThrow('project-relative')
  })

  it('publishes only followed files and preserves explicit exclusions across refreshes', async () => {
    const f = fixture({ local: { [path]: 'Paper', 'data/private.csv': 'Private' } })
    await f.controller.sync()
    expect(f.heads.has(path)).toBe(true)
    expect(f.heads.has('data/private.csv')).toBe(false)
    expect(f.controller.snapshot.rows.find((row) => row.path === 'data/private.csv')?.state).toBe('untracked')
    await f.controller.setTracked(path, false)
    await f.controller.sync()
    expect(f.state.trackedPaths).not.toContain(path)
    expect(f.state.excludedPaths).toContain(path)
    await f.controller.setTracked('data/private.csv', true)
    await f.controller.sync()
    expect(decode(f.versions.get(f.heads.get('data/private.csv')!.versionId))).toBe('Private')
  })

  it('keeps new files and new manuscript references outside a saved selection until explicitly followed', async () => {
    const defaults = [path]
    const f = fixture({ defaults, local: { [path]: 'Paper', 'figures/private.png': 'Private' } })
    await f.controller.sync()
    defaults.push('figures/private.png')
    f.local.set('figures/draft.pdf', encode('Secret'))
    await f.controller.sync()
    expect(f.state.trackedPaths).toEqual([path])
    expect([...f.heads.keys()]).toEqual([path])
    await f.controller.setTracked('figures/private.png', true)
    await f.controller.sync()
    expect(f.heads.has('figures/private.png')).toBe(true)
  })

  it('adopts matching initial contents once without rewriting either copy', async () => {
    const f = fixture({ local: { [path]: 'Same' }, remote: { [path]: 'Same' } })
    await f.controller.sync()
    expect(f.controller.snapshot.rows[0].state).toBe('current')
    expect(f.remote.read).toHaveBeenCalledTimes(1)
    expect(f.remote.write).not.toHaveBeenCalled()
    expect(f.host.applyProjectSyncFile).not.toHaveBeenCalled()
    await f.controller.sync()
    expect(f.remote.read).toHaveBeenCalledTimes(1)
  })

  it('transfers one-sided changes with native and remote guards', async () => {
    const f = fixture({ local: { [path]: 'Original' }, remote: { [path]: 'Original' }, baseline: true })
    const originalVersion = f.heads.get(path)!.versionId
    f.local.set(path, encode('Local revision'))
    await f.controller.sync()
    expect(f.remote.write).toHaveBeenCalledWith(path, encode('Local revision'), originalVersion)
    expect(decode(f.versions.get(originalVersion))).toBe('Original')
    f.putRemote(path, 'Online revision')
    await f.controller.sync()
    expect(decode(f.local.get(path))).toBe('Online revision')
    expect(decode(f.recovery.get(path))).toBe('Local revision')
    expect(f.host.applyProjectSyncFile).toHaveBeenCalledWith(expect.objectContaining({ expectedHash: hash(encode('Local revision')) }))
  })

  it('leaves initially divergent and concurrently changed files untouched', async () => {
    const first = fixture({ local: { [path]: 'Local' }, remote: { [path]: 'Online' } })
    await first.controller.sync()
    expect(first.controller.snapshot.rows[0].state).toBe('conflict')
    expect(first.remote.write).not.toHaveBeenCalled()
    expect(first.host.applyProjectSyncFile).not.toHaveBeenCalled()
    const next = fixture({ local: { [path]: 'Original' }, remote: { [path]: 'Original' }, baseline: true })
    next.local.set(path, encode('Local edit')); next.putRemote(path, 'Online edit')
    await next.controller.sync()
    expect(next.controller.snapshot.rows[0].state).toBe('conflict')
    expect(decode(next.local.get(path))).toBe('Local edit')
    expect(next.remote.write).not.toHaveBeenCalled()
  })

  it('continues independent files when one local path is unreadable', async () => {
    const f = fixture({ defaults: [path, 'data/selected.csv'], local: { [path]: 'Paper', 'data/selected.csv': 'Data' } })
    f.unreadable.add(path)
    await f.controller.sync()
    expect(f.controller.snapshot.rows.find((row) => row.path === path)?.state).toBe('error')
    expect(f.heads.has('data/selected.csv')).toBe(true)
  })

  it('stops after a state compare-and-swap failure without overwriting the competing selection', async () => {
    const f = fixture({ defaults: [path, 'z.txt'], local: { [path]: 'Paper', 'z.txt': 'Later' } })
    f.onWrite = () => { f.saveFailure = true }
    await expect(f.controller.sync()).rejects.toThrow('Synchronization state changed')
    expect(f.heads.has(path)).toBe(true)
    expect(f.heads.has('z.txt')).toBe(false)
    expect(f.state.baselines).toEqual({})
    expect(f.controller.snapshot.stale).toBe(true)
  })

  it('keeps pause durable and performs no content transfer while paused', async () => {
    const f = fixture({ local: { [path]: 'Local' }, remote: { [path]: 'Online' }, paused: true })
    await f.controller.sync()
    expect(f.remote.read).not.toHaveBeenCalled()
    expect(f.remote.write).not.toHaveBeenCalled()
    expect(f.controller.snapshot.paused).toBe(true)
    await f.controller.setPaused(false)
    expect(f.state.paused).toBe(false)
  })

  it('rejects a resolution if either displayed version changed', async () => {
    const f = fixture({ local: { [path]: 'Local' }, remote: { [path]: 'Online' } })
    await f.controller.refresh()
    f.local.set(path, encode('A newer local edit'))
    await expect(f.controller.resolve(path, 'remote')).rejects.toThrow('changed since the conflict was displayed')
    expect(f.remote.write).not.toHaveBeenCalled()
    expect(f.host.applyProjectSyncFile).not.toHaveBeenCalled()
  })

  it.each(['local', 'remote', 'both'] as const)('preserves the losing bytes locally and online before choosing %s', async (choice) => {
    const f = fixture({ local: { [path]: 'Local' }, remote: { [path]: 'Online' } })
    await f.controller.refresh()
    await f.controller.resolve(path, choice)
    const copy = [...f.local.keys()].find((name) => name.includes('.conflict-'))!
    const losing = choice === 'local' ? 'Online' : 'Local'
    expect(copy).toBeTruthy()
    expect(decode(f.local.get(copy))).toBe(losing)
    expect(decode(f.versions.get(f.heads.get(copy)!.versionId))).toBe(losing)
    expect(f.state.trackedPaths).toContain(copy)
    expect(f.state.baselines[copy]).toMatchObject({ localHash: hash(encode(losing)), remoteVersionId: f.heads.get(copy)!.versionId })
    const winner = choice === 'local' ? 'Local' : 'Online'
    expect(decode(f.local.get(path))).toBe(winner)
    expect(decode(f.versions.get(f.heads.get(path)!.versionId))).toBe(winner)
    const replacement = `${choice === 'local' ? 'write' : 'apply'}:${path}`
    expect(f.events.indexOf(`write:${copy}`)).toBeLessThan(f.events.indexOf(replacement))
  })

  it('rechecks the original versions after archiving and refuses a new competing online change', async () => {
    const f = fixture({ local: { [path]: 'Local' }, remote: { [path]: 'Online' } })
    await f.controller.refresh()
    f.onWrite = (written) => { if (written.includes('.conflict-')) f.putRemote(path, 'Newer online edit') }
    await expect(f.controller.resolve(path, 'remote')).rejects.toThrow('changed while preserving the conflict')
    expect(decode(f.local.get(path))).toBe('Local')
    expect(decode(f.versions.get(f.heads.get(path)!.versionId))).toBe('Newer online edit')
    expect([...f.local.keys()].some((name) => name.includes('.conflict-'))).toBe(true)
  })

  it('does not overwrite a local edit made while an online download is in flight', async () => {
    const f = fixture({ local: { [path]: 'Original' }, remote: { [path]: 'Original' }, baseline: true })
    f.putRemote(path, 'Online edit')
    const read = vi.mocked(f.remote.read).getMockImplementation()!
    vi.mocked(f.remote.read).mockImplementation(async (path, version) => { const bytes = await read(path, version); f.local.set(path, encode('Concurrent local edit')); return bytes })
    await f.controller.sync()
    expect(decode(f.local.get(path))).toBe('Concurrent local edit')
    expect(f.controller.snapshot.rows[0].state).toBe('error')
  })

  it('requires editor access to publish local conflicts but still downloads unchanged local copies read-only', async () => {
    const f = fixture({ local: { [path]: 'Original' }, remote: { [path]: 'Original' }, baseline: true, writable: false })
    f.putRemote(path, 'Online edit')
    await f.controller.sync()
    expect(decode(f.local.get(path))).toBe('Online edit')
    f.local.set(path, encode('Local edit'))
    await f.controller.sync()
    expect(f.remote.write).not.toHaveBeenCalled()
    expect(f.controller.snapshot.rows[0].reason).toContain('read-only')
  })

  it('normalizes an editable live-preview selection before applying it to the local original', async () => {
    const f = fixture({ local: { [path]: 'Local' } })
    f.putRemote(path, 'Online preview', 'live-preview:head:hash')
    await f.controller.refresh()
    await f.controller.resolve(path, 'remote')
    expect(f.remote.write).toHaveBeenCalledWith(path, encode('Online preview'), 'live-preview:head:hash')
    expect(f.events.indexOf(`write:${path}`)).toBeLessThan(f.events.indexOf(`apply:${path}`))
    expect(f.state.baselines[path].remoteVersionId).not.toMatch(/^live-preview:/)
  })

  it('restores missing copies only by explicit choice and never propagates a deletion', async () => {
    const f = fixture({ local: { [path]: 'Original' }, remote: { [path]: 'Original' }, baseline: true })
    f.local.delete(path)
    await f.controller.sync()
    expect(f.controller.snapshot.rows[0].state).toBe('local-missing')
    expect(f.heads.get(path)?.deleted).not.toBe(true)
    await f.controller.resolve(path, 'remote')
    expect(decode(f.local.get(path))).toBe('Original')
    f.heads.set(path, { path, versionId: 'deleted-version', deleted: true })
    await f.controller.sync()
    expect(f.controller.snapshot.rows[0].state).toBe('remote-missing')
    await expect(f.controller.resolve(path, 'both')).rejects.toThrow('two available files')
    await f.controller.resolve(path, 'local')
    expect(f.remote.write).toHaveBeenLastCalledWith(path, encode('Original'), 'deleted-version')
  })

  it('serializes repeated sync requests and does not upload the same revision twice', async () => {
    const f = fixture({ local: { [path]: 'Paper' } })
    await Promise.all([f.controller.sync(), f.controller.sync()])
    expect(f.remote.write).toHaveBeenCalledTimes(1)
    f.controller.dispose()
    await expect(f.controller.sync()).rejects.toThrow('closed')
  })

  it('does not notify an editor after its project closes during a baseline save', async () => {
    const f = fixture({ local: { [path]: 'Original' }, remote: { [path]: 'Original' }, baseline: true })
    f.putRemote(path, 'Online revision')
    let finishSave!: () => void
    const waiting = new Promise<void>((resolve) => { finishSave = resolve })
    const save = vi.mocked(f.host.saveProjectSyncState).getMockImplementation()!
    vi.mocked(f.host.saveProjectSyncState).mockImplementation(async (request) => { await waiting; return save(request) })
    const operation = f.controller.sync()
    const rejected = expect(operation).rejects.toThrow('closed')
    await vi.waitFor(() => expect(f.host.saveProjectSyncState).toHaveBeenCalledOnce())
    expect(decode(f.local.get(path))).toBe('Online revision')
    f.controller.dispose()
    finishSave()
    await rejected
    expect(f.applied).not.toHaveBeenCalled()
    expect(f.remote.write).not.toHaveBeenCalled()
  })

  it('continues another followed file while a divergent manuscript awaits a choice', async () => {
    const f = fixture({ defaults: [path, 'data/selected.csv'], local: { [path]: 'Local', 'data/selected.csv': 'Selected data' }, remote: { [path]: 'Online' } })
    await f.controller.sync()
    expect(f.controller.snapshot.rows.find((row) => row.path === path)?.state).toBe('conflict')
    expect(decode(f.local.get(path))).toBe('Local')
    expect(decode(f.versions.get(f.heads.get('data/selected.csv')!.versionId))).toBe('Selected data')
  })

  it('preserves a competing server revision that appears during an upload', async () => {
    const f = fixture({ local: { [path]: 'Local' } })
    const write = vi.mocked(f.remote.write).getMockImplementation()!
    vi.mocked(f.remote.write).mockImplementation(async (path, bytes, expected) => { f.putRemote(path, 'Competing online edit'); return write(path, bytes, expected) })
    await f.controller.sync()
    expect(decode(f.local.get(path))).toBe('Local')
    expect(decode(f.versions.get(f.heads.get(path)!.versionId))).toBe('Competing online edit')
    expect(f.state.baselines[path]).toBeUndefined()
  })

  it('promotes matching editable previews to immutable heads but keeps readonly previews virtual', async () => {
    const editable = fixture({ local: { [path]: 'Same' } })
    editable.putRemote(path, 'Same', 'live-preview:none:same')
    await editable.controller.sync()
    expect(editable.remote.write).toHaveBeenCalledWith(path, encode('Same'), 'live-preview:none:same')
    expect(editable.state.baselines[path].remoteVersionId).not.toMatch(/^live-preview:/)
    const reader = fixture({ local: {}, writable: false })
    reader.putRemote(path, 'Online', 'live-preview:none:online')
    await reader.controller.sync()
    expect(decode(reader.local.get(path))).toBe('Online')
    expect(reader.remote.write).not.toHaveBeenCalled()
    expect(reader.state.baselines[path].remoteVersionId).toBe('live-preview:none:online')
  })

  it('does not offer credentials or dependency files as optional selections', async () => {
    const f = fixture({ local: { [path]: 'Paper', '.env': 'Secret', 'node_modules/config.json': 'Dependency', '.aws/credentials': 'Secret' } })
    await f.controller.refresh()
    expect(f.controller.snapshot.rows.map((row) => row.path)).toEqual([path])
    expect(() => f.controller.setTracked('.env', true)).toThrow('private metadata')
  })

  it('does not leave invisible exclusion or pause flags after a rejected preference save', async () => {
    const f = fixture({ local: { [path]: 'Paper' } })
    f.saveFailure = true
    await expect(f.controller.setTracked(path, false)).rejects.toThrow('Synchronization state changed')
    await expect(f.controller.setPaused(true)).rejects.toThrow('Synchronization state changed')
    f.saveFailure = false
    await f.controller.sync()
    expect(f.heads.has(path)).toBe(true)
    expect(f.controller.snapshot.paused).toBe(false)
    expect(f.controller.snapshot.rows[0].tracked).toBe(true)
  })

  it('compares both copies read-only without publishing a preview or replacing either file', async () => {
    const f = fixture({ local: { [path]: 'Local' }, remote: { [path]: 'Online' }, writable: false })
    f.remote.readCopy = vi.fn(async (_path, versionId) => Uint8Array.from(f.versions.get(versionId)!))
    vi.mocked(f.remote.read).mockRejectedValue(new Error('Normal reads can mirror previews and must not be used for comparison'))
    await f.controller.refresh()
    const comparison = await f.controller.compare(path)
    expect(decode(comparison.local?.bytes)).toBe('Local')
    expect(decode(comparison.remote?.bytes)).toBe('Online')
    expect(comparison.expected).toEqual({ localHash: hash(encode('Local')), remoteVersionId: f.heads.get(path)!.versionId })
    expect(f.remote.readCopy).toHaveBeenCalledOnce()
    expect(f.remote.read).not.toHaveBeenCalled()
    expect(f.remote.write).not.toHaveBeenCalled()
    expect(f.host.applyProjectSyncFile).not.toHaveBeenCalled()
  })

  it('rejects comparison when a displayed copy changed before the read', async () => {
    const f = fixture({ local: { [path]: 'Local' }, remote: { [path]: 'Online' } })
    await f.controller.refresh()
    f.putRemote(path, 'A newer online version')
    await expect(f.controller.compare(path)).rejects.toThrow('changed since it was displayed')
    expect(f.remote.read).not.toHaveBeenCalled()
    expect(f.host.readProjectSyncFile).not.toHaveBeenCalled()
  })

  it('does not return comparison contents after their project closes during a read', async () => {
    const f = fixture({ local: { [path]: 'Local' }, remote: { [path]: 'Online' } })
    let finishRead!: () => void
    const waiting = new Promise<void>((resolve) => { finishRead = resolve })
    f.remote.readCopy = vi.fn(async (_path, versionId) => { await waiting; return Uint8Array.from(f.versions.get(versionId)!) })
    await f.controller.refresh()
    const comparison = f.controller.compare(path)
    const rejected = expect(comparison).rejects.toThrow('closed')
    await vi.waitFor(() => expect(f.remote.readCopy).toHaveBeenCalledOnce())
    f.controller.dispose()
    finishRead()
    await rejected
    expect(f.host.applyProjectSyncFile).not.toHaveBeenCalled()
    expect(f.remote.write).not.toHaveBeenCalled()
  })

  it('rejects a choice pinned to the older UI row even after automatic refresh updated the controller', async () => {
    const f = fixture({ local: { [path]: 'Local' }, remote: { [path]: 'Online' } })
    await f.controller.refresh()
    const row = f.controller.snapshot.rows[0]
    const expected = { localHash: row.expectedLocalHash, remoteVersionId: row.expectedRemoteVersionId }
    f.putRemote(path, 'Newer online')
    await f.controller.refresh()
    await expect(f.controller.resolve(path, 'local', expected)).rejects.toThrow('changed since the conflict was displayed')
    expect(f.remote.write).not.toHaveBeenCalled()
    expect(f.host.applyProjectSyncFile).not.toHaveBeenCalled()
    expect(decode(f.versions.get(f.heads.get(path)!.versionId))).toBe('Newer online')
  })
})
