import { sourceHash } from './document'
import { extractExecutableCells, type ExecutableCell } from './executionCells'

export type PortableSourceNodeKind =
  | 'frontmatter'
  | 'heading'
  | 'list'
  | 'executable-fence'
  | 'raw-block'
  | 'output'
  | 'review-section'
  | 'unknown'
  | 'text'
  | 'blank'

export interface PortableSourceNode {
  id: string
  kind: PortableSourceNodeKind
  start: number
  end: number
  raw: string
}

export type PortableSemanticNodeKind = 'citation' | 'code-cell' | 'output' | 'review-anchor' | 'raw-markdown'

export interface PortableSemanticNode {
  id: string
  kind: PortableSemanticNodeKind
  start: number
  end: number
  raw: string
  attributes: Record<string, string | string[]>
}

export interface LosslessPortableSource {
  sourceHash: string
  lineEnding: '\n' | '\r\n' | '\r' | null
  nodes: PortableSourceNode[]
  semanticNodes: PortableSemanticNode[]
}

function sourceLines(source: string) {
  return source.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g)?.filter((line) => line.length > 0) ?? []
}

function lineContent(line: string) {
  return line.replace(/(?:\r\n|\n|\r)$/, '')
}

function fenceEnd(lines: string[], start: number, marker: string) {
  const character = marker[0]
  const closing = new RegExp(`^[ \\t]*\\${character}{${marker.length},}[ \\t]*$`)
  for (let index = start + 1; index < lines.length; index += 1) {
    if (closing.test(lineContent(lines[index]))) return index + 1
  }
  return lines.length
}

function markerEnd(lines: string[], start: number, marker: string) {
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lineContent(lines[index]).includes(marker)) return index + 1
  }
  return lines.length
}

function divEnd(lines: string[], start: number) {
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^:{3,}[ \t]*$/.test(lineContent(lines[index]))) return index + 1
  }
  return lines.length
}

function classifyLine(line: string): PortableSourceNodeKind {
  if (!line.trim()) return 'blank'
  if (/^#{1,6}[ \t]+\S/.test(line)) return 'heading'
  if (/^(?:[ \t]*[-+*]|[ \t]*\d+[.)])[ \t]+\S/.test(line) || /^:[ \t]+\S/.test(line)) return 'list'
  if (/^```\{=\w+\}/.test(line) || /^:::[ \t]*\{/.test(line) || /^<\w+[\s>]/.test(line)) return 'raw-block'
  if (/\{\{<\s*[^>]+>\}\}|\.draftmatter-future/.test(line)) return 'unknown'
  return 'text'
}

function explicitId(raw: string) {
  return raw.match(/(?:^|[\s{])#([a-zA-Z][a-zA-Z0-9_.:-]*)/)?.[1]
}

function semanticNodes(source: string, nodes: PortableSourceNode[], executableCells: ExecutableCell[]): PortableSemanticNode[] {
  const semantic: PortableSemanticNode[] = []
  const literalRanges = nodes.filter((node) => node.kind === 'executable-fence' || node.kind === 'raw-block' || node.kind === 'output' || node.kind === 'review-section')
  const isLiteralRange = (start: number, end: number) => literalRanges.some((range) => start >= range.start && end <= range.end)
  let citationOrdinal = 0
  let outputOrdinal = 0
  let rawOrdinal = 0

  for (const node of nodes) {
    if (node.kind === 'executable-fence') {
      const cell = executableCells.find((candidate) => candidate.position.startOffset === node.start)
      if (!cell) continue
      semantic.push({
        id: `code:${cell.id}`,
        kind: 'code-cell',
        start: node.start,
        end: node.end,
        raw: node.raw,
        attributes: {
          language: cell.language,
          label: cell.id,
          ...(cell.classes.length ? { classes: cell.classes } : {}),
          ...Object.fromEntries(Object.entries(cell.attributes).map(([key, value]) => [key, value === true ? 'true' : value])),
        },
      })
    }

    if (node.kind === 'output') {
      outputOrdinal += 1
      const cell = node.raw.match(/<!-- dm-output:start[^>]*\bcell="([^"]+)"/)?.[1]
      semantic.push({
        id: cell ? `output:${cell}` : `output:${outputOrdinal}`,
        kind: 'output',
        start: node.start,
        end: node.end,
        raw: node.raw,
        attributes: cell ? { cell } : {},
      })
    }

    if (node.kind === 'raw-block' || node.kind === 'unknown') {
      rawOrdinal += 1
      const label = explicitId(node.raw)
      semantic.push({
        id: label ? `raw:${label}` : `raw:${rawOrdinal}`,
        kind: 'raw-markdown',
        start: node.start,
        end: node.end,
        raw: node.raw,
        attributes: label ? { label } : {},
      })
    }
  }

  const citationPattern = /\[([^\]\r\n]*@[a-zA-Z0-9_:.+-]+[^\]\r\n]*)\](?:\{\.narrative-citation\})?/g
  for (const match of source.matchAll(citationPattern)) {
    const start = match.index ?? 0
    if (isLiteralRange(start, start + match[0].length)) continue
    citationOrdinal += 1
    const citekeys = [...match[1].matchAll(/@([a-zA-Z0-9_:.+-]+)/g)].map((key) => key[1])
    semantic.push({
      id: `citation:${citationOrdinal}`,
      kind: 'citation',
      start,
      end: start + match[0].length,
      raw: match[0],
      attributes: { citekeys },
    })
  }

  semantic.push(...reviewAnchorNodes(source, isLiteralRange))
  return semantic.sort((left, right) => left.start - right.start || left.end - right.end || left.id.localeCompare(right.id))
}

function reviewAnchorNodes(source: string, isLiteralRange: (start: number, end: number) => boolean) {
  const anchors: PortableSemanticNode[] = []
  const anchorPattern = /\[\]\{([^}\r\n]*\.dm-anchor[^}\r\n]*)\}/g
  for (const match of source.matchAll(anchorPattern)) {
    const start = match.index ?? 0
    if (isLiteralRange(start, start + match[0].length)) continue
    const label = explicitId(match[1])
    const anchor = match[1].match(/\bdata-anchor="([^"]+)"/)?.[1]
    const edge = match[1].match(/\bdata-edge="([^"]+)"/)?.[1]
    const affinity = match[1].match(/\bdata-affinity="([^"]+)"/)?.[1]
    anchors.push({
      id: label ? `anchor:${label}` : `anchor:${anchors.length + 1}`,
      kind: 'review-anchor',
      start,
      end: start + match[0].length,
      raw: match[0],
      attributes: { ...(label ? { label } : {}), ...(anchor ? { anchor } : {}), ...(edge ? { edge } : {}), ...(affinity ? { affinity } : {}) },
    })
  }

  return anchors
}

type BlockKind = PortableSourceNodeKind | 'fence'
type Block = { kind: BlockKind; start: number; end: number; raw: string }

function* portableBlocks(source: string): Generator<Block> {
  const lines = sourceLines(source)
  let index = 0
  let offset = 0
  while (index < lines.length) {
    const line = lineContent(lines[index])
    let kind: BlockKind
    let end = index + 1
    if (index === 0 && line === '---') {
      const closing = lines.slice(1).findIndex((candidate) => lineContent(candidate) === '---')
      end = closing < 0 ? lines.length : closing + 2
      kind = 'frontmatter'
    } else if (/^:{5,}[ \t]+\{\.draftmatter-reviews\b/.test(line)) {
      kind = 'review-section'
      end = lines.length
    } else if (line.includes('<!-- dm-output:start')) {
      kind = 'output'
      end = markerEnd(lines, index, '<!-- dm-output:end -->')
    } else if (/^:{3,}[ \t]*\{/.test(line)) {
      kind = 'raw-block'
      end = divEnd(lines, index)
    } else {
      const fence = line.match(/^[ \t]*(`{3,}|~{3,})/)
      if (fence) {
        kind = 'fence'
        end = fenceEnd(lines, index, fence[1])
      } else {
        kind = classifyLine(line)
      }
    }
    const raw = lines.slice(index, end).join('')
    yield { kind, start: offset, end: offset + raw.length, raw }
    offset += raw.length
    index = end
  }
}

function isRawFence(raw: string) {
  return /^[ \t]*(?:`{3,}|~{3,})[^\S\r\n]*\{=\w+\}/.test(raw)
}

/** Resolving prose anchors does not require indexing code cells unless a candidate actually occurs in a fence. */
export function portableReviewAnchors(source: string): PortableSemanticNode[] {
  if (!source.includes('.dm-anchor')) return []
  const literal: Block[] = []
  let executableStarts: Set<number> | undefined
  for (const block of portableBlocks(source)) {
    if (!block.raw.includes('.dm-anchor')) continue
    if (block.kind === 'fence') {
      if (!isRawFence(block.raw)) {
        executableStarts ??= new Set(extractExecutableCells(source).cells.map((cell) => cell.position.startOffset))
        if (!executableStarts.has(block.start)) continue
      }
    } else if (block.kind !== 'raw-block' && block.kind !== 'output' && block.kind !== 'review-section') continue
    literal.push(block)
  }
  return reviewAnchorNodes(source, (start, end) => literal.some((range) => start >= range.start && end <= range.end))
}

export function parseLosslessPortableSource(source: string): LosslessPortableSource {
  const executableCells = extractExecutableCells(source).cells
  const executableStarts = new Set(executableCells.map((cell) => cell.position.startOffset))
  const nodes: PortableSourceNode[] = []
  for (const block of portableBlocks(source)) {
    let kind: PortableSourceNodeKind
    if (block.kind === 'fence') {
      kind = executableStarts.has(block.start) ? 'executable-fence' : isRawFence(block.raw) ? 'raw-block' : 'text'
    } else {
      kind = block.kind
    }
    nodes.push({ ...block, kind, id: `dm-raw-${sourceHash(block.raw).slice(6)}-${block.start}` })
  }

  return {
    sourceHash: sourceHash(source),
    lineEnding: source.includes('\r\n') ? '\r\n' : source.includes('\n') ? '\n' : source.includes('\r') ? '\r' : null,
    nodes,
    semanticNodes: semanticNodes(source, nodes, executableCells),
  }
}

export function serializeLosslessPortableSource(document: LosslessPortableSource) {
  return document.nodes.map((node) => node.raw).join('')
}

export function insertPortableSource(document: LosslessPortableSource, offset: number, raw: string) {
  const source = serializeLosslessPortableSource(document)
  if (!Number.isInteger(offset) || offset < 0 || offset > source.length) throw new RangeError('Portable source insertion offset is outside the document.')
  return parseLosslessPortableSource(`${source.slice(0, offset)}${raw}${source.slice(offset)}`)
}

export function replacePortableSemanticNode(document: LosslessPortableSource, id: string, raw: string) {
  const node = document.semanticNodes.find((candidate) => candidate.id === id)
  if (!node) throw new Error(`Portable semantic node ${id} was not found.`)

  const source = serializeLosslessPortableSource(document)
  const updated = parseLosslessPortableSource(`${source.slice(0, node.start)}${raw}${source.slice(node.end)}`)
  const replacement = updated.semanticNodes.find((candidate) => candidate.id === id && candidate.kind === node.kind)
  if (!replacement) throw new Error(`Replacement for ${id} must remain a ${node.kind} node with the same identity.`)
  return updated
}
