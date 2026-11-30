import { DOMSerializer, Fragment } from 'prosemirror-model'
import type { ReviewProposalTarget } from './reviewMarkup'
import { manuscriptSchema as schema } from './manuscriptSchema'
import { inlineReviewTargetRange, parseInlineReviewWording } from './structuredManuscript'

export interface ProposalCommentHighlight {
  target: ReviewProposalTarget
  anchorId: string
}

export interface NestedWordingPatch {
  id: string
  anchorId: string
  from: number
  to: number
  proposal: string
  children: NestedWordingPatch[]
  highlight?: ProposalCommentHighlight
}

const commentClasses = 'dm-review-thread dm-review-active dm-review-proposal-comment'

function nestedWidget(owner: Document, patch: NestedWordingPatch) {
  const widget = owner.createElement('span')
  widget.className = 'dm-review-proposal dm-review-open dm-review-insertion dm-review-nested-insertion'
  widget.dataset.reviewAnchor = patch.anchorId
  return widget
}

export function renderInlineReviewWording(source: string, id: string, owner: Document, highlight?: ProposalCommentHighlight, patches: NestedWordingPatch[] = []) {
  const content = Fragment.fromArray(parseInlineReviewWording(patches.length ? source.slice(proposalParagraphPrefix(source).length) : source, id))
  const serializer = DOMSerializer.fromSchema(schema)
  const render = (fragment: Fragment) => serializer.serializeFragment(fragment, { document: owner })
  if (patches.length) {
    const result = owner.createDocumentFragment()
    const range = highlight && inlineReviewTargetRange(content, highlight.target)
    const append = (from: number, to: number, deletion?: string) => {
      if (from >= to) return
      const boundaries = range ? [range.from, range.to].filter((position) => from < position && position < to) : []
      for (const end of [...boundaries, to]) {
        const fragment = render(content.cut(from, end))
        const commented = range && from >= range.from && end <= range.to
        if (commented || deletion) {
          const span = owner.createElement('span')
          span.className = [commented ? commentClasses : '', deletion ? 'dm-review-nested-deletion' : ''].join(' ').trim()
          span.dataset.reviewAnchor = commented ? highlight!.anchorId : deletion!
          span.append(fragment)
          result.append(span)
        } else result.append(fragment)
        from = end
      }
    }
    let position = 0
    for (const patch of patches) {
      append(position, patch.from)
      append(patch.from, patch.to, patch.anchorId)
      const widget = nestedWidget(owner, patch)
      widget.dataset.proposalId = patch.id
      widget.append(renderInlineReviewWording(patch.proposal, patch.id, owner, patch.highlight, patch.children))
      result.append(widget)
      position = patch.to
    }
    append(position, content.size)
    return result
  }
  if (!highlight) return render(content)
  const range = inlineReviewTargetRange(content, highlight.target)
  const marked = owner.createElement('span')
  marked.className = commentClasses
  marked.dataset.reviewAnchor = highlight.anchorId
  marked.append(render(range ? content.cut(range.from, range.to) : content))
  const result = owner.createDocumentFragment()
  if (range) result.append(render(content.cut(0, range.from)))
  result.append(marked)
  if (range) result.append(render(content.cut(range.to)))
  return result
}

export function proposalParagraphPrefix(source: string) {
  return source.match(/^(?:\r\n|\r|\n){2}/)?.[0] ?? ''
}

/** Translate source boundaries, preserving inline Markdown marks and atoms. */
export function nestedWordingPosition(source: string, id: string, offset: number) {
  const prefix = proposalParagraphPrefix(source)
  if (offset < prefix.length || offset > source.length) return undefined
  const wording = source.slice(prefix.length)
  const position = offset - prefix.length
  let probe = 'DraftMatterWordingPosition'
  while (wording.includes(probe)) probe += 'X'
  const text = (value: string) => {
    const fragment = Fragment.fromArray(parseInlineReviewWording(value, id))
    return fragment.textBetween(0, fragment.size, '', '\uFFFC')
  }
  const marked = text(wording.slice(0, position) + probe + wording.slice(position))
  const start = marked.indexOf(probe)
  return start >= 0 && marked.replace(probe, '') === text(wording) ? start : undefined
}
