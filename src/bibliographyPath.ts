import { normalizeProjectRelativePath } from './projectPaths'

export const DEFAULT_ACQUISITION_BIBLIOGRAPHY = 'references.json'

/** The library is at the project root. Pandoc resolves its YAML entry relative to the paper. */
export function canonicalBibliographyPath(manuscriptPath: string) {
  const path = normalizeProjectRelativePath(manuscriptPath)
  if (!path) throw new Error('The manuscript must be inside the project.')
  return '../'.repeat(path.split('/').length - 1) + DEFAULT_ACQUISITION_BIBLIOGRAPHY
}

/** These file types can be imported, but never participate in library synchronization. */
export function isBibliographyImport(path: string) {
  return /\.(?:bib|bibtex|biblatex|ris|enw)$/i.test(path)
}
