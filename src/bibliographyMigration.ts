import { parseBibliographyFile } from './bibliography'
import { canonicalBibliographyPath, DEFAULT_ACQUISITION_BIBLIOGRAPHY as target } from './bibliographyPath'
import { referencedBibliographyPaths, rewriteBibliographyReference } from './collaborationProjectSnapshot'
import { normalizeProjectRelativePath } from './projectPaths'
import { serializeSyncReferences } from './projectSyncReferences'
import type { CitationRecord } from './types'

interface BibliographyFile {
  path: string
  content: string
  hash: string
}

const decoder = new TextDecoder()

function migrationEntries(file: BibliographyFile): Record<string, unknown>[] {
  const { path, content } = file
  const parsed = parseBibliographyFile(path, content, 'project-file')
  // An import preview can show the usable subset. A migration cannot silently
  // detach the source file after skipping an entry, even an uncited one.
  const emptyList = /^\s*\[\s*\]\s*$/.test(content)
  const problem = parsed.diagnostics.find(d => d.level !== 'info' && !(emptyList && d.code === 'csl-empty'))
  if (problem) throw new Error(`${path}: ${problem.message}`)
  if (/\.json$/i.test(path)) {
    const json: unknown = JSON.parse(content.trimStart())
    const entries = Array.isArray(json) ? json : [json]
    if (entries.length !== parsed.records.length) throw new Error(`${path}: not every CSL record could be read.`)
  }
  for (const record of parsed.records) {
    if (!/^[a-zA-Z0-9_:.+-]{1,256}$/.test(record.citekey)
      || (typeof record.cslData?.id === 'number' && !Number.isSafeInteger(record.cslData.id))) {
      throw new Error(`${path}: @${record.citekey} is not a supported citation key. Rename it in the source and manuscript before migrating.`)
    }
  }
  // Serialize with the same strict validation and nested metadata ordering as
  // selective sync. Identities already present in CSL JSON remain intact.
  try {
    return JSON.parse(decoder.decode(serializeSyncReferences(parsed.records)))
  } catch (error) {
    throw new Error(`${path}: ${error instanceof Error ? error.message : 'Invalid citation data.'}`)
  }
}

/**
 * Plan one guarded acquisition. The caller supplies the active libraries and
 * the existing references.json, if present. Never infer entries from the
 * visible citation list, which can include cache records and omit uncited work.
 */
export function planBibliographyMigration(source: string, manuscriptPath: string, files: readonly BibliographyFile[]) {
  const inputs = new Map<string, BibliographyFile>()
  for (const file of files) {
    if (normalizeProjectRelativePath(file.path) !== file.path || !file.hash || inputs.has(file.path)) {
      throw new Error(`Invalid or duplicated bibliography input: ${file.path}`)
    }
    inputs.set(file.path, file)
  }
  for (const path of referencedBibliographyPaths(source, manuscriptPath)) {
    if (!inputs.has(path)) throw new Error(`Missing bibliography: ${path}. Restore the file before migrating.`)
  }
  const existing = inputs.get(target)
  inputs.delete(target)
  const legacy = [...inputs.values()]
  const entries = new Map<string, { path: string; entry: Record<string, unknown> }>()
  const additions: Record<string, unknown>[] = []
  for (const file of existing ? [existing, ...legacy] : legacy) {
    for (const entry of migrationEntries(file)) {
      const key = String(entry.id).toLowerCase()
      const previous = entries.get(key)
      if (previous) {
        if (JSON.stringify(previous.entry) === JSON.stringify(entry)) continue
        throw new Error(`Different references use @${entry.id} in ${previous.path} and ${file.path}. Resolve the duplicate key before migrating.`)
      }
      entries.set(key, { path: file.path, entry })
      if (file !== existing) additions.push(entry)
    }
  }

  // The host commits records in case-insensitive key order. Match its order
  // immediately so reopening the project does not reshuffle the library.
  const json = JSON.stringify([...entries.keys()].sort().map(key => entries.get(key)!.entry), null, 2) + '\n'
  if (new TextEncoder().encode(json).length > 10 * 1024 * 1024) {
    throw new Error('The merged references.json exceeds the 10 MB project limit. All original files were preserved.')
  }
  const records: CitationRecord[] = parseBibliographyFile(target, json, 'project-file').records
  return {
    source: rewriteBibliographyReference(source, canonicalBibliographyPath(manuscriptPath)),
    records, additions, hash: existing?.hash ?? null,
    migrationSources: legacy.map(({ path, hash }) => ({ path, hash })),
  }
}
