import { parseBibliographyFile } from './bibliography'
import { planBibliographyMigration } from './bibliographyMigration'
import { assignCollisionSafeCitekeys } from './citationIntake'
import { canonicalBibliographyPath, isBibliographyImport, DEFAULT_ACQUISITION_BIBLIOGRAPHY as target } from './bibliographyPath'
import { rawBibliographyPaths, referencedBibliographyPaths, rewriteBibliographyReference } from './collaborationProjectSnapshot'
import { desktopHost, type ProjectSnapshot } from './desktopHost'
import { serializeSyncReferences } from './projectSyncReferences'
import type { CitationRecord } from './types'

/** After conversion, never rediscover an original library next to references.json. */
export function activeBibliographies(project: ProjectSnapshot, source: string, manuscript: string) {
  const paths = referencedBibliographyPaths(source, manuscript)
  if (paths.length) return paths
  if (project.config.citationBibliography) return [project.config.citationBibliography]
  const discovered = project.bibliographies.map(file => file.path)
  // The inventory includes JSON datasets. Only treat a custom JSON filename
  // as a bibliography when explicitly declared.
  // Projects without YAML or config used to index all detected libraries.
  // Show both the old files and any pre-existing root JSON for this first conversion.
  return discovered.filter(path => path === target || isBibliographyImport(path)
    || /(?:^|\/)(?:refs|bibliography|library)\.json$/i.test(path))
}

export function desktopBibliography(project: ProjectSnapshot, source: string, manuscript: string) {
  try {
    const paths = activeBibliographies(project, source, manuscript)
    return { paths, legacy: paths.filter(path => path !== target), error: '' }
  } catch (error) {
    return { paths: [], legacy: [], error: error instanceof Error ? error.message : 'Check the bibliography field in the manuscript.' }
  }
}

export function canonicalCitationSource(source: string, manuscript?: string) {
  // A web room knows the manuscript filename but not necessarily its directory
  // on disk. Keep a canonical relative declaration from a nested desktop paper.
  if (!manuscript) {
    const paths = rawBibliographyPaths(source)
    if (!paths.length) return rewriteBibliographyReference(source, target)
    if (paths.length === 1 && /^(?:\.\.\/)*(?:\.\/)?references\.json$/.test(paths[0])) return source
  }
  if (!manuscript || referencedBibliographyPaths(source, manuscript).some(path => path !== target)) {
    throw new Error('Convert this bibliography in DraftMatter desktop before adding new references.')
  }
  return rewriteBibliographyReference(source, canonicalBibliographyPath(manuscript))
}

export function referenceJson(records: CitationRecord[]) {
  return new TextDecoder().decode(serializeSyncReferences(records))
}

// Alpha projects sent a reduced BibTeX/RIS record to the live editor. It
// contains no CSL object. Keep the richer local version only when all of the
// old preview's bibliographic information matches it, including author order.
function matchesOldPreview(record: CitationRecord, preview: CitationRecord) {
  if (preview.cslData || !['bibtex', 'ris', 'endnote'].includes(preview.source) || record.source !== preview.source) return false
  return record.citekey === preview.citekey && record.title === preview.title
    && (record.type === preview.type || (record.type === 'article-journal' && preview.type === 'article'))
    && JSON.stringify(record.authors) === JSON.stringify(preview.authors)
    && (!preview.year || record.year === preview.year)
    && (!preview.container || record.container === preview.container || record.cslData?.publisher === preview.container)
    && (!preview.doi || record.doi === preview.doi)
    && (!preview.url || record.url === preview.url)
}

function publicFields(item: CitationRecord) {
  const [entry] = JSON.parse(referenceJson([item]))
  delete entry._draftmatter
  return JSON.stringify(entry)
}

export function assignLibraryImport(existing: CitationRecord[], incoming: CitationRecord[]) {
  const indexed = new Map(existing.map(record => [record.citekey, record]))
  const additions = incoming.filter(record => {
    const current = indexed.get(record.citekey)
    // An export omits the private acquisition metadata of the original.
    return !current || publicFields(current) !== publicFields(record)
  })
  return assignCollisionSafeCitekeys(additions, existing)
}

// The current live library may already contain new references from another
// device. Never overwrite the file with a possibly smaller live snapshot.
export function combineBibliographies(existing: CitationRecord[], incoming: CitationRecord[]) {
  const indexed = new Map(existing.map(record => [record.citekey.toLowerCase(), record]))
  const additions: CitationRecord[] = []
  for (const record of incoming) {
    const key = record.citekey.toLowerCase()
    const previous = indexed.get(key)
    if (!previous) { additions.push(record); indexed.set(key, record); continue }
    if (matchesOldPreview(previous, record) || referenceJson([previous]) === referenceJson([record])) continue
    throw new Error(`The two libraries disagree about @${record.citekey}. Compare the references before continuing. Both copies have been kept.`)
  }
  return { records: [...existing, ...additions], additions }
}

export async function previewBibliographyMigration(project: ProjectSnapshot, source: string, manuscript: string, shared: CitationRecord[]) {
  const paths = activeBibliographies(project, source, manuscript)
  if (!paths.some(path => path !== target)) throw new Error('The active bibliography changed. Reopen this panel.')
  if (!paths.includes(target) && project.bibliographies.some(file => file.path === target)) paths.push(target)
  const files = await Promise.all(paths.map(path => desktopHost.readBibliography(project.root, path)))
  const plan = planBibliographyMigration(source, manuscript, files)
  const { records, additions } = combineBibliographies(plan.records, shared)
  return {
    ...plan, original: source, root: project.root, manuscript,
    records, shared: referenceJson(shared),
    additions: [...plan.additions, ...JSON.parse(referenceJson(additions)) as Record<string, unknown>[]],
  }
}
export type MigrationPreview = Awaited<ReturnType<typeof previewBibliographyMigration>>

/** The library command imports a complete file. The Cite picker separately
 * supports previewing and staging individual references. */
export async function readBibliographyImport(file: File) {
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose a bibliography smaller than 10 MB.')
  const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  const parsed = parseBibliographyFile(file.name, source)
  const issue = parsed.diagnostics.find(d => d.level !== 'info')
  if (issue) throw new Error(issue.message)
  if (!parsed.records.length) throw new Error('No references were found in this file.')
  // Reject duplicate ids and invalid data before adding anything.
  serializeSyncReferences(parsed.records)
  return parsed.records
}
