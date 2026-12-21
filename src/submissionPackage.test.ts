import { describe, expect, it } from 'vitest'
import { analyzeSubmission, buildSubmissionPackage, submissionProjectAssetPaths } from './submissionPackage'
import type { CitationRecord } from './types'

const source = `---
title: "Canopy response"
author:
  - name: Ada Researcher
    orcid: 0000-0002-1825-0097
    affiliations:
      - Field Institute
keywords: [canopy, drought]
---

## Abstract

We tested a reproducible canopy response.

## Results

Leaf area declined [@field2026].

![Canopy response](figures/canopy.svg){#fig-canopy}

## Data availability

Data are archived with the project.

## Competing interests

The authors declare no competing interests.

\`\`\`python {#analysis .execute}
raise RuntimeError("must not ship")
\`\`\`
`

const citation: CitationRecord = {
  citekey: 'field2026',
  type: 'article-journal',
  title: 'Field canopy measurements',
  authors: ['Ari Field'],
  year: '2026',
  container: 'Plant Journal',
  source: 'csl-json',
}

const options = {
  journal: 'Journal of Field Synthesis',
  articleType: 'Research article',
  correspondingAuthor: 'Ada Researcher',
  correspondingEmail: 'ada@example.org',
  reviewModel: 'identified' as const,
}

describe('journal submission package', () => {
  it('uses the explicit Pandoc image description in submission metadata', () => {
    const manuscript = source.replace('![Canopy response](figures/canopy.svg)', '![**Caption** [A]](figures/canopy.svg){#fig-data width=100% alt="Canopy profile"}')
    expect(analyzeSubmission(manuscript, [citation], options).figures[0]).toMatchObject({ alt: 'Canopy profile', source: 'figures/canopy.svg' })
  })

  it('collects escaped figure alt text and spaced image paths for submission packaging', () => {
    const manuscript = source.replace('![Canopy response](figures/canopy.svg)', '![Canopy \\[A\\]](<figures/canopy (A).svg> "A \\"quoted\\" title")')
    expect(submissionProjectAssetPaths(manuscript)).toEqual(['figures/canopy (A).svg'])
    const analysis = analyzeSubmission(manuscript, [citation], options)
    expect(analysis.figures[0]).toMatchObject({ alt: 'Canopy [A]', source: 'figures/canopy (A).svg', packagedPath: 'figures/Figure1-canopy-A-.svg' })
  })
  it('analyses portable submission metadata and project figures', () => {
    const analysis = analyzeSubmission(source, [citation], options)
    expect(analysis.errors).toBe(0)
    expect(analysis.title).toBe('Canopy response')
    expect(analysis.abstract).toContain('reproducible canopy response')
    expect(analysis.keywords).toEqual(['canopy', 'drought'])
    expect(analysis.citedKeys).toEqual(['field2026'])
    expect(analysis.figures).toEqual([expect.objectContaining({ source: 'figures/canopy.svg', packagedPath: 'figures/Figure1-canopy.svg' })])
    expect(submissionProjectAssetPaths(source)).toEqual(['figures/canopy.svg'])
  })

  it('builds a deterministic clean package with editable manuscript, metadata, references, and figures', () => {
    const input = {
      source,
      baseName: 'canopy-paper.qmd',
      options,
      citations: [citation],
      assets: [{ path: 'figures/canopy.svg', bytes: new TextEncoder().encode('<svg/>'), fallbackPng: Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU1QAAAAASUVORK5CYII='), (character) => character.charCodeAt(0)) }],
      docx: {
        citationLabels: { '[@field2026]': '(Field, 2026)' },
        bibliography: [{ id: 'field2026', value: 'Field, A. (2026). Field canopy measurements.' }],
      },
    }
    const first = buildSubmissionPackage(input)
    const second = buildSubmissionPackage(input)
    const readable = new TextDecoder().decode(first.bytes)

    expect(first.filename).toBe('canopy-paper-submission.zip')
    expect(first.bytes).toEqual(second.bytes)
    expect(first.files).toEqual(expect.arrayContaining([
      'README.txt',
      'manifest.json',
      'manuscript.docx',
      'submission-summary.html',
      'source/manuscript.qmd',
      'references.json',
      'figures/Figure1-canopy.svg',
    ]))
    expect(readable).toContain('Journal of Field Synthesis')
    expect(readable).toContain('bibliography: ../references.json\n')
    expect(readable).not.toContain('references/references.json')
    const legacy = source.replace('keywords:', 'bibliography:\n  - paper.bib\n  - more.ris\nkeywords:')
    const converted = new TextDecoder().decode(buildSubmissionPackage({ ...input, source: legacy }).bytes)
    expect(converted).toContain('bibliography: ../references.json\nkeywords: [canopy, drought]')
    expect(converted).not.toContain('paper.bib')
    expect(readable).toContain('figures/Figure1-canopy.svg')
    expect(readable).toContain('Field canopy measurements')
    expect(readable).not.toContain('must not ship')
    expect(readable).not.toContain('.draftmatter-reviews')
  })

  it('creates an anonymous manuscript copy without removing authors from the submission summary', () => {
    const result = buildSubmissionPackage({
      source,
      baseName: 'anonymous',
      options: { ...options, reviewModel: 'double-anonymous' },
      citations: [citation],
      assets: [{ path: 'figures/canopy.svg', bytes: new TextEncoder().encode('<svg/>'), fallbackPng: Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU1QAAAAASUVORK5CYII='), (character) => character.charCodeAt(0)) }],
    })
    const readable = new TextDecoder().decode(result.bytes)
    const manuscriptStart = readable.indexOf('source/manuscript.qmd')
    expect(readable).toContain('Ada Researcher')
    expect(readable.slice(manuscriptStart)).not.toContain('author:')
  })

  it('blocks remote figures and incomplete submission identity', () => {
    const remote = source.replace('figures/canopy.svg', 'https://example.org/canopy.svg')
    const analysis = analyzeSubmission(remote, [citation], { ...options, journal: '', correspondingEmail: 'invalid' })
    expect(analysis.errors).toBeGreaterThanOrEqual(3)
    expect(() => buildSubmissionPackage({ source: remote, baseName: 'paper', options: { ...options, journal: '', correspondingEmail: 'invalid' }, citations: [citation] })).toThrow(/blocking readiness/)
  })
})
