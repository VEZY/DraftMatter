// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { desktopHost } from './desktopHost'

async function flush(delay = 0) {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, delay))
  })
}

function buttonWithText(container: ParentNode, text: string) {
  return [...container.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => button.textContent?.includes(text))!
}

describe('built-in complete example project', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let previousAvailability: boolean

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    previousAvailability = desktopHost.available
    desktopHost.available = false
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    desktopHost.available = previousAvailability
    localStorage.clear()
    vi.restoreAllMocks()
    container.remove()
  })

  it('opens every showcased feature from the project menu and preserves bundled figures on reload', async () => {
    await act(async () => root.render(<App />))

    await act(async () => container.querySelector<HTMLButtonElement>('.project-switcher')!.click())
    const exampleButton = buttonWithText(container, 'Open complete example')
    expect(exampleButton.textContent).toContain('Citations, review, figures, tables, Python, R, and Julia')

    await act(async () => exampleButton.click())
    await flush()

    const manuscript = container.querySelector<HTMLElement>('.structured-manuscript-editor')!
    expect(container.querySelector('.project-switcher-name')?.textContent).toBe('Complete example paper')
    expect(manuscript.querySelector('h1')?.textContent).toBe('DraftMatter: make science reproducible and inspectable')
    expect(container.querySelector('[aria-label="Manage manuscript authors, 1 listed"]')).not.toBeNull()
    expect(manuscript.querySelectorAll('.structured-cross-reference[data-reference-status="valid"]')).toHaveLength(3)
    expect(manuscript.querySelectorAll('.structured-output-image')).toHaveLength(1)
    expect(manuscript.querySelectorAll('.structured-output-table')).toHaveLength(1)
    expect(manuscript.querySelectorAll('.structured-code-cell[data-language="python"]')).toHaveLength(1)
    expect(manuscript.querySelectorAll('.structured-code-cell[data-language="r"]')).toHaveLength(1)
    expect(manuscript.querySelectorAll('[aria-label^="Inspect computed value unaided_rate:"]')).toHaveLength(2)
    expect(manuscript.querySelectorAll('[aria-label^="Inspect computed value assisted_rate:"]')).toHaveLength(2)
    expect([...manuscript.querySelectorAll<HTMLImageElement>('.structured-output-image img')]
      .every((image) => image.src.startsWith('data:image/svg+xml'))).toBe(true)
    expect(manuscript.textContent).toContain('Fox et al., 2017')
    expect(manuscript.textContent).toContain('Vines et al., 2014')
    expect(manuscript.textContent).toContain('Hardwicke et al., 2018')
    expect(localStorage.getItem('draftmatter.built-in-project.v1')).toBe('inspectable-paper')
    // Rendering precedes the debounced browser save; reload must use that save.
    await act(async () => {
      await vi.waitFor(() => {
        expect(localStorage.getItem('draftmatter.structured-source.v1')).toContain('cell-julia-values')
        expect(localStorage.getItem('draftmatter.structured-source.v1')).toContain('.draftmatter-reviews')
      })
    })

    await act(async () => container.querySelector<HTMLButtonElement>('.project-switcher')!.click())
    expect(container.querySelector('.project-menu-current')?.textContent).toContain('Built-in example · copy before execution')
    expect(container.querySelector('.browser-execution-banner')?.textContent).toContain('Template example')
    expect(container.querySelector('.browser-execution-banner')?.textContent).toContain('Make a project copy to edit or run code')
    expect(container.querySelector('.browser-execution-banner')?.textContent).not.toContain('unavailable in a browser')
    expect(manuscript.querySelector('.structured-cell-status')?.textContent).toBe('Example · copy to run')

    await act(async () => root.unmount())
    container.remove()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root.render(<App />))
    await flush()

    const reopenedManuscript = container.querySelector<HTMLElement>('.structured-manuscript-editor')!
    expect(container.querySelector('.project-switcher-name')?.textContent).toBe('Complete example paper')
    expect(reopenedManuscript.querySelectorAll('.structured-output-image img')).toHaveLength(1)
    expect([...reopenedManuscript.querySelectorAll<HTMLImageElement>('.structured-output-image img')]
      .every((image) => image.src.startsWith('data:image/svg+xml'))).toBe(true)
    expect(JSON.parse(localStorage.getItem('draftmatter.citations.v1') ?? '[]')).toHaveLength(12)

    await act(async () => root.unmount())
    container.remove()
    desktopHost.available = true
    localStorage.setItem('draftmatter.last-project-root.v1', '/research/previous-project')
    const reopenProject = vi.spyOn(desktopHost, 'openProject')
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root.render(<App />))
    await flush(40)

    expect(reopenProject).not.toHaveBeenCalled()
    expect(container.querySelector('.project-switcher-name')?.textContent).toBe('Complete example paper')
    expect(container.querySelector('.browser-execution-banner')?.textContent).toContain('Make project copy')
  }, 15_000)

  it.each(['temporary', 'desktop link'])('copies the bundled references, data, and retained figures via %s', async (entry) => {
    desktopHost.available = true
    const project = {
      root: '/tmp/DraftMatter/Complete-example-test',
      config: {
        schemaVersion: 1,
        name: 'Complete example paper',
        mainDocument: 'paper.qmd',
        citationStyle: 'draftmatter-author-date' as const,
        citationLocale: 'en-US' as const,
      },
      documents: [{ path: 'paper.qmd', kind: 'manuscript' as const, bytes: 10, modifiedMs: 1, hash: 'starter-hash' }],
      bibliographies: [],
    }
    vi.spyOn(desktopHost, 'createTemporaryProject').mockResolvedValue(project)
    const pick = vi.spyOn(desktopHost, 'pickProjectFolder').mockResolvedValue('/tmp/DraftMatter')
    vi.spyOn(desktopHost, 'createProject').mockResolvedValue(project)
    if (entry === 'desktop link') window.history.replaceState({}, '', '/?example=complete&copy=1')
    vi.spyOn(desktopHost, 'acquireCitations').mockResolvedValue({
      documentHash: 'document-hash',
      bibliographyHash: 'bibliography-hash',
      lockHash: 'lock-hash',
      cacheHash: 'cache-hash',
      bibliographyPath: 'references.json',
      acquired: 5,
      unchanged: 0,
    })
    const seedFiles = vi.spyOn(desktopHost, 'seedProjectFiles').mockResolvedValue([])
    const savedRuns = vi.spyOn(desktopHost, 'saveExecutionManifest').mockImplementation(async ({ cellId, content }) => ({
      path: `.draftmatter/outputs/${cellId}/manifest.json`, content, hash: 'test-hash', modifiedMs: 1,
    }))
    vi.spyOn(desktopHost, 'openProject').mockRejectedValue(new Error('Stop after verifying the project copy'))

    await act(async () => root.render(<App initialExperience="complete-example" />))
    await flush()
    if (entry === 'temporary') {
      expect(container.querySelector('.example-tour h2')?.textContent).toBe('Explore this paper')
      await act(async () => buttonWithText(container, 'Skip tour').click())
      await act(async () => buttonWithText(container, 'Make project copy').click())
      const dialog = container.querySelector<HTMLElement>('[aria-labelledby="local-execution-copy-title"]')!
      await act(async () => buttonWithText(dialog, 'Use a temporary working copy').click())
    } else {
      expect(container.querySelector('.example-tour')).toBeNull()
      expect(pick).toHaveBeenCalledTimes(1)
      expect(desktopHost.createProject).toHaveBeenCalledWith('/tmp/DraftMatter', 'Complete example paper')
    }
    await flush()

    expect(desktopHost.acquireCitations).toHaveBeenCalledWith(expect.objectContaining({
      root: project.root,
      documentPath: 'paper.qmd',
      bibliographyPath: 'references.json',
      bibliographyRecords: expect.arrayContaining([expect.objectContaining({ id: 'hardwicke2018' })]),
    }))
    expect(seedFiles).toHaveBeenCalledWith(project.root, expect.arrayContaining([
      expect.objectContaining({ path: 'data/outcomes.csv' }),
      expect.objectContaining({ path: 'data/README.md' }),
      expect.objectContaining({ path: 'figures/reproduction.svg' }),
      expect.objectContaining({ path: 'README.md' }),
    ]))
    expect(savedRuns.mock.calls.map(([request]) => request.cellId).sort()).toEqual([
      'cell-julia-values', 'cell-python-table', 'cell-r-figure',
    ])
  })
})
