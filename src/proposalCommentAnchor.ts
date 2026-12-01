import { nextInlineCandidate, proposalParagraphPrefix, reviewParagraphBreaks } from './inlineMarkdownTokens'
import type { ReviewProposalTarget } from './reviewMarkup'

interface TextSpan {
  start: number
  source: string
  rendered: string
  plain?: boolean
}

function* inlineSpans(source: string, base: number): Generator<TextSpan> {
  let index = 0
  while (index < source.length) {
    const rest = source.slice(index)
    const token = nextInlineCandidate(rest)
    const plain = rest.slice(0, token?.index)
    if (plain) yield { start: base + index, source: plain, rendered: plain.replace(/\r?\n/g, ' '), plain: true }
    if (!token) break
    const start = base + index + token.index
    const { kind, raw, match } = token
    if (kind === 'strong-emphasis' || kind === 'strong' || kind === 'emphasis') {
      const delimiter = kind === 'strong-emphasis' ? 3 : kind === 'strong' ? 2 : 1
      yield* inlineSpans(match[1] ?? match[2], start + delimiter)
    } else {
      // Portable anchors can wrap a whole link or code span but cannot split its syntax.
      let rendered = '\uFFFC'
      if (kind === 'escape') rendered = raw.slice(1)
      if (kind === 'code') rendered = match[1]
      if (kind === 'link') rendered = [...inlineSpans(match[1], start + 1)].map(span => span.rendered).join('')
      yield { start, source: raw, rendered }
    }
    index += token.index + raw.length
  }
}

/** Translate the rendered selection into a range in the unchanged Markdown proposal. */
export function acceptedProposalCommentRange(proposal: string, target: ReviewProposalTarget) {
  const prefix = proposalParagraphPrefix(proposal).length
  const body = proposal.slice(prefix)
  let start = 0
  const spans: TextSpan[] = []
  for (const match of body.matchAll(reviewParagraphBreaks)) {
    for (const span of inlineSpans(body.slice(start, match.index), start + prefix)) spans.push(span)
    spans.push({ start: match.index + prefix, source: match[0], rendered: '\uFFFC' })
    start = match.index + match[0].length
  }
  for (const span of inlineSpans(body.slice(start), start + prefix)) spans.push(span)
  const rendered = spans.map(span => span.rendered).join('')
  let from = target.from, to = target.to
  if (rendered.slice(from, to) !== target.quote) {
    from = rendered.indexOf(target.quote)
    if (from < 0 || from !== rendered.lastIndexOf(target.quote)) return
    to = from + target.quote.length
  }

  let offset = 0, sourceStart: number | undefined, sourceEnd: number | undefined
  for (const span of spans) {
    const boundary = (index: number) => {
      if (index === 0) return span.start
      if (index === span.rendered.length) return span.start + span.source.length
      if (!span.plain) return
      if (span.source.length === span.rendered.length) return span.start + index
      return span.start + (span.source.match(/\r\n|[\s\S]/g) ?? []).slice(0, index).join('').length
    }
    const next = offset + span.rendered.length
    if (offset <= from && from < next) sourceStart = boundary(from - offset)
    if (offset < to && to <= next) sourceEnd = boundary(to - offset)
    offset = next
  }
  if (sourceStart !== undefined && sourceEnd !== undefined) return { start: sourceStart, end: sourceEnd }
}
