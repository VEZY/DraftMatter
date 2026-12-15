import * as Y from 'yjs'
import { CollaborativeDocument } from './sharedEditor/collaboration'
import { projectCollaborationPortableSource } from './sharedEditor/collaborationCheckpoint'
import { base64ToBytes, readProjectResources } from './sharedEditor/projectResources'
import { isSyncProjectFilePath } from './collaboration/projectFiles'
import { projectFilePartHash } from './collaboration/projectFileClient'
import { createStoredZip } from './zipArchive'

interface BackupRow {
  type: string
  id: string
  revision: string
  heads: { id: string; path: string }[]
  sequence: string
  path: string
  size: number
  base64: string
  partNumber: number
  parts: { sha256: string; partNumber: number }[]
}

export async function workingPaper(text: string) {
  const rows: BackupRow[] = text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const header = rows[0]
  if (header.type !== 'project' || !header.revision || rows.at(-1)?.type !== 'complete')
    throw Error('Incomplete backup. Try again.')
  const doc = new CollaborativeDocument()
  const files = new Map<string, Uint8Array>()
  try {
    const snapshot = rows.filter((row) => row.type === 'snapshot').at(-1)
    if (snapshot) Y.applyUpdate(doc.doc, base64ToBytes(snapshot.base64))
    for (const row of rows) {
      if (row.type === 'update' && BigInt(row.sequence) > BigInt(snapshot?.sequence ?? 0))
        Y.applyUpdate(doc.doc, base64ToBytes(row.base64))
    }
    const source = projectCollaborationPortableSource(doc)
    const resources = readProjectResources(doc.doc)
    for (const image of resources.images) files.set(image.path, base64ToBytes(image.base64))
    for (const { id, path } of header.heads) {
      const file = rows.find((row) => row.type === 'file' && row.id === id && row.path === path)
      if (!file || !isSyncProjectFilePath(path)) throw Error('Missing or invalid project file.')
      const content = new Uint8Array(file.size)
      let offset = 0
      for (const part of file.parts) {
        const chunk = rows.find(
          (row) => row.type === 'file-part' && row.id === id && row.partNumber === part.partNumber,
        )
        if (!chunk) throw Error('Missing file chunk.')
        const partBytes = base64ToBytes(chunk.base64)
        if ((await projectFilePartHash(partBytes)) !== part.sha256) throw Error('File checksum mismatch.')
        content.set(partBytes, offset)
        offset += partBytes.length
      }
      if (offset !== content.length) throw Error('Incomplete file.')
      files.set(path, content)
    }
    if (!files.has('references.json') && resources.citations.length) {
      const { citationRecordToCsl } = await import('./cslRenderer')
      files.set(
        'references.json',
        new TextEncoder().encode(JSON.stringify(resources.citations.map(citationRecordToCsl))),
      )
    }
    const main = files.has('paper.qmd') ? 'manuscript.qmd' : 'paper.qmd'
    const zip = () =>
      createStoredZip([
        { name: 'project/' + main, bytes: source },
        ...Array.from(files, ([path, bytes]) => ({ name: 'project/' + path, bytes })),
        { name: 'history.ndjson', bytes: text },
      ])
    return { revision: header.revision, source, files, zip }
  } finally {
    doc.destroy()
  }
}
