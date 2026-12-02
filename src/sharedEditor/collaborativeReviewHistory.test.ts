import { describe, expect, it } from 'vitest'
import reviewed from '../fixtures/portable/25-review-identical.qmd?raw'
import { amendReviewProposal, parseReviewMarkup } from '../reviewMarkup'
import { createReviewAlternative, createReviewChange, createReviewThread, deleteReviewThread } from '../reviewOperations'
import { CollaborativeDocument, syncCollaborativeDocuments } from './collaboration'
import { projectCollaborationPortableSource } from './collaborationCheckpoint'
import { CollaborativeReviewBinding, decidePortableSuggestion } from './collaborativeReview'
import { SuggestionDependencyError } from './suggestionHistory'

const alice = { id: 'dm-a01', name: 'Alice Martin' }
const marcus = { id: 'dm-a02', name: 'Marcus Chen' }

describe('shared review history', () => {
  it.each(['accepted', 'rejected'] as const)('reopens and reapplies an %s decision without undoing another person’s edit', (action) => {
    const writer = CollaborativeDocument.fromPortableSource(reviewed)
    const peer = new CollaborativeDocument()
    try {
      peer.applyUpdate(writer.encodeUpdate())
      const binding = new CollaborativeReviewBinding(writer)
      const first = decidePortableSuggestion(parseReviewMarkup(reviewed), 'dm-i02', action, alice, binding)
      syncCollaborativeDocuments(writer, peer)
      expect(parseReviewMarkup(first.source).changes.some((change) => change.id === 'dm-i02')).toBe(false)
      peer.edit(0, 0, 'Peer prefix.\n\n')
      syncCollaborativeDocuments(writer, peer)
      const undone = binding.repeatOrUndoDecision(first.undo!, alice, false)
      const parsed = parseReviewMarkup(undone.source)
      expect(parsed.changes.map((change) => change.status)).toEqual(['open', 'open'])
      expect(undone.source).toContain('Peer prefix.')
      expect(writer.source).toContain('The leaf area declined.')
      expect(() => binding.repeatOrUndoDecision(first.undo!, alice, false)).toThrow(/changed/)
      expect(() => binding.repeatOrUndoDecision(undone.entry, marcus, true)).toThrow(/changed/)
      const redone = binding.repeatOrUndoDecision(undone.entry, alice, true)
      expect(parseReviewMarkup(redone.source).changes.some((item) => item.id === 'dm-i02')).toBe(false)
      syncCollaborativeDocuments(writer, peer)
      expect(projectCollaborationPortableSource(peer)).toBe(redone.source)
      expect(peer.source).toContain(action === 'accepted' ? 'The leaf expansion slowed.' : 'The leaf area declined.')
      expect(peer.source).toContain('Peer prefix.')
      expect(peer.snapshot().decisions).toHaveLength(3)
    } finally { writer.destroy(); peer.destroy() }
  })

  it('requires the reviewer to see wording already updated in the shared session', () => {
    const document = CollaborativeDocument.fromPortableSource(reviewed)
    try {
      const shown = parseReviewMarkup(projectCollaborationPortableSource(document))
      const changed = amendReviewProposal(shown, 'dm-i02', marcus.id, 'leaf area recovered')
      document.reconcilePortableSource(changed)
      const binding = new CollaborativeReviewBinding(document)
      expect(() => decidePortableSuggestion(shown, 'dm-i02', 'accepted', alice, binding)).toThrow(/latest wording/)
      expect(document.snapshot().decisions).toHaveLength(0)
      expect(document.source).toContain('The leaf area declined.')
      const current = parseReviewMarkup(projectCollaborationPortableSource(document))
      decidePortableSuggestion(current, 'dm-i02', 'accepted', alice, binding)
      expect(document.source).toContain('The leaf area recovered.')
    } finally { document.destroy() }
  })

  it('does not replace a passage that a peer edited after the reviewer saw it', () => {
    const writer = CollaborativeDocument.fromPortableSource(reviewed)
    const peer = new CollaborativeDocument()
    try {
      peer.applyUpdate(writer.encodeUpdate())
      const shown = parseReviewMarkup(projectCollaborationPortableSource(writer))
      const at = peer.source.indexOf('area')
      peer.edit(at, at + 4, 'mass')
      syncCollaborativeDocuments(writer, peer)
      const binding = new CollaborativeReviewBinding(writer)
      expect(() => decidePortableSuggestion(shown, 'dm-i02', 'accepted', alice, binding)).toThrow(/latest wording/)
      expect(writer.source).toContain('leaf mass declined')
      expect(writer.snapshot().decisions).toHaveLength(0)
      const latest = parseReviewMarkup(projectCollaborationPortableSource(writer))
      const accepted = decidePortableSuggestion(latest, 'dm-i02', 'accepted', alice, binding)
      const undone = binding.repeatOrUndoDecision(accepted.undo!, alice, false)
      expect(undone.source).toContain('leaf mass declined')
    } finally { writer.destroy(); peer.destroy() }
  })

  it('does not reopen a rejected suggestion on different words after a peer edit', () => {
    const writer = CollaborativeDocument.fromPortableSource(reviewed)
    const peer = new CollaborativeDocument()
    try {
      const binding = new CollaborativeReviewBinding(writer)
      const rejected = decidePortableSuggestion(parseReviewMarkup(reviewed), 'dm-i02', 'rejected', alice, binding)
      peer.applyUpdate(writer.encodeUpdate())
      const at = peer.source.indexOf('area')
      peer.edit(at, at + 4, 'mass')
      syncCollaborativeDocuments(writer, peer)
      expect(() => binding.repeatOrUndoDecision(rejected.undo!, alice, false)).toThrow(/current wording/)
      expect(writer.source).toContain('leaf mass declined')
      expect(writer.snapshot().decisions).toHaveLength(1)
    } finally { writer.destroy(); peer.destroy() }
  })

  it('does not redo an insertion that now conflicts with a peer’s accepted alternative', () => {
    const first = createReviewChange('A hill.\n', { start: 2, end: 2, kind: 'insert', author: alice, proposal: 'tall ' })
    const second = createReviewAlternative(first.document, { changeId: first.change.id, author: marcus, proposal: 'small ' })
    const writer = CollaborativeDocument.fromPortableSource(second.document.source)
    const peer = new CollaborativeDocument()
    try {
      const binding = new CollaborativeReviewBinding(writer)
      const accepted = decidePortableSuggestion(second.document, first.change.id, 'accepted', alice, binding)
      const undone = binding.repeatOrUndoDecision(accepted.undo!, alice, false)
      peer.applyUpdate(writer.encodeUpdate())
      new CollaborativeReviewBinding(peer).decide({ changeIds: [second.change.id], action: 'accepted', author: marcus })
      syncCollaborativeDocuments(writer, peer)
      expect(writer.source).toBe('A small hill.\n')
      expect(() => binding.repeatOrUndoDecision(undone.entry, alice, true)).toThrow(/current wording/)
      expect(writer.source).toBe('A small hill.\n')
    } finally { writer.destroy(); peer.destroy() }
  })

  it.each(['suggestion', 'comment'] as const)('keeps a peer’s new %s attached to accepted words when the reviewer undoes', (kind) => {
    const first = createReviewChange('A hill.\n', { start: 2, end: 2, kind: 'insert', author: alice, proposal: 'tall ' })
    const writer = CollaborativeDocument.fromPortableSource(first.document.source)
    const peer = new CollaborativeDocument()
    try {
      const binding = new CollaborativeReviewBinding(writer)
      const accepted = decidePortableSuggestion(first.document, first.change.id, 'accepted', alice, binding)
      peer.applyUpdate(writer.encodeUpdate())
      const source = projectCollaborationPortableSource(peer)
      const from = source.indexOf('tall')
      const selection = { start: from, end: from + 4, author: marcus }
      const second = kind === 'suggestion' ? createReviewChange(source, { ...selection, kind: 'replace', proposal: 'steep' })
        : createReviewThread(source, { ...selection, message: 'How tall?' })
      const anchorId = 'thread' in second ? second.thread.anchorId : second.change.anchorId
      peer.reconcilePortableSource(second.document.source)
      syncCollaborativeDocuments(writer, peer)
      expect(() => binding.repeatOrUndoDecision(accepted.undo!, alice, false)).toThrow(SuggestionDependencyError)
      expect(writer.source).toBe('A tall hill.\n')
      const anchor = writer.resolveAnchor(anchorId)!
      expect(writer.source.slice(anchor.start, anchor.end)).toBe('tall')
      if ('thread' in second) {
        const latest = parseReviewMarkup(projectCollaborationPortableSource(peer))
        peer.reconcilePortableSource(deleteReviewThread(latest, second.thread.id).document.source)
      } else {
        new CollaborativeReviewBinding(peer).decide({ changeIds: [second.change.id], action: 'rejected', author: marcus })
      }
      syncCollaborativeDocuments(writer, peer)
      binding.repeatOrUndoDecision(accepted.undo!, alice, false)
      expect(writer.source).toBe('A hill.\n')
    } finally { writer.destroy(); peer.destroy() }
  })

  it('preserves a peer comment on the restored original text if the reviewer tries to redo a deletion', () => {
    const first = createReviewChange('A tall hill.\n', { start: 2, end: 7, kind: 'delete', author: alice })
    const writer = CollaborativeDocument.fromPortableSource(first.document.source)
    const peer = new CollaborativeDocument()
    try {
      const binding = new CollaborativeReviewBinding(writer)
      const accepted = decidePortableSuggestion(first.document, first.change.id, 'accepted', alice, binding)
      const undone = binding.repeatOrUndoDecision(accepted.undo!, alice, false)
      peer.applyUpdate(writer.encodeUpdate())
      const source = projectCollaborationPortableSource(peer)
      const start = source.indexOf('tall')
      const comment = createReviewThread(source, { start, end: start + 4, message: 'Attach a measurement.', author: marcus })
      peer.reconcilePortableSource(comment.document.source)
      syncCollaborativeDocuments(writer, peer)
      expect(() => binding.repeatOrUndoDecision(undone.entry, alice, true)).toThrow(/detach/i)
      expect(writer.source).toBe('A tall hill.\n')
    } finally { writer.destroy(); peer.destroy() }
  })

  it('preserves intervening edits to the accepted passage', () => {
    const document = CollaborativeDocument.fromPortableSource(reviewed)
    try {
      const binding = new CollaborativeReviewBinding(document)
      const accepted = decidePortableSuggestion(parseReviewMarkup(reviewed), 'dm-i02', 'accepted', alice, binding)
      const offset = document.source.indexOf('expansion')
      document.edit(offset, offset + 'expansion'.length, 'growth')
      expect(() => binding.repeatOrUndoDecision(accepted.undo!, alice, false)).toThrow(/current wording/)
      expect(document.source).toContain('The leaf growth slowed.')
    } finally { document.destroy() }
  })

  it('requires a new decision when the author revises a reopened suggestion', () => {
    const document = CollaborativeDocument.fromPortableSource(reviewed)
    try {
      const binding = new CollaborativeReviewBinding(document)
      const first = decidePortableSuggestion(parseReviewMarkup(reviewed), 'dm-i02', 'accepted', alice, binding)
      const undone = binding.repeatOrUndoDecision(first.undo!, alice, false)
      const changed = amendReviewProposal(parseReviewMarkup(undone.source), 'dm-i02', marcus.id, 'leaf area recovered')
      document.reconcilePortableSource(changed)
      expect(() => binding.repeatOrUndoDecision(undone.entry, alice, true)).toThrow(/current wording/)
      const fresh = decidePortableSuggestion(parseReviewMarkup(changed), 'dm-i02', 'accepted', alice, binding)
      expect(fresh.undo?.decisionId).not.toBe(first.undo?.decisionId)
      expect(document.source).toContain('The leaf area recovered.')
      expect(projectCollaborationPortableSource(document)).toBe(fresh.source)
    } finally { document.destroy() }
  })
})
