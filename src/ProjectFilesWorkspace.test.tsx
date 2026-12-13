// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectFilesWorkspace, projectFilesManuscriptUsage } from './ProjectFilesWorkspace'
import { desktopHost, type ProjectSnapshot } from './desktopHost'
import { CollaborationServiceClient } from './collaboration/serviceClient'
import { sharedImage } from './sharedEditor/projectResources'
import { ProjectFileClient } from './collaboration/projectFileClient'
import { PROJECT_FILE_CHUNK_BYTES, PROJECT_FILE_QUOTA_BYTES, type ProjectFile } from './collaboration/projectFiles'
import * as structuredManuscript from './structuredManuscript'

vi.mock('./ProjectFilesPanel', () => ({ ProjectFilesPanel: ({ projectId }: { projectId: string }) => <div data-testid="data-files">Shared data versions for {projectId}</div> }))

const project: ProjectSnapshot = {
  root: '/research/article',
  config: { schemaVersion: 1, name: 'Article', mainDocument: 'paper.qmd', citationStyle: 'draftmatter-author-date', citationLocale: 'en-US' },
  documents: [{ path: 'paper.qmd', kind: 'manuscript', bytes: 100, modifiedMs: 1, hash: 'paper-hash' }],
  bibliographies: [],
}

let container: HTMLDivElement
let root: Root
let originalAvailability: boolean

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  originalAvailability = desktopHost.available
  desktopHost.available = true
  vi.spyOn(desktopHost, 'listProjectFiles').mockResolvedValue({ files: [{ path: 'paper.qmd', bytes: 100, modifiedMs: 1 }, { path: 'figures/used.png', bytes: 4, modifiedMs: 1 }, { path: 'figures/unused.png', bytes: 5, modifiedMs: 1 }, { path: 'data/input.csv', bytes: 3, modifiedMs: 1 }], truncated: false })
  vi.spyOn(desktopHost, 'gitStatus').mockRejectedValue(new Error('Git is not installed'))
  vi.spyOn(desktopHost, 'gitInitialize').mockRejectedValue(new Error('Git is not installed'))
  container = document.createElement('div'); document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  desktopHost.available = originalAvailability
  vi.restoreAllMocks()
})

function button(label: string) {
  return container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
}

describe('connected project files workspace', () => {
  it('opens local data without switching manuscripts and resolves exact current online versions separately', async () => {
    const open = vi.fn()
    const client = new CollaborationServiceClient('https://collaboration.example.test', async () => 'token')
    const remote: ProjectFile = { id: 'file-current', path: 'data/input.csv', size: 3, mediaType: 'text/csv', createdAt: '2026-11-13T10:00:00Z', createdBy: 'alice', chunkSize: PROJECT_FILE_CHUNK_BYTES, parts: [{ partNumber: 1, size: 3, sha256: 'a'.repeat(64) }] }
    const remoteImage = { ...remote, id: 'file-image', path: 'figures/online-only.png', mediaType: 'image/png' }
    const laterDatedOld = { ...remote, id: 'file-old', createdAt: '2026-11-14T10:00:00Z' }
    vi.spyOn(ProjectFileClient.prototype, 'catalogue').mockResolvedValue({ files: [laterDatedOld, remote, remoteImage], uploads: [], heads: [{ path: remote.path, versionId: remote.id, deleted: false }, { path: remoteImage.path, versionId: remoteImage.id, deleted: false }], quota: { limitBytes: PROJECT_FILE_QUOTA_BYTES, usedBytes: 9, reservedBytes: 0 } })
    await act(async () => root.render(<ProjectFilesWorkspace project={project} currentManuscriptPath="paper.qmd" source="# Paper" location="local" collaborationFileContext={{ client, workspace: { id: 'workspace-1', name: 'Team', role: 'viewer', createdAt: remote.createdAt }, projectId: 'project-1', currentUserId: 'alice' }} onClose={vi.fn()} onOpenFile={open} onInsertFigure={vi.fn()} />))
    await act(async () => container.querySelector<HTMLButtonElement>('button[title="Open data/input.csv"]')!.click())
    expect(open).toHaveBeenLastCalledWith('data/input.csv', { location: 'local', keepOpen: false })
    await act(async () => button('Open online copy of data/input.csv').click())
    expect(open).toHaveBeenLastCalledWith('data/input.csv', { location: 'online', keepOpen: false, file: remote })
    expect(container.querySelector('button[title="Open figures/online-only.png"]')).not.toBeNull()
    expect(button('Insert figures/used.png as a figure')).not.toBeNull()
    expect(button('Insert figures/online-only.png as a figure')).toBeNull()
  })

  it('lists local files and current figure numbers without requiring or probing Git', async () => {
    const insert = vi.fn()
    await act(async () => root.render(<ProjectFilesWorkspace project={project} currentManuscriptPath="paper.qmd" source="![A response](figures/used.png){#fig-response}" location="local" onClose={vi.fn()} onInsertFigure={insert} />))
    expect(desktopHost.listProjectFiles).toHaveBeenCalledWith('/research/article')
    expect(container.textContent).toContain('figures/unused.png')
    expect(container.textContent).toContain('data/input.csv')
    expect(container.textContent).toContain('Figure 1 · Image')
    expect(desktopHost.gitStatus).not.toHaveBeenCalled()
    expect(desktopHost.gitInitialize).not.toHaveBeenCalled()
    expect(container.querySelector('.project-file-git')).toBeNull()
    await act(async () => button('Insert figures/unused.png as a figure').click())
    expect(insert).toHaveBeenCalledWith('figures/unused.png')
  })

  it('shows shared figure copies and connects the existing data-file panel', async () => {
    desktopHost.available = false
    const client = new CollaborationServiceClient('https://collaboration.example.test', async () => 'token')
    const image = sharedImage('figures/shared.svg', new TextEncoder().encode('<svg/>'))
    await act(async () => root.render(<ProjectFilesWorkspace project={null} currentManuscriptPath="paper.qmd" source="![Shared](figures/shared.svg)" location="online" sharedImages={[image]} collaborationFileContext={{ client, workspace: { id: 'workspace-1', name: 'Team', role: 'editor', createdAt: '2026-11-13T10:00:00Z' }, projectId: 'project-1', currentUserId: 'alice' }} onClose={vi.fn()} />))
    expect(container.textContent).toContain('figures/shared.svg')
    expect(container.textContent).toContain('inserted figures, and references are shared')
    expect(container.textContent).toContain('Shared data versions for project-1')
    expect(desktopHost.listProjectFiles).not.toHaveBeenCalled()
  })

  it('omits downloads for an existing local image even when an older online copy exists', async () => {
    const localBytes = [137, 80, 78, 71]
    vi.spyOn(desktopHost, 'readProjectAssets').mockResolvedValue([{ path: 'figures/used.png', bytes: localBytes, mediaType: 'image/png' }])
    vi.spyOn(desktopHost, 'saveExportFile').mockResolvedValue({ path: '/saved/used.png', bytes: localBytes.length })
    const image = sharedImage('figures/used.png', new Uint8Array([1, 2]))
    await act(async () => root.render(<ProjectFilesWorkspace project={project} currentManuscriptPath="paper.qmd" source="![A response](figures/used.png)" sharedImages={[image]} location="local" onClose={vi.fn()} />))
    expect(button('Download figures/used.png')).toBeNull()
    expect(desktopHost.readProjectAssets).not.toHaveBeenCalled()
    expect(desktopHost.saveExportFile).not.toHaveBeenCalled()
  })

  it('retains known manuscript entries and explains an unavailable full inventory', async () => {
    vi.mocked(desktopHost.listProjectFiles).mockRejectedValue({ message: 'The project folder is unavailable.' })
    await act(async () => root.render(<ProjectFilesWorkspace project={project} currentManuscriptPath="paper.qmd" source="# Paper" location="local" onClose={vi.fn()} />))
    expect(container.textContent).toContain('paper.qmd')
    expect(container.textContent).toContain('The project folder is unavailable.')
    expect(container.textContent).toContain('Other files in this folder may not be listed.')
  })

  it('keeps file names while recomputing figure numbers after reorder', () => {
    const first = '![First](figures/a.svg){#fig-first}\n\n![Second](figures/b.svg){#fig-second}\n'
    const reordered = '![Second](figures/b.svg){#fig-second}\n\n![First](figures/a.svg){#fig-first}\n'
    expect(projectFilesManuscriptUsage(first, 'paper.qmd').figureLabels).toEqual({ 'figures/a.svg': ['Figure 1'], 'figures/b.svg': ['Figure 2'] })
    expect(projectFilesManuscriptUsage(reordered, 'paper.qmd').figureLabels).toEqual({ 'figures/b.svg': ['Figure 1'], 'figures/a.svg': ['Figure 2'] })
  })

  it('counts generated results with ordinary figures and respects unnumbered images', () => {
    const source = '![Logo](figures/logo.svg){.unnumbered}\n\n![First](figures/a.svg){#fig-first}\n\n<!-- dm-output:start cell="result" run="sha256:test" -->\n![Generated](figures/result.svg){#fig-generated}\n<!-- dm-output:end -->\n'
    expect(projectFilesManuscriptUsage(source, 'paper.qmd').figureLabels).toEqual({ 'figures/logo.svg': ['Unnumbered figure'], 'figures/a.svg': ['Figure 1'], 'figures/result.svg': ['Figure 2'] })
  })

  it('keeps a sidebar tree current without parsing the manuscript or rereading inventory on each edit', async () => {
    const parse = vi.spyOn(structuredManuscript, 'parseStructuredManuscript')
    const close = vi.fn()
    const render = (source: string) => act(async () => root.render(<ProjectFilesWorkspace layout="sidebar" project={project} currentManuscriptPath="paper.qmd" source={source} location="local" onClose={close} />))
    await render('# Paper\n\nFirst version.')
    expect(container.querySelector('.project-files-workspace-sidebar')).not.toBeNull()
    expect(container.querySelector('[aria-label="Project file tree"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="Expand figures"]')).not.toBeNull()
    expect(container.querySelector('.project-file-explorer-transfers')).toBeNull()
    await render('# Paper\n\nFirst version. A new sentence.')
    expect(parse).not.toHaveBeenCalled()
    expect(desktopHost.listProjectFiles).toHaveBeenCalledTimes(1)
    await act(async () => button('Close project files').click())
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('toggles sync beside the file and counts reserved space against the project quota', async () => {
    const client = new CollaborationServiceClient('https://collaboration.example.test', async () => 'token')
    vi.spyOn(ProjectFileClient.prototype, 'catalogue').mockResolvedValue({ files: [], uploads: [], quota: {limitBytes: 34_000_090, usedBytes: 80, reservedBytes: 10} })
    vi.mocked(desktopHost.listProjectFiles).mockResolvedValue({ truncated: false, files: [
      { path: 'input.csv', bytes: 30, modifiedMs: 1 }, { path: 'more.csv', bytes: 34_000_001, modifiedMs: 1 },
      { path: 'large.csv', bytes: 34_000_000, modifiedMs: 1 }, { path: 'huge.csv', bytes: PROJECT_FILE_QUOTA_BYTES + 1, modifiedMs: 1 },
    ] })
    const rows = ['input.csv', 'more.csv', 'large.csv', 'huge.csv'].map(path => ({ path, tracked: false, isDefault: false, state: 'untracked' as const, action: 'none' as const, reason: '', expectedLocalHash: null, expectedRemoteVersionId: null }))
    const setTracked = vi.fn().mockResolvedValue(undefined)
    const synchronization = { active: true, snapshot: {rows, busy: false, stale: false, paused: false, trackedPaths: [], excludedPaths: []}, setTracked, syncNow: vi.fn(), setPaused: vi.fn(), resolve: vi.fn(), compare: vi.fn() }
    await act(async () => root.render(<ProjectFilesWorkspace layout="sidebar" project={project} currentManuscriptPath="paper.qmd" source="# Paper" location="local" synchronization={synchronization}
      collaborationFileContext={{ client, workspace: { id:'ws', name:'Team', role:'owner', createdAt:'' }, projectId:'paper', currentUserId:'alice' }} onClose={vi.fn()} onOpenFile={vi.fn()} />))
    expect(container.querySelector('meter')?.value).toBe(90)
    await act(async () => button('Sync online · input.csv').click())
    expect(setTracked).toHaveBeenCalledWith('input.csv', true)
    expect(button('Insufficient project storage · more.csv').disabled).toBe(true)
    expect(button('Sync online · large.csv').disabled).toBe(false)
    expect(button('Exceeds the 1 GB project storage limit · huge.csv').disabled).toBe(true)
  })

  it('moves synchronization and data controls into the sidebar sharing section', async () => {
    desktopHost.available = false
    const client = new CollaborationServiceClient('https://collaboration.example.test', async () => 'token')
    await act(async () => root.render(<ProjectFilesWorkspace layout="sidebar" project={null} currentManuscriptPath="paper.qmd" source="# Paper" location="online"
      synchronizationPanel={<button>Compare shared copies</button>}
      collaborationFileContext={{ client, workspace: { id: 'workspace-1', name: 'Team', role: 'editor', createdAt: '2026-11-13T10:00:00Z' }, projectId: 'project-1', currentUserId: 'alice' }} onClose={vi.fn()} />))
    const sharing = container.querySelector<HTMLDetailsElement>('.project-file-explorer-transfers')!
    expect(sharing.open).toBe(false)
    expect(sharing.textContent).toContain('Compare shared copies')
    expect(sharing.textContent).toContain('Shared data versions for project-1')
    expect(container.querySelector('.project-file-tree')!.textContent).not.toContain('Compare shared copies')
  })

  it('uses the persisted project manuscript rather than the selected file to mark the paper', async () => {
    const setManuscript = vi.fn()
    const withNotes = { ...project, documents: [...project.documents, { path: 'README.md', kind: 'manuscript' as const, bytes: 50, modifiedMs: 1, hash: 'notes-hash' }] }
    await act(async () => root.render(<ProjectFilesWorkspace layout="sidebar" project={withNotes} currentManuscriptPath="README.md" source="# Read me" location="local"
      onSetManuscript={setManuscript} onClose={vi.fn()} />))
    const tree = container.querySelector('[aria-label="Project file tree"]')!
    expect(tree.querySelectorAll('.project-file-manuscript-badge')).toHaveLength(1)
    expect(tree.querySelector('.designated-manuscript')?.getAttribute('data-path')).toBe('paper.qmd')
    await act(async () => button('Set README.md as manuscript').click())
    expect(setManuscript).toHaveBeenCalledExactlyOnceWith('README.md')
    expect(desktopHost.gitStatus).not.toHaveBeenCalled()
    expect(desktopHost.gitInitialize).not.toHaveBeenCalled()
  })
})
