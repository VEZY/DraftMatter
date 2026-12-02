import { expect, test } from 'vitest'
import { EditorState, TextSelection } from 'prosemirror-state'
import { captureCrossBoundaryEdit, selectedWholeInsertion } from './crossBoundaryReview'
import { manuscriptSchema } from './manuscriptSchema'
import { parseReviewMarkup } from './reviewMarkup'
import { createReviewChange } from './reviewOperations'
import { projectPortableReviewSource } from './reviewProjector'
import { parseStructuredManuscript } from './structuredManuscript'

test('withdrawing whole wording respects unselected spaces, partial text and the following paragraph', () => {
  const { paragraph, review_wording, doc } = manuscriptSchema.nodes
  const text = (value: string) => manuscriptSchema.text(value)
  const added = review_wording.create({ changeId: 'lines', anchorId: 'point', prefix: '\n\n', insertion: true },
    [text('word '), manuscriptSchema.nodes.hard_break.create(), text('last ')])
  const previous = paragraph.create(null, [text('Earlier.'), added])
  const state = EditorState.create({ doc: doc.create(null, [previous, paragraph.create(null, text('We asked.'))]) })
  const start = 1 + 'Earlier.'.length + 1
  const end = start + added.content.size
  const next = previous.nodeSize + 1
  const match = (from: number, to: number) => selectedWholeInsertion(state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to))))?.id
  expect(match(start, end)).toBe('lines')
  expect(match(next, start)).toBe('lines')
  expect(match(start, end - 1)).toBeUndefined()
  expect(match(start + 1, end)).toBeUndefined()
  expect(match(start, next + 1)).toBeUndefined()
})

test.each(['**', '__'])('a replacement spanning %sstrong prose and proposed wording inherits the existing bold mark once', delimiter => {
  const author = { id: 'alice', name: 'Alice' }, second = { id: 'bea', name: 'Bea' }
  const base = `${delimiter}before${delimiter} end.\n`
  const at = base.indexOf(' end.')
  const parent = createReviewChange(base, { author, start: at, end: at, kind: 'insert', proposal: 'more' })
  const source = parent.document.source
  let state = EditorState.create({ doc: parseStructuredManuscript(source).document })
  let position = 0
  state.doc.descendants((node, pos) => {
    if (node.type === manuscriptSchema.nodes.review_anchor) position = pos + node.nodeSize
  })
  const wording = manuscriptSchema.nodes.review_wording.create({
    changeId: parent.change.id, anchorId: parent.change.anchorId, insertion: true,
  }, manuscriptSchema.text('more'))
  state = state.apply(state.tr.insert(position, wording))
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3, position + 3)))
  const result = captureCrossBoundaryEdit(state, source, second, 'X', [], '\n', () => ({ start: 0, end: source.indexOf('end.') + 4 }))!
  const changes = parseReviewMarkup(result.source).changes.filter(change => change.authorId === second.id)
  expect(changes.find(change => !change.nestedTarget)?.proposal).toBe('X')
  expect(changes.find(change => change.nestedTarget)?.nestedTarget?.quote).toBe('mo')
  expect(projectPortableReviewSource(result.source, { view:'final' }).source?.trim()).toBe(`${delimiter}beX${delimiter}re end.`)
})

test('a selection across 32 ordinary paragraphs and another author’s suggestion requires two review decisions', () => {
  const author = { id: 'alice', name: 'Alice' }, second = { id: 'bea', name: 'Bea' }
  const paragraphs = Array.from({ length: 32 }, (_, index) => `Field observations in plot ${index + 1}.`)
  const parent = createReviewChange(paragraphs.join('\n\n') + '\n', { author, start: 5, end: 5, kind: 'insert', proposal: ' notes' })
  const source = parent.document.source
  let state = EditorState.create({ doc: parseStructuredManuscript(source).document })
  let position = 0
  state.doc.descendants((node, pos) => {
    if (node.type === manuscriptSchema.nodes.review_anchor) position = pos + node.nodeSize
  })
  const wording = manuscriptSchema.nodes.review_wording.create({
    changeId: parent.change.id, anchorId: parent.change.anchorId, insertion: true,
  }, manuscriptSchema.text(' notes'))
  state = state.apply(state.tr.insert(position, wording))
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, position + 2, state.doc.content.size - 1)))
  let offset = 0
  const ranges = source.split('\n\n').slice(0, 32).map(raw => {
    const start = offset
    offset += raw.length + 2
    return { start, end: start + raw.trimEnd().length }
  })
  const result = captureCrossBoundaryEdit(state, source, second, 'results.', [], '\n', index => ranges[index])!
  expect(parseReviewMarkup(result.source).changes.filter(change => change.authorId === second.id)).toHaveLength(2)
  expect(projectPortableReviewSource(result.source, { view: 'final' }).source?.trim()).toBe('Field results.')
})
