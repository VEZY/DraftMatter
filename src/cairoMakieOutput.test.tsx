// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StructuredManuscriptEditor } from './StructuredManuscriptEditor'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlY4AAAAASUVORK5CYII='

describe('CairoMakie retained output compatibility', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('hides an old empty text display while keeping published values available', async () => {
    const value = encodeURIComponent(JSON.stringify({
      version: 1, name: 'rate', value: 31.4, unit: '%', formatting: { digits: 1 }, rendered: '31.4 %',
      provenance: { cellId: 'values', language: 'python', runHash: 'sha256:one', codeHash: 'sha256:code', environmentFingerprint: 'sha256:env', sessionGeneration: 1, executionSequence: 1, retainedOutputHashes: ['sha256:one'] },
    }))
    const source = `Result: {{rate}}.

<!-- dm-output:start cell="values" run="sha256:one" -->
<!-- dm-published-value data="${value}" -->

~~~text

~~~
<!-- dm-output:end -->`
    await act(async () => root.render(<StructuredManuscriptEditor source={source} onChange={vi.fn()} />))
    expect(container.querySelector('.structured-output:not(.values-only)')).toBeNull()
    expect(container.textContent).not.toContain('~~~text')
    expect(container.textContent).toContain('31.4 %')
  })

  it('renders a previously retained Makie HTML wrapper without exposing its base64 source', async () => {
    const source = `## Results

\`\`\`julia {#fig-makie .execute output="figure"}
scatter(1:10)
\`\`\`

<!-- dm-output:start cell="fig-makie" run="sha256:makie" -->
<img width=600 height=450 style='object-fit: contain; height: auto;' src="data:image/png;base64, ${png}">
<!-- dm-output:end -->
`
    await act(async () => root.render(
      <StructuredManuscriptEditor source={source} onChange={vi.fn()} resolveAssetUrl={() => 'data:,'} />,
    ))

    const output = container.querySelector<HTMLElement>('.structured-output')!
    expect(output.querySelector('figcaption')?.textContent).toBe('Figure 1.')
    expect(output.querySelector<HTMLImageElement>('img')?.src).toBe(`data:image/png;base64,${png}`)
    expect(output.querySelector('pre')).toBeNull()
    expect(output.textContent).not.toContain('iVBORw0KGgo')
  })

  it('renders the canonical image Markdown produced by a new run without path resolution', async () => {
    const source = `## Results

\`\`\`julia {#fig-makie .execute output="figure"}
scatter(1:10)
\`\`\`

<!-- dm-output:start cell="fig-makie" run="sha256:makie" -->
![Generated image output](data:image/png;base64,${png})
<!-- dm-output:end -->
`
    const resolveAssetUrl = vi.fn(() => 'data:,')
    await act(async () => root.render(
      <StructuredManuscriptEditor source={source} onChange={vi.fn()} resolveAssetUrl={resolveAssetUrl} />,
    ))

    expect(container.querySelector<HTMLImageElement>('.structured-output img')?.src).toBe(`data:image/png;base64,${png}`)
    expect(resolveAssetUrl).not.toHaveBeenCalled()
  })

  it('presents source controls and retained output as one adjacent object and edits its portable caption', async () => {
    const changed: string[] = []
    const source = `## Results

See @fig-makie-result for the generated response.

\`\`\`julia {#fig-makie .execute output="figure"}
scatter(1:10)
\`\`\`

<!-- dm-output:start cell="fig-makie" run="sha256:makie" -->
![Generated response](data:image/png;base64,${png}){#fig-makie-result}
: Original response.
<!-- dm-output:end -->
`
    await act(async () => root.render(
      <StructuredManuscriptEditor source={source} onChange={(next) => changed.push(next)} />,
    ))

    const code = container.querySelector<HTMLElement>('.structured-code-cell')!
    const output = container.querySelector<HTMLElement>('.structured-output')!
    expect(code.nextElementSibling?.classList.contains('structured-block-drag-handle')).toBe(true)
    expect(code.nextElementSibling?.nextElementSibling).toBe(output)
    expect(output.dataset.cellId).toBe('fig-makie')
    expect(output.querySelector('.structured-output-caption')?.textContent).toBe('Figure 1. Original response.')

    await act(async () => output.querySelector<HTMLButtonElement>('[aria-label="Edit Figure 1"]')?.click())
    const caption = output.querySelector<HTMLTextAreaElement>('[aria-label="Generated output caption"]')!
    const alt = output.querySelector<HTMLTextAreaElement>('[aria-label="Alt text (image description)"]')!
    const label = output.querySelector<HTMLInputElement>('[aria-label="Generated output label"]')!
    const numbering = output.querySelector<HTMLSelectElement>('[aria-label="Generated output numbering"]')!
    const provenance = output.querySelector<HTMLDetailsElement>('.semantic-object-provenance')!
    expect(provenance.open).toBe(false)
    expect(provenance.textContent).toContain('Source · Generated in Julia')
    caption.value = 'Revised **response**.'
    caption.dispatchEvent(new Event('input', { bubbles: true }))
    alt.value = 'Accessible generated response'
    alt.dispatchEvent(new Event('input', { bubbles: true }))
    label.value = 'fig-response'
    label.dispatchEvent(new Event('input', { bubbles: true }))
    numbering.value = 'unnumbered'
    numbering.dispatchEvent(new Event('change', { bubbles: true }))
    await act(async () => output.querySelector<HTMLButtonElement>('.structured-output-actions .primary-button')?.click())

    expect(changed.at(-1)).toContain(`![Accessible generated response](data:image/png;base64,${png}){#fig-response .unnumbered}`)
    expect(changed.at(-1)).toContain(': Revised **response**.')
    expect(changed.at(-1)).toContain('output="figure" reference="fig-response"')
    expect(changed.at(-1)).toContain('See @fig-response for the generated response.')
    expect(output.querySelector('.structured-output-caption')?.textContent).toBe('Revised response.')
    expect(output.querySelector('img')?.alt).toBe('Accessible generated response')
  })

  it('renders a retained Markdown table with its numbered caption above the rows', async () => {
    const source = `## Results

\`\`\`julia {#tbl-summary .execute output="table"}
[(group = "A", mean = 12)]
\`\`\`

<!-- dm-output:start cell="tbl-summary" run="sha256:table" -->
| group | mean |
| --- | ---: |
| A | 12 |
: Treatment summary. {#tbl-summary-result}
<!-- dm-output:end -->
`
    await act(async () => root.render(
      <StructuredManuscriptEditor source={source} onChange={vi.fn()} />,
    ))

    const output = container.querySelector<HTMLElement>('.structured-output-table')!
    expect(output.querySelector('table')?.textContent).toContain('A12')
    expect(output.querySelector('.structured-output-caption')?.textContent).toBe('Table 1. Treatment summary.')
    expect(output.querySelector('.structured-output-caption')?.nextElementSibling).toBe(output.querySelector('.structured-output-content'))
  })

  it('collapses a successful table computation into its hover-controlled retained output', async () => {
    const run = vi.fn()
    const runAbove = vi.fn()
    const source = `## Results

\`\`\`julia {#prepare-table .execute output="values"}
prepared = true
\`\`\`

\`\`\`julia {#tbl-summary .execute output="table"}
[(group = "A", mean = 12)]
\`\`\`

<!-- dm-output:start cell="tbl-summary" run="sha256:table" -->
| group | mean |
| --- | ---: |
| A | 12 |
: Treatment summary. {#tbl-summary-result}
<!-- dm-output:end -->
`
    const render = async (status: 'stale' | 'running' | 'current' | 'failed') => act(async () => root.render(
      <StructuredManuscriptEditor
        source={source}
        onChange={vi.fn()}
        codeCellActionsEnabled
        codeCellStatuses={{ 'tbl-summary': status }}
        codeCellRunAboveEnabled={{ 'tbl-summary': true }}
        onRunCodeCell={run}
        onRunCodeCellAbove={runAbove}
      />,
    ))

    await render('stale')
    const code = container.querySelector<HTMLElement>('.structured-code-cell[data-output-kind="table"]')!
    const output = container.querySelector<HTMLElement>('.structured-output-table')!
    expect(code.nextElementSibling?.classList.contains('structured-block-drag-handle')).toBe(true)
    expect(code.nextElementSibling?.nextElementSibling).toBe(output)
    const runAboveButton = code.querySelector<HTMLButtonElement>('.structured-code-run-above')!
    expect(runAboveButton.hidden).toBe(false)
    expect(runAboveButton.textContent).toBe('Run above')
    await act(async () => runAboveButton.click())
    expect(runAbove).toHaveBeenCalledWith('tbl-summary')

    await act(async () => code.querySelector<HTMLButtonElement>('.structured-code-toggle')!.click())
    expect(code.dataset.expanded).toBe('true')
    await act(async () => code.querySelector<HTMLButtonElement>('.structured-code-run')!.click())
    expect(run).toHaveBeenCalledWith('tbl-summary')

    await render('running')
    expect(code.dataset.expanded).toBe('true')
    await render('current')
    expect(code.dataset.expanded).toBe('false')
    expect(output.querySelector('table')?.textContent).toContain('A12')
  })

  it('keeps a failed table computation open for diagnosis', async () => {
    const run = vi.fn()
    const source = `## Results

\`\`\`julia {#tbl-failed .execute output="table"}
error("fixture")
\`\`\`
`
    const render = async (status: 'stale' | 'running' | 'failed') => act(async () => root.render(
      <StructuredManuscriptEditor
        source={source}
        onChange={vi.fn()}
        codeCellActionsEnabled
        codeCellStatuses={{ 'tbl-failed': status }}
        onRunCodeCell={run}
      />,
    ))

    await render('stale')
    const code = container.querySelector<HTMLElement>('.structured-code-cell[data-output-kind="table"]')!
    await act(async () => code.querySelector<HTMLButtonElement>('.structured-code-toggle')!.click())
    await act(async () => code.querySelector<HTMLButtonElement>('.structured-code-run')!.click())
    await render('running')
    await render('failed')

    expect(code.dataset.expanded).toBe('true')
    expect(code.dataset.status).toBe('failed')
  })
})
