import { afterEach, describe, expect, it, vi } from 'vitest'
import { desktopHost } from './desktopHost'
import { initialSyncFiles, persistSyncSelection, selectedSyncResources } from './initialSyncFiles'
import { MAX_SELECTIVE_SYNC_FILE_BYTES } from './selectiveSync'

const scope = { serviceUrl: 'https://test.invalid', workspaceId: 'private', projectId: 'draft' }
const source = `---
bibliography: [refs.json, other.json]
---
![One](figures/one.png)

![Two](figures/two.png)
`

afterEach(() => { vi.restoreAllMocks() })

describe('first synchronization', () => {
  it('uses the live manuscript size and only suggests available, in-bounds dependencies', () => {
    const files = ['paper.qmd', 'figures/one.png', 'figures/two.png', 'refs.json', 'unused.bib', '.aws/credentials']
      .map(path => ({ path, bytes: path === 'figures/two.png' ? MAX_SELECTIVE_SYNC_FILE_BYTES + 1 : 42, modifiedMs: 1 }))
    const rows = initialSyncFiles({ files, truncated: false }, source, 'paper.qmd')
    expect(rows.filter(row => row.suggested).map(row => row.path)).toEqual(['paper.qmd', 'figures/one.png', 'refs.json'])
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
    const paths = ['figures/one.png', 'refs.json']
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
      state: { schemaVersion: 1, scope, trackedPaths: ['paper.qmd', 'figures/one.png', 'refs.json'], excludedPaths: ['figures/two.png', 'other.json'], baselines: {}, paused: false },
    })
    vi.spyOn(desktopHost, 'listProjectFiles').mockResolvedValue({ files: [], truncated: false })
    vi.spyOn(desktopHost, 'readProjectAssets').mockResolvedValue([{ path: 'figures/one.png', bytes: [1, 2, 3], mediaType: 'image/png' }])
    vi.spyOn(desktopHost, 'readBibliography').mockImplementation(async (_, path) => ({
      path, content: JSON.stringify([{ id: 'public', title: 'Selected', type: 'article' }]), hash: 'hash', modifiedMs: 1,
    }))
    const resources = await selectedSyncResources('/local', scope, source, 'paper.qmd')
    expect(desktopHost.readProjectAssets).toHaveBeenCalledWith('/local', ['figures/one.png'])
    expect(desktopHost.readBibliography).toHaveBeenCalledTimes(1)
    expect(desktopHost.readBibliography).toHaveBeenCalledWith('/local', 'refs.json')
    expect(resources.images.map(image => image.path)).toEqual(['figures/one.png'])
    expect(resources.citations.map(record => record.citekey)).toEqual(['public'])
  })
})
