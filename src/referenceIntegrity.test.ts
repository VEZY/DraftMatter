import { describe, expect, it } from 'vitest'
import { parseStructuredManuscript } from './structuredManuscript'
import {
  referenceIntegrityDiagnostics,
  scholarlyCitationLinkDiagnostics,
  resolveSemanticReference,
  semanticReferenceOccurrences,
} from './referenceIntegrity'

function document(source: string) {
  return parseStructuredManuscript(source).document
}

describe('semantic reference integrity', () => {
  it('distinguishes valid, missing, duplicate, and wrong-kind targets', () => {
    const manuscript = document(`See @fig-valid, @fig-missing, @fig-duplicate, and @tbl-mislabeled.

![Valid](valid.svg){#fig-valid}

![First duplicate](one.svg){#fig-duplicate}

![Second duplicate](two.svg){#fig-duplicate}

![Actually a figure](wrong.svg){#tbl-mislabeled}
`)

    expect(semanticReferenceOccurrences(manuscript).map(({ target, status }) => ({ target, status }))).toEqual([
      { target: 'fig-valid', status: 'valid' },
      { target: 'fig-missing', status: 'missing' },
      { target: 'fig-duplicate', status: 'duplicate' },
      { target: 'tbl-mislabeled', status: 'wrong-kind' },
    ])
    expect(resolveSemanticReference(manuscript, 'tbl-mislabeled')).toMatchObject({
      status: 'wrong-kind',
      expectedKind: 'table',
      objects: [expect.objectContaining({ kind: 'figure' })],
    })
    expect(referenceIntegrityDiagnostics(manuscript).map((diagnostic) => diagnostic.code)).toEqual(expect.arrayContaining([
      'reference-target-duplicate-fig-duplicate',
      'reference-target-wrong-kind-tbl-mislabeled',
      'cross-reference-missing-fig-missing',
      'cross-reference-ambiguous-fig-duplicate',
      'cross-reference-wrong-kind-tbl-mislabeled',
    ]))
  })

  it('diagnoses reproducible targets only when source and retained output provenance disagree', () => {
    const manuscript = document(`\`\`\`julia {#cell-good .execute output="figure" reference="fig-good"}
plot_good()
\`\`\`

<!-- dm-output:start cell="cell-good" run="sha256:good" -->
![Good](good.svg){#fig-good}
<!-- dm-output:end -->

\`\`\`python {#cell-orphan .execute output="table" reference="tbl-orphan"}
make_table()
\`\`\`

<!-- dm-output:start cell="cell-missing" run="sha256:missing" -->
![Missing source](missing.svg){#fig-missing-source}
<!-- dm-output:end -->
`)
    const diagnostics = referenceIntegrityDiagnostics(manuscript)

    expect(diagnostics).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ code: expect.stringContaining('fig-good') }),
    ]))
    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'reference-target-orphaned-tbl-orphan-cell-orphan', level: 'warning' }),
      expect.objectContaining({ code: 'reference-output-orphaned-fig-missing-source', level: 'warning' }),
    ]))
  })
})


describe('scholarly DOI links', () => {
  it('warns once per author-year link, including formatted names and Unicode', () => {
    const parsed = document('[Björk and Solomon, 2013](https://doi.org/10.1016/j.joi.2013.09.001) and [Butler *et al.*, 2023](https://dx.doi.org/10.1162/qss_a_00272).')
    const warnings = scholarlyCitationLinkDiagnostics(parsed)
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toMatchObject({ code: 'citation-doi-link', level: 'warning' })
    expect(warnings[0].message).toContain('Björk and Solomon, 2013')
    expect(warnings[1].message).toContain('Butler et al., 2023')
    expect(referenceIntegrityDiagnostics(parsed)).toEqual(warnings)
  })

  it('leaves genuine citations, resource links, DOI labels, code, and unrelated hosts alone', () => {
    const parsed = document([
      '[@butler2023]',
      '[Quarto](https://quarto.org)',
      '[Open Science Framework](https://osf.io/wn8fd/)',
      '[10.1162/qss_a_00272](https://doi.org/10.1162/qss_a_00272)',
      '[Read the article](https://doi.org/10.1162/qss_a_00272)',
      '[Butler et al., 2023](https://example.org)',
      '[Butler et al., 2023](https://doi.org.evil.example/10.1162/qss_a_00272)',
      '`[Butler et al., 2023](https://doi.org/10.1162/qss_a_00272)`',
      '```text\n[Butler et al., 2023](https://doi.org/10.1162/qss_a_00272)\n```',
    ].join('\n\n'))
    expect(scholarlyCitationLinkDiagnostics(parsed)).toEqual([])
  })
})
