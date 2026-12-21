import { joinNarrativeCitations } from './citation'
import { normalizeCitationItems } from './citation'
import type { BibliographyResult, CitationItem, CitationRecord, DocumentDiagnostic } from './types'

export type BibliographyFormat = 'bibtex' | 'csl-json' | 'ris' | 'endnote'

const accents: Record<string, string> = {
  "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '"': '\u0308',
  '=': '\u0304', '.': '\u0307', v: '\u030c', c: '\u0327', r: '\u030a',
}

function cleanLatex(value: string) {
  return value
    .replace(/\\textit\{([^}]*)\}/g, '$1')
    .replace(/\\(['`^~"=.])([a-zA-Z])|\\(['`^~"=.vcr])\{([a-zA-Z])\}/g, (_, accent, letter, grouped, base) =>
      ((letter ?? base) + accents[accent ?? grouped]).normalize('NFC'))
    .replace(/\\([&%$#_{}])|\\text(backslash|asciitilde|asciicircum)\{\}|[{}]/g,
      (_, literal, escaped) => literal ?? (escaped === 'backslash' ? '\\' : escaped === 'asciitilde' ? '~' : escaped === 'asciicircum' ? '^' : ''))
    .replace(/\s+/g, ' ')
    .trim()
}

type Creator = { literal: string } | { family: string; given?: string; suffix?: string }

function creator(name: string, bib = false): Creator {
  const cleaned = bib ? cleanLatex(name) : name.trim()
  if ((bib && name.trim().startsWith('{') && name.trim().endsWith('}')) || cleaned.endsWith(',')) {
    return { literal: cleaned.replace(/,$/, '') }
  }
  if (!cleaned.includes(',')) {
    const parts = cleaned.split(/\s+/)
    if (parts.length === 1) return { literal: cleaned }
    return { family: parts.at(-1)!, given: parts.slice(0, -1).join(' ') }
  }
  const [family, ...rest] = cleaned.split(',').map((part) => part.trim())
  const given = rest.pop()
  return { family, ...(given && { given }), ...(rest.length && { suffix: rest.join(', ') }) }
}

function bibCreators(value: string | undefined) {
  if (!value) return []
  // Braces protect "and" inside institutional names.
  const names: Creator[] = []
  let depth = 0, start = 0
  for (const match of value.matchAll(/\\.|[{}]|\s+and\s+/gi)) {
    if (match[0] === '{') depth++
    else if (match[0] === '}') depth--
    else if (!depth && !match[0].startsWith('\\')) {
      names.push(creator(value.slice(start, match.index), true))
      start = match.index + match[0].length
    }
  }
  names.push(creator(value.slice(start), true))
  return names
}

function issuedDate(date?: string) {
  if (!date) return undefined
  const parts = /^(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?\/*$/.exec(date.trim())
  return parts ? { 'date-parts': [parts.slice(1).filter(Boolean).map(Number)] } : { literal: date }
}

function importedRecord(
  source: 'bibtex' | 'ris' | 'endnote', citekey: string, type: string, title: string, authors: Creator[],
  fields: Record<string, unknown>,
): CitationRecord {
  const cslData = Object.fromEntries(Object.entries({ id: citekey, type, title, ...(authors.length && { author: authors }), ...fields })
    .filter(([, value]) => value !== undefined && value !== ''))
  return {
    citekey, type, title, authors: authors.map(cslAuthorName), source, cslData,
    year: cslYear(fields.issued),
    container: fields['container-title'] as string | undefined,
    doi: fields.DOI as string | undefined, url: fields.URL as string | undefined,
  }
}

function normalizeDoi(value?: string) {
  return value?.trim().replace(/^doi:\s*/i, '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '') || undefined
}

function citekeyPart(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '').toLowerCase()
}

function fallbackCitekey(authors: string[], year: string | undefined, title: string, format: 'ris' | 'endnote', index: number) {
  const family = authors[0]?.split(/\s+/).at(-1) ?? ''
  const titleWord = title.split(/\s+/).find((word) => citekeyPart(word).length >= 3) ?? ''
  return `${citekeyPart(family) || format}${year?.match(/\d{4}/)?.[0] ?? ''}${citekeyPart(titleWord) || index + 1}`
}

function uniqueCitekey(candidate: string, seenKeys: Set<string>) {
  const base = candidate.trim()
  let key = base
  let suffix = 2
  while (seenKeys.has(key.toLowerCase())) {
    key = `${base}-${suffix}`
    suffix += 1
  }
  seenKeys.add(key.toLowerCase())
  return key
}

function findBalancedEnd(source: string, start: number, open: string, close: string) {
  let braces = 0
  let quoted = false
  for (let index = start + 1; index < source.length; index += 1) {
    const character = source[index]
    if (character === '\\') { index++; continue }
    if (character === '{') braces++
    else if (character === '}' && braces) braces--
    else if (!braces && !quoted && character === close) return index
    else if (!braces && character === '"' && open !== '{') quoted = !quoted
  }
  return -1
}

function parseFields(body: string, citekey: string, diagnostics: DocumentDiagnostic[]) {
  const fields: Record<string, string> = Object.create(null)
  const problem = () => diagnostics.push({
    code: `bibtex-field-invalid-${citekey}`, level: 'error',
    message: `Check @${citekey} for incomplete or duplicate fields, macros or concatenated values before converting it.`,
  })
  let cursor = 0
  while (cursor < body.length) {
    while (cursor < body.length && /[\s,]/.test(body[cursor])) cursor += 1
    if (cursor === body.length) break
    if (body[cursor] === '%') {
      cursor = body.indexOf('\n', cursor)
      if (cursor < 0) break
      continue
    }
    const nameStart = cursor
    while (cursor < body.length && /[\w-]/.test(body[cursor])) cursor += 1
    const name = body.slice(nameStart, cursor).toLowerCase()
    while (cursor < body.length && /\s/.test(body[cursor])) cursor += 1
    if (!name || body[cursor] !== '=' || Object.hasOwn(fields, name)) { problem(); break }
    cursor += 1
    while (cursor < body.length && /\s/.test(body[cursor])) cursor += 1

    let value = ''
    if (body[cursor] === '{' || body[cursor] === '"') {
      const end = findBalancedEnd(body, cursor, body[cursor], body[cursor] === '{' ? '}' : '"')
      if (end < 0) { problem(); break }
      value = body.slice(cursor + 1, end)
      cursor = end + 1
    } else {
      const end = body.indexOf(',', cursor)
      value = body.slice(cursor, end < 0 ? body.length : end).trim()
      if (!/^\d+$/.test(value) && !(name === 'month' && /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/i.test(value))) problem()
      cursor = end < 0 ? body.length : end
    }
    fields[name] = name === 'author' || name === 'editor' ? value : cleanLatex(value)
    while (cursor < body.length && /\s/.test(body[cursor])) cursor++
    if (cursor < body.length && body[cursor] !== ',' && body[cursor] !== '%') { problem(); break }
  }
  return fields
}

const bibTypes = new Map(Object.entries({
  article: 'article-journal', book: 'book', booklet: 'pamphlet', proceedings: 'book', collection: 'book',
  conference: 'paper-conference', inproceedings: 'paper-conference', incollection: 'chapter', inbook: 'chapter',
  techreport: 'report', report: 'report', mastersthesis: 'thesis', phdthesis: 'thesis', thesis: 'thesis',
  manual: 'book', online: 'webpage', electronic: 'webpage', unpublished: 'manuscript', misc: 'article',
  software: 'software', dataset: 'dataset', patent: 'patent', periodical: 'periodical', standard: 'standard',
}))

export function parseBibTeX(source: string): BibliographyResult {
  const records: CitationRecord[] = []
  const diagnostics: DocumentDiagnostic[] = []
  const seenKeys = new Set<string>()
  let cursor = 0

  while (cursor < source.length) {
    const at = source.indexOf('@', cursor)
    if (at < 0) break
    const typeMatch = source.slice(at + 1).match(/^([a-zA-Z]+)\s*([({])/)
    if (!typeMatch) {
      if (!source.slice(source.lastIndexOf('\n', at) + 1, at).trim()) diagnostics.push({
        code: 'bibtex-entry-malformed', level: 'error', message: 'A bibliography entry is missing its type or opening delimiter.',
      })
      cursor = at + 1
      continue
    }
    const entryType = typeMatch[1].toLowerCase()
    const open = typeMatch[2]
    const close = open === '{' ? '}' : ')'
    const openIndex = at + 1 + (typeMatch.index ?? 0) + typeMatch[0].lastIndexOf(open)
    const end = findBalancedEnd(source, openIndex, open, close)
    if (end < 0) {
      diagnostics.push({ code: 'bibtex-entry-unclosed', level: 'error', message: `An @${entryType} entry is not closed.` })
      break
    }
    cursor = end + 1
    if (entryType === 'comment' || entryType === 'preamble' || entryType === 'string') continue

    const entry = source.slice(openIndex + 1, end)
    const comma = entry.indexOf(',')
    if (comma < 0) {
      diagnostics.push({ code: 'bibtex-key-missing', level: 'warning', message: `Skipped an @${entryType} entry without a citation key.` })
      continue
    }
    const citekey = entry.slice(0, comma).trim()
    if (!citekey) {
      diagnostics.push({ code: 'bibtex-key-empty', level: 'warning', message: `Skipped an @${entryType} entry with an empty citation key.` })
      continue
    }
    const normalizedKey = citekey.toLowerCase()
    if (seenKeys.has(normalizedKey)) {
      diagnostics.push({ code: `bibtex-key-duplicate-${normalizedKey}`, level: 'warning', message: `Skipped duplicate citation key ${citekey}.` })
      continue
    }
    seenKeys.add(normalizedKey)
    const fields = parseFields(entry.slice(comma + 1), citekey, diagnostics)
    if (!fields.title) diagnostics.push({ code: `bibtex-title-${citekey}`, level: 'warning', message: `${citekey} has no title.` })
    if (fields.crossref || fields.xdata || fields.xref) diagnostics.push({
      code: `bibtex-dependent-${citekey}`, level: 'warning',
      message: `Expand inherited BibTeX fields for @${citekey} before converting it.`,
    })
    const type = bibTypes.get(entryType) ?? 'article'
    const title = [fields.title, fields.subtitle].filter(Boolean).join(': ') || 'Untitled reference'
    records.push(importedRecord('bibtex', citekey, type, title, bibCreators(fields.author), {
      issued: issuedDate(fields.date || fields.year), accessed: issuedDate(fields.urldate),
      'container-title': fields.journaltitle || fields.journal || fields.booktitle,
      'collection-title': fields.series, 'title-short': fields.shorttitle,
      editor: fields.editor ? bibCreators(fields.editor) : undefined,
      volume: fields.volume, issue: fields.issue || (type === 'article-journal' ? fields.number : undefined),
      number: type !== 'article-journal' ? fields.number : undefined, page: fields.pages?.replaceAll('--', '-'),
      publisher: fields.publisher || fields.institution || fields.school, 'publisher-place': fields.location || fields.address,
      genre: entryType === 'mastersthesis' ? "Master's thesis" : entryType === 'phdthesis' ? 'PhD thesis' : fields.type,
      edition: fields.edition, ISBN: fields.isbn, ISSN: fields.issn, language: fields.langid || fields.language,
      abstract: fields.abstract, keyword: fields.keywords, DOI: normalizeDoi(fields.doi), URL: fields.url,
    }))
  }

  if (!records.length && !diagnostics.some((item) => item.level === 'error')) {
    diagnostics.push({ code: 'bibtex-empty', level: 'warning', message: 'No bibliography entries were found.' })
  }
  return { records, diagnostics }
}

const risTypeMap: Record<string, string> = {
  ABST: 'article',
  BOOK: 'book',
  CHAP: 'chapter',
  CONF: 'paper-conference',
  CPAPER: 'paper-conference',
  COMP: 'software',
  DATA: 'dataset',
  ELEC: 'webpage',
  GEN: 'article',
  JOUR: 'article-journal',
  MGZN: 'article-magazine',
  NEWS: 'article-newspaper',
  PAT: 'patent',
  RPRT: 'report',
  SER: 'book',
  STAND: 'standard',
  THES: 'thesis',
  UNPB: 'manuscript',
}

function taggedLines(source: string, pattern: RegExp) {
  const records: Array<Map<string, string[]>> = []
  let current = new Map<string, string[]>()
  let previousTag = ''
  for (const line of source.trimStart().split(/\r\n?|\n/)) {
    const match = line.match(pattern)
    if (match) {
      const tag = match[1].toUpperCase()
      if ((tag === 'TY' || tag === '%0') && current.size) {
        records.push(current)
        current = new Map<string, string[]>()
      }
      if (!current.has(tag)) current.set(tag, [])
      current.get(tag)!.push(match[2].trim())
      previousTag = tag
      if (tag === 'ER') {
        records.push(current)
        current = new Map<string, string[]>()
        previousTag = ''
      }
    } else if (previousTag && line.trim()) {
      const values = current.get(previousTag) ?? []
      if (values.length) values[values.length - 1] = `${values.at(-1)} ${line.trim()}`
    }
  }
  if (current.size) records.push(current)
  return records
}

function firstField(fields: Map<string, string[]>, ...tags: string[]) {
  return tags.flatMap((tag) => fields.get(tag) ?? []).find((value) => Boolean(value?.trim()))
}

export function parseRis(source: string): BibliographyResult {
  const diagnostics: DocumentDiagnostic[] = []
  const seenKeys = new Set<string>()
  const tagged = taggedLines(source, /^([A-Z0-9]{2})[ \t]+-\s?(.*)$/i)
  const records = tagged.flatMap<CitationRecord>((fields, index) => {
    const type = firstField(fields, 'TY')
    const ended = fields.has('ER')
    if (!type) {
      diagnostics.push({ code: `ris-type-missing-${index + 1}`, level: 'error', message: `Skipped RIS record ${index + 1} because it has no TY type marker.` })
      return []
    }
    if (!ended) diagnostics.push({ code: `ris-record-unclosed-${index + 1}`, level: 'warning', message: `RIS record ${index + 1} has no ER end marker; its readable fields were retained.` })
    const title = firstField(fields, 'TI', 'T1', 'CT') ?? 'Untitled reference'
    const authors = [...(fields.get('AU') ?? []), ...(fields.get('A1') ?? [])].filter(Boolean).map(name => creator(name))
    const date = firstField(fields, 'DA', 'Y1', 'PY')
    const requestedKey = firstField(fields, 'ID')
    const generatedKey = fallbackCitekey(authors.map(cslAuthorName), date, title, 'ris', index)
    const normalizedRequested = requestedKey?.toLowerCase()
    if (normalizedRequested && seenKeys.has(normalizedRequested)) {
      diagnostics.push({ code: `ris-key-duplicate-${normalizedRequested}`, level: 'warning', message: `Skipped duplicate RIS citation key ${requestedKey}.` })
      return []
    }
    const citekey = requestedKey ? uniqueCitekey(requestedKey, seenKeys) : uniqueCitekey(generatedKey, seenKeys)
    if (!requestedKey) diagnostics.push({ code: `ris-id-generated-${index + 1}`, level: 'info', message: `RIS record ${index + 1} has no ID; generated citation key ${citekey}.` })
    if (title === 'Untitled reference') diagnostics.push({ code: `ris-title-missing-${citekey}`, level: 'warning', message: `${citekey} has no title.` })
    const cslType = risTypeMap[type.toUpperCase()] ?? 'article'
    const editors = fields.get('ED') ?? fields.get('A2')
    const publicLink = [...(fields.get('L1') ?? []), ...(fields.get('L2') ?? [])].find(link => /^https?:\/\//i.test(link))
    return [importedRecord('ris', citekey, cslType, title, authors, {
      issued: issuedDate(date), 'container-title': firstField(fields, 'JO', 'JF', 'T2', 'JA'),
      volume: firstField(fields, 'VL'), issue: firstField(fields, 'IS'),
      page: [firstField(fields, 'SP'), firstField(fields, 'EP')].filter(Boolean).join('-'),
      publisher: firstField(fields, 'PB'), 'publisher-place': firstField(fields, 'CY', 'PP'),
      editor: editors?.filter(Boolean).map(name => creator(name)), edition: firstField(fields, 'ET'),
      [cslType === 'book' || cslType === 'chapter' ? 'ISBN' : 'ISSN']: firstField(fields, 'SN'),
      language: firstField(fields, 'LA'), keyword: fields.get('KW')?.join(', '), abstract: firstField(fields, 'AB', 'N2'),
      DOI: normalizeDoi(firstField(fields, 'DO')), URL: firstField(fields, 'UR') || publicLink,
    })]
  })
  if (!records.length && !diagnostics.length) diagnostics.push({ code: 'ris-empty', level: 'warning', message: 'No RIS records were found.' })
  return { records, diagnostics }
}

const endnoteTypeMap: Record<string, string> = {
  'book': 'book',
  'book section': 'chapter',
  'conference paper': 'paper-conference',
  'electronic article': 'article-journal',
  'journal article': 'article-journal',
  'report': 'report',
  'thesis': 'thesis',
  'web page': 'webpage',
}

export function parseEndNote(source: string): BibliographyResult {
  const diagnostics: DocumentDiagnostic[] = []
  const seenKeys = new Set<string>()
  const tagged = taggedLines(source, /^(%\S)\s*(.*)$/i)
  const records = tagged.flatMap<CitationRecord>((fields, index) => {
    const type = firstField(fields, '%0')
    if (!type) {
      diagnostics.push({ code: `endnote-type-missing-${index + 1}`, level: 'error', message: `Skipped EndNote record ${index + 1} because it has no %0 reference type.` })
      return []
    }
    const title = firstField(fields, '%T') ?? 'Untitled reference'
    const authors = (fields.get('%A') ?? []).filter(Boolean).map(name => creator(name))
    // Exporters use %D for the year and sometimes supply a full date in %8.
    // A free-form month or season alone must not replace the publication year.
    const fullDate = firstField(fields, '%8')
    const date = fullDate && /^\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?$/.test(fullDate) ? fullDate : firstField(fields, '%D')
    const requestedKey = firstField(fields, '%F')
    const generatedKey = fallbackCitekey(authors.map(cslAuthorName), date, title, 'endnote', index)
    const normalizedRequested = requestedKey?.toLowerCase()
    if (normalizedRequested && seenKeys.has(normalizedRequested)) {
      diagnostics.push({ code: `endnote-key-duplicate-${normalizedRequested}`, level: 'warning', message: `Skipped duplicate EndNote citation key ${requestedKey}.` })
      return []
    }
    const citekey = requestedKey ? uniqueCitekey(requestedKey, seenKeys) : uniqueCitekey(generatedKey, seenKeys)
    if (!requestedKey) diagnostics.push({ code: `endnote-id-generated-${index + 1}`, level: 'info', message: `EndNote record ${index + 1} has no %F label; generated citation key ${citekey}.` })
    if (title === 'Untitled reference') diagnostics.push({ code: `endnote-title-missing-${citekey}`, level: 'warning', message: `${citekey} has no title.` })
    const cslType = Object.hasOwn(endnoteTypeMap, type.toLowerCase()) ? endnoteTypeMap[type.toLowerCase()] : 'article'
    return [importedRecord('endnote', citekey, cslType, title, authors, {
      issued: issuedDate(date), 'container-title': firstField(fields, '%J', '%B'),
      volume: firstField(fields, '%V'), issue: firstField(fields, '%N'), page: firstField(fields, '%P'),
      publisher: firstField(fields, '%I'), 'publisher-place': firstField(fields, '%C'),
      editor: fields.get('%E')?.filter(Boolean).map(name => creator(name)), edition: firstField(fields, '%7'),
      [cslType === 'book' || cslType === 'chapter' ? 'ISBN' : 'ISSN']: firstField(fields, '%@'),
      language: firstField(fields, '%G'), keyword: fields.get('%K')?.join(', '), abstract: firstField(fields, '%X'),
      DOI: normalizeDoi(firstField(fields, '%R')), URL: firstField(fields, '%U'),
    })]
  })
  if (!records.length && !diagnostics.length) diagnostics.push({ code: 'endnote-empty', level: 'warning', message: 'No EndNote tagged-text records were found.' })
  return { records, diagnostics }
}

export function cslAuthorName(author: Record<string, unknown>) {
  const literal = typeof author.literal === 'string' ? author.literal : ''
  if (literal) return literal
  const given = typeof author.given === 'string' ? author.given : ''
  const family = typeof author.family === 'string' ? author.family : ''
  return [given, family].filter(Boolean).join(' ')
}

export function cslYear(issued: unknown) {
  const date = issued as { 'date-parts'?: Array<Array<number | string>>; literal?: unknown; raw?: unknown } | undefined
  return date?.['date-parts']?.[0]?.[0]?.toString() ?? String(date?.literal ?? date?.raw ?? '').match(/\d{4}/)?.[0]
}

export function parseCslJson(source: string): BibliographyResult {
  const diagnostics: DocumentDiagnostic[] = []
  try {
    const parsed = JSON.parse(source.trimStart())
    const items = Array.isArray(parsed) ? parsed : [parsed]
    const seenKeys = new Set<string>()
    const records = items.flatMap<CitationRecord>((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        diagnostics.push({ code: `csl-record-invalid-${index + 1}`, level: 'error', message: `CSL item ${index + 1} is not a reference object.` })
        return []
      }
      const value = item as Record<string, unknown>
      if (value.id !== undefined && !(typeof value.id === 'number' && Number.isFinite(value.id) || typeof value.id === 'string' && value.id.trim())
        || value.title !== undefined && typeof value.title !== 'string'
        || value.type !== undefined && typeof value.type !== 'string'
        || value.author !== undefined && (!Array.isArray(value.author) || value.author.some(name => !name || typeof name !== 'object' || !cslAuthorName(name)))) {
        diagnostics.push({ code: `csl-field-invalid-${index + 1}`, level: 'error', message: `CSL item ${index + 1} has an invalid id, title, type or author.` })
        return []
      }
      const citekey = String(value.id ?? `item-${index + 1}`)
      const normalizedKey = citekey.toLowerCase()
      if (seenKeys.has(normalizedKey)) {
        diagnostics.push({ code: `csl-key-duplicate-${normalizedKey}`, level: 'warning', message: `Skipped duplicate citation key ${citekey}.` })
        return []
      }
      seenKeys.add(normalizedKey)
      if (value.id === undefined) diagnostics.push({ code: `csl-id-missing-${index + 1}`, level: 'warning', message: `CSL item ${index + 1} has no id; using ${citekey}.` })
      if (value.title === undefined) diagnostics.push({ code: `csl-title-missing-${citekey}`, level: 'warning', message: `${citekey} has no title.` })
      const authors = Array.isArray(value.author) ? value.author.map((author) => cslAuthorName(author as Record<string, unknown>)).filter(Boolean) : []
      const acquisition = value._draftmatter && typeof value._draftmatter === 'object'
        ? value._draftmatter as Record<string, unknown>
        : undefined
      const importedSource = acquisition?.provider === 'import'
        && (acquisition.source === 'bibtex' || acquisition.source === 'csl-json' || acquisition.source === 'ris' || acquisition.source === 'endnote')
        ? acquisition.source
        : undefined
      const acquiredSource = acquisition?.provider === 'crossref'
        ? 'crossref' as const
        : acquisition?.provider === 'zotero'
          ? 'zotero' as const
          : importedSource ?? 'csl-json' as const
      const zoteroIdentity = acquisition?.provider === 'zotero'
        && typeof acquisition.providerId === 'string'
        && typeof acquisition.providerVersion === 'number'
        ? {
          provider: 'zotero' as const,
          itemKey: acquisition.providerId,
          itemVersion: acquisition.providerVersion,
          ...(typeof acquisition.libraryVersion === 'string' ? { libraryVersion: acquisition.libraryVersion } : {}),
        }
        : undefined
      return [{
        citekey,
        type: String(value.type ?? 'article'),
        title: String(value.title ?? 'Untitled reference'),
        authors,
        year: cslYear(value.issued),
        container: typeof value['container-title'] === 'string' ? value['container-title'] : undefined,
        doi: typeof value.DOI === 'string' ? value.DOI : undefined,
        url: typeof value.URL === 'string' ? value.URL : undefined,
        cslData: value,
        source: acquiredSource,
        ...(zoteroIdentity ? { sourceIdentity: zoteroIdentity } : {}),
      }]
    })
    if (!records.length) diagnostics.push({ code: 'csl-empty', level: 'warning', message: 'No CSL JSON records were found.' })
    return { records, diagnostics }
  } catch {
    return { records: [], diagnostics: [{ code: 'csl-invalid', level: 'error', message: 'The CSL JSON file is not valid JSON.' }] }
  }
}

export function parseBibliographyFile(
  filename: string,
  source: string,
  origin: NonNullable<CitationRecord['provenance']>['origin'] = 'manual-import',
) {
  const format = detectBibliographyFormat(filename, source)
  const parsed = format === 'csl-json'
    ? parseCslJson(source)
    : format === 'bibtex'
      ? parseBibTeX(source)
      : format === 'ris'
        ? parseRis(source)
        : format === 'endnote'
          ? parseEndNote(source)
          : { records: [], diagnostics: [{ code: 'bibliography-format-unknown', level: 'error' as const, message: `Could not identify the bibliography format for ${filename}.` }] }
  return {
    ...parsed,
    records: parsed.records.map((record) => ({
      ...record,
      provenance: { origin, locator: filename },
    })),
  }
}

export function detectBibliographyFormat(filename: string, source: string): BibliographyFormat | null {
  if (/\.json$/i.test(filename)) return 'csl-json'
  if (/\.(?:bib|bibtex|biblatex)$/i.test(filename)) return 'bibtex'
  if (/\.ris$/i.test(filename)) return 'ris'
  if (/\.enw$/i.test(filename)) return 'endnote'
  const content = source.trimStart()
  if (/^[\[{]/.test(content)) return 'csl-json'
  if (/^@[a-zA-Z]+\s*[({]/.test(content)) return 'bibtex'
  if (/^TY[ \t]+-/m.test(content)) return 'ris'
  if (/^%0\s+/m.test(content)) return 'endnote'
  return null
}

export async function loadProjectBibliographies(
  paths: string[],
  read: (path: string) => Promise<string>,
): Promise<BibliographyResult> {
  const results = await Promise.all(paths.map(async (path, index) => {
    try {
      const parsed = parseBibliographyFile(path, await read(path), 'project-file')
      return {
        records: parsed.records,
        diagnostics: parsed.diagnostics.map((diagnostic) => ({
          ...diagnostic,
          code: `project-bibliography-${index}-${diagnostic.code}`,
          message: `${path}: ${diagnostic.message}`,
        })),
      }
    } catch (error) {
      return {
        records: [],
        diagnostics: [{
          code: `project-bibliography-${index}-unreadable`,
          level: 'error' as const,
          message: `${path}: ${error instanceof Error ? error.message : String(error)}`,
        }],
      }
    }
  }))

  const records = results.flatMap((result) => result.records)
  const diagnostics = results.flatMap((result) => result.diagnostics)
  const byKey = new Map<string, CitationRecord[]>()
  for (const record of records) {
    const key = record.citekey.toLowerCase()
    byKey.set(key, [...(byKey.get(key) ?? []), record])
  }
  for (const [key, matches] of byKey) {
    if (matches.length < 2) continue
    diagnostics.push({
      code: `project-bibliography-duplicate-key-${key}`,
      level: 'error',
      message: `Citation key ${matches[0].citekey} appears in ${matches.length} project bibliography files and was not merged automatically.`,
    })
  }
  return { records: mergeCitationRecords([], records), diagnostics }
}

export function mergeCitationRecords(existing: CitationRecord[], incoming: CitationRecord[]) {
  const records = [...existing]
  const byKey = new Map(records.map((record, index) => [record.citekey.toLowerCase(), index]))
  const bySourceIdentity = new Map<string, number>(records.flatMap((record, index) => record.sourceIdentity
    ? [[`${record.sourceIdentity.provider}:${record.sourceIdentity.itemKey}`, index] as const]
    : []))
  for (const record of incoming) {
    const key = record.citekey.toLowerCase()
    const sourceIdentity = record.sourceIdentity
      ? `${record.sourceIdentity.provider}:${record.sourceIdentity.itemKey}`
      : undefined
    const identityIndex = sourceIdentity ? bySourceIdentity.get(sourceIdentity) : undefined
    if (identityIndex !== undefined) {
      const current = records[identityIndex]
      if (
        current.sourceIdentity
        && record.sourceIdentity
        && (
          record.sourceIdentity.itemVersion > current.sourceIdentity.itemVersion
          || (current.availability === 'cached' && record.availability !== 'cached')
        )
      ) {
        records[identityIndex] = { ...record, citekey: current.citekey }
      }
      continue
    }
    const keyIndex = byKey.get(key)
    if (keyIndex !== undefined) {
      if (
        (records[keyIndex].source === 'sample' && record.source !== 'sample')
        || (records[keyIndex].availability === 'cached' && record.availability !== 'cached')
      ) {
        records[keyIndex] = record
        if (sourceIdentity) bySourceIdentity.set(sourceIdentity, keyIndex)
      }
      continue
    }
    const index = records.length
    records.push(record)
    byKey.set(key, index)
    if (sourceIdentity) bySourceIdentity.set(sourceIdentity, index)
  }
  return records
}

function familyName(author: string) {
  return author.trim().split(/\s+/).at(-1) ?? author
}

function authorFamilyNames(record: CitationRecord) {
  const creators = record.cslData?.author
  return record.authorLabels ?? record.authors.map((name, i) => {
    const creator = Array.isArray(creators) ? creators[i] : undefined
    if (typeof creator?.literal === 'string') return creator.literal
    if (typeof creator?.family === 'string') return [creator['non-dropping-particle'], creator.family].filter(Boolean).join(' ')
    return name.includes(',') ? name.split(',')[0].trim() : familyName(name)
  })
}

export function pickerAuthorLabel(record: CitationRecord) {
  const names = authorFamilyNames(record)
  return names.length > 2 ? names[0] + ' et al.' : names.join(' & ')
}

/** Disambiguate only the cited works while the author–date processor is unavailable. */
export function fallbackYearSuffixes(records: CitationRecord[], citedKeys: string[], locale: string) {
  const cited = new Set(citedKeys)
  const groups = new Map<string, CitationRecord[]>()
  for (const record of records) {
    if (!cited.delete(record.citekey) || !record.year || !record.authors.length) continue
    const key = JSON.stringify([pickerAuthorLabel(record), record.year])
    const group = groups.get(key)
    if (group) group.push(record)
    else groups.set(key, [record])
  }
  const suffixes = new Map<string, string>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    // The style sorts the bibliography by full author list, year and title.
    const collator = new Intl.Collator(locale)
    group.sort((a, b) => collator.compare(authorFamilyNames(a).join(', '), authorFamilyNames(b).join(', '))
      || collator.compare(a.title, b.title) || collator.compare(a.citekey, b.citekey))
    group.forEach(({ citekey }, index) => {
      let suffix = ''
      for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
        suffix = String.fromCharCode(97 + (n - 1) % 26) + suffix
      }
      suffixes.set(citekey, suffix)
    })
  }
  return suffixes
}

export function formatCitationCluster(records: CitationRecord[], citationItems: CitationItem[] | string[], yearSuffixes?: ReadonlyMap<string, string>) {
  const items = typeof citationItems[0] === 'string'
    ? normalizeCitationItems(undefined, citationItems as string[])
    : normalizeCitationItems(citationItems)
  const labels = items.flatMap((item) => {
    const record = records.find((candidate) => candidate.citekey === item.citekey)
    if (!record) return []
    const author = item.suppressAuthor ? '' : pickerAuthorLabel(record) || record.citekey
    const year = record.year ? record.year + (yearSuffixes?.get(record.citekey) ?? '') : item.suppressAuthor ? record.citekey : ''
    if (items[0]?.narrative) {
      const details = [year, item.locator, item.suffix].filter(Boolean).join(', ')
      return [[item.prefix, author, details && `(${details})`].filter(Boolean).join(' ')]
    }
    const core = item.suppressAuthor ? year : `${author}${year ? `, ${year}` : ''}`
    const prefixed = item.prefix ? `${item.prefix} ${core}` : core
    return [[prefixed, item.locator, item.suffix].filter(Boolean).join(', ')]
  })
  return items[0]?.narrative ? joinNarrativeCitations(labels) : `(${labels.join('; ')})`
}

export function searchCitations(records: CitationRecord[], query: string) {
  const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const terms = fold(query).trim().split(/\s+/).filter(Boolean)
  if (!terms.length) return records
  return records
    .map((record) => {
      const title = fold(record.title)
      const authors = fold(record.authors.join(' '))
      const rest = fold([record.citekey, record.year, record.container, record.doi].filter(Boolean).join(' '))
      const termScores = terms.map((term) => (title.includes(term) ? 5 : 0) + (authors.includes(term) ? 3 : 0) + (rest.includes(term) ? 2 : 0))
      return { record, score: termScores.reduce((total, score) => total + score, 0), matchesAll: termScores.every((score) => score > 0) }
    })
    .filter((item) => item.matchesAll)
    .sort((a, b) => b.score - a.score || a.record.title.localeCompare(b.record.title))
    .map((item) => item.record)
}
