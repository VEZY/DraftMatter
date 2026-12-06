interface InlineCandidate {
  index: number
  raw: string
  kind: 'escape' | 'hard-break' | 'anchor' | 'published-value' | 'citation' | 'link' | 'strong-emphasis' | 'strong' | 'emphasis' | 'code' | 'math' | 'cross-reference' | 'footnote'
  match: RegExpMatchArray
}

const inlinePatterns: Array<[InlineCandidate['kind'], RegExp]> = [
  ['escape', /\\[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/],
  ['hard-break', / {2,}\r?\n|\\\r?\n/],
  ['anchor', /\[\]\{[^}\r\n]*\.dm-anchor[^}\r\n]*\}/],
  ['published-value', /\{\{([A-Za-z][A-Za-z0-9_.:-]{0,127})\}\}/],
  ['citation', /\[[^\]\r\n]*@[a-zA-Z0-9_:.+-]+[^\]\r\n]*\](?:\{\.narrative-citation\})?/],
  ['link', /\[([^\]\r\n]+)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)/],
  ['strong-emphasis', /\*\*\*([^*\r\n]+)\*\*\*/],
  ['strong', /\*\*([^*\r\n]+)\*\*|__([^_\r\n]+)__/],
  ['emphasis', /\*([^*\r\n]+)\*|_([^_\r\n]+)_/],
  ['code', /`([^`\r\n]+)`/],
  ['math', /\$([^$\r\n]+)\$/],
  ['footnote', /\[\^([a-zA-Z0-9_.:-]+)\]/],
  ['cross-reference', /@((?:fig|tbl|eq|sec)-[a-zA-Z0-9](?:[a-zA-Z0-9_.:-]*[a-zA-Z0-9])?)/],
]

export function nextInlineCandidate(value: string): InlineCandidate | undefined {
  const candidates = inlinePatterns.flatMap<InlineCandidate>(([kind, pattern]) => {
    const match = value.match(pattern)
    return match && match.index !== undefined ? [{ index: match.index, raw: match[0], kind, match }] : []
  })
  return candidates.sort((left, right) => left.index - right.index || inlinePatterns.findIndex(([kind]) => kind === left.kind) - inlinePatterns.findIndex(([kind]) => kind === right.kind))[0]
}

export const reviewParagraphBreaks = /\r\n\r\n|\n\n|\r\r/g

export function proposalParagraphPrefix(source: string) {
  return source.match(/^(?:\r\n\r\n|\n\n|\r\r)/)?.[0] ?? ''
}
