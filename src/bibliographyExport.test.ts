import { describe, expect, it } from 'vitest'
import { parseBibliographyFile, parseBibTeX, parseCslJson } from './bibliography'
import { exportBibliography } from './bibliographyExport'
import { citationRecordToAcquisitionCsl } from './citationAcquisition'
import { assignCollisionSafeCitekeys, previewCitationIntake } from './citationIntake'
import { serializeSyncReferences } from './projectSyncReferences'

const bibliography = `@article{Field:2025,
  title = {Leaves & fluxes: 50% of A_B},
  author = {Le Maire, Guillaume and {Field and Forest Group}},
  date = {2025-03-04}, journaltitle = {Journal of Field Study},
  volume = {32}, number = {7}, pages = {201--215},
  doi = {10.1000/a_b}, url = {https://example.test/a_b?p=1&n=2},
  file = {/private/notes.pdf}
}
@incollection{Book:2022, title="Field handbook", editor={Chen, Kai}, author={Díaz, María},
  year=2022, doi={10.1000/a_b}, booktitle={Collected methods}, publisher={Research Press},
  isbn={978-0000000}, location={Paris}
}`
const imported = parseBibliographyFile('compilation.biblatex', bibliography)

describe('portable bibliography exchange', () => {
  it('keeps named entries and complete structured metadata in references.json', () => {
    expect(imported.diagnostics).toEqual([])
    const first = imported.records[0]
    const entry = {
      id: 'Field:2025', type: 'article-journal', title: 'Leaves & fluxes: 50% of A_B',
      author: [{ family: 'Le Maire', given: 'Guillaume' }, { literal: 'Field and Forest Group' }],
      volume: '32', issue: '7', page: '201-215', 'container-title': 'Journal of Field Study',
      DOI: '10.1000/a_b', URL: 'https://example.test/a_b?p=1&n=2', issued: { 'date-parts': [[2025, 3, 4]] },
    }
    expect(first.cslData).toEqual(entry)
    expect(citationRecordToAcquisitionCsl(first, 'references.json')).toMatchObject(entry)
    const serialized = new TextDecoder().decode(serializeSyncReferences(imported.records))
    expect(serialized).not.toContain('notes.pdf')
    expect(parseCslJson(serialized).records.find(r => r.citekey === first.citekey)?.cslData).toMatchObject(entry)
  })

  it.each(['json', 'bib', 'biblatex', 'ris', 'enw'] as const)('round trips the whole project via %s, including distinct keys with the same DOI', format => {
    const file = exportBibliography(imported.records, format)
    expect(file).not.toContain('notes.pdf')
    if (format === 'bib' || format === 'biblatex') {
      expect(file).toContain('doi = {10.1000/a_b}')
      expect(file).toContain('url = {https://example.test/a_b?p=1&n=2}')
    }
    const result = parseBibliographyFile('references.' + format, file)
    expect(result.diagnostics).toEqual([])
    expect(result.records).toHaveLength(2)
    for (const original of imported.records) {
      expect(result.records.find(r => r.citekey === original.citekey)?.cslData).toEqual(original.cslData)
    }
  })

  it('uses native BibLaTeX fields and types in a .bib file', () => {
    const records = parseBibTeX(bibliography + `
@online{manual, title={Field manual}, url={https://example.test}, urldate={2025-11-05}}
@report{report, title={Progress}, institution={Field Institute}, type={Field study}}`).records
    const file = exportBibliography(records, 'biblatex')
    expect(file).toContain('journaltitle = {Journal of Field Study}')
    expect(file).toContain('date = {2025-03-04}')
    expect(file).toContain('location = {Paris}')
    expect(file).toContain('@online{manual,')
    expect(file).toContain('@report{report,')
    expect(file).toContain('institution = {Field Institute}')
    expect(parseBibliographyFile('references.bib', file).records.map(record => record.cslData))
      .toEqual(records.map(record => record.cslData))
  })

  it('writes separate EndNote records with repeated authors, labels and keywords', () => {
    const file = exportBibliography(parseBibTeX(bibliography.replace('volume =', 'keywords = {carbon, water}, volume =')).records, 'enw')
    expect(file).toContain('%0 Journal Article\r\n%F Field:2025')
    expect(file).toContain('%A Le Maire, Guillaume\r\n%A Field and Forest Group,')
    expect(file).toContain('%D 2025\r\n%8 2025/03/04')
    expect(file).toContain('%P 201-215')
    expect(file).toContain('%K carbon\r\n%K water\r\n\r\n%0 Book Section')
    expect(file).toContain('%E Chen, Kai')
    expect(file).not.toContain('ER  -')
    const seasonal = parseBibliographyFile('references.enw', file.replace('2025/03/04', 'Spring'))
    expect(seasonal.records[0].year).toBe('2025')
  })

  it('retains user extensions and full creators but omits private acquisition metadata from CSL exports', () => {
    const entry = {
      id: 'Key', title: 'Observations', type: 'book',
      custom: { original: 'yes' }, author: [{ family: 'Jones', given: 'Sam', ORCID: '0000-0000' }],
      issued: { 'date-parts': [[2025, 1, 2]], circa: true },
    }
    const records = parseCslJson(JSON.stringify([{ ...entry, _draftmatter: { provider: 'import', providerId: 'private' } }])).records
    expect(JSON.parse(exportBibliography(records, 'json'))).toEqual([entry])
    expect(records[0].cslData?._draftmatter).toBeDefined()
  })

  it.each(['crossref', 'zotero'])('keeps distinct keys when a CSL library has prior %s acquisition metadata', provider => {
    const entries = ['main', 'alias'].map(id => ({
      id, title: 'Field observations', DOI: '10.1000/same', _draftmatter: { provider, providerId: 'item', providerVersion: 1 },
    }))
    const { records } = parseBibliographyFile('library.json', JSON.stringify(entries))
    expect(assignCollisionSafeCitekeys(records, []).records.map(r => r.citekey)).toEqual(['main', 'alias'])
  })

  it('accepts accented BibTeX names and BOM-prefixed RIS with public URLs, excluding local attachment paths', () => {
    const bib = parseBibTeX(String.raw`@article{key, title={Fran\c{c}ais}, author={Dvo{\v{r}}{\'a}k, Jan and V{\'e}zy, R\'{e}mi}}`)
    expect(bib.records[0]).toMatchObject({ title: 'Français', authors: ['Jan Dvořák', 'Rémi Vézy'] })
    const ris = previewCitationIntake('\ufeffTY - BOOK\r\nID - key\r\nTI - Book\r\nL1 - file:///private/article.pdf\r\nL2 - https://example.org\r\nER  -')
    expect(ris.records[0].record.cslData).toMatchObject({ id: 'key', URL: 'https://example.org' })
    expect(exportBibliography([ris.records[0].record], 'json')).not.toContain('private')
  })

  it('keeps EndNote tagged fields and repeated authors when importing, then exporting RIS', () => {
    const preview = previewCitationIntake('%0 Journal Article\n%F paper\n%T Résultat\n%A Chen, Ming\n%A Du Bois, Ada\n%V 2\n%N 1\n%P 8-12\n%@ 1234-5678\n%D 2019-10-28\n%J Journal\n%R 10.6666/example')
    const file = exportBibliography(preview.records.map(item => item.record), 'ris')
    expect(file).toContain('AU  - Chen, Ming\r\nAU  - Du Bois, Ada')
    expect(file).toContain('SP  - 8\r\nEP  - 12')
    expect(parseBibliographyFile('references.ris', file).records[0].cslData).toMatchObject({
      id: 'paper', title: 'Résultat', volume: '2', issue: '1', page: '8-12', ISSN: '1234-5678',
      issued: { 'date-parts': [[2019, 10, 28]] }, DOI: '10.6666/example',
    })
  })

  it('does not let field values create extra tags or executable TeX commands', () => {
    const title = 'One }\nER  -\nTY  - JOUR\n%0 Book\n\\input{untrusted} { # $ ~ ^'
    const records = [{ ...imported.records[0], title }]
    const bib = exportBibliography(records, 'bib')
    expect(bib).not.toContain('\\input')
    expect(parseBibTeX(bib).records[0].title).toEqual(title.replace(/\s+/g, ' '))
    expect(exportBibliography(records, 'ris').match(/^TY  -/gm)).toHaveLength(1)
    expect(exportBibliography(records, 'enw').match(/^%0 /gm)).toHaveLength(1)
    expect(exportBibliography(records, 'biblatex')).not.toContain('\\input')
    expect(() => exportBibliography([{ ...records[0], citekey: 'broken},' }], 'bib')).toThrow('citation key')
    expect(() => exportBibliography([{ ...records[0], citekey: 'broken},' }], 'biblatex')).toThrow('citation key')
    expect(() => exportBibliography([records[0], records[0]], 'json')).toThrow('duplicate')
  })

  it('diagnoses incomplete, ambiguous or unsupported input before migration', () => {
    for (const invalid of ['@article{X,title={Test}, bad}', '@article{X, title={A} # extra}', '@article{X,title={A},title={B}}', '@broken entry']) {
      const result = parseBibTeX(bibliography + '\n' + invalid)
      expect(result.diagnostics.some(d => d.level === 'error')).toBe(true)
    }
    for (const invalid of [null, 4, [], { id: {}, title: 'broken' }, { id: 'broken', title: 'A', author: [null] }]) {
      const result = parseCslJson(JSON.stringify([{ id: 'valid', title: 'A' }, invalid]))
      expect(result.diagnostics.some(d => d.level === 'error')).toBe(true)
      expect(result.records.map(record => record.citekey)).toEqual(['valid'])
    }
  })
})
