import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { readPaperZip, zenodoId } from './paperArchive'
import { createStoredZip } from './zipArchive'

it('accepts version DOIs only on known Zenodo providers', () => {
  expect(zenodoId('https://doi.org/10.5072/zenodo.659448').origin).toBe('https://sandbox.zenodo.org')
  expect(() => zenodoId('https://example.com/10.5281/zenodo.12')).toThrow()
})
it('validates the complete archive before import', () => {
  const zip = createStoredZip([
    { name: 'paper.qmd', bytes: '# Study' },
    { name: 'data/file.csv', bytes: '1,2' },
  ])
  expect(readPaperZip(zip).source).toBe('# Study')
  expect(() => readPaperZip(zip.slice(0, -1))).toThrow()
  zip[40] ^= 1
  expect(() => readPaperZip(zip)).toThrow()
})
it.runIf(process.env.DM_TEST_ZIP)('reads the public Sandbox project', () => {
  const project = readPaperZip(readFileSync(process.env.DM_TEST_ZIP!))
  expect(project.files).toHaveLength(7)
  expect(project.source).toContain('DraftMatter')
})
