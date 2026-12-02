import { afterEach, beforeEach, expect, it } from 'vitest'
import { amendReviewProposal, parseReviewMarkup } from '../reviewMarkup'
import { createReviewChange, createReviewThreadOnProposal } from '../reviewOperations'
import { captureNestedReviewSuggestion } from '../reviewSuggestionCapture'
import { CollaborativeDocument, syncCollaborativeDocuments } from './collaboration'
import { projectCollaborationPortableSource } from './collaborationCheckpoint'
import { CollaborativeReviewBinding } from './collaborativeReview'
import { captureSuggestionEdits, SuggestionDependencyError } from './suggestionHistory'

const alice = { id: 'alice', name: 'Alice' }, bob = { id: 'bob', name: 'Bob' }
const manuscript = 'First row. Second row.\n'
let left: CollaborativeDocument, right: CollaborativeDocument
beforeEach(() => {
  left = CollaborativeDocument.fromPortableSource(manuscript)
  right = new CollaborativeDocument()
  syncCollaborativeDocuments(left, right)
})
afterEach(() => { left.destroy(); right.destroy() })

function create(document: CollaborativeDocument, author: typeof alice, selected: string, proposal: string) {
  const source = projectCollaborationPortableSource(document), start = source.indexOf(selected)
  const result = createReviewChange(source, { start, end: start + selected.length, kind: 'replace', author, proposal })
  return captureSuggestionEdits(document.doc, author.id, () => document.reconcilePortableSource(result.document.source)).edits
}

it('records only the local publication and replays its own wording against the latest room', () => {
  const [first] = create(left, alice, 'First', 'Earlier')
  const capture = captureSuggestionEdits(right.doc, bob.id, () => syncCollaborativeDocuments(left, right))
  expect(capture.edits).toEqual([])
  const [second] = create(right, bob, 'Second', 'Later')
  const original = parseReviewMarkup(projectCollaborationPortableSource(right))
  const revised = amendReviewProposal(original, second.id, bob.id, 'Latest')
  const { edits } = captureSuggestionEdits(right.doc, bob.id, () => right.reconcilePortableSource(revised))
  expect(edits).toEqual([{ id: second.id, before: 'Later', after: 'Latest', created: false }])
  syncCollaborativeDocuments(left, right)
  left.edit(0, 0, 'Unrelated peer text. ')
  syncCollaborativeDocuments(left, right)
  const binding = new CollaborativeReviewBinding(right)
  expect(() => binding.repeatOrUndoSuggestionEdits(edits, alice, false)).toThrow()
  const undo = binding.repeatOrUndoSuggestionEdits(edits, bob, false)
  expect(parseReviewMarkup(undo.source).changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: first.id, proposal: 'Earlier' }), expect.objectContaining({ id: second.id, proposal: 'Later' }),
  ]))
  const redo = binding.repeatOrUndoSuggestionEdits(undo.edits, bob, true)
  expect(parseReviewMarkup(redo.source).changes.find(change => change.id === second.id)?.proposal).toBe('Latest')
  expect(right.source).toBe('Unrelated peer text. ' + manuscript)
  syncCollaborativeDocuments(left, right)
  expect(projectCollaborationPortableSource(left)).toBe(redo.source)
})

it('keeps the original and the remote reply independent and refuses to revive a child whose parent disappeared', () => {
  const parent = create(left, alice, 'First', 'One local observation')
  syncCollaborativeDocuments(left, right)
  const reviewed = parseReviewMarkup(projectCollaborationPortableSource(right))
  const nested = captureNestedReviewSuggestion(reviewed, reviewed.changes[0], 'One field observation', bob)!
  const child = captureSuggestionEdits(right.doc, bob.id, () => right.reconcilePortableSource(nested.document.source)).edits
  syncCollaborativeDocuments(left, right)
  const a = new CollaborativeReviewBinding(left), b = new CollaborativeReviewBinding(right)
  expect(() => a.repeatOrUndoSuggestionEdits(parent, alice, false)).toThrow('Another suggestion or comment')
  const withdrawn = b.repeatOrUndoSuggestionEdits(child, bob, false)
  expect(parseReviewMarkup(withdrawn.source).changes.map(record => record.id)).toEqual([parent[0].id])
  syncCollaborativeDocuments(left, right)
  const unmade = a.repeatOrUndoSuggestionEdits(parent, alice, false)
  syncCollaborativeDocuments(left, right)
  expect(() => b.repeatOrUndoSuggestionEdits(withdrawn.edits, bob, true)).toThrow(SuggestionDependencyError)
  expect(projectCollaborationPortableSource(right)).toBe(unmade.source)
  const restored = a.repeatOrUndoSuggestionEdits(unmade.edits, alice, true)
  syncCollaborativeDocuments(left, right)
  expect(parseReviewMarkup(restored.source).changes[0].proposal).toBe('One local observation')
  const replay = b.repeatOrUndoSuggestionEdits(withdrawn.edits, bob, true)
  expect(parseReviewMarkup(replay.source).changes.find(item => item.id === child[0].id)?.nestedTarget?.parentId).toBe(parent[0].id)
})

it('retains a peer comment on a suggestion and refuses a partial multi-record undo', () => {
  const first = create(left, alice, 'First', 'Much earlier')
  const second = create(left, alice, 'Second', 'Much later')
  syncCollaborativeDocuments(left, right)
  const thread = createReviewThreadOnProposal(projectCollaborationPortableSource(right),
    { changeId: second[0].id, from: 5, to: 10, quote: 'later' }, bob, 'Check this.')
  right.reconcilePortableSource(thread.document.source)
  syncCollaborativeDocuments(left, right)
  const before = projectCollaborationPortableSource(left)
  expect(() => new CollaborativeReviewBinding(left).repeatOrUndoSuggestionEdits([...first, ...second], alice, false)).toThrow('Another suggestion or comment')
  expect(projectCollaborationPortableSource(left)).toBe(before)
  expect(left.snapshot().decisions).toEqual([])
})

it('preserves a changed target when redoing a withdrawn replacement', () => {
  const edits = create(left, alice, 'First', 'Earlier')
  const history = new CollaborativeReviewBinding(left)
  const undo = history.repeatOrUndoSuggestionEdits(edits, alice, false)
  syncCollaborativeDocuments(left, right)
  right.edit(1, 3, 'OO')
  syncCollaborativeDocuments(left, right)
  expect(() => history.repeatOrUndoSuggestionEdits(undo.edits, alice, true)).toThrow('passage selected')
  expect(left.source).toBe('FOOst row. Second row.\n')
  expect(parseReviewMarkup(projectCollaborationPortableSource(left)).changes).toEqual([])
})
