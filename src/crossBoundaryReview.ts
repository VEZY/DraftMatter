import { Fragment, Slice, type Node } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import { manuscriptSchema } from './manuscriptSchema'
import { amendReviewProposal, parseReviewMarkup } from './reviewMarkup'
import { createReviewChange, type ReviewAuthorIdentity } from './reviewOperations'
import { manuscriptView } from './reviewReanchor'
import { captureNestedReviewSuggestion, reviewSuggestionDiff } from './reviewSuggestionCapture'
import { parseInlineReviewWording, parseStructuredManuscript, serializeBlock, serializeInlineContent } from './structuredManuscript'

interface SelectedWording {
  blockIndex: number
  node: Node
  start: number
  from: number
  to: number
}

/** A mouse drag over all the proposed lines may end just before the next paragraph's
 * first character. In that case the selection still represents the proposed paragraph. */
export function selectedWholeInsertion(state: EditorState) {
  const { from, to, $from, $to, empty } = state.selection
  if (empty || !$from.depth || !$to.depth) return
  const first = $from.index(0), last = $to.index(0)
  if (last > first + 1) return
  let insertion: { id: string; pos: number; paragraph: boolean } | undefined
  let otherContent = false
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type === manuscriptSchema.nodes.review_anchor) return false
    if (node.type === manuscriptSchema.nodes.review_wording && node.attrs.insertion && !node.attrs.nested
      && from <= pos + 1 && to >= pos + node.nodeSize - 1) {
      if (insertion) otherContent = true
      insertion = { id: node.attrs.changeId, pos, paragraph: Boolean(node.attrs.prefix) }
      return false
    }
    if (node.isLeaf) otherContent = true
  })
  if (!insertion || otherContent) return
  if (last !== first && (!insertion.paragraph || state.doc.resolve(insertion.pos).index(0) !== first
    || $to.parent.type !== manuscriptSchema.nodes.paragraph || $to.parentOffset !== 0)) return
  return insertion
}

function selectedWordingParts(state: EditorState, superseded: readonly { from: number; to: number }[]) {
  const { $from, $to, from, to } = state.selection
  if (from === to || !$from.depth || !$to.depth) return
  const first = $from.index(0), last = $to.index(0)
  const parts: SelectedWording[] = []
  let crossesWording = $from.parent !== $to.parent && ($from.parent.type === manuscriptSchema.nodes.review_wording || $to.parent.type === manuscriptSchema.nodes.review_wording)
  const excluded = [...superseded].sort((a, b) => a.from - b.from)
  function collect(node: Node, start: number, blockIndex: number) {
    node.forEach((child, offset) => {
      const pos = start + offset
      if (pos >= to || pos + child.nodeSize <= from || child.type === manuscriptSchema.nodes.review_anchor) return
      if (child.type === manuscriptSchema.nodes.review_wording) {
        if (from <= pos && pos + child.nodeSize <= to) crossesWording = true
        collect(child, pos + 1, blockIndex)
      } else {
        let cursor = Math.max(pos, from)
        const limit = Math.min(pos + child.nodeSize, to)
        const append = (end: number) => {
          if (cursor >= end) return
          const previous = parts.at(-1)
          if (previous?.start === start && previous.to === cursor - start) previous.to = end - start
          else parts.push({ blockIndex, node, start, from: cursor - start, to: end - start })
        }
        for (const skip of excluded) {
          if (skip.to <= cursor) continue
          if (skip.from >= limit) break
          append(skip.from)
          cursor = Math.max(cursor, skip.to)
        }
        append(limit)
      }
    })
  }
  let position = $from.start(1)
  for (let index = first; index <= last; index++) {
    const block = state.doc.child(index)
    if (block.type === manuscriptSchema.nodes.paragraph) collect(block, position, index)
    else {
      const { heading, bullet_list, ordered_list, blockquote } = manuscriptSchema.nodes
      if (first !== last || ![heading, bullet_list, ordered_list, blockquote].includes(block.type)) return
      // List items and blockquotes contain real paragraphs. Both selected
      // endpoints must belong to this same text block, including its proposals.
      const depth = $from.sharedDepth(to)
      const leaf = $from.node(depth)
      if (leaf.type !== manuscriptSchema.nodes.heading && leaf.type !== manuscriptSchema.nodes.paragraph) return
      collect(leaf, $from.start(depth), index)
    }
    position += block.nodeSize
  }
  if (!crossesWording || !parts.length) return
  return parts
}

/** One gesture can select text owned by several proposals and by the manuscript.
 * Keep each edit attached to the wording it changes and publish the result once. */
export function captureCrossBoundaryEdit(state: EditorState, source: string, author: ReviewAuthorIdentity, replacement: string | Fragment,
  superseded: readonly { from: number; to: number }[], ending: string, locateBlock: (index: number) => { start: number; end: number } | undefined) {
  const parts = selectedWordingParts(state, superseded)
  if (!parts) return
  let updated = source
  let target: { id: string; anchor: number; head: number } | undefined
  const ordinary: Array<{ start: number; end: number; proposal: string; focus?: boolean }> = []
  const manuscript = manuscriptView(source)
  const first = state.selection.$from.index(0), last = state.selection.$to.index(0)
  for (let index = first; index < last; index++) {
    const left = locateBlock(index), right = locateBlock(index + 1)
    if (!left || !right || !/^(?:[ \t]*(?:\r\n|\r|\n)){2,}[ \t]*$/.test(source.slice(left.end, right.start))) {
      throw Error('The paragraph break could not be located.')
    }
    ordinary.push({ start: manuscript.fromOriginal(left.end), end: manuscript.fromOriginal(right.start), proposal: '' })
  }
  // Work backwards to keep source offsets valid when several parts belong to the same author.
  for (const [index, part] of [...parts.entries()].reverse()) {
    const parent = part.node
    const input = index === 0 ? replacement : ''
    const inserted = typeof input !== 'string' ? input : input
      ? Fragment.from(manuscriptSchema.text(input, parent.resolve(part.from).marks())) : Fragment.empty
    const edit = (middle: Fragment) => parent.copy(parent.content.cut(0, part.from).append(middle).append(parent.content.cut(part.to)))
    if (parent.type === manuscriptSchema.nodes.review_wording) {
      const reviews = parseReviewMarkup(updated)
      const record = reviews.changes.find(change => change.id === parent.attrs.changeId)
      if (!record || record.status !== 'open') throw Error('This suggestion changed. Select the passage again.')
      const original = parent.attrs.prefix + serializeInlineContent(parent, ending)
      const diff = reviewSuggestionDiff(original, parent.attrs.prefix + serializeInlineContent(edit(inserted), ending))
      if (!diff || record.proposal === undefined) continue
      if (record.proposal.slice(diff.start, diff.end) !== original.slice(diff.start, diff.end)) throw Error('This suggestion changed. Select the passage again.')
      const value = record.proposal.slice(0, diff.start) + (diff.proposal ?? '') + record.proposal.slice(diff.end)
      if (record.authorId === author.id) {
        updated = amendReviewProposal(reviews, record.id, author.id, value)
        if (!index) target = { id: record.id, anchor: part.from + inserted.size, head: part.from + inserted.size }
      } else {
        const nested = captureNestedReviewSuggestion(reviews, record, value, author)
        if (!nested) continue
        updated = nested.document.source
        if (!index) target = { id: nested.change.id, anchor: Infinity, head: Infinity }
      }
    } else {
      const location = locateBlock(part.blockIndex)
      if (!location) throw Error('The selected paragraph could not be located.')
      const raw = source.slice(location.start, location.end)
      const original = manuscriptView(raw).source
      const block = state.doc.child(part.blockIndex)
      const blockStart = state.doc.resolve(part.start).start(1)
      const serialize = (changed: Node) => {
        if (block === parent) return manuscriptView(serializeBlock(changed, ending)).source
        const from = part.start - blockStart
        const edited = block.replace(from, from + parent.content.size, new Slice(changed.content, 0, 0))
        return manuscriptView(serializeBlock(edited, ending)).source
      }
      let marker = 'DraftMatterReviewBoundary'
      while (original.includes(marker)) marker += 'X'
      const marked = edit(Fragment.from(manuscriptSchema.text(marker, parent.resolve(part.from).marks())))
      const probe = serialize(marked)
      const canonical = serialize(parent)
      const draft = serialize(edit(inserted))
      const offset = probe.indexOf(marker)
      const prefix = probe.slice(0, offset), suffix = probe.slice(offset + marker.length)
      // Preserve Markdown delimiters owned by the surrounding text. When the
      // whole formatted run disappears the delimiters belong to the deletion.
      const fits = (value: string) => value.startsWith(prefix) && value.endsWith(suffix) && value.length >= prefix.length + suffix.length
      const diff = offset >= 0 && fits(canonical) && fits(draft)
        ? { start: offset, end: canonical.length - suffix.length, proposal: draft.slice(offset, draft.length - suffix.length) }
        : reviewSuggestionDiff(canonical, draft)
      if (!diff) continue
      const proposal = diff.proposal ?? ''
      let { start, end } = diff
      if (original !== canonical) {
        const normalize = (value: string) => block.type === manuscriptSchema.nodes.paragraph
          ? serializeInlineContent(parent.type.create(null, parseInlineReviewWording(value, 'review')), ending)
          : serializeBlock(parseStructuredManuscript(value).document.child(0), ending)
        const matches = (at: number) => normalize(original.slice(0, at) + proposal + original.slice(at + end - start)) === draft
        if (!matches(start)) {
          const quote = canonical.slice(start, end)
          const match = quote ? original.indexOf(quote) : -1
          if (match < 0 || original.indexOf(quote, match + 1) >= 0 || !matches(match)) {
            throw Error('The selection could not be matched to the saved paragraph.')
          }
          end = match + end - start
          start = match
        }
      }
      const base = manuscript.fromOriginal(location.start)
      ordinary.push({ start: base + start, end: base + end, proposal, focus: !index && !!inserted.size })
    }
  }

  // A single continuous selection of ordinary prose remains one revision even
  // when it crosses paragraphs. Keep a split at intervening review anchors.
  const ranges: typeof ordinary = []
  for (const part of ordinary.sort((a, b) => a.start - b.start)) {
    const previous = ranges.at(-1)
    if (previous?.end === part.start && manuscript.toOriginal(part.start) === manuscript.toOriginal(part.start, 1)) {
      previous.end = part.end
      previous.proposal += part.proposal
      previous.focus ||= part.focus
    } else ranges.push(part)
  }
  for (const { start, end, proposal, focus } of ranges) {
    const accepted = manuscriptView(updated)
    const result = createReviewChange(updated, {
      start: accepted.toOriginal(start, 1), end: accepted.toOriginal(end, start === end ? 1 : -1),
      kind: start === end ? 'insert' : proposal ? 'replace' : 'delete',
      ...(proposal ? { proposal } : {}), author,
    })
    updated = result.document.source
    if (focus) target = { id: result.change.id, anchor: Infinity, head: Infinity }
  }
  return { source: updated, target }
}
