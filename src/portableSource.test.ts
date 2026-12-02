import { describe, expect, it } from 'vitest'
import {
  insertPortableSource,
  parseLosslessPortableSource,
  portableReviewAnchors,
  replacePortableSemanticNode,
  serializeLosslessPortableSource,
  type PortableSemanticNodeKind,
} from './portableSource'

interface SemanticExample {
  kind: PortableSemanticNodeKind
  source: string
  id: string
  replacement: string
}

const semanticExamples: SemanticExample[] = [
  {
    kind: 'citation',
    source: 'Evidence [@created2026].\n',
    id: 'citation:1',
    replacement: '[@martin2023; @vezy2024]',
  },
  {
    kind: 'code-cell',
    source: '```python {#cell-stable .execute output="figure"}\nprint("before")\n```\n',
    id: 'code:cell-stable',
    replacement: '```python {#cell-stable .execute output="figure"}\nprint("after")\n```\n',
  },
  {
    kind: 'output',
    source: '<!-- dm-output:start cell="cell-stable" run="sha256:before" -->\nOld output.\n<!-- dm-output:end -->\n',
    id: 'output:cell-stable',
    replacement: '<!-- dm-output:start cell="cell-stable" run="sha256:after" -->\nNew output.\n<!-- dm-output:end -->\n',
  },
  {
    kind: 'review-anchor',
    source: '[]{#dm-marker-stable .dm-anchor data-anchor="dm-range-stable" data-edge="start"}\n',
    id: 'anchor:dm-marker-stable',
    replacement: '[]{#dm-marker-stable .dm-anchor data-anchor="dm-range-stable" data-edge="point"}',
  },
  {
    kind: 'raw-markdown',
    source: '::: {#raw-stable .future-extension}\nOpaque payload.\n:::\n',
    id: 'raw:raw-stable',
    replacement: '::: {#raw-stable .future-extension}\nEdited opaque payload.\n:::\n',
  },
]

describe('portable semantic source transactions', () => {
  it.each(semanticExamples)('creates, saves, and reopens a $kind node with a stable ID', (example) => {
    const empty = parseLosslessPortableSource('')
    const created = insertPortableSource(empty, 0, example.source)
    const node = created.semanticNodes.find((candidate) => candidate.kind === example.kind)
    const saved = serializeLosslessPortableSource(created)
    const reopened = parseLosslessPortableSource(saved)

    expect(node).toMatchObject({ id: example.id, kind: example.kind })
    expect(saved).toBe(example.source)
    expect(reopened.semanticNodes.find((candidate) => candidate.id === example.id)).toEqual(node)
  })

  it.each(semanticExamples)('edits a $kind node without changing unrelated source bytes', (example) => {
    const prefix = 'Unrelated prefix.\n'
    const suffix = 'Unrelated suffix.\n'
    const original = parseLosslessPortableSource(`${prefix}${example.source}${suffix}`)
    const originalNode = original.semanticNodes.find((candidate) => candidate.id === example.id)

    expect(originalNode).toBeDefined()
    const edited = replacePortableSemanticNode(original, example.id, example.replacement)
    const saved = serializeLosslessPortableSource(edited)
    const reopened = parseLosslessPortableSource(saved)

    expect(saved.slice(0, prefix.length)).toBe(prefix)
    expect(saved.slice(-suffix.length)).toBe(suffix)
    expect(reopened.semanticNodes.find((candidate) => candidate.id === example.id)).toMatchObject({
      id: example.id,
      kind: example.kind,
      raw: example.replacement,
    })
  })

  it('rejects edits that would erase a semantic node identity', () => {
    const document = parseLosslessPortableSource('Evidence [@vezy2024].\n')

    expect(() => replacePortableSemanticNode(document, 'citation:1', 'plain text')).toThrow(
      'Replacement for citation:1 must remain a citation node with the same identity.',
    )
    expect(serializeLosslessPortableSource(document)).toBe('Evidence [@vezy2024].\n')
  })

  it('keeps citation and anchor syntax literal inside code, raw, output, and review payloads', () => {
    const source = `Visible [@visible][]{#dm-visible .dm-anchor data-anchor="visible" data-edge="point"}.

\`\`\`python {#cell-literal .execute}
print("[@inside-code] []{#inside-code .dm-anchor}")
\`\`\`

::: {.future-extension}
[@inside-raw] []{#inside-raw .dm-anchor}
:::

<!-- dm-output:start cell="cell-literal" run="sha256:literal" -->
[@inside-output] []{#inside-output .dm-anchor}
<!-- dm-output:end -->

::::: {.draftmatter-reviews .hidden data-schema="1"}
:::: {#dm-change-literal .dm-change data-anchor="visible" data-author="dm-author" data-kind="replace" data-status="open"}
~~~{.dm-proposal}
[@inside-review] []{#inside-review .dm-anchor}
~~~
::::
:::::
`
    const document = parseLosslessPortableSource(source)

    expect(document.semanticNodes.filter((node) => node.kind === 'citation').map((node) => node.raw)).toEqual(['[@visible]'])
    expect(document.semanticNodes.filter((node) => node.kind === 'review-anchor').map((node) => node.id)).toEqual(['anchor:dm-visible'])
    expect(portableReviewAnchors(source)).toEqual(document.semanticNodes.filter(node => node.kind === 'review-anchor'))
  })

  it('resolves the same anchor offsets and anonymous IDs across display fences, executable cells and raw output', () => {
    const marker = '[]{.dm-anchor data-anchor="range" data-edge="point"}'
    const source = ['Paper ' + marker, '~~~text', marker, '~~~', '~~~{python #model}', marker, '~~~',
      '~~~{=html}', marker, '~~~', 'After ' + marker].join('\r\n')
    const anchors = portableReviewAnchors(source)
    expect(anchors.map(anchor => anchor.id)).toEqual(['anchor:1', 'anchor:2', 'anchor:3'])
    expect(anchors).toEqual(parseLosslessPortableSource(source).semanticNodes.filter(node => node.kind === 'review-anchor'))
  })

  it('uses AST-vetted Quarto cells in the lossless semantic source model', () => {
    const source = '```{julia #stable-julia}\nprintln(1)\n```\n\n```python\nprint("display only")\n```\n'
    const document = parseLosslessPortableSource(source)

    expect(document.semanticNodes.filter((node) => node.kind === 'code-cell')).toEqual([
      expect.objectContaining({
        id: 'code:stable-julia',
        attributes: expect.objectContaining({ language: 'julia', label: 'stable-julia' }),
      }),
    ])
    expect(serializeLosslessPortableSource(document)).toBe(source)
  })
})
