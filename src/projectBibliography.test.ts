import { afterEach, describe, expect, it, vi } from 'vitest'
import { desktopHost, type ProjectSnapshot } from './desktopHost'
import { parseBibliographyFile } from './bibliography'
import {
  activeBibliographies, assignLibraryImport, canonicalCitationSource, desktopBibliography,
  previewBibliographyMigration,
} from './projectBibliography'

const source = '---\nbibliography: references.bib\n---\n\nStudy [@one].'
const project: ProjectSnapshot = {
  root: '/example', config: { schemaVersion: 1, mainDocument: 'paper.md', name: 'Test',
    citationStyle: 'draftmatter-author-date', citationLocale: 'en-US' },
  documents: [],
  bibliographies: ['references.bib', 'references.json', 'data/tree.json'].map(path => ({
    path, kind: 'bibliography', hash: path, bytes: 42, modifiedMs: 1,
  })),
}
const files = [
  '@article{one, title={First}, author={Smith, Sam}, year={2026}, pages={1--6}}',
  '[{"id":"local","title":"Only on desktop","custom":{"keep":true}}]',
]

afterEach(() => vi.restoreAllMocks())

describe('managing active project references', () => {
  it('distinguishes a first migration from a previously converted paper and a JSON dataset', () => {
    expect(activeBibliographies(project, 'No YAML', 'paper.md')).toEqual(['references.bib', 'references.json'])
    expect(activeBibliographies(project, source, 'paper.md')).toEqual(['references.bib'])
    expect(activeBibliographies(project, source.replace('references.bib', 'references.json'), 'paper.md')).toEqual(['references.json'])
    expect(canonicalCitationSource('No YAML', 'docs/paper.md')).toContain('bibliography: ../references.json')
    expect(() => canonicalCitationSource(source, 'paper.md')).toThrow('Convert')
    expect(desktopBibliography(project, source.replace('references.bib', '../outside.json'), 'paper.md').error).toMatch(/inside the project/)
  })

  it('previews all saved works, including added web-only records, without backing up stale preview fields over rich CSL data', async () => {
    vi.spyOn(desktopHost, 'readBibliography').mockImplementation(async (_, path) => ({
      path, content: files[path === 'references.bib' ? 0 : 1], hash: path, modifiedMs: 1,
    }))
    const old = { citekey: 'one', title: 'First', type: 'article', authors: ['Sam Smith'], year: '2026', source: 'bibtex' as const }
    const mobile = { citekey: 'added', title: 'From mobile', type: 'book', authors: ['Jones'], source: 'csl-json' as const }
    const plan = await previewBibliographyMigration(project, source, 'paper.md', [old, mobile])
    expect(plan.records.map(item => item.citekey).sort()).toEqual(['added', 'local', 'one'])
    expect(plan.records.find(item => item.citekey === 'local')?.cslData?.custom).toEqual({ keep: true })
    expect(plan.additions).toEqual([expect.objectContaining({ id: 'one', page: '1-6' }), expect.objectContaining({ id: 'added' })])
    await expect(previewBibliographyMigration(project, source, 'paper.md', [{ ...old, title: 'Changed' }])).rejects.toThrow('@one')
  })

  it('skips unchanged records and previews a separate key when importing an unrelated work', () => {
    const existing = parseBibliographyFile('works.json', files[1]).records
    const input = parseBibliographyFile('more.json', '[{"id":"local","title":"Other work"}]').records
    const result = assignLibraryImport(existing, [...existing, ...input])
    expect(result.renamed).toEqual([{ from: 'local', to: 'local-2' }])
    expect(result.records.map(record => record.cslData?.id)).toEqual(['local-2'])
  })
})
