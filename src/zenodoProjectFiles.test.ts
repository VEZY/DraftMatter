import { expect, it } from 'vitest'
import { publicationArchive, publicationFiles, shareablePublicationPath } from './zenodoProjectFiles'

it('separates environment and manuscript hints from ordinary shareable files', async () => {
  const paths = ['renv.lock', 'pyproject.toml', 'Manifest.toml', 'data/raw.csv', 'notes.txt']
  const files = await publicationFiles({ manuscript: 'paper.qmd', source: 'read.csv("data/raw.csv")', resources: new Map(paths.map(path => [path, ''])) })
  const hints = Object.fromEntries(files.map(file => [file.path, file.hint]))
  expect(hints).toEqual({ 'paper.qmd': 'Manuscript source', 'data/raw.csv': 'Mentioned in the manuscript', 'notes.txt': '', 'renv.lock': 'Computing environment', 'pyproject.toml': 'Computing environment', 'Manifest.toml': 'Computing environment' })
  for (const path of ['.draftmatter/review.json', '.git/config', '.env.local', 'data/credentials.json', 'keys/private.pem', '../outside.csv']) expect(shareablePublicationPath(path)).toBe(false)
  expect(await publicationArchive([])).toBeUndefined()
})

it('flags sensitive paths and blocks recognizable credentials even under an ordinary name', async () => {
  const files = await publicationFiles({ manuscript: 'paper.qmd', source: '# Draft', resources: new Map([
    ['.Rprofile', ''], ['data/participants.csv', ''], ['data/outcomes.csv', ''],
    ['notes.txt', '-----BEGIN PRIVATE KEY-----'],
  ]) })
  expect(files.filter(file => file.sensitive).map(file => file.path).sort()).toEqual(['.Rprofile','data/participants.csv'])
  await expect(publicationArchive(files)).rejects.toThrow('notes.txt')
})
