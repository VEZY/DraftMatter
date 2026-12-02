// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { manuscriptSchema } from '../manuscriptSchema'
import { createReviewChange } from '../reviewOperations'
import { parseStructuredManuscript } from '../structuredManuscript'
import {
  COLLABORATIVE_PROSEMIRROR_ROOT,
  createCollaborativeProseMirrorState,
  initializeSharedManuscript,
  projectedCollaborationPlugin,
  reconcileCollaborativeProseMirrorDocument,
  setCollaborativeEditorPresence,
  sharedUndoManager,
} from './prosemirrorCollaboration'

function manuscript(text: string) {
  return manuscriptSchema.nodes.doc.create(null, [
    manuscriptSchema.nodes.paragraph.create(null, text ? [manuscriptSchema.text(text)] : []),
  ])
}

function view(document: Y.Doc, awareness?: Awareness) {
  const host = window.document.createElement('div')
  window.document.body.append(host)
  const collaboration = createCollaborativeProseMirrorState({
    document,
    schema: manuscriptSchema,
    initialDocument: manuscript('Canopy response'),
    awareness,
  })
  return new EditorView(host, { state: collaboration.state })
}

describe('Yjs ProseMirror collaboration binding', () => {
  it('undoes only local characters when a peer also edits inside the inserted text', () => {
    const alice = new Y.Doc(), bob = new Y.Doc()
    const initial = manuscript('Study.')
    initializeSharedManuscript(alice, initial)
    const deliver = (from: Y.Doc, to: Y.Doc) => Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)), 'peer')
    deliver(alice, bob)
    const connect = (doc: Y.Doc) => {
      const awareness = new Awareness(doc)
      const plugin = projectedCollaborationPlugin(initializeSharedManuscript(doc), manuscriptSchema, awareness, (view, next) => {
        view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, next.content).setMeta('addToHistory', false))
      })
      const view = new EditorView(null, { state: EditorState.create({ doc: initial, plugins: [plugin] }) })
      return { awareness, view }
    }
    const a = connect(alice), b = connect(bob)
    try {
      const history = sharedUndoManager(b.view)!
      const insert = (v: EditorView, offset: number, text: string) => v.dispatch(v.state.tr.insertText(text, 1 + offset))
      insert(a.view, 0, 'Our ')
      deliver(alice, bob)
      expect(history.undo()).toBeNull()
      insert(b.view, 4, 'field ')
      deliver(bob, alice)
      insert(a.view, 5, 'X')
      deliver(alice, bob)
      expect(b.view.state.doc.textContent).toBe('Our fXield Study.')
      expect(history.undo()).not.toBeNull()
      deliver(bob, alice)
      expect(a.view.state.doc.textContent).toBe('Our XStudy.')
      expect(history.undo()).toBeNull()
      insert(a.view, 0, 'New ')
      deliver(alice, bob)
      expect(history.redo()).not.toBeNull()
      deliver(bob, alice)
      expect(b.view.state.doc.textContent).toBe('New Our fXield Study.')
      expect(a.view.state.doc.eq(b.view.state.doc)).toBe(true)
      expect(history.redo()).toBeNull()
    } finally {
      a.view.destroy()
      b.view.destroy()
      a.awareness.destroy()
      b.awareness.destroy()
      alice.destroy()
      bob.destroy()
    }
  })

  it('merges offline edits across two rendered editor views', () => {
    const seed = new Y.Doc()
    const seedView = view(seed)
    const update = Y.encodeStateAsUpdate(seed)
    seedView.destroy()
    seed.destroy()

    const left = new Y.Doc()
    const right = new Y.Doc()
    Y.applyUpdate(left, update)
    Y.applyUpdate(right, update)
    const leftView = view(left)
    const rightView = view(right)

    leftView.dispatch(leftView.state.tr.insertText('Observed ', 1))
    rightView.dispatch(rightView.state.tr.insertText(' under drought', rightView.state.doc.content.size - 1))
    const leftUpdate = Y.encodeStateAsUpdate(left, Y.encodeStateVector(right))
    const rightUpdate = Y.encodeStateAsUpdate(right, Y.encodeStateVector(left))
    Y.applyUpdate(left, rightUpdate)
    Y.applyUpdate(right, leftUpdate)

    expect(leftView.state.doc.textContent).toBe(rightView.state.doc.textContent)
    expect(leftView.state.doc.textContent).toContain('Observed ')
    expect(leftView.state.doc.textContent).toContain(' under drought')
    expect([...Y.encodeStateAsUpdate(left)]).toEqual([...Y.encodeStateAsUpdate(right)])
    leftView.destroy()
    rightView.destroy()
    left.destroy()
    right.destroy()
  })

  it('publishes safe collaborator identity for awareness cursors', () => {
    const document = new Y.Doc()
    const awareness = new Awareness(document)
    setCollaborativeEditorPresence(awareness, { id: 'dm-alice', name: ' Alice Martin ', color: '#6F8F83' })
    expect(awareness.getLocalState()?.user).toEqual({ id: 'dm-alice', name: 'Alice Martin', color: '#6f8f83' })
    expect(() => setCollaborativeEditorPresence(awareness, { id: '../alice', name: 'Alice', color: 'red' })).toThrow(/identifier/)
    setCollaborativeEditorPresence(awareness, null)
    expect(awareness.getLocalState()?.user).toBeNull()
    awareness.destroy()
    document.destroy()
  })

  it('merges offline review anchors without duplicating their accepted paragraph', () => {
    const source = '## Results\n\nLeaf area declined during drought.\n'
    const quote = 'Leaf area declined'
    const start = source.indexOf(quote)
    const alternative = (authorId: string, name: string, suffix: string) => createReviewChange(source, {
      start,
      end: start + quote.length,
      author: { id: authorId, name },
      kind: 'replace',
      proposal: `${quote} ${suffix}`,
      changeId: `dm-change-${suffix}`,
      anchorId: `dm-anchor-${suffix}`,
      startMarkerId: `dm-${suffix}-start`,
      endMarkerId: `dm-${suffix}-end`,
    }).document.source

    const seed = new Y.Doc()
    createCollaborativeProseMirrorState({
      document: seed,
      schema: manuscriptSchema,
      initialDocument: parseStructuredManuscript(source).document,
    })
    const seedUpdate = Y.encodeStateAsUpdate(seed)
    const left = new Y.Doc()
    const right = new Y.Doc()
    Y.applyUpdate(left, seedUpdate)
    Y.applyUpdate(right, seedUpdate)
    const leftAwareness = new Awareness(left)
    const rightAwareness = new Awareness(right)
    reconcileCollaborativeProseMirrorDocument(
      { document: left, awareness: leftAwareness },
      parseStructuredManuscript(alternative('dm-author-alice', 'Alice Martin', 'alice')).document,
    )
    reconcileCollaborativeProseMirrorDocument(
      { document: right, awareness: rightAwareness },
      parseStructuredManuscript(alternative('dm-author-marcus', 'Marcus Chen', 'marcus')).document,
    )

    const leftUpdate = Y.encodeStateAsUpdate(left, Y.encodeStateVector(right))
    const rightUpdate = Y.encodeStateAsUpdate(right, Y.encodeStateVector(left))
    Y.applyUpdate(left, rightUpdate)
    Y.applyUpdate(right, leftUpdate)

    const leftDocument = yXmlFragmentToProseMirrorRootNode(left.getXmlFragment(COLLABORATIVE_PROSEMIRROR_ROOT), manuscriptSchema)
    const rightDocument = yXmlFragmentToProseMirrorRootNode(right.getXmlFragment(COLLABORATIVE_PROSEMIRROR_ROOT), manuscriptSchema)
    expect(leftDocument.eq(rightDocument)).toBe(true)
    expect(leftDocument.textContent.match(/Leaf area declined/g)).toHaveLength(1)
    const anchors: string[] = []
    leftDocument.descendants((node) => {
      if (node.type.name === 'review_anchor') anchors.push(String(node.attrs.anchorId))
    })
    expect(anchors).toEqual([])
    leftAwareness.destroy()
    rightAwareness.destroy()
    left.destroy()
    right.destroy()
    seed.destroy()
  })
})
