import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { parseCslJson } from './bibliography'
import { projectFilePartHash } from './collaboration/projectFileClient'
import { readPaperZip } from './paperArchive'
import { workingPaper } from './paperBackup'
import { CollaborativeDocument } from './sharedEditor/collaboration'
import { bytesToBase64, publishProjectResources } from './sharedEditor/projectResources'

const decode = (bytes?: Uint8Array) => new TextDecoder().decode(bytes)
const manuscript = '---\nbibliography: references.json\n---\n\nSee [@phone].\n'
const added = { id: 'phone', title: 'Added online', custom: { labels: ['A', 'B'] } }

async function backupText(file: string | undefined, live: unknown[], source = manuscript) {
  const doc = CollaborativeDocument.fromPortableSource(source)
  try {
    const snapshot = bytesToBase64(Y.encodeStateAsUpdate(doc.doc))
    const vector = Y.encodeStateVector(doc.doc)
    publishProjectResources(doc.doc, { images: [], citations: parseCslJson(JSON.stringify(live)).records })
    const update = bytesToBase64(Y.encodeStateAsUpdate(doc.doc, vector))
    const head = { path: 'references.json', id: 'file-1' }
    const bytes = file === undefined ? undefined : new TextEncoder().encode(file)
    const rows = [
      { type: 'project', revision: 'v1', heads: bytes ? [head] : [] },
      { type: 'snapshot', sequence: '1', base64: snapshot },
      { type: 'update', sequence: '2', base64: update },
      ...(bytes ? [
        { type: 'file', ...head, size: bytes.length, parts: [{ partNumber: 1, sha256: await projectFilePartHash(bytes) }] },
        { type: 'file-part', id: head.id, partNumber: 1, base64: bytesToBase64(bytes) },
      ] : []),
      { type: 'complete' },
    ]
    return rows.map(row => JSON.stringify(row)).join('\n')
  } finally {
    doc.destroy()
  }
}

describe('working paper bibliography', () => {
  it('backs up both a post-snapshot addition and the uncited file records with their full metadata', async () => {
    const previous = { id: 'stored', title: 'In both copies', custom: { original: true } }
    const uncited = { id: 'uncited', title: 'Saved for later' }
    const text = await backupText(JSON.stringify([previous, uncited]), [
      { ...previous, custom: { other: 'annotation' } }, added,
    ])
    const backup = await workingPaper(text)
    const archive = readPaperZip(backup.zip())
    const file = archive.files.find(entry => entry.path === 'project/references.json')
    expect(archive.source).toBe(manuscript)
    expect(file?.content).toEqual(backup.files.get('references.json'))
    expect(decode(archive.files.find(entry => entry.path === 'history.ndjson')?.content)).toBe(text)
    const restored = parseCslJson(decode(file?.content)).records
    expect(restored.map(record => record.cslData)).toEqual([
      { ...previous, custom: { original: true, other: 'annotation' } }, uncited, added,
    ])
  })

  it('keeps the original bytes for an already complete file', async () => {
    const file = JSON.stringify([added], null, 4)
    const backup = await workingPaper(await backupText(file, [added]))
    expect(decode(backup.files.get('references.json'))).toBe(file)
  })

  it.each(['# Study\n', '---\nbibliography: ../../references.json\n---\n# Study\n'])(
    'makes a live-only library discoverable next to the archived paper for %s', async source => {
      const backup = await workingPaper(await backupText(undefined, [added], source))
      expect(backup.source).toContain('bibliography: references.json\n')
      expect(JSON.parse(decode(backup.files.get('references.json')))).toEqual([added])
    },
  )

  it('preserves an explicit legacy path for later migration', async () => {
    const source = manuscript.replace('references.json', 'references.bib')
    const backup = await workingPaper(await backupText(undefined, [added], source))
    expect(backup.source).toBe(source)
  })

  it('refuses to create a misleading archive when a key conflicts or the file cannot be parsed', async () => {
    await expect(workingPaper(await backupText(JSON.stringify([{ ...added, title: 'Other' }]), [added])))
      .rejects.toThrow(/conflict/)
    await expect(workingPaper(await backupText('[{', [added]))).rejects.toThrow(/invalid/)
  })
})
