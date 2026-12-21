import type {
  ApplyProjectSyncFileResult, ProjectFileInventory, ProjectSyncFileSnapshot, ProjectSyncScope,
  ProjectSyncState, ProjectSyncStateSnapshot, desktopHost,
} from './desktopHost'
import { MAX_BUFFERED_PROJECT_FILE_BYTES, downloadProjectFile, projectFileScopeKey } from './collaboration/projectFileDownload'
import { projectSyncFileSource } from './projectSyncFiles'
import { DEFAULT_ACQUISITION_BIBLIOGRAPHY } from './bibliographyPath'
import { canonicalizeSyncPreview, mergeSyncReferenceAdditions } from './projectSyncReferences'
import type { ProjectSyncRemoteTransport as FileTransport } from './projectSyncRemote'
import { normalizeProjectRelativePath } from './projectPaths'
import { hasHiddenPathSegment, isVisibleSyncPath, PROJECT_FILE_CHUNK_BYTES, type ProjectFile } from './collaboration/projectFiles'
import {
  classifySelectiveSyncFile, isBibliographyImport, isSelectableSyncPath, type SelectiveSyncBaseline,
  type SelectiveSyncClassification, type SelectiveSyncRemoteFile,
} from './selectiveSync'

export interface ProjectSyncRemoteFile extends SelectiveSyncRemoteFile { conflict?: string; file?: ProjectFile }
export interface ProjectSyncRemote extends Partial<Pick<FileTransport, 'openFile' | 'writeSource' | 'readReferenceVersion'>> {
  canWrite?(): boolean
  list(baselines?: Record<string, SelectiveSyncBaseline>, trackedPaths?: readonly string[]): Promise<ProjectSyncRemoteFile[]>
  read(path: string, versionId: string): Promise<Uint8Array>
  /** Read a comparison copy without publishing it into the live preview. */
  readCopy?(path: string, versionId: string): Promise<Uint8Array>
  write(path: string, bytes: Uint8Array, expectedVersionId: string | null): Promise<{ versionId: string; bytes?: Uint8Array }>
}
export type ProjectSyncRemoteTransport = ProjectSyncRemote
export type ProjectSyncControllerHost = Pick<typeof desktopHost, 'readProjectSyncState' | 'saveProjectSyncState' | 'inspectProjectSyncFiles' | 'readProjectSyncFile' | 'applyProjectSyncFile' | 'listProjectFiles'>
type ChunkHost = Pick<typeof desktopHost, 'available' | 'readProjectSyncPart' | 'applyProjectSyncDownload' | 'copyProjectSyncFile' |
  'beginProjectFileDownload' | 'cancelProjectFileDownload' | 'saveProjectFileDownload' | 'writeProjectFileDownloadPart' | 'writeProjectFileDownloadBytes'>
export interface ProjectSyncControllerRow extends Omit<SelectiveSyncClassification, 'state'> {
  state: SelectiveSyncClassification['state'] | 'untracked' | 'error'
  tracked: boolean
  isDefault: boolean
  local?: ProjectSyncFileSnapshot
  remote?: ProjectSyncRemoteFile
  error?: string
}
export interface ProjectSyncControllerSnapshot {
  rows: ProjectSyncControllerRow[]
  busy: boolean
  paused: boolean
  trackedPaths: string[]
  excludedPaths: string[]
  stale: boolean
  error?: string
  lastCheckedAt?: number
  transfer?: { path: string; direction: 'upload' | 'download'; completedBytes: number; totalBytes: number }
}
export type ProjectSyncSnapshot = ProjectSyncControllerSnapshot
export type ProjectSyncRow = ProjectSyncControllerRow
export interface ProjectSyncExpectedVersions { localHash: string | null; remoteVersionId: string | null }
export interface ProjectSyncComparison {
  path: string
  local?: { bytes: Uint8Array; hash: string; size?: number }
  remote?: { bytes: Uint8Array; versionId: string; hash?: string; size?: number }
  expected: ProjectSyncExpectedVersions
}
export interface ProjectSyncControllerOptions {
  root: string
  scope: ProjectSyncScope
  manuscriptPath: string
  host: ProjectSyncControllerHost
  chunkHost?: ChunkHost
  remote: ProjectSyncRemote
  getDefaultPaths: (files: ProjectFileInventory['files']) => string[]
  canUpload: () => boolean
  onChange?: (snapshot: ProjectSyncControllerSnapshot) => void
  onLocalApplied?: (path: string, result: ApplyProjectSyncFileResult) => void | Promise<void>
  onRemoteWritten?: (path: string, bytes: Uint8Array, versionId: string) => void | Promise<void>
}

interface Pass { stored: ProjectSyncStateSnapshot; rows: ProjectSyncControllerRow[]; mergedReferences?: Uint8Array }
class StateSaveFailure extends Error {}
const message = (error: unknown) => error instanceof Error ? error.message : error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error)
function pathKey(path: string) {
  if (isBibliographyImport(path)) throw new Error('Import this bibliography into references.json to synchronize its references.')
  if (normalizeProjectRelativePath(path) !== path || !isSelectableSyncPath(path)) throw new Error('Choose a visible project-relative file outside private metadata and dependency folders.')
  return path
}
async function fingerprint(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes))
  return `sha256:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** Serialized transfers with independent local and remote compare-and-swap guards. */
export class ProjectSyncController {
  snapshot: ProjectSyncControllerSnapshot = { rows: [], busy: false, paused: false, trackedPaths: [], excludedPaths: [], stale: true }
  private queue: Promise<unknown> = Promise.resolve()
  private listeners = new Set<(snapshot: ProjectSyncControllerSnapshot) => void>()
  private cancellation = new AbortController()
  private closed = false
  private pauseRequested = false
  private pendingExclusions = new Set<string>()
  private rowErrors = new Map<string, string>()
  constructor(private readonly options: ProjectSyncControllerOptions) {}
  getSnapshot = () => this.snapshot
  subscribe = (listener: (snapshot: ProjectSyncControllerSnapshot) => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  dispose() { this.closed = true; this.cancellation.abort(); this.listeners.clear() }
  private active() { if (this.closed) throw new Error('This synchronization session is closed.') }
  private publish(patch: Partial<ProjectSyncControllerSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch }
    if (this.closed) return
    this.options.onChange?.(this.snapshot)
    for (const listener of this.listeners) listener(this.snapshot)
  }
  private enqueue(run: () => Promise<void>) {
    const operation = this.queue.catch(() => undefined).then(async () => {
      this.active()
      this.publish({ busy: true, error: undefined })
      try { await run(); return this.snapshot }
      catch (error) { this.publish({ error: message(error), stale: true }); throw error }
      finally { this.publish({ busy: false }) }
    })
    this.queue = operation
    return operation.then(() => this.snapshot)
  }
  private async save(pass: Pass, state: ProjectSyncState) {
    this.active()
    try {
      const stored = await this.options.host.saveProjectSyncState({ root: this.options.root, scope: this.options.scope, state, expectedRevision: pass.stored.revision })
      this.active()
      pass.stored = stored
    } catch (error) { throw new StateSaveFailure(`Synchronization state changed or could not be saved. Existing files are preserved; refresh before continuing. ${message(error)}`) }
  }
  private async inspect(paths: string[]) {
    const files = new Map<string, ProjectSyncFileSnapshot>()
    const errors = new Map<string, string>()
    for (let offset = 0; offset < paths.length; offset += 64) {
      this.active()
      const group = paths.slice(offset, offset + 64)
      try { for (const file of await this.options.host.inspectProjectSyncFiles(this.options.root, group)) files.set(file.path, file) }
      catch {
        this.active()
        for (const path of group) {
          this.active()
          try { const [file] = await this.options.host.inspectProjectSyncFiles(this.options.root, [path]); if (file) files.set(path, file) }
          catch (error) { errors.set(path, message(error)) }
        }
      }
      this.active()
    }
    return { files, errors }
  }
  private async readRemote(remote: ProjectSyncRemoteFile, comparison = false) {
    this.active()
    const reader = comparison ? this.options.remote.readCopy ?? this.options.remote.read : this.options.remote.read
    const bytes = Uint8Array.from(await reader.call(this.options.remote, remote.path, remote.versionId))
    if (bytes.byteLength > MAX_BUFFERED_PROJECT_FILE_BYTES || remote.size !== undefined && bytes.byteLength !== remote.size) throw new Error('The online file does not match its bounded version descriptor. Refresh before retrying.')
    const hash = await fingerprint(bytes)
    if (remote.hash && hash !== remote.hash) throw new Error('The online file fingerprint changed. Both copies were preserved.')
    this.active()
    return { bytes, hash }
  }
  private async readLocal(local: ProjectSyncFileSnapshot) {
    if (!local.exists || !local.hash || local.tooLarge) throw new Error('The local file is unavailable for synchronization.')
    this.active()
    const file = await this.options.host.readProjectSyncFile(this.options.root, local.path, local.hash)
    const bytes = Uint8Array.from(file.bytes)
    if (bytes.byteLength > MAX_BUFFERED_PROJECT_FILE_BYTES || file.hash !== local.hash || await fingerprint(bytes) !== local.hash) throw new Error('The local file changed while it was being read. Refresh before continuing.')
    this.active()
    return bytes
  }
  private async referenceMerge(local: ProjectSyncFileSnapshot, remote: ProjectSyncRemoteFile, baseline?: SelectiveSyncBaseline) {
    // Both the raw JSON file and the live Yjs bibliography can change while a
    // laptop is offline. A timestamp or matching path is not a common version.
    const transport = this.options.remote
    const live = remote.versionId.startsWith('live-preview:')
    if (remote.conflict && !live || baseline?.remoteVersionId === remote.versionId && !remote.conflict) return
    const left = await this.readLocal(local)
    const { bytes: right, hash } = await this.readRemote(remote, true)
    const writable = this.options.canUpload() && transport.canWrite?.() !== false
    // The initial live preview may only reorder or pretty-print the selected
    // local JSON. Establish the first file head using the author's bytes.
    if (writable && !baseline && live && !remote.conflict
      && await fingerprint(await canonicalizeSyncPreview(remote.path, left)) === hash) return { action: 'upload' as const, bytes: left }
    let common: Uint8Array | undefined
    if (baseline) {
      if (!baseline.localHash || !baseline.remoteVersionId) return
      if (baseline.localHash === local.hash) common = left
      else if (baseline.localHash === hash) common = right
      else {
        common = await transport.readReferenceVersion?.(baseline.remoteVersionId)
        if (!common || await fingerprint(common) !== baseline.localHash) return
      }
    }
    // A competing file head has to participate too. Missing history, deleted
    // heads, malformed JSON and conflicting edits must all stay unresolved.
    const head = remote.conflict ? await transport.readReferenceVersion?.(remote.versionId) : undefined
    if (remote.conflict && !head) return
    const bytes = mergeSyncReferenceAdditions(left, right, common, head)
    if (!bytes || bytes.byteLength > 10 * 1024 * 1024) return
    if (bytes === right && !remote.conflict) return { action: 'download' as const }
    if (writable) return { action: 'upload' as const, bytes }
  }
  private async load(compareInitialContents = false): Promise<Pass> {
    this.active()
    const stored = await this.options.host.readProjectSyncState(this.options.root, this.options.scope)
    this.active()
    const inventory = await this.options.host.listProjectFiles(this.options.root)
    this.active()
    const localFiles = inventory.files.filter((file) => isSelectableSyncPath(file.path))
    // After the first selection, a new reference (including a collaborator's edit)
    // can suggest a file in Files, but cannot authorize uploading it from this device.
    const selected = (defaults: Iterable<string>) => [...new Set([
      ...stored.state.trackedPaths, ...(stored.revision === null ? defaults : []),
    ])].filter(path => isSelectableSyncPath(path) && !stored.state.excludedPaths.includes(path)).sort()
    const preliminary = selected(this.options.getDefaultPaths(localFiles))
    const remoteFiles = (await this.options.remote.list(stored.state.baselines, preliminary))
      .filter(file => !hasHiddenPathSegment(file.path) && !isBibliographyImport(file.path)).map(file => ({ ...file }))
    this.active()
    const remoteByPath = new Map<string, ProjectSyncRemoteFile>()
    for (const file of remoteFiles) {
      const path = pathKey(file.path)
      if (remoteByPath.has(path)) throw new Error(`The online catalogue contains more than one current head for ${path}.`)
      remoteByPath.set(path, file)
    }
    const selectable = [...new Map([...localFiles, ...remoteFiles.map((file) => ({ path: file.path, bytes: file.size ?? 0, modifiedMs: 0 }))].map((file) => [file.path, file])).values()]
    const defaults = new Set(this.options.getDefaultPaths(selectable).filter(isSelectableSyncPath).map(pathKey))
    const excluded = new Set(stored.state.excludedPaths.filter(isVisibleSyncPath))
    const tracked = selected(defaults)
    const pass: Pass = { stored, rows: [] }
    // Retire hidden files and bibliography imports without touching either copy or its last common version.
    if (JSON.stringify(tracked) !== JSON.stringify(stored.state.trackedPaths)) await this.save(pass, { ...stored.state, trackedPaths: tracked })
    const allPaths = [...new Set([...selectable.map((file) => file.path), ...tracked])].sort()
    // A project may start without a bibliography. The first web citation then
    // creates a live library. Adopt it only into a definitely empty local slot.
    // The path is persisted only after the guarded download succeeds.
    const library = DEFAULT_ACQUISITION_BIBLIOGRAPHY
    const firstPreview = remoteByPath.get(library)
    const adoptLibrary = compareInitialContents && !inventory.truncated && !stored.state.paused && !this.pauseRequested
      && tracked.includes(this.options.manuscriptPath) && defaults.has(library) && !tracked.includes(library)
      && !excluded.has(library) && !this.pendingExclusions.has(library) && !stored.state.baselines[library]
      && firstPreview?.versionId.startsWith('live-preview:none:') && !firstPreview.conflict && !firstPreview.deleted
      && !localFiles.some(file => file.path.toLowerCase() === library)
    const inspection = await this.inspect(adoptLibrary ? [...tracked, library] : tracked)
    const trackedSet = new Set(tracked)
    if (adoptLibrary && inspection.files.get(library)?.exists === false) trackedSet.add(library)
    for (const path of allPaths) {
      const remote = remoteByPath.get(path)
      const local = inspection.files.get(path)
      if (!trackedSet.has(path)) {
        pass.rows.push({ path, tracked: false, isDefault: defaults.has(path), state: 'untracked', action: 'none', reason: 'This file is not followed. Select it to synchronize its copies.', remote, expectedLocalHash: null, expectedRemoteVersionId: remote?.versionId ?? null })
        continue
      }
      const error = inspection.errors.get(path) ?? (!local ? 'The local file could not be inspected.' : undefined)
      let classification: SelectiveSyncClassification
      if (error || remote?.conflict) classification = { path, state: 'conflict', action: 'resolve', reason: error ?? remote!.conflict!, expectedLocalHash: local?.hash ?? null, expectedRemoteVersionId: remote?.versionId ?? null }
      else {
        const baseline = pass.stored.state.baselines[path]
        // An immutable chunk manifest proves equality even when neither side has
        // a common baseline. Do not fetch a large file merely to compare it.
        const manifest = remote?.file
        if (remote && manifest && local?.hash && local.bytes === manifest.size && manifest.chunkSize === PROJECT_FILE_CHUNK_BYTES &&
            local.partHashes?.length === Math.ceil(local.bytes / manifest.chunkSize) && local.partHashes.length === manifest.parts.length &&
            manifest.parts.every((part, index) => part.partNumber === index + 1 && part.sha256 === local.partHashes![index])) remote.hash = local.hash
        classification = classifySelectiveSyncFile({ local: { ...local!, size: local!.bytes }, remote, baseline })
        const compare = !manifest && compareInitialContents && !pass.stored.state.paused && !this.pauseRequested && classification.state === 'conflict' && local!.exists && local!.hash && remote && !remote.hash && !remote.deleted && !remote.conflict && (!baseline || local!.hash !== baseline.localHash && remote.versionId !== baseline.remoteVersionId)
        if (compare) {
          try { const { hash } = await this.readRemote(remote, true); remote.hash = hash; classification = classifySelectiveSyncFile({ local: { ...local!, size: local!.bytes }, remote, baseline }) }
          catch (cause) { this.rowErrors.set(path, message(cause)) }
        }
      }
      if (path === DEFAULT_ACQUISITION_BIBLIOGRAPHY && local?.exists && local.hash && !local.tooLarge && remote && !remote.deleted && !remote.file
        && !pass.stored.state.paused && !this.pauseRequested && !this.pendingExclusions.has(path)
        && (classification.action === 'download' && remote.versionId.startsWith('live-preview:') || compareInitialContents && classification.state === 'conflict')) {
        const merge = await this.referenceMerge(local, remote, pass.stored.state.baselines[path]).catch(() => undefined)
        this.active()
        if (merge) {
          pass.mergedReferences = merge.bytes
          classification = { ...classification, state: merge.action, action: merge.action, reason: 'Combine compatible references by citation key.' }
        } else classification = { ...classification, state: 'conflict', action: 'resolve', reason: 'The bibliographies could not be combined safely. Compare both copies before choosing a version.' }
      }
      const rowError = error ?? this.rowErrors.get(path)
      pass.rows.push({ ...classification, tracked: true, isDefault: defaults.has(path), local, remote, ...(rowError ? { state: 'error', error: rowError, reason: rowError } : {}) })
    }
    this.publish({ rows: pass.rows, paused: pass.stored.state.paused, trackedPaths: tracked, excludedPaths: [...excluded], stale: false, lastCheckedAt: Date.now() })
    return pass
  }
  private async baseline(pass: Pass, path: string, hash: string, versionId: string) {
    const state = pass.stored.state
    const trackedPaths = state.trackedPaths.includes(path) ? state.trackedPaths : [...state.trackedPaths, path].sort()
    await this.save(pass, { ...state, trackedPaths, baselines: { ...state.baselines, [path]: { localHash: hash, remoteVersionId: versionId } } })
  }
  private writable() { if (!this.options.canUpload() || this.options.remote.canWrite?.() === false) throw new Error('Your access is read-only. Local changes are preserved; an editor can publish or resolve conflicting versions.') }
  private async localApplied(path: string, result: ApplyProjectSyncFileResult) {
    this.active()
    await this.options.onLocalApplied?.(path, result)
    this.active()
  }
  private async remoteWritten(path: string, bytes: Uint8Array, versionId: string) {
    this.active()
    await this.options.onRemoteWritten?.(path, bytes, versionId)
    this.active()
  }
  private chunks() {
    this.active()
    if (!this.options.chunkHost?.available) throw new Error('Large file synchronization requires a current desktop application.')
    return this.options.chunkHost
  }
  private async writeSource(local: ProjectSyncFileSnapshot, expectedVersionId: string | null) {
    this.writable()
    if (!this.options.remote.writeSource) throw new Error('The server does not support resumable synchronization.')
    const source = projectSyncFileSource(this.options.root, local, this.chunks())
    try {
      return await this.options.remote.writeSource(local.path, source, expectedVersionId, (completedBytes, totalBytes) => {
        this.publish({ transfer: { path: local.path, direction: 'upload', completedBytes, totalBytes } })
      })
    } finally { this.publish({ transfer: undefined }) }
  }
  private async applyDownload(file: ProjectFile, path: string, expectedHash: string | null) {
    const host = this.chunks()
    const { remote, scope, root } = this.options
    if (!remote.openFile) throw new Error('The server does not support resumable synchronization.')
    const source = await remote.openFile(file)
    const scopeKey = projectFileScopeKey({ ...scope, userId: source.userId, fileId: file.id })
    let applied: ApplyProjectSyncFileResult | undefined
    await downloadProjectFile({
      file, scopeKey, readPart: source.readPart, signal: this.cancellation.signal,
      onProgress: (completedBytes, totalBytes) => this.publish({ transfer: { path, direction: 'download', completedBytes, totalBytes } }),
    }, {
      desktop: host,
      install: async (operation, spec) => {
        await source.assertCurrent()
        this.active()
        applied = await host.applyProjectSyncDownload({ root, path, expectedHash, operation, spec })
      },
    }).finally(() => this.publish({ transfer: undefined }))
    this.active()
    if (!applied || applied.path !== path || applied.bytes !== file.size) throw new Error('The download did not complete. Retry to resume it.')
    return applied
  }
  private async upload(pass: Pass, row: ProjectSyncControllerRow, merged?: Uint8Array) {
    this.writable()
    const local = row.local!
    if (local.bytes > MAX_BUFFERED_PROJECT_FILE_BYTES) {
      const written = await this.writeSource(local, row.expectedRemoteVersionId)
      await this.baseline(pass, row.path, local.hash!, written.versionId)
      await this.localApplied(row.path, { path: row.path, bytes: local.bytes, hash: local.hash!, recoveryPath: null })
      return
    }
    const current = await this.readLocal(local)
    const bytes = merged ?? current
    this.active()
    const written = await this.options.remote.write(row.path, bytes, row.expectedRemoteVersionId)
    const common = written.bytes ? Uint8Array.from(written.bytes) : bytes
    if (common.byteLength > MAX_BUFFERED_PROJECT_FILE_BYTES) throw new Error('The published file exceeds the synchronization limit.')
    const hash = await fingerprint(common)
    if (hash !== row.local!.hash) {
      const applied = await this.apply(row.path, common, row.local!.hash)
      await this.baseline(pass, row.path, applied.hash, written.versionId)
      await this.localApplied(row.path, applied)
    } else await this.baseline(pass, row.path, hash, written.versionId)
    await this.remoteWritten(row.path, common, written.versionId)
  }
  private async apply(path: string, bytes: Uint8Array, expectedHash: string | null) {
    this.active()
    const applied = await this.options.host.applyProjectSyncFile({ root: this.options.root, path, bytes: [...bytes], expectedHash })
    if (applied.hash !== await fingerprint(bytes)) throw new Error('The saved local file does not match the selected online version.')
    this.active()
    return applied
  }
  private async download(pass: Pass, row: ProjectSyncControllerRow) {
    const remote = row.remote!
    if (remote.file) {
      const applied = await this.applyDownload(remote.file, row.path, row.expectedLocalHash)
      await this.baseline(pass, row.path, applied.hash, remote.versionId)
      await this.localApplied(row.path, applied)
      return
    }
    let { bytes, hash } = await this.readRemote(remote)
    let versionId = remote.versionId
    let promoted = false
    if (versionId.startsWith('live-preview:') && this.options.canUpload() && this.options.remote.canWrite?.() !== false) {
      const written = await this.options.remote.write(row.path, bytes, versionId)
      versionId = written.versionId
      if (written.bytes) { bytes = Uint8Array.from(written.bytes); hash = await fingerprint(bytes) }
      promoted = true
    }
    if (row.local?.exists && row.local.hash === hash) {
      await this.baseline(pass, row.path, hash, versionId)
      if (promoted) await this.remoteWritten(row.path, bytes, versionId)
      return
    }
    const applied = await this.apply(row.path, bytes, row.expectedLocalHash)
    await this.baseline(pass, row.path, applied.hash, versionId)
    await this.localApplied(row.path, applied)
    if (promoted) await this.remoteWritten(row.path, bytes, versionId)
  }
  refresh = () => this.enqueue(async () => { this.rowErrors.clear(); await this.load() })
  sync = () => this.enqueue(async () => {
    this.rowErrors.clear()
    const pass = await this.load(true)
    if (pass.stored.state.paused || this.pauseRequested) return
    for (const row of pass.rows) {
      this.active()
      if (this.pauseRequested) break
      if (!row.tracked || this.pendingExclusions.has(row.path)) continue
      try {
        if (row.action === 'record-baseline' && row.local?.hash && row.remote) {
          if (row.remote.versionId.startsWith('live-preview:') && this.options.canUpload() && this.options.remote.canWrite?.() !== false) await this.upload(pass, row)
          else await this.baseline(pass, row.path, row.local.hash, row.remote.versionId)
        }
        else if (row.action === 'upload') await this.upload(pass, row, row.path === DEFAULT_ACQUISITION_BIBLIOGRAPHY ? pass.mergedReferences : undefined)
        else if (row.action === 'download') await this.download(pass, row)
      } catch (error) {
        this.rowErrors.set(row.path, message(error))
        if (error instanceof StateSaveFailure) throw error
      }
    }
    await this.load()
  })
  setTracked = (path: string, on: boolean) => {
    pathKey(path)
    if (!on) this.pendingExclusions.add(path)
    return this.enqueue(async () => {
      try {
        const pass = { stored: await this.options.host.readProjectSyncState(this.options.root, this.options.scope), rows: [] }
        const trackedPaths = new Set(pass.stored.state.trackedPaths)
        const excludedPaths = new Set(pass.stored.state.excludedPaths)
        if (on) { trackedPaths.add(path); excludedPaths.delete(path) } else { trackedPaths.delete(path); excludedPaths.add(path) }
        await this.save(pass, { ...pass.stored.state, trackedPaths: [...trackedPaths].sort(), excludedPaths: [...excludedPaths].sort() })
        this.rowErrors.clear()
        await this.load()
      } finally { this.pendingExclusions.delete(path) }
    })
  }
  setPaused = (paused: boolean) => {
    this.pauseRequested = paused
    return this.enqueue(async () => {
      const pass = { stored: await this.options.host.readProjectSyncState(this.options.root, this.options.scope), rows: [] }
      this.pauseRequested = paused
      try { await this.save(pass, { ...pass.stored.state, paused }) }
      catch (error) { this.pauseRequested = pass.stored.state.paused; throw error }
      await this.load()
    })
  }
  private copyPath(path: string, side: 'local' | 'online') {
    const slash = path.lastIndexOf('/')
    const folder = slash < 0 ? '' : path.slice(0, slash + 1)
    const name = path.slice(slash + 1)
    const dot = name.lastIndexOf('.')
    const stem = (dot > 0 ? name.slice(0, dot) : name).slice(0, 140)
    const extension = dot > 0 ? name.slice(dot) : ''
    return `${folder}${stem}.conflict-${side}-${crypto.randomUUID().slice(0, 8)}${extension}`
  }
  private async archive(pass: Pass, path: string, bytes: Uint8Array, side: 'local' | 'online') {
    this.writable()
    const copy = this.copyPath(path, side)
    const applied = await this.apply(copy, bytes, null)
    const written = await this.options.remote.write(copy, bytes, null)
    if (written.bytes && await fingerprint(written.bytes) !== applied.hash) throw new Error('The conflict copy changed during publication. The original copies are preserved.')
    await this.save(pass, { ...pass.stored.state, trackedPaths: [...new Set([...pass.stored.state.trackedPaths, copy])].sort(), baselines: { ...pass.stored.state.baselines, [copy]: { localHash: applied.hash, remoteVersionId: written.versionId } } })
    await this.remoteWritten(copy, bytes, written.versionId)
    return copy
  }
  private async archiveLarge(pass: Pass, current: ProjectSyncControllerRow, side: 'local' | 'online') {
    this.writable()
    const copy = this.copyPath(current.path, side)
    const applied = side === 'local'
      ? await this.chunks().copyProjectSyncFile(this.options.root, current.path, current.local!.hash!, copy)
      : await this.applyDownload(current.remote!.file!, copy, null)
    const [snapshot] = await this.options.host.inspectProjectSyncFiles(this.options.root, [copy])
    if (!snapshot || snapshot.path !== copy || snapshot.hash !== applied.hash) throw new Error('The conflict copy changed before upload. Both originals were preserved.')
    const written = await this.writeSource(snapshot, null)
    await this.save(pass, { ...pass.stored.state, trackedPaths: [...new Set([...pass.stored.state.trackedPaths, copy])].sort(), baselines: { ...pass.stored.state.baselines, [copy]: { localHash: applied.hash, remoteVersionId: written.versionId } } })
    await this.localApplied(copy, applied)
  }
  private async localPreview(local: ProjectSyncFileSnapshot) {
    if (local.bytes <= MAX_BUFFERED_PROJECT_FILE_BYTES) return this.readLocal(local)
    const source = projectSyncFileSource(this.options.root, local, this.chunks())
    return new Uint8Array(await source.slice(0, PROJECT_FILE_CHUNK_BYTES).arrayBuffer()).slice(0, 24_000)
  }
  private async remotePreview(remote: ProjectSyncRemoteFile) {
    if (!remote.file) return this.readRemote(remote, true)
    if (!this.options.remote.openFile) throw new Error('The server does not support resumable synchronization.')
    const source = await this.options.remote.openFile(remote.file)
    const bytes = await source.readPart(1, this.cancellation.signal)
    await source.assertCurrent()
    return { bytes: bytes.slice(0, 24_000), hash: remote.hash }
  }
  private sameVersions(before: ProjectSyncControllerRow, after: ProjectSyncControllerRow) {
    return before.local?.exists === after.local?.exists && before.local?.hash === after.local?.hash
      && before.remote?.versionId === after.remote?.versionId && Boolean(before.remote?.deleted) === Boolean(after.remote?.deleted)
      && (!before.remote?.hash || !after.remote?.hash || before.remote.hash === after.remote.hash)
  }
  private expectedMatches(row: ProjectSyncControllerRow, expected?: ProjectSyncExpectedVersions) {
    return !expected || row.expectedLocalHash === expected.localHash && row.expectedRemoteVersionId === expected.remoteVersionId
  }
  compare = (path: string, expected?: ProjectSyncExpectedVersions): Promise<ProjectSyncComparison> => {
    const displayed = this.snapshot.rows.find((row) => row.path === path)
    const pinned = expected ? { ...expected } : undefined
    let comparison: ProjectSyncComparison | undefined
    return this.enqueue(async () => {
      if (!displayed?.tracked || !this.expectedMatches(displayed, pinned)) throw new Error('This file changed since it was displayed. Review the refreshed versions before comparing them.')
      this.rowErrors.delete(path)
      const pass = await this.load()
      const current = pass.rows.find((row) => row.path === path)
      if (!current?.tracked || !current.local || !this.sameVersions(displayed, current)) throw new Error('This file changed since it was displayed. Both copies are preserved; compare the refreshed versions.')
      const [localBytes, online] = await Promise.all([
        current.local.exists ? this.localPreview(current.local) : Promise.resolve(undefined),
        current.remote && !current.remote.deleted ? this.remotePreview(current.remote) : Promise.resolve(undefined),
      ])
      this.active()
      comparison = {
        path,
        ...(localBytes ? { local: { bytes: localBytes, hash: current.local.hash!, ...(localBytes.length < current.local.bytes ? { size: current.local.bytes } : {}) } } : {}),
        ...(online ? { remote: { bytes: online.bytes, hash: online.hash, versionId: current.remote!.versionId, ...(current.remote!.file ? { size: current.remote!.file.size } : {}) } } : {}),
        expected: { localHash: current.expectedLocalHash, remoteVersionId: current.expectedRemoteVersionId },
      }
    }).then(() => { this.active(); return comparison! })
  }
  resolve = (path: string, choice: 'local' | 'remote' | 'both', expected?: ProjectSyncExpectedVersions) => {
    const displayed = this.snapshot.rows.find((row) => row.path === path)
    const pinned = expected ? { ...expected } : undefined
    return this.enqueue(async () => {
      if (!displayed?.tracked) throw new Error('Refresh this followed file before choosing a conflict resolution.')
      if (!this.expectedMatches(displayed, pinned)) throw new Error('This file changed since the conflict was displayed. Both copies are preserved; review the refreshed versions.')
      this.rowErrors.delete(path)
      const pass = await this.load()
      const current = pass.rows.find((row) => row.path === path)
      if (!current?.tracked || !current.local || !this.sameVersions(displayed, current)) throw new Error('This file changed since the conflict was displayed. Both copies are preserved; review the refreshed versions.')
      const local = current.local.exists ? current.local : undefined
      const online = current.remote && !current.remote.deleted ? current.remote : undefined
      if (choice === 'both' && (!local || !online)) throw new Error('Keeping both needs two available files. Restore the missing copy or stop following this path.')
      if (choice === 'local' && !local) throw new Error('The local file is missing. Choose the online copy or stop following this path.')
      if (choice === 'remote' && !online) throw new Error('The online file is missing. Publish the local copy or stop following this path.')
      if (choice === 'local' && online) {
        if (online.file) await this.archiveLarge(pass, current, 'online')
        else await this.archive(pass, path, (await this.readRemote(online, true)).bytes, 'online')
      }
      if (choice !== 'local' && local) {
        if (local.bytes > MAX_BUFFERED_PROJECT_FILE_BYTES) await this.archiveLarge(pass, current, 'local')
        else await this.archive(pass, path, await this.readLocal(local), 'local')
      }
      // Archiving takes time: reject any intervening edit before choosing the winner.
      const checked = await this.load()
      const latest = checked.rows.find((row) => row.path === path)
      if (!latest || !this.sameVersions(current, latest)) throw new Error('A copy changed while preserving the conflict. Both original versions and the conflict copy are kept; refresh before retrying.')
      pass.stored = checked.stored
      if (choice === 'local') await this.upload(pass, latest)
      else await this.download(pass, latest)
      this.rowErrors.delete(path)
      await this.load()
    })
  }
}
