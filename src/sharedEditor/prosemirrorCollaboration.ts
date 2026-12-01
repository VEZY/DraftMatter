import { Fragment, type Node as ProseMirrorNode, type Schema } from 'prosemirror-model'
import { keymap } from 'prosemirror-keymap'
import { EditorState, Plugin, PluginKey, type Selection, type Transaction } from 'prosemirror-state'
import { Mapping, StepMap } from 'prosemirror-transform'
import { DecorationSet, type EditorView } from 'prosemirror-view'
import {
  prosemirrorToYXmlFragment,
  initProseMirrorDoc,
  redoCommand,
  undoCommand,
  yCursorPlugin,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPluginKey,
  yUndoPlugin,
} from 'y-prosemirror'
import type { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { CollaborativeReviewBinding } from './collaborativeReview'

export const COLLABORATIVE_PROSEMIRROR_ROOT = 'draftmatter:prosemirror'

export interface CollaborativeEditorUser {
  id: string
  name: string
  color: string
}

export interface CollaborativeEditorBinding {
  document: Y.Doc
  awareness: Awareness
  user?: CollaborativeEditorUser
  publishPortableSource?: (source: string) => string | void
  flushPendingUpdates?: () => void
  /** Portable updates from providers with an authoritative rich-text fragment are projections. */
  portableSourceIsProjection?: boolean
  review?: CollaborativeReviewBinding
}

export interface CollaborativeProseMirrorState {
  state: EditorState
  fragment: Y.XmlFragment
}

const SAFE_USER_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/
const SAFE_COLOR = /^#[a-f0-9]{6}$/i

export function setCollaborativeEditorPresence(awareness: Awareness, user: CollaborativeEditorUser | null) {
  if (user === null) {
    awareness.setLocalStateField('user', null)
    return
  }
  if (!SAFE_USER_ID.test(user.id)) throw new Error('Collaborator ID must use a safe portable identifier.')
  if (!user.name.trim() || user.name.length > 200) throw new Error('Collaborator name must be between 1 and 200 characters.')
  if (!SAFE_COLOR.test(user.color)) throw new Error('Collaborator color must be a six-digit hexadecimal color.')
  awareness.setLocalStateField('user', { id: user.id, name: user.name.trim(), color: user.color.toLowerCase() })
}

export function collaborativeProseMirrorPlugins(fragment: Y.XmlFragment, awareness?: Awareness | null): Plugin[] {
  return [
    ySyncPlugin(fragment),
    ...(awareness ? [yCursorPlugin(awareness)] : []),
    yUndoPlugin(),
    keymap({ 'Mod-z': undoCommand, 'Mod-y': redoCommand, 'Shift-Mod-z': redoCommand }),
  ]
}

export function withoutCollaborativeReviewAnchors(document: ProseMirrorNode): ProseMirrorNode {
  if (document.isLeaf) return document
  const children: ProseMirrorNode[] = []
  let changed = false
  document.forEach((child) => {
    if (isReviewProjection(child)) { changed = true; return }
    const accepted = withoutCollaborativeReviewAnchors(child)
    changed ||= accepted !== child
    children.push(accepted)
  })
  return changed ? document.copy(Fragment.fromArray(children)) : document
}

function isReviewProjection(node: ProseMirrorNode) {
  return node.type.name === 'review_anchor' || node.type.name === 'review_wording'
}

const acceptedPositions = new WeakMap<ProseMirrorNode, StepMap>()

export function sharedManuscriptPositions(document: ProseMirrorNode) {
  const previous = acceptedPositions.get(document)
  if (previous) return previous
  const ranges: number[] = []
  document.descendants((node, position) => {
    if (!isReviewProjection(node)) return true
    ranges.push(position, node.nodeSize, 0)
    return false
  })
  const mapping = new StepMap(ranges)
  acceptedPositions.set(document, mapping)
  return mapping
}

const projectedSyncKey = new PluginKey<boolean>('draftmatter-projected-sync')
const projectedSyncViews = new WeakMap<EditorView, () => EditorState>()

export function sharedUndoManager(view: EditorView) {
  const state = projectedSyncViews.get(view)?.()
  return state && yUndoPluginKey.getState(state)?.undoManager
}

/** The Yjs plugins see accepted text and accepted coordinates only. Their state
 * is headless. The visible EditorView owns all DOM and text input. */
export function projectedCollaborationPlugin(
  fragment: Y.XmlFragment,
  schema: Schema,
  awareness: Awareness,
  onRemote: (view: EditorView, doc: ProseMirrorNode, selection: Selection, undoRedo: boolean) => void,
) {
  const initial = initProseMirrorDoc(fragment, schema)
  const sync = ySyncPlugin(fragment, { mapping: initial.mapping })
  const cursor = yCursorPlugin(awareness)
  const undo = yUndoPlugin()
  let state = EditorState.create({ doc: initial.doc.childCount ? initial.doc : schema.topNodeType.createAndFill()!, plugins: [sync, cursor, undo] })
  let mapping = new StepMap([])
  return new Plugin({
    key: projectedSyncKey,
    state: {
      init: () => true,
      apply: (transaction, last) => transaction.docChanged ? transaction.getMeta('addToHistory') !== false : last,
    },
    props: {
      decorations(visible) {
        return (cursor.getState(state) as DecorationSet).map(new Mapping([sharedManuscriptPositions(visible.doc).invert()]), visible.doc)
      },
    },
    view(view) {
      mapping = sharedManuscriptPositions(view.state.doc)
      let destroyed = false
      let applyingRemote = false
      const transport = {
        get state() { return state },
        get docView() { return !destroyed },
        get _root() { return view.root },
        dom: view.dom,
        hasFocus: () => view.hasFocus(),
        dispatch(transaction: Transaction) {
          if (destroyed) return
          state = state.apply(transaction)
          const change = transaction.getMeta(ySyncPluginKey)
          if (change?.isChangeOrigin) {
            applyingRemote = true
            try { onRemote(view, state.doc, state.selection, Boolean(change.isUndoRedoOperation)) }
            finally { applyingRemote = false }
          } else view.dispatch(view.state.tr.setMeta(projectedSyncKey, true))
        },
      } as unknown as EditorView
      const plugins = [sync, cursor, undo].map(plugin => plugin.spec.view?.(transport))
      projectedSyncViews.set(view, () => state)
      return {
        update(visible, previous) {
          const changed = visible.state.doc !== previous.doc
          if (changed) mapping = sharedManuscriptPositions(visible.state.doc)
          if (applyingRemote) return
          if (!changed && visible.state.selection.eq(previous.selection)) return
          const document = changed ? withoutCollaborativeReviewAnchors(visible.state.doc) : state.doc
          let transaction = state.tr.setMeta('addToHistory', projectedSyncKey.getState(visible.state) !== false)
          if (!document.eq(state.doc)) {
            const from = state.doc.content.findDiffStart(document.content)
            const end = state.doc.content.findDiffEnd(document.content)
            if (from !== null && end) {
              const overlap = Math.max(0, from - Math.min(end.a, end.b))
              transaction = transaction.replace(from, end.a + overlap, document.slice(from, end.b + overlap))
            }
          }
          const selection = visible.state.selection.map(transaction.doc, mapping)
          if (!transaction.docChanged && selection.eq(state.selection)) return
          state = state.apply(transaction.setSelection(selection))
          if (transaction.docChanged) plugins[0]?.update?.(transport, previous)
          plugins[1]?.update?.(transport, previous)
        },
        destroy() {
          destroyed = true
          projectedSyncViews.delete(view)
          for (const plugin of plugins) plugin?.destroy?.()
        },
      }
    },
  })
}

export function createCollaborativeProseMirrorState(options: {
  document: Y.Doc
  schema: Schema
  initialDocument?: ProseMirrorNode
  awareness?: Awareness | null
}): CollaborativeProseMirrorState {
  const fragment = initializeSharedManuscript(options.document, options.initialDocument)
  return {
    fragment,
    state: EditorState.create({
      schema: options.schema,
      plugins: collaborativeProseMirrorPlugins(fragment, options.awareness),
    }),
  }
}

export function initializeSharedManuscript(document: Y.Doc, initialDocument?: ProseMirrorNode) {
  const fragment = document.getXmlFragment(COLLABORATIVE_PROSEMIRROR_ROOT)
  if (!fragment.length && initialDocument) {
    document.transact(() => {
      prosemirrorToYXmlFragment(withoutCollaborativeReviewAnchors(initialDocument), fragment)
    }, 'prosemirror-initial-document')
  }
  return fragment
}

export function reconcileCollaborativeProseMirrorDocument(
  binding: CollaborativeEditorBinding,
  document: ProseMirrorNode,
) {
  const fragment = binding.document.getXmlFragment(COLLABORATIVE_PROSEMIRROR_ROOT)
  binding.document.transact(() => {
    prosemirrorToYXmlFragment(withoutCollaborativeReviewAnchors(document), fragment)
  }, 'draftmatter-portable-source-to-prosemirror')
  return fragment
}
