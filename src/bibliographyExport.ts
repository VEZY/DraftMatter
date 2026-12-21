import { citationRecordToCsl } from './cslRenderer'
import { serializeSyncReferences } from './projectSyncReferences'
import type { CitationRecord } from './types'

export const bibliographyMimeTypes = {
  json: 'application/vnd.citationstyles.csl+json',
  bib: 'application/x-bibtex',
  biblatex: 'application/x-biblatex',
  ris: 'application/x-research-info-systems',
  enw: 'application/x-endnote-refer',
} as const
export type BibliographyExportFormat = keyof typeof bibliographyMimeTypes

type Csl = Record<string, unknown>

const types = new Map<string, { bib: string; biblatex?: string; ris: string; enw: string }>([
  ['article-journal', { bib: 'article', ris: 'JOUR', enw: 'Journal Article' }],
  ['article-magazine', { bib: 'article', ris: 'MGZN', enw: 'Magazine Article' }],
  ['article-newspaper', { bib: 'article', ris: 'NEWS', enw: 'Newspaper Article' }],
  ['book', { bib: 'book', ris: 'BOOK', enw: 'Book' }],
  ['chapter', { bib: 'incollection', ris: 'CHAP', enw: 'Book Section' }],
  ['paper-conference', { bib: 'inproceedings', ris: 'CPAPER', enw: 'Conference Paper' }],
  ['thesis', { bib: 'thesis', ris: 'THES', enw: 'Thesis' }],
  ['report', { bib: 'techreport', biblatex: 'report', ris: 'RPRT', enw: 'Report' }],
  ['manuscript', { bib: 'unpublished', ris: 'UNPB', enw: 'Unpublished Work' }],
  ['webpage', { bib: 'misc', biblatex: 'online', ris: 'ELEC', enw: 'Web Page' }],
  ['dataset', { bib: 'misc', biblatex: 'dataset', ris: 'DATA', enw: 'Dataset' }],
  ['software', { bib: 'misc', biblatex: 'software', ris: 'COMP', enw: 'Computer Program' }],
  ['patent', { bib: 'misc', biblatex: 'patent', ris: 'PAT', enw: 'Patent' }],
  ['standard', { bib: 'misc', biblatex: 'standard', ris: 'STAND', enw: 'Standard' }],
])

function text(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\s+/g, ' ').trim() : ''
}

const latexEscapes = new Map([
  ['\\', '\\textbackslash{}'], ['~', '\\textasciitilde{}'], ['^', '\\textasciicircum{}'],
])
function latex(value: unknown) {
  return text(value).replace(/[\\{}%$#&_~^]/g, character => latexEscapes.get(character) ?? '\\' + character)
}

function creators(value: unknown, bib: boolean) {
  if (!Array.isArray(value)) return []
  return value.map(name => {
    const literal = text(name.literal)
    if (literal) return bib ? `{${latex(literal)}}` : `${literal},`
    const family = [name['non-dropping-particle'], name.family].map(text).filter(Boolean).join(' ')
    const given = [name.given, name['dropping-particle']].map(text).filter(Boolean).join(' ')
    const formatted = [family, text(name.suffix), given].filter(Boolean).join(', ')
    return bib ? latex(formatted) : formatted
  }).filter(Boolean)
}

function date(value: unknown) {
  const d = value as { 'date-parts'?: number[][]; literal?: string; raw?: string } | undefined
  return d?.['date-parts']?.[0]?.map((part, i) => String(part).padStart(i ? 2 : 4, '0')).join('-')
    ?? text(d?.literal ?? d?.raw)
}

function bibEntry(item: Csl, format: 'bib' | 'biblatex') {
  const biblatex = format === 'biblatex'
  const mapping = types.get(String(item.type))
  const type = biblatex ? mapping?.biblatex ?? mapping?.bib ?? 'misc'
    : item.type === 'thesis' && item.genre === "Master's thesis" ? 'mastersthesis'
    : item.type === 'thesis' && item.genre === 'PhD thesis' ? 'phdthesis' : mapping?.bib ?? 'misc'
  const fields: string[] = []
  function add(name: string, value: unknown) {
    if (text(value)) fields.push(`  ${name} = {${latex(value)}}`)
  }
  for (const role of ['author', 'editor']) {
    const names = creators(item[role], true)
    if (names.length) fields.push(`  ${role} = {${names.join(' and ')}}`)
  }
  // Protect capitalization. BibTeX readers use a second brace pair to keep
  // acronyms and identifiers intact during title-case conversion.
  fields.push(`  title = {{${latex(item.title)}}}`)
  const published = date(item.issued)
  if (biblatex) {
    add('date', published)
    add('shorttitle', item['title-short'])
    add('type', item.genre)
  } else {
    add('year', published.match(/^\d{4}/)?.[0] ?? published)
    if (published.length > 4) add('date', published)
  }
  const journal = biblatex ? 'journaltitle' : 'journal'
  add(type === 'article' ? journal : 'booktitle', item['container-title'])
  add('volume', item.volume)
  add('number', item.issue ?? item.number)
  add('pages', text(item.page).replace(/(\d)\s*[-–]\s*(?=\d)/g, '$1--'))
  const institution = item.type === 'report' || (biblatex && item.type === 'thesis')
  add(institution ? 'institution' : item.type === 'thesis' ? 'school' : 'publisher', item.publisher)
  add(biblatex ? 'location' : 'address', item['publisher-place'])
  add('series', item['collection-title'])
  add('edition', item.edition)
  add('isbn', item.ISBN)
  add('issn', item.ISSN)
  // URL and DOI fields are verbatim in BibTeX readers. TeX escape sequences
  // would turn an underscore into a literal backslash in the destination.
  for (const name of ['DOI', 'URL']) {
    const value = text(item[name]).replace(/[\\{}]/g, encodeURIComponent)
    if (value) fields.push(`  ${name.toLowerCase()} = {${value}}`)
  }
  add('urldate', date(item.accessed))
  add('language', item.language)
  add('abstract', item.abstract)
  add('keywords', item.keyword)
  return `@${type}{${item.id},\n${fields.join(',\n')}\n}`
}

function taggedEntry(item: Csl, format: 'ris' | 'enw') {
  const lines: string[] = []
  function add(ris: string, enw: string, value: unknown) {
    const content = text(value)
    if (content) lines.push(format === 'ris' ? `${ris}  - ${content}` : `%${enw} ${content}`)
  }
  const mapping = types.get(String(item.type))
  add('TY', '0', mapping?.[format] ?? (format === 'ris' ? 'GEN' : 'Generic'))
  add('ID', 'F', item.id)
  add('TI', 'T', item.title)
  for (const name of creators(item.author, false)) add('AU', 'A', name)
  for (const name of creators(item.editor, false)) add('ED', 'E', name)
  const published = date(item.issued)
  add('PY', 'D', published.match(/^\d{4}/)?.[0] ?? published)
  if (published.length > 4) add('DA', '8', published.replaceAll('-', '/'))
  const journal = mapping?.ris === 'JOUR'
  add(journal ? 'JF' : 'T2', journal ? 'J' : 'B', item['container-title'])
  add('VL', 'V', item.volume)
  add('IS', 'N', item.issue)
  const pages = text(item.page)
  const range = format === 'ris' ? pages.match(/^(\w+)\s*(?:--?|–)\s*(\w+)$/) : undefined
  add('SP', 'P', range?.[1] ?? pages)
  if (range) lines.push(`EP  - ${range[2]}`)
  add('PB', 'I', item.publisher)
  add('CY', 'C', item['publisher-place'])
  add('ET', '7', item.edition)
  add('SN', '@', item.ISBN ?? item.ISSN)
  add('DO', 'R', item.DOI)
  add('UR', 'U', item.URL)
  add('LA', 'G', item.language)
  add('AB', 'X', item.abstract)
  for (const keyword of text(item.keyword).split(/[,;]/)) add('KW', 'K', keyword)
  if (format === 'ris') lines.push('ER  -')
  return lines.join('\r\n')
}

/** Export all requested references, including distinct keys that cite the same DOI. */
export function exportBibliography(records: CitationRecord[], format: BibliographyExportFormat): string {
  const keys = new Set<string>()
  for (const record of records) {
    const key = record.citekey
    if (!key.trim() || /[\r\n\0]/.test(key) || keys.has(key.toLowerCase())) {
      throw new Error('Resolve missing or duplicate citation keys before exporting the bibliography.')
    }
    if ((format === 'bib' || format === 'biblatex') && !/^[\p{L}\p{N}_:.+/-]+$/u.test(key)) {
      throw new Error(`The citation key “${key}” cannot be written safely in BibTeX. Choose CSL JSON or change the key.`)
    }
    keys.add(key.toLowerCase())
  }
  if (format === 'json') {
    // Use the lossless project representation, excluding private acquisition details.
    const entries: Csl[] = JSON.parse(new TextDecoder().decode(serializeSyncReferences(records)))
    for (const entry of entries) delete entry._draftmatter
    return JSON.stringify(entries, null, 2) + '\n'
  }
  const tagged = format === 'ris' || format === 'enw'
  const newline = tagged ? '\r\n' : '\n'
  const entries = records.map(citationRecordToCsl).map(item => tagged ? taggedEntry(item, format) : bibEntry(item, format))
  return entries.length ? entries.join(newline + newline) + newline : ''
}
