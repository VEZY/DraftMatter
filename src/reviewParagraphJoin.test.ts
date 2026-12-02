import { describe, expect, it } from 'vitest'
import { manuscriptSchema as schema } from './manuscriptSchema'
import { adjacentTextUnit, joinedParagraphCaret, paragraphEdgeCaret, paragraphJoinBlocks, paragraphJoinText } from './reviewParagraphJoin'

describe('tracked paragraph separators', () => {
  const marker = (edge: string) => schema.nodes.review_anchor.create({ id: edge, anchorId: 'boundary', edge })
  const words = schema.nodes.review_wording.create({ changeId: 'insertion', anchorId: 'point', prefix: '\n\n' }, [
    schema.text('First'), schema.nodes.hard_break.create(), schema.text('Second'),
    schema.nodes.hard_break.create(), schema.text('Third'),
  ])
  const left = schema.nodes.paragraph.create({ id: 'left' }, [schema.text('Before.'), words, marker('start')])
  const right = schema.nodes.paragraph.create({ id: 'right' }, [marker('end'), schema.text('We asked.')])
  const doc = schema.nodes.doc.create(null, [left, right])

  it('only treats open deletions and legacy space replacements as pending joins', () => {
    expect(paragraphJoinText({ status: 'open', changeKind: 'delete' })).toBe('')
    expect(paragraphJoinText({ status: 'open', changeKind: 'structural', proposal: ' ' })).toBe(' ')
    expect(paragraphJoinText({ status: 'rejected', changeKind: 'delete' })).toBeUndefined()
    expect(paragraphJoinText({ status: 'open', changeKind: 'structural', proposal: '## Heading' })).toBeUndefined()
  })

  it('locates both paragraph nodes without merging their accepted document coordinates', () => {
    expect(paragraphJoinBlocks(doc, left.nodeSize - 1, left.nodeSize + 1)).toEqual({
      left: 0, boundary: left.nodeSize, rightEnd: doc.content.size,
    })
    expect(paragraphJoinBlocks(doc, 2, left.nodeSize + 1)).toBeUndefined()
    expect(paragraphJoinBlocks(doc, left.nodeSize - 1, left.nodeSize + 3)).toBeUndefined()
    const withMiddle = schema.nodes.doc.create(null, [left, schema.nodes.paragraph.create(), right])
    expect(paragraphJoinBlocks(withMiddle, left.nodeSize - 1, left.nodeSize + 3)).toBeUndefined()
  })

  it('continues editing the previous proposed character or the next original character', () => {
    const last = doc.resolve(paragraphEdgeCaret(left, 1, true))
    expect(last.parent).toBe(words)
    expect(last.nodeBefore?.text).toBe('Third')
    const first = doc.resolve(paragraphEdgeCaret(right, left.nodeSize + 1, false))
    expect(first.parent).toBe(right)
    expect(first.nodeAfter?.text).toBe('We asked.')
  })

  it('identifies the same join from the left wording, the markers or the right text', () => {
    const leftCaret = paragraphEdgeCaret(left, 1, true)
    const rightCaret = paragraphEdgeCaret(right, left.nodeSize + 1, false)
    for (const pos of [leftCaret, left.nodeSize - 1, left.nodeSize + 1, rightCaret]) {
      expect(joinedParagraphCaret(doc.resolve(pos), id => id === 'boundary')).toEqual({ anchorId: 'boundary', leftCaret, rightCaret })
    }
    expect(joinedParagraphCaret(doc.resolve(leftCaret - 1), () => true)).toBeUndefined()
    expect(joinedParagraphCaret(doc.resolve(rightCaret + 1), () => true)).toBeUndefined()
    expect(joinedParagraphCaret(doc.resolve(rightCaret), () => false)).toBeUndefined()
  })

  it('moves and deletes an entire accented or emoji character', () => {
    const accented = 'e\u0301', emoji = '👩‍🔬'
    const block = schema.nodes.paragraph.create(null, schema.text(accented + emoji))
    const unicode = schema.nodes.doc.create(null, block).resolve(1 + accented.length)
    expect(adjacentTextUnit(unicode, false)).toBe(accented.length)
    expect(adjacentTextUnit(unicode, true)).toBe(emoji.length)
  })
})
