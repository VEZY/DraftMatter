import { ProjectFileClient } from './collaboration/projectFileClient'
import { isSyncProjectFilePath } from './collaboration/projectFiles'
import type { CollaborationFileService } from './CollaborationDialog'
import { desktopHost } from './desktopHost'
import { projectFileKind } from './projectFileInventory'
import { projectPortableReviewSource } from './reviewProjector'
import { bytesToBase64 } from './sharedEditor/projectResources'
import { createStoredZip } from './zipArchive'

type Content = string | Uint8Array
export interface PublicationFile {
  path: string
  sensitive?: boolean
  hint: string
  read: () => Promise<Content>
}

export function shareablePublicationPath(path: string) {
  return isSyncProjectFilePath(path) && !path.split('/').some(part =>
    (part.startsWith('.') && !['.python-version', '.Rprofile'].includes(part)) ||
    /^(?:credentials?|secrets?|tokens?|passwords?|id_(?:rsa|ed25519|ecdsa|dsa))(?:[._-]|$)|\.(?:pem|p12|pfx|key|kdbx)$|^sync-conflicts$|\.conflict-(local|online)-/i.test(part))
}

export async function publicationFiles(options: {
  manuscript: string; source: string; root?: string; remote?: CollaborationFileService | null
  resources: Map<string, Content>
}) {
  const { manuscript, source, root, remote, resources } = options
  const files = new Map<string, PublicationFile['read']>()
  if (remote) {
    const client = new ProjectFileClient(remote.client, remote.workspace.id, remote.projectId, remote.currentUserId)
    const catalogue = await client.catalogue()
    const heads = catalogue.heads && new Set(catalogue.heads.filter(head => !head.deleted).map(head => head.versionId))
    for (const file of [...catalogue.files].sort((a,b) => a.createdAt.localeCompare(b.createdAt))) {
      if (!heads || heads.has(file.id)) files.set(file.path, async () => {
        if (file.size > archiveLimit) throw Error('This file exceeds the project archive limit: ' + file.path)
        const result = await client.readPreview(file, Math.max(1,file.size))
        if (result.truncated) throw Error('Incomplete file: ' + file.path)
        return result.bytes
      })
    }
  }
  for (const [path, content] of resources) if (!files.has(path)) files.set(path, async () => content)
  if (root) {
    const inventory = await desktopHost.listProjectFiles(root)
    if (inventory.truncated) throw Error('The project file list is incomplete. Reduce the project folder before depositing.')
    for (const file of inventory.files) files.set(file.path, async () => {
      if (file.bytes > archiveLimit) throw Error('This file exceeds the project archive limit: ' + file.path)
      const result = await desktopHost.readProjectFilePreview(root, file.path, Math.max(1,file.bytes))
      if (result.truncated || result.modifiedMs !== file.modifiedMs) throw Error('File changed. Reopen the publication dialog: ' + file.path)
      return Uint8Array.from(result.bytes)
    })
  }
  files.set(manuscript, async () => source)
  return [...files].filter(([path]) => shareablePublicationPath(path)).map(([path, read]) => {
    const name = path.split('/').at(-1)!
    const environment = projectFileKind(path) === 'environment' || /^(?:poetry\.lock|Pipfile(?:\.lock)?|pixi\.(?:toml|lock)|DESCRIPTION|\.python-version|\.Rprofile)$/i.test(name)
    const hint = path === manuscript ? 'Manuscript source' : source.includes(path) || source.includes(name) ? 'Mentioned in the manuscript' : environment ? 'Computing environment' : ''
    const sensitive = /(?:^|[/. _-])(?:private|personal|confidential|patient[s]?|participant[s]?|contacts?|emails?|identifiers?|api[_-]?keys?|secrets?|tokens?|passwords?|credentials?)(?:[/. _-]|$)/i.test(path)
      || /^\.Rprofile$/i.test(name)
    return { path, hint, read, sensitive }
  }).sort((a,b) => Number(b.path === manuscript)-Number(a.path === manuscript) || Number(!!b.hint)-Number(!!a.hint) || a.path.localeCompare(b.path))
}

const archiveLimit = 16 * 1024 * 1024
export async function publicationArchive(files: PublicationFile[]) {
  if (!files.length) return undefined
  const entries = []
  let size = 0
  for (const file of files) {
    let bytes = await file.read()
    if (/\.(?:md|qmd|markdown)$/i.test(file.path)) {
      const projection = projectPortableReviewSource(typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes), { view: 'final' })
      if (!projection.ok) throw Error('Resolve overlapping suggestions before sharing ' + file.path)
      bytes = projection.source
    }
    const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
    if (!data.includes(0) && /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:ghp_[A-Za-z0-9]{36}|AKIA[A-Z0-9]{16})\b/.test(new TextDecoder().decode(data))) {
      throw Error('A possible private key or access credential was detected in ' + file.path + '. Remove the credential or deselect this file before publishing.')
    }
    size += data.length
    if (size > archiveLimit) throw Error('Selected files exceed 16 MiB. Deselect files to continue.')
    entries.push({name: file.path, bytes: data})
  }
  return bytesToBase64(createStoredZip(entries))
}
