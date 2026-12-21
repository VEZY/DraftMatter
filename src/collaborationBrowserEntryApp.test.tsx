// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publishProjectResources, readProjectResources, sharedImage, type ProjectResources } from './sharedEditor/projectResources'
import { parseBibTeX } from './bibliography'
import { prepareCollaborationCheckpointSource } from './collaborationProjectSnapshot'
import * as csl from './cslRenderer'
import { structuredCitationClusters } from './structuredManuscript'
import type { CollaborativeEditorBinding } from './sharedEditor'
import { reviewedProjection } from './projections'
import { initialDraft } from './sampleDraft'

let sharedSource = reviewedProjection({ ...initialDraft, title: 'Browser workspace manuscript' })
let resources: ProjectResources = { images: [], citations: [] }
let editorBinding: CollaborativeEditorBinding

vi.mock('./pdfPreview', () => ({ firstPdfPage: async () => new Blob(['preview'], { type: 'image/png' }) }))
vi.mock('./PdfFilePreview', () => ({
  default: ({ bytes }: { bytes: Uint8Array }) => createElement('output', { 'data-testid': 'pdf-original' }, new TextDecoder().decode(bytes)),
}))

vi.mock('./CollaborationDialog', () => ({
  CollaborationDialog: (props: {
    open: boolean
    onRemoteSource: (source: string) => void
    onResources: (resources: ProjectResources) => void
    onStatus: (status: 'connected') => void
    onSessionStateChange: (active: boolean) => void
    onRoleChange: (role: 'viewer') => void
    onEditorBindingChange: (binding: CollaborativeEditorBinding) => void
  }) => props.open ? createElement('button', {
    'data-testid': 'join-browser-workspace',
    onClick: () => {
      props.onSessionStateChange(true)
      props.onRoleChange('viewer')
      props.onStatus('connected')
      props.onRemoteSource(sharedSource)
      props.onResources(resources)
      props.onEditorBindingChange(editorBinding)
    },
  }, 'Join browser workspace') : null,
}))

import App from './App'
import { desktopHost } from './desktopHost'

describe('fresh browser collaboration entry', () => {
  let container: HTMLDivElement
  let appRoot: ReturnType<typeof createRoot>
  let previousAvailability: boolean

  beforeEach(async () => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    const shared = new Y.Doc()
    editorBinding = { document: shared, awareness: new Awareness(shared), publishPortableSource: vi.fn() }
    sharedSource = reviewedProjection({ ...initialDraft, title: 'Browser workspace manuscript' })
    resources = { images: [], citations: [] }
    previousAvailability = desktopHost.available
    desktopHost.available = false
    container = document.createElement('div')
    document.body.append(container)
    appRoot = createRoot(container)
    await act(async () => appRoot.render(createElement(App)))
  })

  afterEach(async () => {
    await act(async () => appRoot.unmount())
    editorBinding.awareness.destroy()
    editorBinding.document.destroy()
    desktopHost.available = previousAvailability
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    container.remove()
  })

  it('opens the original PDF from a read-only live figure without a local project or a file catalogue', async () => {
    vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:page-one'; static revokeObjectURL = vi.fn() })
    const pdf = '%PDF-1.7\nvector figure'
    sharedSource = '# Shared figures\n\n![Plot](figures/plot.pdf){#fig-plot}\n\n![Missing](figures/missing.pdf){#fig-missing}\n'
    publishProjectResources(editorBinding.document, { images: [sharedImage('figures/plot.pdf', new TextEncoder().encode(pdf))], citations: [] })
    resources = readProjectResources(editorBinding.document)
    await act(async () => container.querySelector<HTMLButtonElement>('.collaboration-toggle')!.click())
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="join-browser-workspace"]')!.click())
    expect(container.querySelector('#fig-plot img')?.getAttribute('src')).toBe('blob:page-one')
    expect(container.querySelector('#fig-missing')?.textContent).toContain('PDF is unavailable')
    expect(container.querySelector('#fig-missing img')?.hasAttribute('src')).toBe(false)
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('#fig-plot button')].find(button => button.textContent === 'Open PDF')!.click())
    expect(container.querySelector('[data-testid="pdf-original"]')?.textContent).toBe(pdf)
  })

  it('renders a colleague’s local figure and formatted references from shared resources', async () => {
    sharedSource = '# Shared scientific article\n\nA shared result [@shared2026].\n\n![Shared figure](figures/shared.svg)\n'
    resources = {
      images: [sharedImage('figures/shared.svg', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><text y="20">Shared</text></svg>'))],
      citations: [{ citekey: 'shared2026', type: 'article-journal', title: 'Shared reference title', authors: ['Example, Ada'], year: '2026', source: 'csl-json' }],
    }
    await act(async () => container.querySelector<HTMLButtonElement>('.collaboration-toggle')!.click())
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="join-browser-workspace"]')!.click()
      await new Promise((resolve) => window.setTimeout(resolve, 100))
    })
    const figure = container.querySelector<HTMLImageElement>('img[alt="Shared figure"]')
    expect(figure?.src).toContain('data:image/svg+xml;base64,')
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 100)) })
    expect(container.textContent).toContain('Shared reference title')
    expect(container.querySelector('.structured-manuscript-editor')?.textContent).toContain('Example')
  })

  it.each([
    ['live', 'ready'], ['live', 'error'], ['checkpoint', 'ready'],
  ])('keeps same-year citations distinct in a %s manuscript while loading and once CSL reaches %s', async (kind, state) => {
    const source = '---\nbibliography: references.bib\n---\n\nFirst [@pallasField].\n\nSecond [@pallasLab].\n\nAgain [@pallasField].\n'
    const { records } = parseBibTeX(`
      @article{pallasLab, author={Ada Pallas and Ben Chen and Eve Reed}, year={2013}, title={Laboratory methods}}
      @article{pallasField, author={Ada Pallas and Ben Chen and Eve Reed}, year={2013}, title={Field methods}}
      @article{uncited, author={Ada Pallas and Ben Chen and Eve Reed}, year={2013}, title={Another method}}
    `)
    const clusters = structuredCitationClusters(source)
    const local = await csl.renderCslDocument({ records, clusters, style: 'draftmatter-author-date', locale: 'en-US' })
    const expected = ['(Pallas et al., 2013a)', '(Pallas et al., 2013b)', '(Pallas et al., 2013a)']
    expect(clusters.map(cluster => local.clusters[cluster.id])).toEqual(expected)
    sharedSource = kind === 'live' ? source : prepareCollaborationCheckpointSource(source, records)
    publishProjectResources(editorBinding.document, { images: [], citations: records })
    resources = readProjectResources(editorBinding.document)
    const render = csl.renderCslDocument
    let resume!: () => void
    const pending = new Promise<void>(resolve => { resume = resolve })
    const renderer = vi.spyOn(csl, 'renderCslDocument').mockImplementation(async options => {
      await pending
      if (state === 'error') throw new Error('CSL unavailable')
      return render(options)
    })
    await act(async () => container.querySelector<HTMLButtonElement>('.collaboration-toggle')!.click())
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="join-browser-workspace"]')!.click())
    const labels = () => [...container.querySelectorAll('.structured-manuscript-editor .structured-citation')].map(button => button.textContent)
    expect(renderer).toHaveBeenCalledWith(expect.objectContaining({ style: 'draftmatter-author-date', locale: 'en-US' }))
    expect(container.querySelectorAll('.bibliography-entries p')).toHaveLength(0)
    expect(labels()).toEqual(expected)
    await act(async () => { resume() })
    if (state === 'error') await expect(renderer.mock.results.at(-1)?.value).rejects.toThrow('CSL unavailable')
    expect(container.querySelectorAll('.bibliography-entries p')).toHaveLength(state === 'ready' ? 2 : 0)
    expect(labels()).toEqual(expected)
  })

  it('switches the sample shell into the shared rendered editor when the workspace synchronizes', async () => {
    expect(container.querySelector<HTMLElement>('.structured-manuscript-editor')?.dataset.collaborative).toBe('false')
    await act(async () => container.querySelector<HTMLButtonElement>('.collaboration-toggle')!.click())
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="join-browser-workspace"]')!.click())

    const editor = container.querySelector<HTMLElement>('.structured-manuscript-editor')
    expect(editor?.dataset.collaborative).toBe('true')
    expect(editor?.dataset.readOnly).toBe('true')
    expect(editorBinding.document.getXmlFragment('draftmatter:prosemirror').length).toBe(0)
    expect(container.textContent).toContain('Browser workspace manuscript')
    await act(async () => container.querySelector<HTMLButtonElement>('.review-options-trigger')!.click())
    expect(container.querySelector<HTMLButtonElement>('[role="switch"].review-track-toggle')?.disabled).toBe(true)
    expect(container.querySelector<HTMLButtonElement>('.format-toolbar [aria-label="Bold"]')?.disabled).toBe(true)

    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 400)) })
    expect(localStorage.getItem('draftmatter.structured-mode.v1')).toBeNull()
    expect(JSON.stringify(localStorage)).not.toContain('Browser workspace manuscript')
  })
})
