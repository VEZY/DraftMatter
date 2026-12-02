import type { Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model'
import { manuscriptSchema } from './manuscriptSchema'

/** Backspace deletes the separator. Older releases proposed replacing it with a space. */
export function paragraphJoinText(change: { status: string; changeKind?: string; proposal?: string }) {
  if (change.status !== 'open') return
  if (change.changeKind === 'delete') return ''
  if (change.changeKind === 'structural' && change.proposal === ' ') return ' '
}

function onlyAnchors(content: ProseMirrorNode, from: number, to: number) {
  let empty = true
  content.content.cut(from, to).forEach(node => { empty &&= node.type === manuscriptSchema.nodes.review_anchor })
  return empty
}

/** Only join a range covering the boundary of two consecutive prose paragraphs. */
export function paragraphJoinBlocks(doc: ProseMirrorNode, from?: number, to?: number) {
  if (from === undefined || to === undefined || from >= to || to > doc.content.size) return
  const left = doc.resolve(from), right = doc.resolve(to)
  const paragraph = manuscriptSchema.nodes.paragraph
  if (left.depth !== 1 || right.depth !== 1 || left.parent.type !== paragraph || right.parent.type !== paragraph
      || left.index(0) + 1 !== right.index(0)
      || !onlyAnchors(left.parent, left.parentOffset, left.parent.content.size)
      || !onlyAnchors(right.parent, 0, right.parentOffset)) return
  return { left: left.before(), boundary: left.after(), rightEnd: right.after() }
}

/** Reach the editable text across a joined boundary, skipping invisible review metadata. */
export function paragraphEdgeCaret(node: ProseMirrorNode, contentStart: number, atEnd: boolean): number {
  let offset = atEnd ? node.content.size : 0
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(atEnd ? node.childCount - 1 - i : i)
    if (child.type === manuscriptSchema.nodes.review_wording) {
      return paragraphEdgeCaret(child, contentStart + offset + (atEnd ? 1 - child.nodeSize : 1), atEnd)
    }
    if (child.type !== manuscriptSchema.nodes.review_anchor) break
    offset += atEnd ? -child.nodeSize : child.nodeSize
  }
  return contentStart + offset
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : undefined

export function adjacentTextUnit($pos: ResolvedPos, forward: boolean) {
  const adjacent = forward ? $pos.nodeAfter : $pos.nodeBefore
  if (!adjacent) return 0
  if (!adjacent.isText) return adjacent.isLeaf ? adjacent.nodeSize : 0
  const text = adjacent.text!
  const unit = graphemes?.segment(text).containing(forward ? 0 : text.length - 1)?.segment
    ?? (forward ? Array.from(text)[0] : Array.from(text).at(-1))
  return unit?.length ?? 0
}

/** Both paragraphs have distinct model positions for the same visible caret.
 * The browser may also put it outside the final inline wording or on an anchor. */
export function joinedParagraphCaret($pos: ResolvedPos, isJoin: (anchorId: string) => boolean) {
  if (!$pos.depth || $pos.node(1).type !== manuscriptSchema.nodes.paragraph) return
  const index = $pos.index(0)
  for (const leftIndex of [index - 1, index]) {
    const left = $pos.doc.maybeChild(leftIndex), right = $pos.doc.maybeChild(leftIndex + 1)
    if (left?.type !== manuscriptSchema.nodes.paragraph || right?.type !== manuscriptSchema.nodes.paragraph) continue
    const boundary = leftIndex === index ? $pos.after(1) : $pos.before(1)
    const leftCaret = paragraphEdgeCaret(left, boundary - left.nodeSize + 1, true)
    const rightCaret = paragraphEdgeCaret(right, boundary + 1, false)
    if ($pos.pos < leftCaret || $pos.pos > rightCaret) continue
    for (let i = left.childCount - 1; i >= 0; i--) {
      const start = left.child(i)
      if (start.type !== manuscriptSchema.nodes.review_anchor) break
      if (start.attrs.edge !== 'start' || !isJoin(start.attrs.anchorId)) continue
      for (let j = 0; j < right.childCount; j++) {
        const end = right.child(j)
        if (end.type !== manuscriptSchema.nodes.review_anchor) break
        if (end.attrs.edge === 'end' && end.attrs.anchorId === start.attrs.anchorId) {
          return { anchorId: String(start.attrs.anchorId), leftCaret, rightCaret }
        }
      }
    }
  }
}
