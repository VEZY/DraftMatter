import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { AuthenticatedWorkspaceService } from '../../src/collaboration/workspaceService'
import { parseReviewMarkup } from '../../src/reviewMarkup'
import { appendReviewThreadMessage, createReviewChange, createReviewThread } from '../../src/reviewOperations'
import { captureNestedReviewSuggestion } from '../../src/reviewSuggestionCapture'
import { PROJECT_RESOURCES_ROOT, sharedImage } from '../../src/sharedEditor/projectResources'
import { CollaborativeDocument } from '../../src/sharedEditor/collaboration'
import { createCollaborationCheckpoint } from '../../src/sharedEditor/collaborationCheckpoint'
import { collaborationSocketCredential } from '../../src/sharedEditor/collaborationProtocol'
import { CollaborativeReviewBinding } from '../../src/sharedEditor/collaborativeReview'
import { FileCollaborationStore } from './fileStore'
import {
  collaborationDocumentName,
  collaborationPresenceDiagnostic,
  commenterUpdateDiagnostic,
  commenterUpdateAllowed,
  createDraftMatterHocuspocusServer,
  editorUpdateDiagnostic,
  editorUpdateAllowed,
  ownerUpdateDiagnostic,
  parseCollaborationDocumentName,
} from './hocuspocusServer'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'draftmatter-hocuspocus-'))
  roots.push(root)
  let id = 0
  const authorization = new AuthenticatedWorkspaceService({
    secret: Uint8Array.from({ length: 32 }, (_, index) => index + 1),
    idFactory: () => `fixed-${++id}`,
  })
  const owner = await authorization.createSessionForVerifiedIdentity({ userId: 'owner', sessionId: 'owner-session' })
  await authorization.createWorkspace(owner, { id: 'forest', name: 'Forest study' })
  await authorization.createProject(owner, 'forest', { id: 'paper', name: 'Canopy paper' })
  const persistence = new FileCollaborationStore({ root, idFactory: () => `stored-${++id}` })
  return { authorization, owner, persistence }
}

function updateFrom(document: Y.Doc, mutate: (candidate: Y.Doc) => void) {
  const candidate = new Y.Doc()
  Y.applyUpdate(candidate, Y.encodeStateAsUpdate(document))
  const vector = Y.encodeStateVector(candidate)
  mutate(candidate)
  const update = Y.encodeStateAsUpdate(candidate, vector)
  candidate.destroy()
  return update
}

function portableUpdate(document: Y.Doc, source: string) {
  return updateFrom(document, (candidate) => {
    const collaboration = new CollaborativeDocument(candidate)
    collaboration.reconcilePortableSource(source, 'commenter-portable-update')
    collaboration.awareness.destroy()
  })
}

describe('authenticated Hocuspocus transport', () => {
  it('lets a new coauthor edit a complete paper containing imported review threads', async () => {
    const completePaper = await readFile('src/fixtures/projects/alpha-article/paper.qmd', 'utf8')
    const shared = CollaborativeDocument.fromPortableSource(completePaper)
    try {
      const thread = shared.snapshot().threads.find(item => item.id === 'dm-alpha-thread')
      const source = createCollaborationCheckpoint(shared).source
      const start = source.indexOf('publication object')
      expect(start).toBeGreaterThan(0)
      const edit = createReviewChange(source, {
        start, end: start + 'publication'.length, kind: 'replace', proposal: 'research',
        author: { id: 'alice', name: 'Alice Green' },
      })
      const update = portableUpdate(shared.doc, edit.document.source)
      expect(editorUpdateDiagnostic(shared.doc, update, 'alice')).toBeNull()
      Y.applyUpdate(shared.doc, update)
      expect(shared.snapshot().threads.find(item => item.id === 'dm-alpha-thread')).toEqual(thread)
      expect(shared.snapshot().proposals.find(item => item.id === edit.change.id)?.authorId).toBe('alice')
    } finally { shared.destroy() }
  })
  it.each(['accepted', 'rejected'] as const)('validates a late nested edit against a parent already %s by a peer', action => {
    const alice = { id: 'alice', name: 'Alice' }, bea = { id: 'bea', name: 'Bea' }
    const parent = createReviewChange('Before today.\n', { start: 7, end: 7, kind: 'insert', proposal: 'more ', author: alice })
    const server = CollaborativeDocument.fromPortableSource(parent.document.source)
    try {
      const child = captureNestedReviewSuggestion(parent.document, parent.change, 're ', bea)!
      const delayed = portableUpdate(server.doc, child.document.source)
      new CollaborativeReviewBinding(server).decide({ changeIds: [parent.change.id], action, author: alice })
      expect(editorUpdateDiagnostic(server.doc, delayed, 'bea')).toBe(action === 'accepted' ? null : 'review-record-invalid')
      if (action === 'accepted') {
        Y.applyUpdate(server.doc, delayed)
        const range = server.resolveAnchor(child.change.anchorId)!
        expect(server.source.slice(range.start, range.end)).toBe('mo')
        new CollaborativeReviewBinding(server).decide({ changeIds: [child.change.id], action, author: alice })
        expect(server.source).toBe('Before re today.\n')
      }
    } finally { server.destroy() }
  })

  it.each([100, 1000])('preserves a coauthor’s latest wording when a stale review decision arrives (reviewer clock %s)', reviewerClientId => {
    const reviewer = { id: 'alice', name: 'Alice' }, author = { id: 'bea', name: 'Bea' }
    const original = '# Study\n\n9) We found dry soil today.\n10) We found dry soil today.\n'
    const start = original.lastIndexOf('dry')
    const { change, document } = createReviewChange(original, {
      start, end: start + 'dry'.length, kind: 'replace', proposal: 'c', author,
    })
    const room = new CollaborativeDocument()
    try {
      room.doc.clientID = 50
      room.reconcilePortableSource(document.source)
      const delayedDecision = updateFrom(room.doc, candidate => {
        candidate.clientID = reviewerClientId
        const local = new CollaborativeDocument(candidate)
        new CollaborativeReviewBinding(local).decide({ changeIds: [change.id], action: 'accepted', author: reviewer })
        local.awareness.destroy()
      })
      const amended = updateFrom(room.doc, candidate => {
        candidate.clientID = reviewerClientId === 100 ? 1000 : 100
        const local = new CollaborativeDocument(candidate)
        local.putProposal({ ...local.snapshot().proposals[0], proposal: 'cold clay' })
        local.awareness.destroy()
      })
      expect(editorUpdateDiagnostic(room.doc, amended, author.id)).toBeNull()
      Y.applyUpdate(room.doc, amended)
      expect(editorUpdateDiagnostic(room.doc, delayedDecision, reviewer.id)).toBe('review-record-invalid')
      expect(room.source).toBe(original)
      expect(room.snapshot().proposals).toMatchObject([{ id: change.id, proposal: 'cold clay', authorId: author.id, status: 'open' }])
      expect(room.snapshot().decisions).toHaveLength(0)

      const refreshedDecision = updateFrom(room.doc, candidate => {
        const local = new CollaborativeDocument(candidate)
        new CollaborativeReviewBinding(local).decide({ changeIds: [change.id], action: 'accepted', author: reviewer })
        local.awareness.destroy()
      })
      expect(editorUpdateDiagnostic(room.doc, refreshedDecision, reviewer.id)).toBeNull()
      Y.applyUpdate(room.doc, refreshedDecision)
      expect(room.source).toBe(original.slice(0, start) + 'cold clay' + original.slice(start + 'dry'.length))
      expect(room.snapshot().decisions).toMatchObject([{ changeId: change.id, authorId: reviewer.id, action: 'accepted' }])
    } finally { room.destroy() }
  })

  it('uses a strict tenant-scoped document name', () => {
    expect(collaborationDocumentName({ workspaceId: 'forest', projectId: 'paper' })).toBe('forest:paper')
    expect(parseCollaborationDocumentName('forest:paper')).toEqual({ workspaceId: 'forest', projectId: 'paper' })
    expect(() => parseCollaborationDocumentName('../forest:paper')).toThrow(/not found/)
    expect(() => parseCollaborationDocumentName('forest:../paper')).toThrow(/not found/)
  })

  it('binds ephemeral presence and cursor ownership to the authenticated connection', () => {
    const state = {
      draftmatter: { userId: 'editor', name: 'Eli Editor', color: '#617f73', cursor: { anchor: 12, head: 12 } },
      user: { id: 'editor', name: 'Eli Editor', color: '#617f73' },
    }
    expect(collaborationPresenceDiagnostic(
      { userId: 'editor' },
      new Map([[42, state]]),
      new Set(),
      new Map(),
    )).toBeNull()
    expect(collaborationPresenceDiagnostic(
      { userId: 'editor' },
      new Map<number, Record<string, unknown>>([[41, {}], [42, state]]),
      new Set(),
      new Map(),
    )).toBeNull()
    expect(collaborationPresenceDiagnostic(
      { userId: 'editor' },
      new Map([[42, { ...state, user: { ...state.user, id: 'owner' } }]]),
      new Set(),
      new Map(),
    )).toBe('identity-mismatch')
    expect(collaborationPresenceDiagnostic(
      { userId: 'editor' },
      new Map([[42, { ...state, debug: 'undeclared' }]]),
      new Set(),
      new Map(),
    )).toBe('state-invalid')
    expect(collaborationPresenceDiagnostic(
      { userId: 'editor' },
      new Map([[42, state], [43, state]]),
      new Set(),
      new Map(),
    )).toBe('too-many-clients')
    expect(collaborationPresenceDiagnostic(
      { userId: 'editor' },
      new Map([[42, { ...state, user: { ...state.user, name: 'Impersonated' } }]]),
      new Set(),
      new Map([[42, state]]),
    )).toBe('client-collision')
    expect(collaborationPresenceDiagnostic(
      { userId: 'editor' },
      new Map([[43, state]]),
      new Set([42]),
      new Map([[42, state]]),
    )).toBeNull()
  })

  it('keeps an empty paper available for its owner to initialize when a reviewer connects first', () => {
    const document = new Y.Doc()
    try {
      const ownAuthor = updateFrom(document, next => next.getMap('draftmatter:authors').set('guest', { id: 'guest', name: 'Guest' }))
      expect(commenterUpdateDiagnostic(document, ownAuthor, 'guest')).toBe('protected-state-changed')
      expect(commenterUpdateDiagnostic(document, portableUpdate(document, '# Paper\n'), 'guest')).toBe('protected-state-changed')
      expect(commenterUpdateDiagnostic(document, Y.encodeStateAsUpdate(document), 'guest')).toBeNull()
    } finally { document.destroy() }
  })

  it('permits attributed commenter threads and replies but rejects protected or forged review edits', () => {
    const source = '## Results\n\nCanopy response increased.\n'
    const collaboration = CollaborativeDocument.fromPortableSource(source)
    const document = collaboration.doc
    const quote = 'Canopy response'
    const start = source.indexOf(quote)
    const created = createReviewThread(source, {
      start,
      end: start + quote.length,
      author: { id: 'commenter', name: 'Casey Reviewer' },
      message: 'Please add the confidence interval.',
      timestamp: '2026-07-16T10:00:00.000Z',
      threadId: 'dm-thread-casey',
      anchorId: 'dm-anchor-casey',
      startMarkerId: 'dm-anchor-casey-start',
      endMarkerId: 'dm-anchor-casey-end',
    })
    const threadUpdate = portableUpdate(document, created.document.source)
    const threadCandidate = new Y.Doc()
    Y.applyUpdate(threadCandidate, Y.encodeStateAsUpdate(document))
    Y.applyUpdate(threadCandidate, threadUpdate)
    expect(threadCandidate.getText('draftmatter:document').toString()).toBe(document.getText('draftmatter:document').toString())
    threadCandidate.destroy()
    expect(commenterUpdateDiagnostic(document, threadUpdate, 'commenter')).toBeNull()
    expect(commenterUpdateAllowed(document, threadUpdate, 'commenter')).toBe(true)
    Y.applyUpdate(document, threadUpdate)

    const replied = appendReviewThreadMessage(parseReviewMarkup(created.document.source), 'dm-thread-casey', {
      authorId: 'commenter',
      message: 'The interval can go after the estimate.',
      timestamp: '2026-07-16T10:01:00.000Z',
    })
    const replyUpdate = portableUpdate(document, replied.document.source)
    expect(commenterUpdateDiagnostic(document, replyUpdate, 'commenter')).toBeNull()
    Y.applyUpdate(document, replyUpdate)

    const messageMap = document.getMap<Record<string, unknown>>('draftmatter:thread-messages')
    const existingMessageId = [...messageMap.keys()][0]
    const textUpdate = updateFrom(document, (candidate) => candidate.getText('draftmatter:document').insert(0, 'Changed '))
    const decisionUpdate = updateFrom(document, (candidate) => candidate.getMap('draftmatter:decisions').set('dm-decision', { action: 'accepted' }))
    const forgedAuthor = updateFrom(document, (candidate) => candidate.getMap('draftmatter:thread-messages').set('forged-message', {
      id: 'forged-message',
      threadId: 'dm-thread-casey',
      authorId: 'owner',
      content: 'This must not be attributed to the owner.',
      index: 2,
    }))
    const rewrittenMessage = updateFrom(document, (candidate) => {
      const messages = candidate.getMap<Record<string, unknown>>('draftmatter:thread-messages')
      messages.set(existingMessageId, { ...messages.get(existingMessageId), content: 'Rewritten after publication.' })
    })
    const resolvedThread = updateFrom(document, (candidate) => candidate.getMap('draftmatter:thread-statuses').set('dm-thread-casey', { id: 'dm-thread-casey', status: 'resolved' }))
    const rogueAnchor = updateFrom(document, (candidate) => {
      const anchors = candidate.getMap<Record<string, unknown>>('draftmatter:anchors')
      anchors.set('dm-anchor-rogue', { ...anchors.get('dm-anchor-casey'), id: 'dm-anchor-rogue' })
    })

    expect(commenterUpdateDiagnostic(document, textUpdate, 'commenter')).toBe('protected-state-changed')
    expect(commenterUpdateDiagnostic(document, decisionUpdate, 'commenter')).toBe('protected-state-changed')
    expect(commenterUpdateDiagnostic(document, forgedAuthor, 'commenter')).toBe('comment-record-invalid')
    expect(commenterUpdateDiagnostic(document, rewrittenMessage, 'commenter')).toBeNull()
    expect(commenterUpdateDiagnostic(document, rewrittenMessage, 'other')).toBe('comment-record-invalid')
    expect(commenterUpdateDiagnostic(document, resolvedThread, 'commenter')).toBe('comment-record-invalid')
    expect(commenterUpdateDiagnostic(document, rogueAnchor, 'commenter')).toBe('comment-record-invalid')
    collaboration.destroy()
  })

  it('permits editor manuscript and self-authored review updates but rejects attribution spoofing and audit rewrites', () => {
    const source = '## Results\n\nCanopy response increased.\n'
    const collaboration = CollaborativeDocument.fromPortableSource(source)
    const document = collaboration.doc
    const quote = 'Canopy response'
    const start = source.indexOf(quote)
    const created = createReviewChange(source, {
      start,
      end: start + quote.length,
      author: { id: 'editor', name: 'Eli Editor' },
      kind: 'replace',
      proposal: 'Canopy response increased by 12%',
      timestamp: '2026-07-16T10:10:00.000Z',
      changeId: 'dm-change-editor',
      anchorId: 'dm-anchor-editor',
      startMarkerId: 'dm-anchor-editor-start',
      endMarkerId: 'dm-anchor-editor-end',
    })
    const proposalUpdate = portableUpdate(document, created.document.source)
    expect(editorUpdateDiagnostic(document, proposalUpdate, 'editor')).toBeNull()
    expect(editorUpdateAllowed(document, proposalUpdate, 'editor')).toBe(true)
    Y.applyUpdate(document, proposalUpdate)

    const textUpdate = updateFrom(document, (candidate) => candidate.getText('draftmatter:document').insert(0, 'Observed '))
    expect(editorUpdateDiagnostic(document, textUpdate, 'editor')).toBeNull()

    const decisionUpdate = updateFrom(document, (candidate) => {
      const candidateCollaboration = new CollaborativeDocument(candidate)
      new CollaborativeReviewBinding(candidateCollaboration).decide({
        changeIds: ['dm-change-editor'],
        action: 'accepted',
        author: { id: 'editor', name: 'Eli Editor' },
        timestamp: '2026-07-16T10:11:00.000Z',
      })
      candidateCollaboration.awareness.destroy()
    })
    expect(editorUpdateDiagnostic(document, decisionUpdate, 'editor')).toBeNull()

    const renamedAuthor = updateFrom(document, (candidate) => candidate.getMap('draftmatter:authors').set('editor', { id: 'editor', name: 'Impersonated Editor' }))
    const forgedAuthor = updateFrom(document, (candidate) => candidate.getMap('draftmatter:authors').set('owner', { id: 'owner', name: 'Project Owner' }))
    const rewrittenProposal = updateFrom(document, (candidate) => {
      const proposals = candidate.getMap<Record<string, unknown>>('draftmatter:proposals')
      proposals.set('dm-change-editor', { ...proposals.get('dm-change-editor'), proposal: 'Amended wording' })
    })
    const forgedDecision = updateFrom(document, (candidate) => candidate.getMap('draftmatter:decisions').set('dm-decision-forged', {
      id: 'dm-decision-forged',
      changeId: 'dm-change-editor',
      authorId: 'owner',
      action: 'accepted',
    }))
    const unversionedDecision = updateFrom(document, (candidate) => {
      const proposals = candidate.getMap<Record<string, unknown>>('draftmatter:proposals')
      proposals.set('dm-change-editor', { ...proposals.get('dm-change-editor'), status: 'accepted' })
      candidate.getMap('draftmatter:decisions').set('dm-decision-unversioned', {
        id: 'dm-decision-unversioned',
        changeId: 'dm-change-editor',
        authorId: 'editor',
        action: 'accepted',
      })
    })
    const changedMetadata = updateFrom(document, (candidate) => candidate.getMap('draftmatter:meta').set('schemaVersion', 2))
    const undeclaredRoot = updateFrom(document, (candidate) => candidate.getMap('draftmatter:shadow').set('payload', 'hidden'))
    const reservedMarkup = updateFrom(document, (candidate) => candidate.getText('draftmatter:document').insert(0, '[]{#dm-forged .dm-anchor data-anchor="dm-forged" data-edge="point"}\n'))

    expect(editorUpdateDiagnostic(document, renamedAuthor, 'editor')).toBe('review-record-invalid')
    expect(editorUpdateDiagnostic(document, forgedAuthor, 'editor')).toBe('review-record-invalid')
    expect(editorUpdateDiagnostic(document, rewrittenProposal, 'editor')).toBeNull()
    expect(editorUpdateDiagnostic(document, rewrittenProposal, 'other-editor')).toBe('review-record-invalid')
    expect(editorUpdateDiagnostic(document, forgedDecision, 'editor')).toBe('review-record-invalid')
    expect(editorUpdateDiagnostic(document, unversionedDecision, 'editor')).toBe('review-record-invalid')
    expect(editorUpdateDiagnostic(document, changedMetadata, 'editor')).toBe('review-record-invalid')
    expect(editorUpdateDiagnostic(document, undeclaredRoot, 'editor')).toBe('review-record-invalid')
    expect(editorUpdateDiagnostic(document, reservedMarkup, 'editor')).toBe('reserved-review-markup')
    collaboration.destroy()
  })

  it('allows one owner import, then enforces the same immutable attribution boundary', () => {
    const source = '## Results\n\nCanopy response increased.\n'
    const quote = 'Canopy response'
    const created = createReviewChange(source, {
      start: source.indexOf(quote),
      end: source.indexOf(quote) + quote.length,
      author: { id: 'legacy-author', name: 'Legacy Collaborator' },
      kind: 'replace',
      proposal: 'Canopy response increased by 12%',
      timestamp: '2026-07-16T10:20:00.000Z',
      changeId: 'dm-change-imported',
      anchorId: 'dm-anchor-imported',
      startMarkerId: 'dm-anchor-imported-start',
      endMarkerId: 'dm-anchor-imported-end',
    })
    const document = new Y.Doc()
    const bootstrap = portableUpdate(document, created.document.source)
    expect(ownerUpdateDiagnostic(document, bootstrap, 'owner')).toBeNull()
    Y.applyUpdate(document, bootstrap)

    const forgedHistory = updateFrom(document, (candidate) => candidate.getMap('draftmatter:authors').set('other-user', {
      id: 'other-user',
      name: 'Forged Collaborator',
    }))
    const changedMetadata = updateFrom(document, (candidate) => candidate.getMap('draftmatter:meta').set('schemaVersion', 2))
    expect(ownerUpdateDiagnostic(document, forgedHistory, 'owner')).toBe('review-record-invalid')
    expect(ownerUpdateDiagnostic(document, changedMetadata, 'owner')).toBe('review-record-invalid')
    document.destroy()
  })

  it('rejects decision transactions that rewrite an unrelated proposal status', () => {
    const source = '## Results\n\nCanopy response increased during drought.\n'
    const collaboration = CollaborativeDocument.fromPortableSource(source)
    collaboration.putAuthor({ id: 'editor', name: 'Eli Editor' })
    const firstStart = source.indexOf('Canopy')
    const secondStart = source.indexOf('drought')
    collaboration.putAnchor({ id: 'dm-anchor-first', start: collaboration.relativePosition(firstStart), end: collaboration.relativePosition(firstStart + 6) })
    collaboration.putAnchor({ id: 'dm-anchor-second', start: collaboration.relativePosition(secondStart), end: collaboration.relativePosition(secondStart + 7) })
    collaboration.putProposal({ id: 'dm-change-first', anchorId: 'dm-anchor-first', authorId: 'editor', kind: 'replace', status: 'open', proposal: 'Canopy cover' })
    collaboration.putProposal({ id: 'dm-change-second', anchorId: 'dm-anchor-second', authorId: 'editor', kind: 'replace', status: 'open', proposal: 'water deficit' })

    const unrelatedStatus = updateFrom(collaboration.doc, (candidate) => {
      const candidateCollaboration = new CollaborativeDocument(candidate)
      new CollaborativeReviewBinding(candidateCollaboration).decide({
        changeIds: ['dm-change-first'],
        action: 'accepted',
        author: { id: 'editor', name: 'Eli Editor' },
        timestamp: '2026-07-16T10:21:00.000Z',
      })
      const proposals = candidate.getMap<Record<string, unknown>>('draftmatter:proposals')
      proposals.set('dm-change-second', { ...proposals.get('dm-change-second'), status: 'accepted' })
      candidateCollaboration.awareness.destroy()
    })

    expect(editorUpdateDiagnostic(collaboration.doc, unrelatedStatus, 'editor')).toBe('review-record-invalid')
    collaboration.destroy()
  })

  it('rejects incomplete structures and deletion sets under every writable role', () => {
    const source = CollaborativeDocument.fromPortableSource('Original text.')
    const sender = new Y.Doc()
    Y.applyUpdate(sender, Y.encodeStateAsUpdate(source.doc))
    sender.getText('draftmatter:document').insert(0, 'First ')
    const halfway = Y.encodeStateVector(sender)
    sender.getText('draftmatter:document').insert(6, 'Second ')
    const incompleteStructure = Y.encodeStateAsUpdate(sender, halfway)
    const deletionSender = new Y.Doc()
    deletionSender.getText('draftmatter:document').insert(0, 'not yet received')
    const beforeDelete = Y.encodeStateVector(deletionSender)
    deletionSender.getText('draftmatter:document').delete(0, 3)
    const incompleteDeletion = Y.encodeStateAsUpdate(deletionSender, beforeDelete)
    for (const update of [incompleteStructure, incompleteDeletion]) {
      expect(commenterUpdateDiagnostic(source.doc, update, 'commenter')).toBe('update-invalid')
      expect(editorUpdateDiagnostic(source.doc, update, 'editor')).toBe('update-invalid')
      const empty = new Y.Doc()
      expect(ownerUpdateDiagnostic(empty, update, 'owner')).toBe('update-invalid')
      empty.destroy()
    }
    // A complete reconnect update is still valid for editors.
    expect(editorUpdateDiagnostic(source.doc, Y.encodeStateAsUpdate(sender), 'editor')).toBeNull()
    sender.destroy()
    deletionSender.destroy()
    source.destroy()
  })

  it('allows bounded shared project resources only for manuscript editors', () => {
    const source = CollaborativeDocument.fromPortableSource('Article with figures.')
    const image = sharedImage('figures/example.png', Uint8Array.from([137, 80, 78, 71]))
    const update = updateFrom(source.doc, (candidate) => candidate.getMap(PROJECT_RESOURCES_ROOT).set('image:figures/example.png', image))
    expect(commenterUpdateDiagnostic(source.doc, update, 'commenter')).toBe('protected-state-changed')
    expect(editorUpdateDiagnostic(source.doc, update, 'editor')).toBeNull()
    expect(ownerUpdateDiagnostic(source.doc, update, 'owner')).toBeNull()
    const invalid = updateFrom(source.doc, (candidate) => candidate.getMap(PROJECT_RESOURCES_ROOT).set('image:../outside.png', { ...image, path: '../outside.png' }))
    expect(editorUpdateDiagnostic(source.doc, invalid, 'editor')).not.toBeNull()
    expect(ownerUpdateDiagnostic(source.doc, invalid, 'owner')).not.toBeNull()
    source.destroy()
  })

  it('loads persisted state and stores authenticated server changes through narrow hooks', async () => {
    const { authorization, owner, persistence } = await fixture()
    const seed = new Y.Doc()
    seed.getText('draftmatter:document').insert(0, 'Persisted manuscript')
    await persistence.createSnapshot({ workspaceId: 'forest', projectId: 'paper' }, 'seed', Y.encodeStateAsUpdate(seed))
    let snapshot = 0
    const server = createDraftMatterHocuspocusServer({ authorization, persistence, snapshotIdFactory: () => `hook-${++snapshot}` })
    const configuration = server.configuration
    const connectionConfig = { readOnly: false, isAuthenticated: false }
    const context = await configuration.onAuthenticate!({
      token: collaborationSocketCredential(owner),
      documentName: 'forest:paper',
      connectionConfig,
    } as Parameters<NonNullable<typeof configuration.onAuthenticate>>[0])
    expect(context).toMatchObject({ workspaceId: 'forest', projectId: 'paper', userId: 'owner', role: 'owner' })
    expect(connectionConfig.readOnly).toBe(false)

    const loaded = await configuration.onLoadDocument!({ documentName: 'forest:paper' } as Parameters<NonNullable<typeof configuration.onLoadDocument>>[0]) as Uint8Array
    const live = new Y.Doc()
    Y.applyUpdate(live, loaded)
    expect(live.getText('draftmatter:document').toString()).toBe('Persisted manuscript')
    const vector = Y.encodeStateVector(live)
    live.getText('draftmatter:document').insert(live.getText('draftmatter:document').length, ' updated')
    const incremental = Y.encodeStateAsUpdate(live, vector)
    await configuration.onChange!({ documentName: 'forest:paper', update: incremental } as Parameters<NonNullable<typeof configuration.onChange>>[0])
    await configuration.onStoreDocument!({ documentName: 'forest:paper', document: live } as Parameters<NonNullable<typeof configuration.onStoreDocument>>[0])
    const stored = await persistence.load({ workspaceId: 'forest', projectId: 'paper' })
    const reopened = new Y.Doc()
    Y.applyUpdate(reopened, stored.snapshot!)
    expect(reopened.getText('draftmatter:document').toString()).toBe('Persisted manuscript updated')
    seed.destroy()
    live.destroy()
    reopened.destroy()
    await server.destroy()
  })

  it('marks viewers read-only and refuses cross-tenant authentication', async () => {
    const { authorization, owner, persistence } = await fixture()
    const viewer = await authorization.createSessionForVerifiedIdentity({ userId: 'viewer', sessionId: 'viewer-session' })
    const invitation = await authorization.createInvitation(owner, 'forest', { role: 'viewer' })
    await authorization.acceptInvitation(viewer, invitation.token)
    const outsider = await authorization.createSessionForVerifiedIdentity({ userId: 'outsider', sessionId: 'outsider-session' })
    const server = createDraftMatterHocuspocusServer({ authorization, persistence })
    const authenticate = server.configuration.onAuthenticate!
    const viewerConfig = { readOnly: false, isAuthenticated: false }
    await authenticate({ token: collaborationSocketCredential(viewer), documentName: 'forest:paper', connectionConfig: viewerConfig } as Parameters<typeof authenticate>[0])
    expect(viewerConfig.readOnly).toBe(true)
    await expect(authenticate({ token: collaborationSocketCredential(outsider), documentName: 'forest:paper', connectionConfig: { readOnly: false, isAuthenticated: false } } as Parameters<typeof authenticate>[0])).rejects.toMatchObject({ code: 'not-found' })
    await server.destroy()
  })
})
