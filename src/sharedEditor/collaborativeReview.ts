import { buildReviewConflictGraph } from '../reviewConflicts'
import { parseReviewMarkup, type ReviewMarkupDocument, type ReviewThreadMessage } from '../reviewMarkup'
import { reviewAnchorContext } from '../reviewReanchor'
import { decideReviewChange, decideReviewChanges, ensureReviewAuthor, materializeResolvedSuggestions } from '../reviewOperations'
import type { LocalAuthorIdentity } from '../userSettings'
import { CollaborativeDocument, type CollaborativeProposal } from './collaboration'
import { createCollaborationCheckpoint, projectCollaborationPortableSource } from './collaborationCheckpoint'
import { prepareSuggestionHistory, SuggestionDependencyError, type SharedSuggestionEdit } from './suggestionHistory'
import {
  activeDecisions,
  beginReviewDecision,
  prepareReviewDecision,
  prepareReviewDecisionConflictResolution,
  reviewDecisionConflicts,
  type ReviewDecisionConflict,
  type TransactionalReviewAction,
} from './reviewDecisions'

export const COLLABORATIVE_REVIEW_ORIGIN = Symbol('draftmatter-collaborative-review')

export interface CollaborativeReviewDecisionRequest {
  changeIds: string[]
  action: 'accepted' | 'rejected'
  author: LocalAuthorIdentity
  timestamp?: string
  expectedWording?: string
  expectedTarget?: string
}

export interface CollaborativeReviewDecisionResult {
  source: string
  decidedChangeIds: string[]
  decisionIds: Record<string, string>
  rebasedChangeIds: string[]
}

export interface ReviewDecisionUndo {
  decisionId: string
  changeId: string
  action: 'accepted' | 'rejected'
  previousStatus: string
  wording?: string
  visibleWording: string
  dependentReviewIds?: string[]
  rebasedChangeIds: string[]
}

function targetWording(document: ReviewMarkupDocument, anchorId: string) {
  const range = document.ranges.find((item) => item.complete && item.anchorId === anchorId)
  if (!range) throw new Error('The suggestion no longer has a valid manuscript location.')
  return reviewAnchorContext(document, range.start, range.end).quote
}

export function decidePortableSuggestion(
  document: ReviewMarkupDocument,
  changeId: string,
  action: 'accepted' | 'rejected',
  author: LocalAuthorIdentity,
  collaborativeReview?: CollaborativeReviewBinding | null,
) {
  let source: string
  let rebasedChangeIds: string[]
  let undo: ReviewDecisionUndo | undefined
  if (collaborativeReview) {
    const original = document.changes.find((change) => change.id === changeId)
    if (!original) throw new Error('This suggestion has changed. Review its latest wording before deciding.')
    const result = collaborativeReview.decide({ changeIds: [changeId], action, author,
      expectedWording: original.proposal, expectedTarget: targetWording(document, original.anchorId) })
    source = result.source
    rebasedChangeIds = result.rebasedChangeIds
    undo = { changeId, decisionId: result.decisionIds[changeId], action, rebasedChangeIds,
      previousStatus: original.status, wording: original.proposal, visibleWording: collaborativeReview.visibleWording(changeId),
      ...(action === 'accepted' ? { dependentReviewIds: collaborativeReview.dependentReviews(changeId, true) } : {}) }
  } else {
    const withAuthor = ensureReviewAuthor(document, author).document
    const result = decideReviewChange(withAuthor, { changeId, action, authorId: author.id })
    source = materializeResolvedSuggestions(result.document)
    rebasedChangeIds = result.rebasedChangeIds
  }
  const count = rebasedChangeIds.length
  const nested = document.changes.some((candidate) => candidate.nestedTarget && rebasedChangeIds.includes(candidate.id))
  const affected = nested ? 'related suggestion' : 'overlapping alternative'
  const overlap = count === 1 ? `1 ${affected} needs rebase` : `${count} ${affected}s need rebase`
  return { source, undo, message: `Suggestion ${action}${count ? ` · ${overlap}` : ''}` }
}

export interface CollaborativeReviewConflictResolutionRequest {
  changeId: string
  action: TransactionalReviewAction
  author: LocalAuthorIdentity
  resolves: string[]
  timestamp?: string
}

export interface CollaborativeReviewConflictResolutionResult {
  source: string
  changeId: string
  status: 'accepted' | 'rejected' | 'needs-rebase'
  rebasedChangeIds: string[]
}

export class CollaborativeReviewBindingError extends Error {
  constructor(readonly code: 'author-conflict' | 'author-invalid' | 'batch-empty' | 'batch-duplicate' | 'accepted-overlap', message: string) {
    super(message)
    this.name = 'CollaborativeReviewBindingError'
  }
}

function generatedDecisionId() {
  return `dm-decision-${globalThis.crypto.randomUUID()}`
}

function normalizedAuthor(author: LocalAuthorIdentity) {
  return { id: author.id, name: author.name.trim() }
}

function resolutionStatus(action: TransactionalReviewAction) {
  return action === 'rebased' ? 'needs-rebase' as const : action
}

function changedProposals(
  proposals: CollaborativeProposal[],
  statuses: Map<string, string>,
) {
  return proposals.flatMap((proposal) => {
    const status = statuses.get(proposal.id)
    return status && status !== proposal.status ? [{ ...proposal, status }] : []
  })
}

export class CollaborativeReviewBinding {
  constructor(
    private readonly document: CollaborativeDocument,
    private readonly onLocalSource?: (source: string, operation: 'decision' | 'message') => void,
    private readonly flushPendingUpdates?: () => void,
  ) {}

  reviseMessage(threadId: string, position: number, authorId: string, previous: ReviewThreadMessage, content: string | null) {
    return this.transactReview('message', () => this.document.reviseThreadMessage(threadId, position, authorId, previous, content))
  }

  visibleWording(changeId: string) {
    const view = this.document.reviewText()
    if (view.represented.has(changeId)) return view.visibleWording(changeId)
    // A rejection never inserts a review run. Its target still follows the
    // shared manuscript, so undo must check the words currently inside it.
    const proposal = this.document.snapshot().proposals.find((item) => item.id === changeId)
    const range = proposal && this.document.resolveAnchor(proposal.anchorId, view)
    return range ? view.source.slice(range.start, range.end) : ''
  }

  // Undo hides the accepted runs; redo hides the original runs. A new review
  // anchored to those words must stay attached when another reviewer acts.
  dependentReviews(changeId: string, accepted: boolean) {
    const view = this.document.reviewText()
    const snapshot = this.document.snapshot()
    const proposal = snapshot.proposals.find((item) => item.id === changeId)
    if (!proposal) return []
    const target = accepted ? view.acceptedProposalRange(changeId) : this.document.resolveAnchor(proposal.anchorId, view)
    if (!target || target.start === target.end) return []
    const candidates = [
      ...snapshot.proposals.filter((item) => item.id !== changeId && item.status !== 'rejected' && item.nestedTarget?.parentId !== changeId),
      ...snapshot.threads.filter((item) => item.status !== 'deleted' && item.proposalTarget?.changeId !== changeId),
    ]
    return candidates.filter((item) => {
      const range = this.document.resolveAnchor(item.anchorId, view)
      return range && range.end > target.start && range.start < target.end
    }).map((item) => item.id)
  }

  overlappingAcceptance(changeId: string, authorId: string): ReviewDecisionUndo | undefined {
    const view = this.document.reviewText()
    if (!view.overlappingAcceptances.has(changeId)) return
    const snapshot = this.document.snapshot()
    const active = activeDecisions(snapshot, changeId)
    if (active.length !== 1 || active[0].authorId !== authorId || active[0].action !== 'accepted') return
    return { changeId, action: 'accepted', decisionId: active[0].id, previousStatus: 'needs-rebase',
      wording: snapshot.proposals.find((item) => item.id === changeId)?.proposal, visibleWording: view.visibleWording(changeId), rebasedChangeIds: [] }
  }

  conflicts(): ReviewDecisionConflict[] {
    return reviewDecisionConflicts(this.document.snapshot())
  }

  private transactReview(operation: 'decision' | 'message', apply: () => void) {
    // The server validates amendments only while their proposal is still open.
    // Send its last wording and the subsequent immutable decision in wire order.
    this.flushPendingUpdates?.()
    const source = this.document.doc.transact(() => {
      apply()
      const next = projectCollaborationPortableSource(this.document)
      this.onLocalSource?.(next, operation)
      return next
    }, COLLABORATIVE_REVIEW_ORIGIN)
    this.flushPendingUpdates?.()
    return source
  }

  repeatOrUndoSuggestionEdits(edits: SharedSuggestionEdit[], author: LocalAuthorIdentity, redo: boolean) {
    const plan = prepareSuggestionHistory(this.document, edits, author.id, redo)
    const source = this.transactReview('decision', () => {
      for (const decision of plan.decisions) this.document.putDecision(decision)
      for (const proposal of plan.proposals) this.document.putProposal(proposal)
    })
    return { source, edits: plan.edits }
  }

  private ensureAuthor(author: LocalAuthorIdentity) {
    const next = normalizedAuthor(author)
    if (!next.name || new TextEncoder().encode(next.name).byteLength > 240 || /[\u0000-\u001f\u007f]/.test(next.name)) {
      throw new CollaborativeReviewBindingError('author-invalid', 'A review author name must contain between 1 and 240 UTF-8 bytes without control characters.')
    }
    const existing = this.document.snapshot().authors.find((candidate) => candidate.id === next.id)
    if (existing && existing.name !== next.name) {
      throw new CollaborativeReviewBindingError('author-conflict', `Review author ${next.id} is already named ${existing.name}.`)
    }
    if (!existing) {
      this.document.doc.transact(() => this.document.putAuthor(next), COLLABORATIVE_REVIEW_ORIGIN)
    }
  }

  decide(request: CollaborativeReviewDecisionRequest): CollaborativeReviewDecisionResult {
    const changeIds = [...new Set(request.changeIds)]
    if (changeIds.length === 0) throw new CollaborativeReviewBindingError('batch-empty', 'Select at least one suggestion before applying a batch decision.')
    if (changeIds.length !== request.changeIds.length) throw new CollaborativeReviewBindingError('batch-duplicate', 'A suggestion can only appear once in a batch decision.')
    this.ensureAuthor(request.author)

    const timestamp = request.timestamp ?? new Date().toISOString()
    const baseRevision = this.document.revisionToken()
    const decisionIds = Object.fromEntries(changeIds.map((changeId) => [changeId, generatedDecisionId()]))
    const currentSource = projectCollaborationPortableSource(this.document)
    const current = parseReviewMarkup(currentSource)
    if (request.expectedWording !== undefined || request.expectedTarget !== undefined) {
      const currentChange = current.changes.find((change) => change.id === changeIds[0])
      if (changeIds.length !== 1 || !currentChange || currentChange.proposal !== request.expectedWording
        || (request.expectedTarget !== undefined && targetWording(current, currentChange.anchorId) !== request.expectedTarget)) {
        throw new Error('This suggestion has changed. Review its latest wording before deciding.')
      }
    }
    const result = decideReviewChanges(current, {
      changeIds,
      action: request.action,
      authorId: request.author.id,
      timestamp,
      decisionIds,
    })
    const prepared = result.decisions.map((decision) => prepareReviewDecision(this.document, {
      changeId: decision.changeId,
      decisionId: decision.id,
      authorId: decision.authorId,
      action: request.action,
      timestamp: decision.timestamp,
      baseRevision,
    }))
    const statuses = new Map(result.document.changes.map((change) => [change.id, change.status]))
    const proposals = changedProposals(this.document.snapshot().proposals, statuses)

    const source = this.transactReview('decision', () => {
      for (const decision of prepared) {
        if (decision.action === 'accepted') {
          const start = this.document.materializeAcceptance(decision.changeId, decision.id)
          this.document.putDecision({ ...decision, materialized: true })
          if (start !== undefined) this.document.placeNestedReviewAnchors(decision.changeId, start)
        } else this.document.putDecision(decision)
      }
      proposals.forEach((proposal) => this.document.putProposal(proposal))
    })

    return {
      source,
      decisionIds,
      decidedChangeIds: result.decidedChangeIds,
      rebasedChangeIds: result.rebasedChangeIds,
    }
  }

  // Changing an earlier decision is itself attributed. Deleting an audit entry
  // would also discard another peer's evidence when disconnected edits converge.
  repeatOrUndoDecision(entry: ReviewDecisionUndo, author: LocalAuthorIdentity, redo: boolean) {
    const snapshot = this.document.snapshot()
    if (!redo && entry.action === 'accepted' && snapshot.proposals.some((proposal) =>
      proposal.nestedTarget?.parentId === entry.changeId && proposal.status === 'accepted')) {
      throw new SuggestionDependencyError('Undo the edits accepted inside this suggestion first.')
    }
    const active = activeDecisions(snapshot, entry.changeId)
    const proposal = snapshot.proposals.find((item) => item.id === entry.changeId)
    if (active.length !== 1 || active[0].id !== entry.decisionId || active[0].authorId !== author.id
      || active[0].action !== (redo ? 'reopened' : entry.action)
      || this.visibleWording(entry.changeId) !== entry.visibleWording
      || (redo && (proposal?.proposal !== entry.wording
        || proposal?.status !== (entry.action === 'accepted' ? 'open' : entry.previousStatus)))) {
      throw new Error('This decision changed in another session. Review its current wording.')
    }
    if (entry.dependentReviewIds) {
      const previous = new Set(entry.dependentReviewIds)
      if (this.dependentReviews(entry.changeId, !redo).some((id) => !previous.has(id))) {
        throw new SuggestionDependencyError('This decision would detach a new review suggestion or comment from these words.')
      }
    }
    const previousStatus = this.document.reviewText().overlappingAcceptances.has(entry.changeId) ? 'needs-rebase' : entry.previousStatus
    const statuses = new Map<string, string>([[entry.changeId, redo ? entry.action : previousStatus]])
    if (entry.rebasedChangeIds.length) {
      const review = parseReviewMarkup(createCollaborationCheckpoint(this.document, { allowDecisionConflicts: true }).source)
      const graph = buildReviewConflictGraph({ ...review, changes: review.changes.map((change) => ({ ...change, status: 'open' })) })
      for (const id of entry.rebasedChangeIds) {
        const current = snapshot.proposals.find((proposal) => proposal.id === id)?.status
        if (redo && current === 'open') statuses.set(id, 'needs-rebase')
        if (!redo && current === 'needs-rebase' && !graph.edges.some((edge) => {
          const other = edge.leftChangeId === id ? edge.rightChangeId : edge.rightChangeId === id ? edge.leftChangeId : undefined
          return other && other !== entry.changeId && snapshot.proposals.some((proposal) => proposal.id === other && proposal.status === 'accepted')
        })) statuses.set(id, 'open')
      }
    }
    const decisionId = generatedDecisionId()
    const decision = { id: decisionId, changeId: entry.changeId, authorId: author.id, action: redo ? entry.action : 'reopened',
      baseRevision: this.document.revisionToken(), timestamp: new Date().toISOString(), resolves: [entry.decisionId] }
    const source = this.transactReview('decision', () => {
      this.document.putDecision(decision)
      changedProposals(snapshot.proposals, statuses).forEach((proposal) => this.document.putProposal(proposal))
    })
    return { source, entry: { ...entry, decisionId, visibleWording: this.visibleWording(entry.changeId),
      ...(entry.dependentReviewIds ? { dependentReviewIds: this.dependentReviews(entry.changeId, redo) } : {}) } }
  }

  resolveConflict(request: CollaborativeReviewConflictResolutionRequest): CollaborativeReviewConflictResolutionResult {
    this.ensureAuthor(request.author)
    const timestamp = request.timestamp ?? new Date().toISOString()
    const transaction = beginReviewDecision(this.document, request.changeId)
    const decision = prepareReviewDecisionConflictResolution(this.document, {
      ...transaction,
      changeId: request.changeId,
      decisionId: generatedDecisionId(),
      authorId: request.author.id,
      action: request.action,
      resolves: request.resolves,
      timestamp,
    })
    const projected = parseReviewMarkup(projectCollaborationPortableSource(this.document))
    const statuses = new Map(projected.changes.map((change) => [change.id, change.status]))
    const conflictGraph = buildReviewConflictGraph({
      ...projected,
      changes: projected.changes.map((change) => change.status === 'decision-conflict'
        ? { ...change, status: 'open' }
        : change),
    })
    const neighbours = new Map(projected.changes.map((change) => [change.id, new Set<string>()]))
    for (const edge of conflictGraph.edges) {
      neighbours.get(edge.leftChangeId)?.add(edge.rightChangeId)
      neighbours.get(edge.rightChangeId)?.add(edge.leftChangeId)
    }
    const status = resolutionStatus(request.action)
    statuses.set(request.changeId, status)
    const rebasedChangeIds: string[] = []
    if (request.action === 'accepted') {
      const accepted = [...(neighbours.get(request.changeId) ?? [])].find((changeId) => statuses.get(changeId) === 'accepted')
      if (accepted) {
        throw new CollaborativeReviewBindingError('accepted-overlap', `Conflicting change ${accepted} is already accepted.`)
      }
    }
    for (const changeId of neighbours.get(request.changeId) ?? []) {
      const current = statuses.get(changeId)
      if (current === 'decision-conflict') continue
      const hasAcceptedNeighbour = [...(neighbours.get(changeId) ?? [])].some((neighbourId) => statuses.get(neighbourId) === 'accepted')
      if (hasAcceptedNeighbour && current === 'open') {
        statuses.set(changeId, 'needs-rebase')
        rebasedChangeIds.push(changeId)
      } else if (!hasAcceptedNeighbour && current === 'needs-rebase') {
        statuses.set(changeId, 'open')
      }
    }
    const proposals = changedProposals(this.document.snapshot().proposals, statuses)

    const source = this.transactReview('decision', () => {
      if (decision.action === 'accepted') {
        const start = this.document.materializeAcceptance(decision.changeId, decision.id)
        this.document.putDecision({ ...decision, materialized: true })
        if (start !== undefined) this.document.placeNestedReviewAnchors(decision.changeId, start)
      } else this.document.putDecision(decision)
      proposals.forEach((proposal) => this.document.putProposal(proposal))
    })

    return { source, changeId: request.changeId, status, rebasedChangeIds }
  }
}

export function portableReviewDecisionConflicts(source: string) {
  const document = CollaborativeDocument.fromPortableSource(source)
  try {
    return reviewDecisionConflicts(document.snapshot())
  } finally {
    document.destroy()
  }
}

export function resolvePortableReviewDecisionConflict(
  source: string,
  request: CollaborativeReviewConflictResolutionRequest,
) {
  const document = CollaborativeDocument.fromPortableSource(source)
  try {
    return new CollaborativeReviewBinding(document).resolveConflict(request)
  } finally {
    document.destroy()
  }
}
