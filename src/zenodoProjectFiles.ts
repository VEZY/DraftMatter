import { ProjectFileClient, projectFilePartHash } from './collaboration/projectFileClient'
import { isSyncProjectFilePath, PROJECT_FILE_CHUNK_BYTES, PROJECT_FILE_PREVIEW_MAX_BYTES, PROJECT_FILE_QUOTA_BYTES } from './collaboration/projectFiles'
import type { CollaborationFileService } from './CollaborationDialog'
import { desktopHost } from './desktopHost'
import { projectFileKind } from './projectFileInventory'
import type { PublicationAsset } from './publicationAssets'
import { parseReviewMarkup } from './reviewMarkup'
import { projectPortableReviewSource } from './reviewProjector'
import { storedZipByteLength } from './zipArchive'
import { projectSyncFileSource } from './projectSyncFiles'

type Content = string | Uint8Array
export interface PublicationFile {
  path: string
  sensitive?: boolean
  hint: string
  size: number
  read: (signal?: AbortSignal) => Promise<Content | AsyncIterable<Uint8Array>>
}

const encoder = new TextEncoder()
export const archiveLimit = PROJECT_FILE_QUOTA_BYTES
// The service reserves additional room for ZIP entry headers and the directory.
export const packagedLimit = archiveLimit + 2 * 1024 * 1024

function changed(path: string) {
  return Error('File changed. Reopen the publication dialog: ' + path)
}

/** Both local and online sources yield bounded parts, including on the verification pass. */
export async function* publicationFileChunks(file: PublicationFile, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const content = await file.read(signal)
  signal?.throwIfAborted()
  if (typeof content === 'string' || content instanceof Uint8Array) {
    const bytes = typeof content === 'string' ? encoder.encode(content) : content
    if (bytes.length !== file.size) throw changed(file.path)
    for (let start = 0; start < bytes.length; start += PROJECT_FILE_CHUNK_BYTES) {
      signal?.throwIfAborted()
      yield bytes.subarray(start, start + PROJECT_FILE_CHUNK_BYTES)
    }
    return
  }
  let read = 0
  for await (const chunk of content) {
    signal?.throwIfAborted()
    read += chunk.length
    if (read > file.size || !chunk.length || chunk.length > PROJECT_FILE_CHUNK_BYTES) throw changed(file.path)
    yield chunk
  }
  if (read !== file.size) throw changed(file.path)
}

function localSource(root: string, file: { path: string; bytes: number; modifiedMs: number }): PublicationFile['read'] {
  const { path, bytes, modifiedMs } = file
  if (bytes <= 1024 * 1024) return async () => {
    const result = await desktopHost.readProjectFilePreview(root, path, Math.max(1, bytes))
    if (result.truncated || result.modifiedMs !== modifiedMs) throw changed(path)
    return Uint8Array.from(result.bytes)
  }
  let source: ReturnType<typeof projectSyncFileSource> | undefined
  return async signal => {
    if (!source) {
      const [snapshot] = await desktopHost.inspectProjectSyncFiles(root, [path])
      if (!snapshot?.exists || snapshot.path !== path || snapshot.bytes !== bytes || snapshot.modifiedMs !== modifiedMs) throw changed(path)
      source = projectSyncFileSource(root, snapshot)
    }
    const current = source
    return (async function* () {
      for (let start = 0; start < bytes; start += PROJECT_FILE_CHUNK_BYTES) {
        signal?.throwIfAborted()
        yield new Uint8Array(await current.slice(start, Math.min(start + PROJECT_FILE_CHUNK_BYTES, bytes)).arrayBuffer())
      }
    })()
  }
}

function inMemory(content: Content) {
  return { size: typeof content === 'string' ? encoder.encode(content).byteLength : content.byteLength, read: async () => content }
}

export function projectPublicationSource(source: string) {
  const document = parseReviewMarkup(source)
  const projection = projectPortableReviewSource(document, { view: 'final' })
  const applied = new Set(projection.appliedChangeIds)
  const pending = document.changes.filter(change => change.status === 'open' && applied.has(change.id))
  return { ...projection, pending }
}

export function shareablePublicationPath(path: string) {
  return isSyncProjectFilePath(path) && !path.split('/').some(part =>
    (part.startsWith('.') && !['.python-version', '.Rprofile'].includes(part)) ||
    /^(?:credentials?|secrets?|tokens?|passwords?|id_(?:rsa|ed25519|ecdsa|dsa))(?:[._-]|$)|\.(?:pem|p12|pfx|key|kdbx)$|^sync-conflicts$|\.conflict-(local|online)-/i.test(part))
}

export async function publicationFiles(options: {
  manuscript: string; source: string; root?: string; remote?: CollaborationFileService | null
  resources: Map<string, Content>
  renderedAssets?: readonly PublicationAsset[]
}) {
  const { manuscript, source, root, remote, resources } = options
  const files = new Map<string, Pick<PublicationFile, 'size' | 'read'>>()
  if (remote) {
    const client = new ProjectFileClient(remote.client, remote.workspace.id, remote.projectId, remote.currentUserId)
    const catalogue = await client.catalogue()
    const heads = catalogue.heads && new Set(catalogue.heads.filter(head => !head.deleted).map(head => head.versionId))
    for (const file of [...catalogue.files].sort((a,b) => a.createdAt.localeCompare(b.createdAt))) {
      if (!heads || heads.has(file.id)) files.set(file.path, {
        size: file.size,
        read: async signal => (async function* () {
          for (const part of file.parts) yield await client.readPart(file, part.partNumber, signal)
        })(),
      })
    }
  }
  for (const [path, content] of resources) if (!files.has(path)) files.set(path, inMemory(content))
  if (root) {
    const inventory = await desktopHost.listProjectFiles(root)
    if (inventory.truncated) throw Error('The project file list is incomplete. Reduce the project folder before depositing.')
    for (const file of inventory.files) files.set(file.path, { size: file.bytes, read: localSource(root, file) })
  }
  // A linked desktop project may have a different local copy of a shared
  // figure. Keep the rendering snapshot for that choice in the file list.
  for (const asset of options.renderedAssets ?? []) {
    if (files.has(asset.path)) files.set(asset.path, inMemory(asset.bytes))
  }
  files.set(manuscript, inMemory(source))
  return describePublicationFiles(files, manuscript, source)
}

export function describePublicationFiles(files: Map<string, Pick<PublicationFile, 'size' | 'read'>>, manuscript: string, source: string) {
  return [...files].filter(([path]) => shareablePublicationPath(path)).map(([path, file]) => {
    const name = path.split('/').at(-1)!
    const environment = projectFileKind(path) === 'environment' || /^(?:poetry\.lock|Pipfile(?:\.lock)?|pixi\.(?:toml|lock)|DESCRIPTION|\.python-version|\.Rprofile)$/i.test(name)
    const hint = path === manuscript ? 'Manuscript source' : source.includes(path) || source.includes(name) ? 'Mentioned in the manuscript' : environment ? 'Computing environment' : ''
    const sensitive = /(?:^|[/. _-])(?:private|personal|confidential|patient[s]?|participant[s]?|contacts?|emails?|identifiers?|api[_-]?keys?|secrets?|tokens?|passwords?|credentials?)(?:[/. _-]|$)/i.test(path)
      || /^\.Rprofile$/i.test(name)
    return { path, hint, ...file, sensitive }
  }).sort((a,b) => Number(b.path === manuscript)-Number(a.path === manuscript) || Number(!!b.hint)-Number(!!a.hint) || a.path.localeCompare(b.path))
}

export function archiveSizeProblem(files: Pick<PublicationFile, 'path' | 'size'>[]) {
  if (files.some(file => !Number.isSafeInteger(file.size) || file.size < 0)) return 'Invalid file size. Reopen the publication dialog.'
  const oversized = files.find(file => file.size > archiveLimit)
  if (oversized) return oversized.path + ' exceeds 1 GB. Deselect it to continue.'
  if (files.reduce((total, file) => total + file.size, 0) > archiveLimit)
    return 'Selected files exceed 1 GB in total. Deselect files to continue.'
  if (files.length > 65_535 || storedZipByteLength(files) > packagedLimit)
    return 'Too many file names for the project archive. Select fewer files to continue.'
}

export type PreparedPublicationFile = PublicationFile & { pending: number; checkReviewMarkers?: boolean }

async function cleanMarkdown(file: PublicationFile, signal?: AbortSignal) {
  const decoder = new TextDecoder()
  let source = ''
  for await (const chunk of publicationFileChunks(file, signal)) source += decoder.decode(chunk, { stream: true })
  const projection = projectPublicationSource(source + decoder.decode())
  if (!projection.ok) throw Error('Resolve overlapping suggestions before sharing ' + file.path + ' or deselect this file.')
  return { bytes: encoder.encode(projection.source), pending: projection.pending.length }
}

// If many Markdown supplements are selected, retain a digest instead of
// caching the whole project. Consent still applies only to the same projection.
function checkedMarkdown(file: PublicationFile, hash: string): PublicationFile['read'] {
  return async signal => {
    const { bytes } = await cleanMarkdown(file, signal)
    if (await projectFilePartHash(bytes) !== hash) throw changed(file.path)
    return bytes
  }
}

// Inspect only selected Markdown after the inexpensive size check. Freeze its
// projected contents so consent cannot be applied to a different set of edits.
export async function preparePublicationFiles(files: PublicationFile[], signal?: AbortSignal) {
  const problem = archiveSizeProblem(files)
  if (problem) throw Error(problem)
  const prepared: PreparedPublicationFile[] = []
  let cacheRemaining = PROJECT_FILE_PREVIEW_MAX_BYTES
  for (const file of files) {
    signal?.throwIfAborted()
    if (!/\.(?:md|qmd|markdown)$/i.test(file.path)) {
      prepared.push({ ...file, pending: 0 })
      continue
    }
    // Very large Markdown supplements without review markup can stream like data.
    // The full scan before upload rejects embedded review records in these files.
    if (file.size > PROJECT_FILE_PREVIEW_MAX_BYTES) {
      prepared.push({ ...file, pending: 0, checkReviewMarkers: true })
      continue
    }
    const { bytes, pending } = await cleanMarkdown(file, signal)
    if (bytes.length <= cacheRemaining) {
      cacheRemaining -= bytes.length
      prepared.push({ ...file, ...inMemory(bytes), pending })
    } else {
      prepared.push({ ...file, size: bytes.length, read: checkedMarkdown(file, await projectFilePartHash(bytes)), pending })
    }
  }
  const finalProblem = archiveSizeProblem(prepared)
  if (finalProblem) throw Error(finalProblem)
  return prepared
}
