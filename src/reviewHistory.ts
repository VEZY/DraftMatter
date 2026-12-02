import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import { Step, StepResult } from 'prosemirror-transform'
import { closeHistory } from 'prosemirror-history'

export interface WordingSelection { id: string; anchor: number; head: number }
export type ReviewSelection = WordingSelection | { anchorId: string; edge: 'start' | 'end' } | { acceptedPosition: number }

// Review records live in the portable Markdown metadata, outside the editable
// ProseMirror document. Keep their inverse alongside the ordinary prose steps.
export class ReviewSourceStep extends Step {
  constructor(readonly before: string, readonly after: string, readonly wording?: ReviewSelection, readonly previousWording?: ReviewSelection) { super() }
  apply(doc: ProseMirrorNode) { return StepResult.ok(doc) }
  invert() { return new ReviewSourceStep(this.after, this.before, this.previousWording, this.wording) }
  map() { return this }
  toJSON() { return { stepType: 'draftmatterReviewSource', before: this.before, after: this.after } }
}

export function reviewSourceTransaction(state: EditorState, next: ProseMirrorNode, before: string, after: string,
  wording?: ReviewSelection, previousWording?: ReviewSelection) {
  return closeHistory(replaceReviewDocument(state, next)).step(new ReviewSourceStep(before, after, wording, previousWording))
}

export function replaceReviewDocument(state: EditorState, next: ProseMirrorNode) {
  const tr = state.tr
  const start = state.doc.content.findDiffStart(next.content)
  const end = state.doc.content.findDiffEnd(next.content)
  if (start != null && end) {
    const overlap = start - Math.min(end.a, end.b)
    const fromEnd = end.a + Math.max(0, overlap)
    const toEnd = end.b + Math.max(0, overlap)
    tr.replace(start, fromEnd, next.slice(start, toEnd))
  }
  return tr
}
