// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { desktopHost, type ProjectSnapshot } from './desktopHost'
import { reviewedProjection } from './projections'
import { initialDraft } from './sampleDraft'

const rootPath = '/research/dynacof'
const source = reviewedProjection(initialDraft)
const project: ProjectSnapshot = {
  root: rootPath,
  config: { schemaVersion: 1, name: 'DynACof paper', mainDocument: 'paper.qmd', citationStyle: 'draftmatter-author-date', citationLocale: 'en-US' },
  documents: [{ path: 'paper.qmd', kind: 'manuscript', bytes: source.length, modifiedMs: 1, hash: 'doc-old' }],
  bibliographies: [],
}
const dynacof = {
  doi: '10.1016/j.envsoft.2019.104609',
  title: 'DynACof: A process-based model to study coffee agroforestry systems',
  authors: [{ family: 'Vezy', given: 'Rémi' }],
  year: 2020,
  container: 'Environmental Modelling & Software',
  type: 'journal-article',
  url: 'https://doi.org/10.1016/j.envsoft.2019.104609',
  providerScore: 12,
}

async function enter(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  await act(async () => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function paste(target: Element, payload: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => payload } })
  await act(async () => target.dispatchEvent(event))
}

function buttonContaining(container: ParentNode, text: string) {
  return [...container.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => button.textContent?.includes(text))!
}

describe('rendered portable citation acquisition', () => {
  let container: HTMLDivElement
  let appRoot: ReturnType<typeof createRoot>
  let previousAvailability: boolean

  beforeEach(async () => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    localStorage.setItem('draftmatter.last-project-root.v1', rootPath)
    previousAvailability = desktopHost.available
    desktopHost.available = true
    vi.spyOn(desktopHost, 'openProject').mockResolvedValue(project)
    vi.spyOn(desktopHost, 'readDocument').mockResolvedValue({ path: 'paper.qmd', content: source, hash: 'doc-old', modifiedMs: 1 })
    vi.spyOn(desktopHost, 'readCitationLock').mockResolvedValue({ path: '.draftmatter/citations.lock.json', content: '{"schemaVersion":1,"entries":[]}\n', hash: 'lock-old', modifiedMs: 1 })
    vi.spyOn(desktopHost, 'readCitationCache').mockResolvedValue(null)
    vi.spyOn(desktopHost, 'saveCitationLock').mockResolvedValue({ path: '.draftmatter/citations.lock.json', content: '{"schemaVersion":1,"entries":[]}\n', hash: 'lock-old', modifiedMs: 1 })
    vi.spyOn(desktopHost, 'setCitationPreferences').mockResolvedValue(project)
    vi.spyOn(desktopHost, 'documentStatus').mockResolvedValue({ kind: 'current', hash: 'doc-old', modifiedMs: 1 })
    vi.spyOn(desktopHost, 'zoteroStatus').mockResolvedValue({ available: false, message: 'closed' })
    vi.spyOn(desktopHost, 'searchZotero').mockResolvedValue({ items: [] })
    vi.spyOn(desktopHost, 'searchCrossref').mockResolvedValue([dynacof])
    vi.spyOn(desktopHost, 'resolveDoiCsl').mockResolvedValue({
      type: 'article-journal', title: 'Canonical DynACof title', author: [{ family: 'Vezy', given: 'Rémi' }], issued: { 'date-parts': [[2020]] }, DOI: dynacof.doi,
    })
    vi.spyOn(desktopHost, 'acquireCitations').mockResolvedValue({
      documentHash: 'doc-new', bibliographyHash: 'bib-new', lockHash: 'lock-new', cacheHash: 'cache-new', bibliographyPath: 'references.json', acquired: 1, unchanged: 0,
    })
    container = document.createElement('div')
    document.body.append(container)
    appRoot = createRoot(container)
    await act(async () => {
      appRoot.render(<App />)
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
  })

  afterEach(async () => {
    await act(async () => appRoot.unmount())
    desktopHost.available = previousAvailability
    vi.restoreAllMocks()
    container.remove()
  })

  async function openLibrary() {
    await act(async () => container.querySelector<HTMLButtonElement>('.project-switcher')!.click())
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Bibliography"]')!.click())
    return container.querySelector<HTMLDialogElement>('.bibliography-dialog')!
  }

  async function chooseLibraryFile(dialog: HTMLDialogElement, name: string, text: string) {
    const input = dialog.querySelector<HTMLInputElement>('input[type=file]')!
    const file = new File([text], name)
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode(text).buffer })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  }

  it('imports a complete bibliography without inserting a citation, then exports it from the project menu', async () => {
    const dialog = await openLibrary()
    await chooseLibraryFile(dialog, 'library.biblatex', '@article{first, title={First title}, year={2026}}\n@book{second, title={Second title}, year={2021}}')
    expect(dialog.textContent).toContain('2 references to add')
    expect(desktopHost.acquireCitations).not.toHaveBeenCalled()
    await act(async () => buttonContaining(dialog, 'Import references').click())
    expect(desktopHost.acquireCitations).toHaveBeenCalledTimes(1)
    const [request] = vi.mocked(desktopHost.acquireCitations).mock.calls[0]
    expect(request.bibliographyPath).toBe('references.json')
    expect(request.documentContent).toBe(source)
    expect(request.bibliographyRecords.map(item => item.id)).toEqual(['first', 'second'])
    expect(request.migrationSources).toEqual([])
    expect(desktopHost.resolveDoiCsl).not.toHaveBeenCalled()
    const another = await openLibrary()
    expect(another.textContent).toContain('2 references in this project')
    const select = another.querySelector('select')!
    await act(async () => { select.value = 'ris'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    await act(async () => buttonContaining(another, 'Export').click())
    const file = vi.spyOn(desktopHost, 'saveExportFile').mockResolvedValue(null)
    await act(async () => buttonContaining(container, 'Choose location').click())
    expect(file).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: 'references.ris' }))
    const ris = new TextDecoder().decode(Uint8Array.from(file.mock.calls[0][0].bytes))
    expect(ris).toContain('First title')
    expect(ris).toContain('Second title')
  })

  it('does not silently import a partial CSL file or overwrite an unreadable bibliography', async () => {
    const dialog = await openLibrary()
    await chooseLibraryFile(dialog, 'mixed.json', '[{"id":"ok","title":"Valid"},null]')
    expect(dialog.querySelector('[role=alert]')?.textContent).toContain('item 2')
    expect(buttonContaining(dialog, 'Import references')).toBeUndefined()
    expect(desktopHost.acquireCitations).not.toHaveBeenCalled()
    await chooseLibraryFile(dialog, 'works.json', '[{"id":"ok","type":"book","title":"Valid","custom":{"keep":true}}]')
    vi.mocked(desktopHost.acquireCitations).mockRejectedValueOnce(new Error('File changed during import'))
    await act(async () => buttonContaining(dialog, 'Import references').click())
    expect(dialog.querySelector('[role=alert]')?.textContent).toContain('File changed')
    expect(vi.mocked(desktopHost.acquireCitations).mock.calls[0][0].bibliographyRecords[0]).toMatchObject({ custom: { keep: true } })
    expect(dialog.textContent).toContain('0 references in this project')
  })

  async function selectDynacof() {
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, shiftKey: true, bubbles: true })))
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search citation sources"]')!
    await enter(search, 'vezy et al. 2020 DynACof')
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 480)) })
    await act(async () => container.querySelector<HTMLButtonElement>('.search-crossref')!.click())
    await act(async () => container.querySelector<HTMLButtonElement>('.crossref-result')!.click())
  }

  it('keeps Crossref below late Zotero results and displays the full family name', async () => {
    vi.mocked(desktopHost.zoteroStatus).mockResolvedValue({ available: true })
    let finish!: (value: Awaited<ReturnType<typeof desktopHost.searchZotero>>) => void
    vi.mocked(desktopHost.searchZotero).mockImplementation(() => new Promise(resolve => { finish = resolve }))
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, shiftKey: true, bubbles: true })))
    await enter(container.querySelector<HTMLInputElement>('input[aria-label="Search citation sources"]')!, 'DynACof')
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 520)) })
    await act(async () => container.querySelector<HTMLButtonElement>('.search-crossref')!.click())
    expect(desktopHost.searchCrossref).toHaveBeenCalled()
    expect(container.querySelector('.crossref-result')).toBeNull()
    await act(async () => finish({ items: [{ itemKey: 'LOCAL', version: 1, itemType: 'journalArticle', title: 'DynACof methods',
      creators: [{ creatorType: 'author', firstName: 'Camille', lastName: 'de la Roche' }], date: '2021' }] }))
    const rows = container.querySelectorAll('.source-result')
    expect(rows[0].textContent).toContain('de la Roche · 2021')
    expect(rows[0].textContent).not.toContain('Camille')
    expect(rows[1].classList.contains('crossref-result')).toBe(true)
  })

  it('keeps the selected Zotero study when searching for a second author and year', async () => {
    vi.mocked(desktopHost.zoteroStatus).mockResolvedValue({ available: true })
    const study = (itemKey: string, title: string, family: string) => ({
      itemKey, version: 1, itemType: 'conferencePaper', title, creators: [{ creatorType: 'author', lastName: family }], date: '2023',
    })
    vi.mocked(desktopHost.searchZotero).mockImplementation(async query => ({
      items: query === 'sch' ? [study('SCH', 'Earlier study', 'Schymanski')]
        : [study('PLANT', 'PlantBiophysics.jl', 'Vézy')],
    }))
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, shiftKey: true, bubbles: true })))
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search citation sources"]')!
    for (const [query, title] of [['sch', 'Earlier study'], ['Vezy 2023 plantbiophysics', 'PlantBiophysics.jl']]) {
      await enter(search, query)
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)) })
      const row = buttonContaining(container, title)
      expect(row.getAttribute('aria-pressed')).toBe('false')
      await act(async () => row.click())
    }
    const selected = container.querySelector('.citation-picked')!
    expect(selected.textContent).toContain('Earlier study')
    expect(selected.textContent).toContain('PlantBiophysics.jl')
    await act(async () => container.querySelector<HTMLButtonElement>('.confirm-citation')!.click())
    expect(desktopHost.acquireCitations).toHaveBeenCalledWith(expect.objectContaining({
      bibliographyRecords: expect.arrayContaining([expect.objectContaining({ title: 'Earlier study' }), expect.objectContaining({ title: 'PlantBiophysics.jl' })]),
    }))
  })

  it('keeps demonstration references out of an opened desktop project', async () => {
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, shiftKey: true, bubbles: true })))

    expect(container.querySelectorAll('.source-result:not(.crossref-result)')).toHaveLength(0)
    expect(container.textContent).not.toContain('Growth coordination under fluctuating water availability')
    expect(container.querySelector('.citation-empty')?.textContent).toContain('No matching sources')
  })

  it('writes the portable files before closing the picker or exposing the citation', async () => {
    await selectDynacof()
    expect(localStorage.getItem('draftmatter.citations.v1')).not.toContain(dynacof.doi)
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.confirm-citation')!.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(desktopHost.resolveDoiCsl).toHaveBeenCalledWith(dynacof.doi)
    expect(desktopHost.acquireCitations).toHaveBeenCalledWith(expect.objectContaining({
      root: rootPath,
      documentPath: 'paper.qmd',
      expectedDocumentHash: 'doc-old',
      bibliographyPath: 'references.json',
      expectedBibliographyHash: null,
      expectedLockHash: 'lock-old',
      expectedCacheHash: null,
      bibliographyRecords: [expect.objectContaining({
        id: 'vezy2020dynacof',
        title: 'Canonical DynACof title',
        _draftmatter: expect.objectContaining({ provider: 'crossref', providerId: dynacof.doi }),
      })],
      documentContent: expect.stringContaining('bibliography:'),
      lockContent: expect.stringContaining('vezy2020dynacof'),
      cacheContent: expect.stringContaining('vezy2020dynacof'),
    }))
    expect(container.querySelector('[role="dialog"][aria-label="Insert citation"]')).toBeNull()
    expect(localStorage.getItem('draftmatter.citations.v1')).not.toContain(dynacof.doi)
  })

  it('saves cited bibliography records in the desktop project when browser citation storage is full', async () => {
    const paper = '---\nbibliography: references.json\n---\n\n# Test\n\nA result [@vezy2020].\n'
    const bibliography = JSON.stringify([{ id: 'vezy2020', type: 'article-journal', title: 'Field results',
      author: [{ family: 'Vezy' }], issued: { 'date-parts': [[2020]] } }])
    const nativeCache = vi.spyOn(desktopHost, 'saveCitationCache').mockImplementation(async ({ content }) => ({
      path: '.draftmatter/cited-records.json', hash: 'portable-cache', modifiedMs: 1, content,
    }))
    vi.mocked(desktopHost.readDocument).mockResolvedValue({ path: 'paper.qmd', content: paper, hash: 'doc-current', modifiedMs: 1 })
    vi.spyOn(desktopHost, 'readBibliography').mockResolvedValue({ path: 'references.json', content: bibliography, hash: 'bib-current', modifiedMs: 1 })
    const write = Storage.prototype.setItem
    const browserCacheWrites: string[] = []
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === 'draftmatter.citations.v1' || key.startsWith('draftmatter.cited-records.v1.')) {
        browserCacheWrites.push(key)
        throw new DOMException('Full', 'QuotaExceededError')
      }
      write.call(this, key, value)
    })

    await act(async () => {
      appRoot.render(<App desktopProjectLaunch={project} />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await vi.waitFor(() => expect(container.textContent).toContain('Field results'))
    await act(async () => { await vi.waitFor(() => expect(nativeCache).toHaveBeenCalled(), { timeout: 2000 }) })
    expect(nativeCache).toHaveBeenCalledWith({
      root: rootPath, content: expect.stringContaining('"citekey": "vezy2020"'), expectedHash: null,
    })
    expect(browserCacheWrites).toEqual([])
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="Project checks"]')?.click())
    expect(container.textContent).not.toContain('offline cache could not be stored')
  })

  it('keeps the picker and manuscript unchanged when the host reports a conflict', async () => {
    vi.mocked(desktopHost.acquireCitations).mockRejectedValueOnce({ kind: 'conflict', message: 'references.json changed outside DraftMatter.' })
    await selectDynacof()
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.confirm-citation')!.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(container.querySelector('[role="dialog"][aria-label="Insert citation"]')).not.toBeNull()
    expect(container.textContent).toContain('Citation was not inserted')
    expect(localStorage.getItem('draftmatter.citations.v1')).not.toContain(dynacof.doi)
  })

  it('routes a keyboard-selected Zotero result through the same portable transaction', async () => {
    vi.mocked(desktopHost.zoteroStatus).mockResolvedValueOnce({ available: true, apiVersion: '3', schemaVersion: '31' })
    vi.mocked(desktopHost.searchZotero).mockResolvedValueOnce({
      libraryVersion: '902',
      items: [{
        itemKey: 'PXW99EKT', version: 42, itemType: 'journalArticle', title: 'Canopy responses from Zotero',
        creators: [{ creatorType: 'author', firstName: 'Alice', lastName: 'Martin' }], date: '2025', doi: '10.1000/canopy', citationKey: 'martinCanopy2025',
      }],
    })
    vi.mocked(desktopHost.resolveDoiCsl).mockResolvedValueOnce({
      type: 'article-journal', title: 'Canopy responses from Zotero', author: [{ family: 'Martin', given: 'Alice' }], issued: { 'date-parts': [[2025]] }, DOI: '10.1000/canopy',
    })
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, shiftKey: true, bubbles: true })))
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search citation sources"]')!
    await enter(search, 'canopy')
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 330)) })
    const zoteroResult = container.querySelector<HTMLElement>('.source-icon.zotero')!.closest('button')!
    await act(async () => zoteroResult.click())
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.confirm-citation')!.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(desktopHost.acquireCitations).toHaveBeenCalledWith(expect.objectContaining({
      bibliographyRecords: [expect.objectContaining({
        id: 'martinCanopy2025',
        _draftmatter: expect.objectContaining({ provider: 'zotero', providerId: 'PXW99EKT', providerVersion: 42, libraryVersion: '902' }),
      })],
      lockContent: expect.stringContaining('PXW99EKT'),
    }))
  })

  it('acquires distinct imported and Zotero records even when their requested keys collide', async () => {
    vi.mocked(desktopHost.zoteroStatus).mockResolvedValue({ available: true, apiVersion: '3', schemaVersion: '31' })
    vi.mocked(desktopHost.searchZotero).mockImplementation(async (query) => query === 'independent'
      ? {
          libraryVersion: '903',
          items: [{
            itemKey: 'ZOTERO-COLLISION', version: 5, itemType: 'journalArticle', title: 'Independent Zotero evidence',
            creators: [{ creatorType: 'author', firstName: 'Alice', lastName: 'Martin' }], date: '2026', citationKey: 'sharedKey',
          }],
        }
      : { libraryVersion: '903', items: [] })
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, shiftKey: true, bubbles: true })))
    const intake = container.querySelector('textarea[aria-label="Paste DOI, BibTeX, RIS/EndNote, or CSL JSON"]')!
    await paste(intake, '@article{sharedKey, title={Independent imported evidence}, author={Chen, Marcus}, year={2025}}')
    await act(async () => {
      buttonContaining(container, 'Stage selected').click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    expect(container.querySelector('[aria-label="Citation import preview"]')).toBeNull()
    const importedResult = [...container.querySelectorAll<HTMLButtonElement>('.source-result')]
      .find((button) => button.textContent?.includes('Independent imported evidence'))
    expect(importedResult?.textContent).toContain('@sharedKey')

    vi.useFakeTimers()
    try {
      const search = container.querySelector<HTMLInputElement>('input[aria-label="Search citation sources"]')!
      await enter(search, 'independent')
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      const zoteroResult = [...container.querySelectorAll<HTMLButtonElement>('.source-result')]
        .find((button) => button.textContent?.includes('Independent Zotero evidence'))!
      expect(zoteroResult.textContent).toContain('@sharedKey-2')
      await act(async () => zoteroResult.click())
    } finally {
      vi.useRealTimers()
    }
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.confirm-citation')!.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(desktopHost.acquireCitations).toHaveBeenCalledWith(expect.objectContaining({
      bibliographyRecords: expect.arrayContaining([
        expect.objectContaining({ id: 'sharedKey', title: 'Independent imported evidence' }),
        expect.objectContaining({ id: 'sharedKey-2', title: 'Independent Zotero evidence' }),
      ]),
      lockContent: expect.stringContaining('sharedKey-2'),
    }))
  }, 20_000)
})
