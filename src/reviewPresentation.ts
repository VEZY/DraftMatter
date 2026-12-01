import { parseStructuredManuscript } from './structuredManuscript'
import { retainedOutputPresentation } from './retainedOutputPresentation'
import { parseDisplayEquation } from './displayEquation'

export function reviewEquation(source: string) {
  const text = source.trim()
  if (!text.startsWith('$')) return
  const lines = text.split(/\r\n|\n|\r/)
  const display = parseDisplayEquation(lines, 0)
  if (display?.closed && (display.end === lines.length || (display.end === lines.length - 1 && /^:\s/.test(lines[display.end])))) {
    return { tex: display.tex, display: true }
  }
  const inline = /^\$(?!\$)([^\r\n]+)\$$/.exec(text)
  if (inline) return { tex: inline[1], display: false }
}

export function deletedObjectLabel(source: string) {
  const text = source.trim()
  if (text.startsWith('<!-- dm-output:start') && text.endsWith('<!-- dm-output:end -->')) {
    const output = retainedOutputPresentation(text)
    const kind = output.kind === 'image' ? 'Figure' : output.kind === 'table' ? 'Table' : 'Output'
    const title = output.caption || output.alt || output.label
    return title ? `${kind} · ${title}` : kind
  }
  if (text.startsWith('$$') && reviewEquation(text)?.display) return 'Display equation'
}
function readableFallback(source: string) {
  return source
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-+*]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~$]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Produces a quiet rendered label for portable proposal source. */
export function reviewProposalText(proposal: string) {
  const source = proposal.trim()
  if (!source) return ''
  try {
    const document = parseStructuredManuscript(source).document
    const rendered = document.textBetween(0, document.content.size, ' ', ' ').replace(/\s+/g, ' ').trim()
    return rendered || readableFallback(source)
  } catch {
    return readableFallback(source)
  }
}
