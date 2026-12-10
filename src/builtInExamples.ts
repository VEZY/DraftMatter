import { parseBibliographyFile } from './bibliography'
import type { ExecutionManifest } from './executionFreshness'
import source from '../examples/draftmatter-software-paper/paper.qmd?raw'
import references from '../examples/draftmatter-software-paper/references.json?raw'
import legacyReferences from './fixtures/projects/alpha-article/references.json?raw'

const inspectableRoot = '../examples/draftmatter-software-paper/'

function exampleFiles(modules: Record<string, string>, root: string, references: string) {
  const files = Object.entries(modules).map(([path, content]) => ({ path: path.slice(root.length), content }))
  const urls: Record<string, string> = Object.fromEntries(files.filter(file => file.path.endsWith('.svg')).map(file => [
    file.path, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.content)}`,
  ]))
  const bibliography = parseBibliographyFile('references.json', references, 'project-file')
  const citations = bibliography.records.map(record => ({ ...record, availability: 'cached' as const }))
  return { files, urls, bibliography, citations, references }
}

// An already edited browser copy keeps the assets and references it was created with.
const legacy = exampleFiles(
  import.meta.glob<string>('./fixtures/projects/alpha-article/{data/*.csv,figures/*.svg}', { eager: true, import: 'default', query: '?raw' }),
  './fixtures/projects/alpha-article/', legacyReferences,
)
export const inspectableExample = {
  source,
  ...exampleFiles(
    import.meta.glob<string>('../examples/draftmatter-software-paper/{data/*.csv,data/README.md,figures/*.svg,README.md,Project.toml}', { eager: true, import: 'default', query: '?raw' }),
    inspectableRoot, references,
  ),
}
export const builtInExamples = { 'complete-example': legacy, 'inspectable-paper': inspectableExample }
export type BuiltInExampleId = keyof typeof builtInExamples
export function savedExampleId(value: string | null): BuiltInExampleId | null {
  return value === 'complete-example' || value === 'inspectable-paper' ? value : null
}

const recordedRuns = Object.entries(import.meta.glob<ExecutionManifest>(
  '../examples/draftmatter-software-paper/.draftmatter/outputs/*/manifest.json',
  { eager: true, import: 'default' },
)).map(([file, manifest]) => ({ path: file.slice(inspectableRoot.length), manifest }))

export function exampleRuns(id: BuiltInExampleId | null | undefined) {
  return id === 'inspectable-paper' ? recordedRuns : []
}
