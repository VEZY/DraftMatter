import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { desktopHost } from './desktopHost'
import { initialSyncFiles, persistSyncSelection, retireBibliographySyncPaths, selectedSyncResources } from './initialSyncFiles'
import { MAX_SELECTIVE_SYNC_FILE_BYTES } from './selectiveSync'
import { base64ToBytes, MAX_SHARED_IMAGE_BYTES, publishProjectResources, readProjectResources } from './sharedEditor/projectResources'

const scope = { serviceUrl: 'https://test.invalid', workspaceId: 'private', projectId: 'draft' }
const source = `---
bibliography: [references.json, other.json]
---
![One](figures/one.png)

![Two](figures/two.png)
`

afterEach(() => { vi.restoreAllMocks() })

describe('first synchronization', () => {
  it('shares only root references.json after migration and keeps unrelated JSON selectable', async () => {
    const files = ['refs.bib', 'others.BIBTEX', 'list.biblatex', 'import.ris', 'ref.enw', 'custom.json', 'references.json', 'data/raw.json']
    const source = '---\nbibliography: [../refs.bib, ../custom.json, ../references.json]\n---\n'
    const inventory = { files: files.map(path => ({ path, bytes: 42, modifiedMs: 1 })), truncated: false }
    const rows = initialSyncFiles(inventory, source, 'draft/paper.md')
    expect(rows.map(row => row.path)).toEqual(['draft/paper.md', 'references.json', 'data/raw.json'])
    expect(rows.filter(row => row.suggested).map(row => row.path)).toEqual(['draft/paper.md', 'references.json'])
    vi.spyOn(desktopHost, 'readProjectSyncState').mockResolvedValue({
      revision: 'stored', state: { schemaVersion: 1, scope, trackedPaths: files, excludedPaths: [], baselines: {}, paused: false },
    })
    vi.spyOn(desktopHost, 'listProjectFiles').mockResolvedValue(inventory)
    const read = vi.spyOn(desktopHost, 'readBibliography').mockImplementation(async (_, path) => ({
      path, content: '[{"id":"sample","title":"Sample"}]', hash: 'hash', modifiedMs: 1,
    }))
    const resources = await selectedSyncResources('/local', scope, source, 'draft/paper.md')
    expect(read.mock.calls).toEqual([['/local', 'references.json']])
    expect(resources.citations.map(record => record.citekey)).toEqual(['sample'])
  })

  it.each([true, false])('applies the explicit migration choice (%s) with the revision guard and no file writes', async (share) => {
    const state = {
      schemaVersion: 1 as const, scope, trackedPaths: ['paper.md', 'refs.bib', 'custom.json', 'data/study.json'], excludedPaths: ['private.csv', 'references.json'], paused: true,
      baselines: { 'refs.bib': { localHash: 'common', remoteVersionId: 'earlier' } },
    }
    vi.spyOn(desktopHost, 'readProjectSyncState').mockResolvedValue({ state, revision: 'stored' })
    const save = vi.spyOn(desktopHost, 'saveProjectSyncState').mockResolvedValue({ state, revision: 'new' })
    await retireBibliographySyncPaths('/local', scope, ['refs.bib', 'custom.json', 'references.json'], share)
    expect(save).toHaveBeenCalledWith({
      root: '/local', scope, expectedRevision: 'stored',
      state: {
        ...state, trackedPaths: ['data/study.json', 'paper.md', ...(share ? ['references.json'] : [])],
        excludedPaths: ['custom.json', 'private.csv', ...(share ? [] : ['references.json']), 'refs.bib'],
      },
    })
  })

  it('shares only selected PDF figures and keeps the original PDF bytes available to browser collaborators', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.7\nvector figure\n%%EOF')
    const paths = ['figures/vector.PDF', 'figures/other.pdf', 'figures/large.pdf', 'figures/.private.pdf']
    const manuscript = paths.map((path, i) => `![Plot](${path}){#fig-plot-${i} width=100%}`).join('\n\n')
    const inventory = { files: paths.map(path => ({ path, bytes: path.endsWith('large.pdf') ? MAX_SHARED_IMAGE_BYTES + 1 : pdf.length, modifiedMs: 1 })), truncated: false }
    expect(initialSyncFiles(inventory, manuscript, 'paper.md').find(row => row.path === paths[0])?.suggested).toBe(true)
    vi.spyOn(desktopHost, 'readProjectSyncState').mockResolvedValue({
      revision: 'stored', state: { schemaVersion: 1, scope, trackedPaths: paths, excludedPaths: [paths[1]], baselines: {}, paused: false },
    })
    vi.spyOn(desktopHost, 'listProjectFiles').mockResolvedValue(inventory)
    vi.spyOn(desktopHost, 'readProjectAssets').mockResolvedValue([{ path: paths[0], bytes: [...pdf], mediaType: 'application/pdf' }])
    const resources = await selectedSyncResources('/local', scope, manuscript, 'paper.md')
    expect(desktopHost.readProjectAssets).toHaveBeenCalledWith('/local', [paths[0]])
    const owner = new Y.Doc(), browser = new Y.Doc()
    try {
      publishProjectResources(owner, resources)
      Y.applyUpdate(browser, Y.encodeStateAsUpdate(owner))
      const { images } = readProjectResources(browser)
      expect(images).toMatchObject([{ path: paths[0], mimeType: 'application/pdf' }])
      expect(base64ToBytes(images[0].base64)).toEqual(pdf)
    } finally { owner.destroy(); browser.destroy() }
  })

  it('uses the live manuscript size and only suggests available, in-bounds dependencies', () => {
    const files = ['paper.qmd', 'figures/one.png', 'figures/two.png', 'references.json', 'unused.bib', '.aws/credentials']
      .map(path => ({ path, bytes: path === 'figures/two.png' ? MAX_SELECTIVE_SYNC_FILE_BYTES + 1 : 42, modifiedMs: 1 }))
    const rows = initialSyncFiles({ files, truncated: false }, source, 'paper.qmd')
    expect(rows.filter(row => row.suggested).map(row => row.path)).toEqual(['paper.qmd', 'figures/one.png', 'references.json'])
    expect(rows[0].bytes).toBe(new TextEncoder().encode(source).length)
    expect(rows[0].hint).toBe('Manuscript')
    expect(rows.some(row => row.path.startsWith('.aws'))).toBe(false)
    expect(rows.find(row => row.path === 'figures/two.png')?.disabled).toBe(true)
  })

  it('omits hidden entries from the initial selection, including referenced files and legacy previews', async () => {
    const hidden = ['.gitignore', '.Rprofile', 'figures/.draft.png', 'figures/.cache/secret.png', 'data/.refs/library.json']
    const manuscript = '---\nbibliography: data/.refs/library.json\n---\n![A](figures/.draft.png)\n\n![B](figures/.cache/secret.png)\n'
    const inventory = { files: [...hidden, 'data/results.csv'].map(path => ({ path, bytes: 42, modifiedMs: 1 })), truncated: false }
    expect(initialSyncFiles(inventory, manuscript, 'paper.qmd').map(file => file.path)).toEqual(['paper.qmd', 'data/results.csv'])
    expect(() => initialSyncFiles(inventory, manuscript, '.drafts/paper.qmd')).toThrow('visible manuscript')
    const state = {
      schemaVersion: 1 as const, scope, trackedPaths: ['paper.qmd', ...hidden], excludedPaths: [], paused: false,
      baselines: { '.gitignore': { localHash: 'common', remoteVersionId: 'earlier' } },
    }
    vi.spyOn(desktopHost, 'readProjectSyncState').mockResolvedValue({ state, revision: 'stored' })
    const assets = vi.spyOn(desktopHost, 'readProjectAssets').mockResolvedValue([])
    const bibliography = vi.spyOn(desktopHost, 'readBibliography')
    expect(await selectedSyncResources('/local', scope, manuscript, 'paper.qmd')).toEqual({ images: [], citations: [] })
    expect(assets).not.toHaveBeenCalled()
    expect(bibliography).not.toHaveBeenCalled()
    const save = vi.spyOn(desktopHost, 'saveProjectSyncState').mockResolvedValue({ state, revision: 'new' })
    await persistSyncSelection('/local', scope, state.trackedPaths, ['.local/info', 'data/results.csv'])
    expect(save).toHaveBeenCalledWith({
      root: '/local', scope, expectedRevision: 'stored',
      state: { ...state, trackedPaths: ['paper.qmd'], excludedPaths: ['data/results.csv'] },
    })
  })

  it('allows large referenced files without loading their contents into the live editor', async () => {
    const paths = ['figures/one.png', 'references.json']
    const inventory = { files: paths.map(path => ({ path, bytes: 42_000_000, modifiedMs: 1 })), truncated: false }
    expect(initialSyncFiles(inventory, source, 'paper.qmd').filter(row => !row.disabled && row.suggested).map(row => row.path)).toEqual(paths)
    vi.spyOn(desktopHost, 'readProjectSyncState').mockResolvedValue({
      revision: 'stored',
      state: { schemaVersion: 1, scope, trackedPaths: paths, excludedPaths: [], baselines: {}, paused: false },
    })
    vi.spyOn(desktopHost, 'listProjectFiles').mockResolvedValue(inventory)
    const assets = vi.spyOn(desktopHost, 'readProjectAssets')
    const bibliography = vi.spyOn(desktopHost, 'readBibliography')
    expect(await selectedSyncResources('/local', scope, source, 'paper.qmd')).toEqual({ images: [], citations: [] })
    expect(assets).not.toHaveBeenCalled()
    expect(bibliography).not.toHaveBeenCalled()
  })

  it('restricts live previews to followed resources, including after a saved exclusion', async () => {
    vi.spyOn(desktopHost, 'readProjectSyncState').mockResolvedValue({
      revision: 'stored',
      state: { schemaVersion: 1, scope, trackedPaths: ['paper.qmd', 'figures/one.png', 'references.json'], excludedPaths: ['figures/two.png', 'other.json'], baselines: {}, paused: false },
    })
    vi.spyOn(desktopHost, 'listProjectFiles').mockResolvedValue({ files: [], truncated: false })
    vi.spyOn(desktopHost, 'readProjectAssets').mockResolvedValue([{ path: 'figures/one.png', bytes: [1, 2, 3], mediaType: 'image/png' }])
    vi.spyOn(desktopHost, 'readBibliography').mockImplementation(async (_, path) => ({
      path, content: JSON.stringify([{ id: 'public', title: 'Selected', type: 'article' }]), hash: 'hash', modifiedMs: 1,
    }))
    const resources = await selectedSyncResources('/local', scope, source, 'paper.qmd')
    expect(desktopHost.readProjectAssets).toHaveBeenCalledWith('/local', ['figures/one.png'])
    expect(desktopHost.readBibliography).toHaveBeenCalledTimes(1)
    expect(desktopHost.readBibliography).toHaveBeenCalledWith('/local', 'references.json')
    expect(resources.images.map(image => image.path)).toEqual(['figures/one.png'])
    expect(resources.citations.map(record => record.citekey)).toEqual(['public'])
  })
})
