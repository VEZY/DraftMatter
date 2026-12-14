/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { builtInExamples, exampleRuns, inspectableExample, savedExampleId } from './builtInExamples'
import { extractExecutableCells } from './executionCells'
import { ExecutionFreshnessTracker, parseExecutionManifest } from './executionFreshness'
import { renderNativeHtmlExport } from './nativeHtmlExport'
import { numberedManuscriptObjects } from './numberedObjects'
import { publicationAssetPaths } from './publicationAssets'
import { preparePublicationCitations } from './publicationCitations'
import { publicationFreshnessSnapshotProblem, publicationAssetFreshnessProblem } from './publicationFreshness'
import { parseRetainedPublishedValues, publishedValueNamesInMarkup } from './publishedValues'
import { semanticReferenceOccurrences } from './referenceIntegrity'
import { parseReviewMarkup } from './reviewMarkup'
import { projectPortableAcceptedBase } from './reviewProjector'
import { parseStructuredManuscript } from './structuredManuscript'

const project = join(process.cwd(), 'examples/draftmatter-software-paper')
const read = (path: string) => readFileSync(join(project, path), 'utf8')
const source = inspectableExample.source

it('opens one canonical example with inspectable data, review and distinct linked objects', async () => {
  expect(source).toBe(read(JSON.parse(read('.draftmatter/project.json')).mainDocument))
  expect(inspectableExample.files.map(file => file.path)).toEqual(expect.arrayContaining(['data/outcomes.csv', 'data/README.md', 'figures/reproduction.svg']))
  expect(inspectableExample.urls['figures/reproduction.svg']).toMatch(/^data:image\/svg/)
  const { cells, diagnostics } = extractExecutableCells(source)
  expect(diagnostics).toEqual([])
  expect(cells.map(cell => [cell.language, cell.role, cell.attributes.inputs])).toEqual([
    ['python', 'table', 'data/outcomes.csv'], ['r', 'figure', 'data/outcomes.csv'], ['julia', 'values', 'data/outcomes.csv'],
  ])
  const { document } = parseStructuredManuscript(source)
  expect(numberedManuscriptObjects(document).map(object => [object.label, object.number])).toEqual([
    ['eq-reproduction', 1], ['tbl-outcomes', 1], ['fig-reproduction', 1],
  ])
  expect(semanticReferenceOccurrences(document).map(ref => [ref.target, ref.status])).toEqual([
    ['eq-reproduction', 'valid'], ['tbl-outcomes', 'valid'], ['fig-reproduction', 'valid'],
  ])
  const review = parseReviewMarkup(source)
  expect(review.changes.map(change => change.status)).toEqual(['open'])
  expect(review.threads).toHaveLength(1)
  expect(review.threads[0].messages).toHaveLength(2)
  expect(review.authors.map(author => author.name)).toEqual(expect.arrayContaining(['Methods reviewer (example)', 'Scientific editor (example)']))

  const outputDirectory = '.draftmatter/outputs'
  const manifests = readdirSync(join(project, outputDirectory)).map(path => parseExecutionManifest(read(join(outputDirectory, path, 'manifest.json'))).manifest!)
  const runs = exampleRuns('inspectable-paper')
  expect(runs.map(run => run.manifest)).toEqual(manifests)
  const statuses = (await ExecutionFreshnessTracker.create(cells, manifests)).snapshot()
  expect(statuses.map(cell => cell.status)).toEqual(['current', 'current', 'current'])
  expect(await publicationFreshnessSnapshotProblem(source, statuses, 'all-cells')).toBeUndefined()
  expect(await publicationAssetFreshnessProblem([{ path: 'figures/reproduction.svg', bytes: readFileSync(join(project, 'figures/reproduction.svg')) }], statuses)).toBeUndefined()
  const { values } = parseRetainedPublishedValues(source)
  const counts = Object.fromEntries(read('data/outcomes.csv').trim().split('\n').slice(1).map(row => {
    const [key, count] = row.split(',')
    return [key, Number(count)]
  }))
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
  expect(total).toBe(35)
  expect(values.unaided_rate.value).toBeCloseTo(100 * counts.unaided / total)
  expect(values.assisted_rate.value).toBeCloseTo(100 * (counts.unaided + counts.assisted) / total)
  for (const value of Object.values(values)) {
    expect(value.provenance.cellId).toBe('cell-julia-values')
    expect(publishedValueNamesInMarkup(source)).toContain(value.name)
  }
})

it('exports real citations and retained results with an embedded figure and numbered links', async () => {
  const clean = projectPortableAcceptedBase(source)
  if (!clean.ok) throw Error(clean.diagnostics.map(value => value.message).join('\n'))
  const assets = publicationAssetPaths(clean.source).map(path => ({ path, bytes: readFileSync(join(project, path)) }))
  const formatted = await preparePublicationCitations(clean.source, inspectableExample.bibliography.records, 'draftmatter-author-date', 'en-US')
  expect(formatted.bibliography).toHaveLength(11)
  expect(Object.values(formatted.citationLabels)).toContain('(Hardwicke et al., 2018)')
  const html = renderNativeHtmlExport(clean.source, { ...formatted, assets, requireAssets: true })
  expect(html.match(/<h1(?:\s[^>]*)?>/g)).toHaveLength(1)
  expect(html).toContain('data:image/svg+xml;base64,')
  for (const id of ['fig-reproduction', 'tbl-outcomes', 'eq-reproduction']) expect(html).toContain(`href="#${id}"`)
  expect(html).toContain('https://orcid.org/0000-0002-0808-1461')
  expect(html).toContain('31.4 %')
  expect(html).toContain('62.9 %')
  expect(html).toContain('37.1 %')
  expect(html).not.toContain('Appendix: calculations')
  expect(html).not.toContain('dm-thread-denominator')
})

it('keeps the previous data and bibliography for edited browser copies of the drought example', () => {
  expect(savedExampleId('complete-example')).toBe('complete-example')
  expect(savedExampleId('inspectable-paper')).toBe('inspectable-paper')
  expect(savedExampleId('other')).toBe(null)
  expect(builtInExamples['complete-example'].files.map(file => file.path)).toContain('data/canopy.csv')
  expect(builtInExamples['complete-example'].urls['figures/python-canopy.svg']).toMatch(/^data:image\/svg/)
})
