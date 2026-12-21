import { describe, expect, it } from 'vitest'
import { planBibliographyMigration } from './bibliographyMigration'
import { referencedBibliographyPaths } from './collaborationProjectSnapshot'

const file = (path: string, content: string) => ({ path, content, hash: `hash-${path}` })
const sample = '@article{study,title={Methods},author={Smith, Sam},year={2025}}'
const paper = '---\nbibliography: references.bib\n---\n\nText [@study].\n'

describe('canonical project bibliography migration', () => {
  it('merges complete libraries, preserving metadata, original keys, and uncited works', () => {
    const source = '---\ntitle: "Study: field"\nbibliography: [source.biblatex, sample.ris, additional.enw, other.json]\n---\n\nText [@study].'
    const original = {
      id: 42, title: 'Untouched', type: 'article-journal',
      author: [{ family: 'Dvořák', given: 'Jan', ORCID: 'custom' }], custom: { unknown: [2, 1] },
      issued: { 'date-parts': [[2003, 5, 6]] }, _draftmatter: { provider: 'import', providerId: 'original' },
    }
    const files = [
      file('source.biblatex', sample + '\n@book{uncited,title={Another study},publisher={Publisher}}'),
      file('sample.ris', 'TY  - JOUR\nID  - observation\nTI  - A result\nER  -\n'),
      file('additional.enw', '%0 Journal Article\n%F article\n%T A study\n'),
      file('other.json', '\ufeff[{"id":"other","title":"Other paper","custom":{"kept":true}}]'),
      file('references.json', JSON.stringify(original)),
    ]
    const before = JSON.stringify(files)
    const plan = planBibliographyMigration(source, 'paper.md', files)
    expect(plan.source).toBe(source.replace('[source.biblatex, sample.ris, additional.enw, other.json]', 'references.json'))
    expect(plan.hash).toBe('hash-references.json')
    expect(plan.records.map(record => record.citekey)).toEqual(['42', 'article', 'observation', 'other', 'study', 'uncited'])
    expect(plan.records[0].cslData).toEqual(original)
    expect(plan.additions).toHaveLength(5)
    expect(plan.additions[0]).toMatchObject({ id: 'study', type: 'article-journal', title: 'Methods', author: [{ given: 'Sam', family: 'Smith' }] })
    expect(plan.additions[1]).toMatchObject({ id: 'uncited', publisher: 'Publisher' })
    expect(plan.additions[4]).toMatchObject({ id: 'other', custom: { kept: true } })
    expect(plan.migrationSources).toEqual(files.slice(0, -1).map(({ path, hash }) => ({ path, hash })))
    expect(JSON.stringify(files)).toBe(before)
    const next = planBibliographyMigration(plan.source, 'paper.md', [file('references.json', JSON.stringify([original, ...plan.additions]))])
    expect(next.additions).toEqual([])
    expect(next.source).toBe(plan.source)
    expect(next.records).toEqual(plan.records)
  })

  it('collapses identical CSL entries but preserves two keys sharing a DOI', () => {
    const duplicate = { id: 'first', title: 'Field study', DOI: '10.1234/abc', author: [{ family: 'Lee', given: 'Sam' }] }
    const legacy = { title: duplicate.title, author: [{ given: 'Sam', family: 'Lee' }], id: 'first', DOI: duplicate.DOI }
    const result = planBibliographyMigration(paper.replace('references.bib', 'old.json').replace('study', 'first'), 'paper.md', [
      file('old.json', JSON.stringify([legacy, { ...legacy, id: 'second' }])),
      file('references.json', JSON.stringify([duplicate])),
    ])
    expect(result.records.map(record => record.citekey)).toEqual(['first', 'second'])
    expect(result.additions).toEqual([{ ...legacy, id: 'second' }])
  })

  it.each(['\r\n', '\n', '\r'])('keeps manuscript bytes outside the bibliography for a nested paper (%j)', ending => {
    const source = ['---', 'title: Study', 'bibliography:', '  - "../a, b.bib"', '  - local.json', 'format: html', '---', '', 'Text [@study].', ''].join(ending)
    const plan = planBibliographyMigration(source, 'docs/reports/paper.qmd', [file('docs/a, b.bib', sample), file('docs/reports/local.json', '[]')])
    expect(plan.source).toBe(['---', 'title: Study', 'bibliography: ../../references.json', 'format: html', '---', '', 'Text [@study].', ''].join(ending))
    expect(referencedBibliographyPaths(plan.source, 'docs/reports/paper.qmd')).toEqual(['references.json'])
    expect(plan.hash).toBeNull()
  })

  it('includes all records even when one batch is larger than a picker import', () => {
    const bib = Array.from({ length: 103 }, (_, i) => sample.replace('study', 'study' + i)).join('\n')
    const plan = planBibliographyMigration('Body [@study0].', 'paper.md', [file('references.bib', bib)])
    expect(plan.source).toBe('---\nbibliography: references.json\n---\n\nBody [@study0].')
    expect(plan.additions).toHaveLength(103)
  })

  it('keeps a UTF-8 byte order mark at the start without introducing duplicate YAML', () => {
    const files = [file('references.bib', sample)]
    const expected = '\ufeff' + paper.replace('references.bib', 'references.json')
    for (const source of [paper, 'Text [@study].\n']) {
      expect(planBibliographyMigration('\ufeff' + source, 'paper.md', files).source).toBe(expected)
    }
  })

  it('rewrites the YAML if the selected CSL library is an explicitly empty array', () => {
    const plan = planBibliographyMigration('---\nbibliography: old.json\n---\n', 'paper.md', [file('old.json', '[]')])
    expect(plan.source).toBe('---\nbibliography: references.json\n---\n')
    expect(plan.records).toEqual([])
  })

  it.each([
    ['bad.bib', sample + '\n@book{oops, title={Unfinished}'],
    ['bad.bib', sample + '\n@book{STUDY, title={Conflict}}'],
    ['bad.bib', sample + '\n@book{not usable, title={Bad key}}'],
    ['bad.bib', sample + '\n@article{dependent,title={Dependent},crossref={other}}'],
    ['bad.ris', 'TY  - JOUR\nID  - x\nTI  - Missing end marker'],
    ['bad.enw', '%F unknown\n%T Missing type'],
    ['bad.json', '[{"id":"a","title":"Good"},null]'],
    ['bad.json', '[{"id":9007199254740993,"title":"Rounded ID"}]'],
    ['bad.json', '[{"title":"Missing ID"}]'],
    ['bad.json', '[{"id":"dup","title":"One"},{"id":"DUP","title":"Two"}]'],
  ])('refuses partial conversion of %s (%s)', (path, content) => {
    expect(() => planBibliographyMigration(paper.replace('references.bib', path), 'paper.md', [file(path, content)])).toThrow(path)
  })

  it('blocks conflicting keys, missing inputs, unsupported YAML and path escapes before any write', () => {
    const bib = file('references.bib', sample)
    const root = file('references.json', '[{"id":"Study","title":"Unrelated"}]')
    expect(() => planBibliographyMigration(paper, 'paper.md', [bib, root])).toThrow(/@study.*references.json.*references.bib/)
    expect(() => planBibliographyMigration(paper, 'paper.md', [root])).toThrow(/Missing bibliography: references.bib/)
    expect(() => planBibliographyMigration(paper.replace('references.bib', '*alias'), 'paper.md', [bib])).toThrow(/safely rewritten/)
    expect(() => planBibliographyMigration(paper.replace('references.bib', '../outside.bib'), 'paper.md', [bib])).toThrow(/inside the project/)
    expect(() => planBibliographyMigration(paper, 'paper.md', [file('../outside.bib', sample)])).toThrow(/Invalid/)
  })
})
