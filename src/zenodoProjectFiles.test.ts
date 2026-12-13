import { expect, it, vi } from 'vitest'
import { storedZipByteLength } from './zipArchive'
import { PROJECT_FILE_CHUNK_BYTES } from './collaboration/projectFiles'
import { CollaborationServiceClient } from './collaboration/serviceClient'
import { desktopHost } from './desktopHost'
import conflict from './fixtures/portable/25-review-identical.qmd?raw'
import { renderNativeHtmlExport } from './nativeHtmlExport'
import { createReviewChange, decideReviewChange } from './reviewOperations'
import { preparePublicationFiles, projectPublicationSource, type PreparedPublicationFile, publicationFiles, shareablePublicationPath } from './zenodoProjectFiles'

import { publishWithProject } from './zenodoUpload'

// Observe the original small-paper wire format through the same submission path as the dialog.
async function publicationArchive(files: PreparedPublicationFile[], includePending = false) {
  let archive: string | undefined
  const client = new CollaborationServiceClient('https://example.test', 'fixture', async (_, init) => {
    archive = JSON.parse(String(init?.body)).projectArchive
    return Response.json({ doi: 'test' })
  })
  await publishWithProject(client, { html: '', title: '', authors: [] }, files, includePending, new AbortController().signal, () => {})
  return archive
}

it('separates environment and manuscript hints from ordinary shareable files', async () => {
  const paths = ['renv.lock', 'pyproject.toml', 'Manifest.toml', 'data/raw.csv', 'notes.txt']
  const files = await publicationFiles({ manuscript: 'paper.qmd', source: 'read.csv("data/raw.csv")', resources: new Map(paths.map(path => [path, ''])) })
  const hints = Object.fromEntries(files.map(file => [file.path, file.hint]))
  expect(hints).toEqual({ 'paper.qmd': 'Manuscript source', 'data/raw.csv': 'Mentioned in the manuscript', 'notes.txt': '', 'renv.lock': 'Computing environment', 'pyproject.toml': 'Computing environment', 'Manifest.toml': 'Computing environment' })
  for (const path of ['.draftmatter/review.json', '.git/config', '.env.local', 'data/credentials.json', 'keys/private.pem', '../outside.csv']) expect(shareablePublicationPath(path)).toBe(false)
  expect(await publicationArchive([])).toBeUndefined()
})

it('flags sensitive paths and blocks recognizable credentials even under an ordinary name', async () => {
  const files = await publicationFiles({ manuscript: 'paper.qmd', source: '# Draft', resources: new Map([
    ['.Rprofile', ''], ['data/participants.csv', ''], ['data/outcomes.csv', ''],
    ['notes.txt', '-----BEGIN PRIVATE KEY-----'],
  ]) })
  expect(files.filter(file => file.sensitive).map(file => file.path).sort()).toEqual(['.Rprofile','data/participants.csv'])
  await expect(publicationArchive(await preparePublicationFiles(files))).rejects.toThrow('notes.txt')
})

it('archives the rendered figure from a linked project only when checked and preserves the disk bibliography', async ({ onTestFinished }) => {
  const path = 'figures/plot.svg'
  const source = '![Plot](' + path + ')\n'
  const bytes = new TextEncoder().encode('<svg><text>Shared snapshot</text></svg>')
  const renderedAssets = [{ path, bytes }]
  const html = renderNativeHtmlExport(source, { assets: renderedAssets, requireAssets: true, passive: true })
  const rendered = atob(html.match(/src="data:image\/svg\+xml;base64,([^"]+)"/)![1])
  const references = '["local bibliography"]'
  const inventory = vi.spyOn(desktopHost, 'listProjectFiles').mockResolvedValue({ truncated: false, files: [
    { path, bytes: 42, modifiedMs: 1 }, { path: 'references.json', bytes: references.length, modifiedMs: 1 },
  ] })
  const read = vi.spyOn(desktopHost, 'readProjectFilePreview').mockImplementation(async (_, file) => ({
    path: file, bytes: [...new TextEncoder().encode(references)], size: references.length, modifiedMs: 1, truncated: false, hash: null,
  }))
  onTestFinished(() => { inventory.mockRestore(); read.mockRestore() })
  const request = vi.fn(async () => Response.json({
    files: [{ id: 'version1', path, size: 0, mediaType: 'image/svg+xml', createdAt: '', createdBy: 'alice', chunkSize: PROJECT_FILE_CHUNK_BYTES, parts: [] }],
    uploads: [], quota: {limitBytes: 1000, usedBytes: 0, reservedBytes: 0},
  }))
  const client = new CollaborationServiceClient('https://example.test', 'fixture', request)
  const files = await publicationFiles({
    manuscript: 'paper.qmd', source, root: '/test',
    remote: { client, workspace: { id: 'w', name: 'Lab', role: 'owner', createdAt: '' }, projectId: 'p', currentUserId: 'alice' },
    resources: new Map<string, string | Uint8Array>([[path, bytes], ['references.json', '["other bibliography"]']]),
    renderedAssets,
  })
  expect(files.find(file => file.path === path)?.size).toBe(bytes.length)
  const archive = atob((await publicationArchive(await preparePublicationFiles(files)))!)
  expect(archive).toContain(rendered)
  expect(archive).toContain(references)
  expect(archive).not.toContain('other bibliography')
  const withoutFigure = await preparePublicationFiles(files.filter(file => file.path !== path))
  expect(atob((await publicationArchive(withoutFigure))!)).not.toContain(rendered)
  expect(request).toHaveBeenCalledOnce()
  expect(read.mock.calls.map(([, file]) => file)).toEqual(['references.json', 'references.json'])
})

it('counts applied open proposals once and protects the other Markdown sources in the ZIP', async () => {
  const author = { id: 'dm-author', name: 'Ada' }
  const original = 'The old trees.\n'
  const insertion = createReviewChange(original, { start: 4, end: 4, proposal: 'very ', author, kind: 'insert' })
  const deletion = createReviewChange(original, { start: 4, end: 8, author, kind: 'delete' })
  const manuscript = projectPublicationSource(insertion.document.source)
  expect(manuscript.source).toContain('The very old trees.')
  expect(manuscript.pending.map(item => item.id)).toEqual([insertion.change.id])
  const accepted = decideReviewChange(insertion.document, { changeId: insertion.change.id, action: 'accepted', authorId: author.id })
  expect(projectPublicationSource(accepted.document.source).pending).toHaveLength(0)
  const files = await publicationFiles({ manuscript: 'paper.qmd', source: manuscript.source!, resources: new Map([
    ['appendix.md', deletion.document.source], ['conflicts.md', conflict], ['notes.txt', 'é'],
  ]) })
  expect(files.find(file => file.path === 'notes.txt')?.size).toBe(2)
  await expect(preparePublicationFiles(files)).rejects.toThrow('conflicts.md')
  const prepared = await preparePublicationFiles(files.filter(file => file.path !== 'conflicts.md'))
  expect(prepared.filter(file => file.pending).map(file => file.path)).toEqual(['appendix.md'])
  await expect(publicationArchive(prepared)).rejects.toThrow('Confirm')
  const archive = atob((await publicationArchive(prepared, true))!)
  expect(archive).toContain('The very old trees.')
  expect(archive).toContain('The trees.')
  expect(archive).not.toContain('The old trees.')
  expect(archive).not.toContain('.draftmatter-reviews')
})

it('predicts the encoded ZIP size with Unicode filenames before creating it', async () => {
  const files = await publicationFiles({ manuscript: 'paper.qmd', source: 'Test', resources: new Map([['données.csv', 'éç']]) })
  const prepared = await preparePublicationFiles(files)
  expect(prepared).toHaveLength(2)
  const archive = await publicationArchive(prepared)
  expect(archive?.length).toBe(4 * Math.ceil(storedZipByteLength(prepared) / 3))
  expect(atob(archive!).length).toBe(storedZipByteLength(prepared))
})

it('checks individual and combined sizes before reading, then verifies the actual bytes', async () => {
  const read = vi.fn(async () => new Uint8Array(2048))
  const first = { path: 'input.csv', hint: '', size: 501_000_000, read }
  const second = { ...first, path: 'more.csv' }
  await expect(preparePublicationFiles([{ ...first, size: 1_000_000_001 }])).rejects.toThrow('input.csv exceeds 1 GB')
  await expect(preparePublicationFiles([first, second])).rejects.toThrow('1 GB in total')
  const prepared = await preparePublicationFiles([second])
  expect(read).not.toHaveBeenCalled()
  await expect(publicationArchive(prepared)).rejects.toThrow('File changed')
  expect(read).toHaveBeenCalledOnce()
})
