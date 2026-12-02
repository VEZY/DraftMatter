import type * as Y from 'yjs'
import { nestedReviewRange } from '../reviewMarkup'
import { acceptedProposalCommentRange } from '../proposalCommentAnchor'
import { COLLABORATIVE_PROPOSALS_ROOT, type CollaborativeDecision, type CollaborativeDocument, type CollaborativeProposal } from './collaboration'
import { activeDecisions, prepareReviewDecision, proposalDecisionState } from './reviewDecisions'

export interface SharedSuggestionEdit {
  id: string
  created: boolean
  before?: string
  after?: string
  decisionId?: string
  selectedText?: string
}

export class SuggestionDependencyError extends Error {
  constructor(message = 'Another suggestion or comment uses this wording. Review it before changing the wording.') { super(message) }
}
/** Observe just this editor's publication. Incoming sync and unrelated room
 * metadata must never become entries in an author's keyboard history. */
export function captureSuggestionEdits<T>(document: Y.Doc, authorId: string, publish: () => T) {
  const proposals = document.getMap<CollaborativeProposal>(COLLABORATIVE_PROPOSALS_ROOT)
  const edits: SharedSuggestionEdit[] = []
  const changed = (event: Y.YMapEvent<CollaborativeProposal>) => {
    if (!event.transaction.local) return
    for (const [id, delta] of event.changes.keys) {
      const current = proposals.get(id)
      const previous = delta.oldValue as CollaborativeProposal | undefined
      if (current?.authorId !== authorId || current.status !== 'open') continue
      if (delta.action === 'add' || (previous?.authorId === authorId && previous.status === 'open' && previous.proposal !== current.proposal)) {
        edits.push({ id, created: delta.action === 'add', before: previous?.proposal, after: current.proposal })
      }
    }
  }
  proposals.observe(changed)
  try { return { result: publish(), edits } }
  finally { proposals.unobserve(changed) }
}

/** Validate every record before updating any of them. One gesture may cover
 * proposed wording and ordinary text, producing several changes at once. */
export function prepareSuggestionHistory(document: CollaborativeDocument, edits: SharedSuggestionEdit[], authorId: string, redo: boolean) {
  const snapshot = document.snapshot()
  const revision = document.revisionToken()
  const manuscript = document.reviewText()
  const proposals: CollaborativeProposal[] = [], decisions: CollaborativeDecision[] = []
  const next = edits.map(edit => {
    const proposal = snapshot.proposals.find(item => item.id === edit.id)
    const expected = edit.created || !redo ? edit.after : edit.before
    if (!proposal || proposal.authorId !== authorId || proposal.proposal !== expected
      || proposalDecisionState(snapshot, edit.id) !== (edit.created && redo ? 'rejected' : 'open')) {
      throw new Error('This suggestion changed in another session. Its current wording was preserved.')
    }
    const wording = redo ? edit.after : edit.before
    const pendingChild = snapshot.proposals.some(child => child.nestedTarget?.parentId === edit.id
      && !['accepted', 'rejected'].includes(proposalDecisionState(snapshot, child.id))
      && (wording === undefined || !nestedReviewRange(wording, child.nestedTarget)))
    const attachedComment = snapshot.threads.some(thread => thread.proposalTarget?.changeId === edit.id && thread.status !== 'deleted'
      && (wording === undefined || !acceptedProposalCommentRange(wording, thread.proposalTarget)))
    if (pendingChild || attachedComment) throw new SuggestionDependencyError()
    if (!edit.created) {
      proposals.push({ ...proposal, proposal: wording })
      return edit
    }
    const range = document.resolveAnchor(proposal.anchorId, manuscript)
    if (!range) throw new Error('The original passage for this suggestion is no longer available.')
    let selectedText = manuscript.source.slice(range.start, range.end)
    if (proposal.nestedTarget) {
      const target = proposal.nestedTarget
      const parent = snapshot.proposals.find(item => item.id === target.parentId)
      const status = parent && proposalDecisionState(snapshot, parent.id)
      if (parent && status !== 'open' && status !== 'accepted') {
        throw new SuggestionDependencyError('The parent suggestion must be restored before this edit can be reopened.')
      }
      if (parent?.proposal !== undefined && status === 'open' && nestedReviewRange(parent.proposal, target)) {
        selectedText = target.quote
      } else if (status !== 'accepted' || selectedText !== target.quote) {
        throw new Error('The parent suggestion or the words selected inside it have changed.')
      }
    }
    if (redo && selectedText !== edit.selectedText) throw new Error('The passage selected by this suggestion has changed.')
    const active = activeDecisions(snapshot, edit.id)
    if (redo || active.length) {
      if (active.length !== 1 || (redo && active[0].id !== edit.decisionId)
        || active[0].authorId !== authorId || active[0].action !== (redo ? 'rejected' : 'reopened')) {
        throw new Error('This suggestion was reviewed in another session. Its current decision was preserved.')
      }
    }
    const decisionId = 'dm-decision-' + globalThis.crypto.randomUUID()
    const timestamp = new Date().toISOString()
    // Undoing a creation withdraws its proposal without deleting the shared
    // anchor or audit trail. Redo reopens exactly that local withdrawal.
    decisions.push(redo ? { id: decisionId, changeId: edit.id, authorId, action: 'reopened', timestamp,
      resolves: [edit.decisionId!], baseRevision: revision }
      : prepareReviewDecision(document, { changeId: edit.id, decisionId, authorId, action: 'rejected', timestamp, baseRevision: revision }))
    proposals.push({ ...proposal, status: redo ? 'open' : 'rejected' })
    return { ...edit, decisionId, selectedText }
  })
  return { edits: next, proposals, decisions }
}
