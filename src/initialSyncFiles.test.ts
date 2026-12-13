import { afterEach, describe, expect, it, vi } from 'vitest'
import { desktopHost } from './desktopHost'
import { initialSyncFiles, selectedSyncResources } from './initialSyncFiles'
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
    expect(rows.some(row => row.path.startsWith('.aws'))).toBe(false)
    expect(rows.find(row => row.path === 'figures/two.png')?.disabled).toBe(true)
  })

  it('restricts live previews to followed resources, including after a saved exclusion', async () => {
    vi.spyOn(desktopHost, 'readProjectSyncState').mockResolvedValue({
      revision: 'stored',
      state: { schemaVersion: 1, scope, trackedPaths: ['paper.qmd', 'figures/one.png', 'refs.json'], excludedPaths: ['figures/two.png', 'other.json'], baselines: {}, paused: false },
    })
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
