import { ProjectFileClient } from './collaboration/projectFileClient'
import { isSyncProjectFilePath } from './collaboration/projectFiles'
import type { CollaborationFileService } from './CollaborationDialog'
import { desktopHost } from './desktopHost'
import { projectFileKind } from './projectFileInventory'
import type { PublicationAsset } from './publicationAssets'
import { parseReviewMarkup } from './reviewMarkup'
import { projectPortableReviewSource } from './reviewProjector'
import { bytesToBase64 } from './sharedEditor/projectResources'
import { createStoredZip } from './zipArchive'

type Content = string | Uint8Array
export interface PublicationFile {
  path: string
  sensitive?: boolean
  hint: string
  size: number
  read: (signal?: AbortSignal) => Promise<Content>
}

const encoder = new TextEncoder()
export const archiveLimit = 16 * 1024 * 1024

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
      if (!heads || heads.has(file.id)) files.set(file.path, { size: file.size, read: async signal => {
        if (file.size > archiveLimit) throw Error('This file exceeds the project archive limit: ' + file.path)
        const result = await client.readPreview(file, Math.max(1,file.size), signal)
        if (result.truncated) throw Error('Incomplete file: ' + file.path)
        return result.bytes
      } })
    }
  }
  for (const [path, content] of resources) if (!files.has(path)) files.set(path, inMemory(content))
  if (root) {
    const inventory = await desktopHost.listProjectFiles(root)
    if (inventory.truncated) throw Error('The project file list is incomplete. Reduce the project folder before depositing.')
    for (const file of inventory.files) files.set(file.path, { size: file.bytes, read: async () => {
      if (file.bytes > archiveLimit) throw Error('This file exceeds the project archive limit: ' + file.path)
      const result = await desktopHost.readProjectFilePreview(root, file.path, Math.max(1,file.bytes))
      if (result.truncated || result.modifiedMs !== file.modifiedMs) throw Error('File changed. Reopen the publication dialog: ' + file.path)
      return Uint8Array.from(result.bytes)
    } })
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
  const oversized = files.find(file => file.size > archiveLimit)
  if (oversized) return oversized.path + ' exceeds 16 MiB. Deselect it to continue.'
  if (files.reduce((total, file) => total + file.size, 0) > archiveLimit)
    return 'Selected files exceed 16 MiB in total. Deselect files to continue.'
}

export type PreparedPublicationFile = PublicationFile & { pending: number }

// Inspect only selected Markdown after the inexpensive size check. Freeze its
// projected contents so consent cannot be applied to a different set of edits.
export async function preparePublicationFiles(files: PublicationFile[], signal?: AbortSignal) {
  const problem = archiveSizeProblem(files)
  if (problem) throw Error(problem)
  const prepared: PreparedPublicationFile[] = []
  for (const file of files) {
    signal?.throwIfAborted()
    if (!/\.(?:md|qmd|markdown)$/i.test(file.path)) {
      prepared.push({ ...file, pending: 0 })
      continue
    }
    const bytes = await file.read(signal)
    signal?.throwIfAborted()
    const projection = projectPublicationSource(typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes))
    if (!projection.ok) throw Error('Resolve overlapping suggestions before sharing ' + file.path + ' or deselect this file.')
    prepared.push({ ...file, ...inMemory(projection.source), pending: projection.pending.length })
  }
  const finalProblem = archiveSizeProblem(prepared)
  if (finalProblem) throw Error(finalProblem)
  return prepared
}

export async function publicationArchive(files: PreparedPublicationFile[], includePending = false) {
  if (!files.length) return undefined
  if (!includePending && files.some(file => file.pending)) throw Error('Confirm the pending suggestions before publishing.')
  const problem = archiveSizeProblem(files)
  if (problem) throw Error(problem)
  const entries = []
  let size = 0
  for (const file of files) {
    const bytes = await file.read()
    const data = typeof bytes === 'string' ? encoder.encode(bytes) : bytes
    size += data.length
    if (size > archiveLimit) throw Error('Selected files exceed 16 MiB. Deselect files to continue.')
    if (data.length !== file.size) throw Error('File changed. Reopen the publication dialog: ' + file.path)
    if (!data.includes(0) && /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:ghp_[A-Za-z0-9]{36}|AKIA[A-Z0-9]{16})\b/.test(new TextDecoder().decode(data))) {
      throw Error('A possible private key or access credential was detected in ' + file.path + '. Remove the credential or deselect this file before publishing.')
    }
    entries.push({name: file.path, bytes: data})
  }
  return bytesToBase64(createStoredZip(entries))
}
