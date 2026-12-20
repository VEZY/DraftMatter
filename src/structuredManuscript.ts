import { Fragment, type Mark, type Node as ProseMirrorNode } from 'prosemirror-model'
import { parseCitationCluster, serializeCitationCluster } from './citation'
import { formatCrossReferenceTarget } from './crossReference'
import { nextInlineCandidate, reviewParagraphBreaks } from './inlineMarkdownTokens'
import { parseDisplayEquation } from './displayEquation'
import { sourceHash } from './document'
import { extractExecutableCells, type ExecutionLanguage } from './executionCells'
import { executionTableFromHtml } from './outputRenderer'
import { inferPublishedValueLanguage } from './publishedValueHints'
import { parseRetainedPublishedValues, publishedValueNamesInMarkup, type RetainedPublishedValue } from './publishedValues'
import { manuscriptSchema } from './manuscriptSchema'
import { parseReviewMarkup, type ReviewProposalTarget } from './reviewMarkup'
import { isPipeTableSeparator, parseTableCaptionLine, pipeTableAlignments, pipeTableCells } from './tableSyntax'
import type { CitationItem, DocumentDiagnostic } from './types'
import { parseMarkdownImage, standaloneImagePattern } from './imageMarkdown'

interface SourceLine {
  raw: string
  content: string
}

export interface StructuredManuscriptMetadata {
  frontmatter?: string
  reviewSection?: string
  lineEnding: '\n' | '\r\n' | '\r'
  originalSource: string
  originalDocumentJson: unknown
  originalBlocks?: Array<{ id: string | null; source: string; documentJson: unknown }>
}

export interface StructuredManuscript {
  document: ProseMirrorNode
  metadata: StructuredManuscriptMetadata
  diagnostics: DocumentDiagnostic[]
}

function sourceLines(source: string): SourceLine[] {
  return (source.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g) ?? [])
    .filter((raw) => raw.length > 0)
    .map((raw) => ({ raw, content: raw.replace(/(?:\r\n|\n|\r)$/, '') }))
}

function sourceLineEnding(source: string): StructuredManuscriptMetadata['lineEnding'] {
  if (source.includes('\r\n')) return '\r\n'
  if (source.includes('\r')) return '\r'
  return '\n'
}

function nodeId(kind: string, raw: string, ordinal: number) {
  return `dm-${kind}-${sourceHash(raw).slice('fnv1a:'.length)}-${ordinal}`
}

function text(value: string, marks: readonly Mark[] = []) {
  return value ? manuscriptSchema.text(value, marks) : null
}

function marked(nodes: ProseMirrorNode[], mark: Mark) {
  return nodes.map((node) => node.mark([...node.marks, mark]))
}

function inlineNodes(
  value: string,
  idPrefix: string,
  publishedValues: Record<string, RetainedPublishedValue>,
  publishedValueLanguages: Record<string, ExecutionLanguage | undefined>,
): ProseMirrorNode[] {
  const nodes: ProseMirrorNode[] = []
  let remaining = value
  let ordinal = 0
  while (remaining) {
    const candidate = nextInlineCandidate(remaining)
    if (!candidate) {
      const plain = text(remaining.replace(/\r?\n/g, ' '))
      if (plain) nodes.push(plain)
      break
    }
    if (candidate.index > 0) {
      const plain = text(remaining.slice(0, candidate.index).replace(/\r?\n/g, ' '))
      if (plain) nodes.push(plain)
    }
    ordinal += 1
    const id = `${idPrefix}-${candidate.kind}-${ordinal}`
    if (candidate.kind === 'escape') {
      nodes.push(manuscriptSchema.text(candidate.raw.slice(1)))
    } else if (candidate.kind === 'hard-break') {
      nodes.push(manuscriptSchema.nodes.hard_break.createChecked())
    } else if (candidate.kind === 'anchor') {
      const attributes = candidate.raw.slice(candidate.raw.indexOf('{') + 1, -1)
      nodes.push(manuscriptSchema.nodes.review_anchor.createChecked({
        id: attributes.match(/(?:^|\s)#([a-zA-Z][\w.:-]*)/)?.[1] ?? id,
        anchorId: attributes.match(/\bdata-anchor="([^"]+)"/)?.[1] ?? id,
        edge: attributes.match(/\bdata-edge="(start|end|point)"/)?.[1] ?? 'point',
        affinity: attributes.match(/\bdata-affinity="([^"]+)"/)?.[1] ?? 'after',
        sourceAttributes: attributes,
      }))
    } else if (candidate.kind === 'published-value') {
      const name = candidate.match[1]
      const retained = publishedValues[name]
      nodes.push(manuscriptSchema.nodes.published_value.createChecked({
        id,
        name,
        rendered: retained?.rendered ?? 'Value unavailable',
        cellId: retained?.provenance.cellId ?? null,
        status: retained ? 'current' : 'missing',
        language: retained?.provenance.language ?? publishedValueLanguages[name] ?? null,
      }))
    } else if (candidate.kind === 'citation') {
      const items = parseCitationCluster(candidate.raw)
      const keys = items.map((item) => item.citekey)
      nodes.push(manuscriptSchema.nodes.citation.createChecked({
        id,
        keys,
        items,
        rendered: `(${keys.join('; ')})`,
      }))
    } else if (candidate.kind === 'link') {
      const mark = manuscriptSchema.marks.link.create({ href: candidate.match[2], title: candidate.match[3] || null })
      nodes.push(...marked(inlineNodes(candidate.match[1], id, publishedValues, publishedValueLanguages), mark))
    } else if (candidate.kind === 'strong-emphasis') {
      const inner = inlineNodes(candidate.match[1], id, publishedValues, publishedValueLanguages)
      nodes.push(...marked(marked(inner, manuscriptSchema.marks.strong.create()), manuscriptSchema.marks.emphasis.create()))
    } else if (candidate.kind === 'strong') {
      nodes.push(...marked(inlineNodes(candidate.match[1] ?? candidate.match[2], id, publishedValues, publishedValueLanguages), manuscriptSchema.marks.strong.create()))
    } else if (candidate.kind === 'emphasis') {
      nodes.push(...marked(inlineNodes(candidate.match[1] ?? candidate.match[2], id, publishedValues, publishedValueLanguages), manuscriptSchema.marks.emphasis.create()))
    } else if (candidate.kind === 'code') {
      const code = text(candidate.match[1], [manuscriptSchema.marks.code.create()])
      if (code) nodes.push(code)
    } else if (candidate.kind === 'math') {
      nodes.push(manuscriptSchema.nodes.equation_inline.createChecked({ id, tex: candidate.match[1] }))
    } else if (candidate.kind === 'footnote') {
      nodes.push(manuscriptSchema.nodes.footnote_reference.createChecked({ id, label: candidate.match[1] }))
    } else {
      nodes.push(manuscriptSchema.nodes.cross_reference.createChecked({ id, target: candidate.match[1], rendered: formatCrossReferenceTarget(candidate.match[1]) }))
    }
    remaining = remaining.slice(candidate.index + candidate.raw.length)
  }
  return nodes
}

function paragraph(id: string, value: string, publishedValues: Record<string, RetainedPublishedValue>, publishedValueLanguages: Record<string, ExecutionLanguage | undefined>) {
  return manuscriptSchema.nodes.paragraph.createChecked({ id, section: null }, inlineNodes(value, id, publishedValues, publishedValueLanguages))
}

export function figureCaptionNode(
  id: string, markdown: string,
  publishedValues: Record<string, RetainedPublishedValue> = {},
  publishedValueLanguages: Record<string, ExecutionLanguage | undefined> = {},
) {
  return manuscriptSchema.nodes.caption.createChecked({ id }, inlineNodes(markdown, id, publishedValues, publishedValueLanguages))
}

/** A proposal is inline Markdown and its surrounding spaces belong to the manuscript. */
export function parseInlineReviewWording(source: string, id: string) {
  const nodes: ProseMirrorNode[] = []
  let start = 0
  for (const match of source.matchAll(reviewParagraphBreaks)) {
    nodes.push(...inlineNodes(source.slice(start, match.index), id + '-' + start, {}, {}))
    nodes.push(manuscriptSchema.nodes.hard_break.create({ paragraph: true }))
    start = match.index + match[0].length
  }
  nodes.push(...inlineNodes(source.slice(start), start ? id + '-' + start : id, {}, {}))
  return nodes
}

export function inlineReviewTargetRange(content: Fragment, target: ReviewProposalTarget) {
  if (target.to <= content.size && content.textBetween(target.from, target.to, '', '\uFFFC') === target.quote) {
    return { from: target.from, to: target.to }
  }
  // Locate a uniquely identifiable quote after wording was added before it.
  let position = 0
  let rendered = ''
  content.forEach((node) => {
    rendered += node.isText ? node.text : '\uFFFC'
    position += node.nodeSize
  })
  if (rendered.length !== position) return undefined
  const from = rendered.indexOf(target.quote)
  if (from < 0 || from !== rendered.lastIndexOf(target.quote)) return undefined
  return { from, to: from + target.quote.length }
}

function closingFence(lines: SourceLine[], start: number, marker: string) {
  const close = new RegExp(`^[ \\t]*\\${marker[0]}{${marker.length},}[ \\t]*$`)
  for (let index = start + 1; index < lines.length; index += 1) if (close.test(lines[index].content)) return index + 1
  return lines.length
}

function closingDiv(lines: SourceLine[], start: number) {
  const length = lines[start].content.match(/^(:{3,})/)?.[1].length ?? 3
  const close = new RegExp(`^:{${length},}[ \\t]*$`)
  for (let index = start + 1; index < lines.length; index += 1) if (close.test(lines[index].content)) return index + 1
  return lines.length
}

function outputEnd(lines: SourceLine[], start: number) {
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].content.includes('<!-- dm-output:end -->')) return index + 1
  }
  return lines.length
}

function isBlockStart(lines: SourceLine[], index: number) {
  const value = lines[index]?.content ?? ''
  return !value.trim()
    || /^#{1,6}\s+/.test(value)
    || /^[ \t]*(`{3,}|~{3,})/.test(value)
    || value.includes('<!-- dm-output:start')
    || /^:{3,}\s*\{/.test(value)
    || /^\s*>/.test(value)
    || /^\s*(?:[-+*]|\d+[.)])\s+/.test(value)
    || /^\s*\[\^[^\]]+\]:/.test(value)
    || /^\s*\$\$/.test(value)
    || standaloneImagePattern.test(value)
    || /^\s*(?:---+|\*\*\*+)\s*$/.test(value)
    || /^\s*</.test(value)
    || /\{\{<\s*/.test(value)
    || Boolean(lines[index + 1] && isPipeTableSeparator(lines[index + 1].content))
}

function parseCodeAttributes(cell: ReturnType<typeof extractExecutableCells>['cells'][number]) {
  return Object.fromEntries(Object.entries(cell.attributes).map(([key, value]) => [key, value]))
}

function parseBlocks(
  lines: SourceLine[],
  diagnostics: DocumentDiagnostic[],
  ordinalRef: { value: number },
  publishedValues: Record<string, RetainedPublishedValue>,
  publishedValueLanguages: Record<string, ExecutionLanguage | undefined>,
  rawBlocks?: Map<ProseMirrorNode, string>,
): ProseMirrorNode[] {
  const blocks: ProseMirrorNode[] = []
  const contents = lines.map((line) => line.content)
  let index = 0
  let blockStart = 0
  let recordedBlocks = 0
  const recordRawBlock = () => {
    if (blocks.length > recordedBlocks) {
      rawBlocks?.set(blocks[blocks.length - 1], lines.slice(blockStart, index).map((line) => line.raw).join(''))
      recordedBlocks = blocks.length
    }
    blockStart = index
  }
  const id = (kind: string, raw: string) => nodeId(kind, raw, ++ordinalRef.value)

  while (index < lines.length) {
    recordRawBlock()
    if (!lines[index].content.trim()) {
      index += 1
      continue
    }
    const value = lines[index].content

    const heading = value.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      const raw = lines[index].raw
      const attributeCandidate = heading[2].match(/^(.*?)(?:\s+\{([^}\r\n]+)\})$/)
      const attributed = attributeCandidate && /(?:^|\s)(?:#[a-zA-Z]|\.[a-zA-Z]|[a-zA-Z][\w-]*=)/.test(attributeCandidate[2])
        ? attributeCandidate
        : null
      const title = attributed?.[1] ?? heading[2]
      const sourceAttributes = attributed?.[2] ?? null
      const label = sourceAttributes?.match(/(?:^|\s)#([a-zA-Z][\w.:-]*)/)?.[1] ?? null
      blocks.push(manuscriptSchema.nodes.heading.createChecked({
        id: id('heading', raw),
        level: heading[1].length,
        section: null,
        label,
        sourceAttributes,
      }, inlineNodes(title, `heading-${ordinalRef.value}`, publishedValues, publishedValueLanguages)))
      index += 1
      continue
    }

    if (value.includes('<!-- dm-output:start')) {
      const end = outputEnd(lines, index)
      const raw = lines.slice(index, end).map((line) => line.raw).join('')
      const cellId = raw.match(/\bcell="([^"]+)"/)?.[1] ?? id('output-cell', raw)
      const runHash = raw.match(/\brun="([^"]+)"/)?.[1] ?? null
      const kind = /!\[[^\]]*\]\([^)]+\)/.test(raw)
        ? 'image'
        : /\|[^\n]+\|/.test(raw) || executionTableFromHtml(raw)
          ? 'table'
          : 'markdown'
      blocks.push(manuscriptSchema.nodes.output_block.createChecked({ id: id('output', raw), cellId, kind, markdown: raw, runHash }))
      index = end
      continue
    }

    const fence = value.match(/^[ \t]*(`{3,}|~{3,})(.*)$/)
    if (fence) {
      const end = closingFence(lines, index, fence[1])
      const raw = lines.slice(index, end).map((line) => line.raw).join('')
      const extracted = extractExecutableCells(raw)
      diagnostics.push(...extracted.diagnostics)
      const cell = extracted.cells[0]
      if (cell) {
        blocks.push(manuscriptSchema.nodes.code_cell.createChecked({
          id: cell.id,
          language: cell.language,
          code: cell.source,
          outputKind: typeof cell.attributes.output === 'string' ? cell.attributes.output : null,
          status: 'stale',
          attributes: parseCodeAttributes(cell),
        }))
      } else {
        blocks.push(manuscriptSchema.nodes.raw_block.createChecked({ id: id('raw', raw), raw, format: 'code' }))
      }
      index = end
      continue
    }

    if (/^:{3,}\s*\{/.test(value)) {
      const end = closingDiv(lines, index)
      const raw = lines.slice(index, end).map((line) => line.raw).join('')
      blocks.push(manuscriptSchema.nodes.raw_block.createChecked({ id: id('raw', raw), raw, format: 'pandoc-div' }))
      index = end
      continue
    }

    if (/^\s*</.test(value) || /\{\{<\s*/.test(value)) {
      const raw = lines[index].raw
      blocks.push(manuscriptSchema.nodes.raw_block.createChecked({ id: id('raw', raw), raw, format: value.trimStart().startsWith('<') ? 'html' : 'quarto' }))
      index += 1
      continue
    }

    if (/^\s*>/.test(value)) {
      const quoted: SourceLine[] = []
      while (index < lines.length && /^\s*>/.test(lines[index].content)) {
        const content = lines[index].content.replace(/^\s*>\s?/, '')
        const ending = lines[index].raw.slice(lines[index].content.length)
        quoted.push({ content, raw: `${content}${ending}` })
        index += 1
      }
      const children = parseBlocks(quoted, diagnostics, ordinalRef, publishedValues, publishedValueLanguages)
      blocks.push(manuscriptSchema.nodes.blockquote.createChecked({ id: id('quote', quoted.map((line) => line.raw).join('')) }, children.length ? children : [paragraph(id('paragraph', ''), '', publishedValues, publishedValueLanguages)]))
      continue
    }

    const listMatch = value.match(/^\s*([-+*]|\d+[.)])\s+(.+)$/)
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[1])
      const items: ProseMirrorNode[] = []
      const order = ordered ? Number.parseInt(listMatch[1], 10) : 1
      const indentation = (line: string) => line.match(/^[ \t]*/)?.[0].replaceAll('\t', '    ').length ?? 0
      const baseIndent = indentation(value)
      while (index < lines.length) {
        const item = lines[index].content.match(/^([ \t]*)([-+*]|\d+[.)])([ \t]+)(.+)$/)
        if (!item || indentation(lines[index].content) !== baseIndent || /^\d/.test(item[2]) !== ordered) break
        const itemId = id('list-item', lines[index].raw)
        const contentIndent = baseIndent + item[2].length + item[3].length
        const firstEnding = lines[index].raw.slice(lines[index].content.length)
        const task = /^\[([ \txX])\](?:[ \t]+|$)/.exec(item[4])
        const firstContent = task ? item[4].slice(task[0].length) : item[4]
        const itemLines: SourceLine[] = [{ content: firstContent, raw: `${firstContent}${firstEnding}` }]
        index += 1
        while (index < lines.length) {
          const line = lines[index]
          if (!line.content.trim()) {
            itemLines.push(line)
            index += 1
            continue
          }
          const indent = indentation(line.content)
          if (indent < contentIndent) {
            if (!itemLines.at(-1)?.content.trim() || isBlockStart(lines, index)) break
            // CommonMark permits lazy paragraph continuation within a list item.
            itemLines.push(line)
          } else {
            const expanded = line.content.replace(/^[ \t]*/, (prefix) => prefix.replaceAll('\t', '    '))
            const content = expanded.slice(contentIndent)
            itemLines.push({ content, raw: `${content}${line.raw.slice(line.content.length)}` })
          }
          index += 1
        }
        const children = parseBlocks(itemLines, diagnostics, ordinalRef, publishedValues, publishedValueLanguages)
        if (children[0]?.type !== manuscriptSchema.nodes.paragraph) children.unshift(paragraph(`${itemId}-paragraph`, '', publishedValues, publishedValueLanguages))
        items.push(manuscriptSchema.nodes.list_item.createChecked({ id: itemId, checked: task ? task[1].toLowerCase() === 'x' : null }, children))
      }
      const listType = ordered ? manuscriptSchema.nodes.ordered_list : manuscriptSchema.nodes.bullet_list
      blocks.push(listType.createChecked(ordered ? { id: id('list', String(order)), order } : { id: id('list', '-') }, items))
      continue
    }

    if (lines[index + 1] && isPipeTableSeparator(lines[index + 1].content)) {
      const rows: ProseMirrorNode[] = []
      const tableStart = index
      const headerValues = pipeTableCells(value)
      const alignments = pipeTableAlignments(lines[index + 1].content)
      const headerCells = headerValues.map((cell, cellIndex) => manuscriptSchema.nodes.table_header.createChecked(
        { id: id('table-header', `${cellIndex}:${cell}`), colspan: 1, rowspan: 1, colwidth: null, alignment: alignments[cellIndex] ?? null },
        [paragraph(id('table-paragraph', cell), cell, publishedValues, publishedValueLanguages)],
      ))
      rows.push(manuscriptSchema.nodes.table_row.createChecked({ id: id('table-row', value) }, headerCells))
      index += 2
      while (index < lines.length && /\|/.test(lines[index].content) && lines[index].content.trim()) {
        const values = pipeTableCells(lines[index].content)
        const cells = values.map((cell, cellIndex) => manuscriptSchema.nodes.table_cell.createChecked(
          { id: id('table-cell', `${cellIndex}:${cell}`), colspan: 1, rowspan: 1, colwidth: null, alignment: alignments[cellIndex] ?? null },
          [paragraph(id('table-paragraph', cell), cell, publishedValues, publishedValueLanguages)],
        ))
        rows.push(manuscriptSchema.nodes.table_row.createChecked({ id: id('table-row', lines[index].raw) }, cells))
        index += 1
      }
      let captionMarkdown = ''
      let sourceAttributes: string | null = null
      let label: string | null = null
      const captionLine = parseTableCaptionLine(lines[index]?.content ?? '')
      if (captionLine) {
        captionMarkdown = captionLine.captionMarkdown
        sourceAttributes = captionLine.sourceAttributes
        label = captionLine.label
        index += 1
      }
      const tableRaw = lines.slice(tableStart, index).map((line) => line.raw).join('')
      blocks.push(manuscriptSchema.nodes.table.createChecked({
        id: id('table', tableRaw),
        captionMarkdown,
        label,
        sourceAttributes,
      }, rows))
      continue
    }

    const footnote = value.match(/^\s*\[\^([^\]]+)\]:\s*(.*)$/)
    if (footnote) {
      blocks.push(manuscriptSchema.nodes.footnote_definition.createChecked({ id: id('footnote', lines[index].raw), label: footnote[1], contentMarkdown: footnote[2] }))
      index += 1
      continue
    }

    const equation = parseDisplayEquation(contents, index)
    if (equation) {
      const captionLine = equation.closed ? parseTableCaptionLine(lines[equation.end]?.content ?? '') : null
      if (!equation.closed) {
        const raw = lines.slice(index, equation.end).map((line) => line.raw).join('')
        blocks.push(manuscriptSchema.nodes.raw_block.createChecked({ id: id('raw', raw), raw, format: 'unclosed-equation' }))
        diagnostics.push({ code: 'equation-unclosed', level: 'warning', message: 'An unclosed display equation was preserved as editable raw source.' })
      } else {
        blocks.push(manuscriptSchema.nodes.equation_block.createChecked({
          id: id('equation', equation.tex),
          tex: equation.tex,
          label: equation.label ?? null,
          captionMarkdown: captionLine?.captionMarkdown ?? '',
          sourceAttributes: equation.sourceAttributes ?? null,
        }))
      }
      index = equation.end + (captionLine ? 1 : 0)
      continue
    }

    const image = parseMarkdownImage(value)
    if (image) {
      const imageId = id('image', lines[index].raw)
      const sourceAttributes = image.attributes
      // Older DraftMatter figures placed the caption on a separate colon line
      // and used the brackets for alt text. Read both forms, emit only Pandoc.
      const legacyCaption = lines[index + 1]?.content.match(/^:\s+(.+)/)?.[1]
      const caption = legacyCaption ?? image.captionMarkdown
      const label = sourceAttributes?.match(/(?:^|\s)#([a-zA-Z][\w.:-]*)/)?.[1] ?? null
      const content = [manuscriptSchema.nodes.image.createChecked({
        id: imageId,
        src: image.source,
        alt: image.explicitAlt ?? (legacyCaption ? image.alt : null),
        title: image.title,
        label,
        sourceAttributes,
      })]
      if (caption) content.push(figureCaptionNode(`${imageId}-caption`, caption, publishedValues, publishedValueLanguages))
      blocks.push(manuscriptSchema.nodes.figure.createChecked({ id: id('figure', lines[index].raw) }, content))
      index += legacyCaption ? 2 : 1
      continue
    }

    if (/^\s*(?:---+|\*\*\*+)\s*$/.test(value)) {
      blocks.push(manuscriptSchema.nodes.horizontal_rule.createChecked({ id: id('rule', lines[index].raw) }))
      index += 1
      continue
    }

    const paragraphLines = [lines[index].content]
    const rawLines = [lines[index].raw]
    index += 1
    while (index < lines.length && !isBlockStart(lines, index)) {
      paragraphLines.push(lines[index].content)
      rawLines.push(lines[index].raw)
      index += 1
    }
    const raw = rawLines.join('')
    blocks.push(paragraph(id('paragraph', raw), paragraphLines.join('\n'), publishedValues, publishedValueLanguages))
  }
  recordRawBlock()
  return blocks
}

export function parseStructuredManuscript(source: string): StructuredManuscript {
  const diagnostics: DocumentDiagnostic[] = []
  const retainedPublishedValues = parseRetainedPublishedValues(source)
  const executableCells = extractExecutableCells(source).cells
  const publishedValueLanguages = Object.fromEntries(publishedValueNamesInMarkup(source).map((name) => [
    name,
    retainedPublishedValues.values[name]?.provenance.language ?? inferPublishedValueLanguage(name, executableCells),
  ]))
  diagnostics.push(...retainedPublishedValues.diagnostics)
  const ending = sourceLineEnding(source)
  const review = parseReviewMarkup(source)
  diagnostics.push(...review.diagnostics.filter((diagnostic) => diagnostic.level !== 'info'))
  const reviewStart = review.sectionStart
  const reviewEnd = review.sectionEnd ?? source.length
  const reviewSection = reviewStart === undefined ? undefined : source.slice(reviewStart, reviewEnd)
  let body = reviewStart === undefined ? source : `${source.slice(0, reviewStart)}${source.slice(reviewEnd)}`
  let frontmatter: string | undefined
  const lines = sourceLines(body)
  if (lines[0]?.content === '---') {
    const closing = lines.slice(1).findIndex((line) => line.content === '---')
    if (closing >= 0) {
      const end = closing + 2
      frontmatter = lines.slice(0, end).map((line) => line.raw).join('')
      body = lines.slice(end).map((line) => line.raw).join('')
    } else {
      diagnostics.push({ code: 'structured-frontmatter-unclosed', level: 'error', message: 'YAML front matter is not closed and remains available in the source inspector.' })
    }
  }

  const rawBlocks = new Map<ProseMirrorNode, string>()
  const blocks = parseBlocks(sourceLines(body), diagnostics, { value: 0 }, retainedPublishedValues.values, publishedValueLanguages, rawBlocks)
  if (!blocks.length) blocks.push(paragraph('dm-empty-paragraph', '', retainedPublishedValues.values, publishedValueLanguages))
  const document = manuscriptSchema.nodes.doc.createChecked(null, blocks)
  return {
    document,
    metadata: {
      frontmatter,
      reviewSection,
      lineEnding: ending,
      originalSource: source,
      originalBlocks: blocks.map((node) => ({ id: node.attrs.id ?? null, source: rawBlocks.get(node) ?? '', documentJson: node.toJSON() })),
      originalDocumentJson: document.toJSON(),
    },
    diagnostics,
  }
}

export interface StructuredCitationCluster {
  id: string
  items: CitationItem[]
  signature: string
}

export function structuredCitationClusters(source: string | ProseMirrorNode): StructuredCitationCluster[] {
  const clusters: StructuredCitationCluster[] = []
  const document = typeof source === 'string' ? parseStructuredManuscript(source).document : source
  document.descendants((node) => {
    if (node.type === manuscriptSchema.nodes.citation) {
      const items = Array.isArray(node.attrs.items) ? node.attrs.items as CitationItem[] : []
      clusters.push({ id: String(node.attrs.id), items, signature: serializeCitationCluster(items) })
    }
    return true
  })
  return clusters
}

function escapeText(value: string) {
  return value.replace(/([\\`*_[\]])/g, '\\$1')
}

function serializeTextNode(node: ProseMirrorNode) {
  let value = escapeText(node.text ?? '')
  for (const mark of node.marks) {
    if (mark.type === manuscriptSchema.marks.code) value = `\`${node.text ?? ''}\``
    else if (mark.type === manuscriptSchema.marks.strong) value = `**${value}**`
    else if (mark.type === manuscriptSchema.marks.emphasis) value = `*${value}*`
    else if (mark.type === manuscriptSchema.marks.link) value = `[${value}](${mark.attrs.href}${mark.attrs.title ? ` "${mark.attrs.title}"` : ''})`
  }
  return value
}

function serializeInline(node: ProseMirrorNode) {
  if (node.type === manuscriptSchema.nodes.review_wording) return ''
  if (node.isText) return serializeTextNode(node)
  if (node.type === manuscriptSchema.nodes.hard_break) return node.attrs.paragraph ? '\n\n' : '  \n'
  if (node.type === manuscriptSchema.nodes.equation_inline) return `$${node.attrs.tex}$`
  if (node.type === manuscriptSchema.nodes.published_value) return `{{${node.attrs.name}}}`
  if (node.type === manuscriptSchema.nodes.citation) {
    const items = Array.isArray(node.attrs.items) ? node.attrs.items : []
    return serializeCitationCluster(items.length ? items : (node.attrs.keys as string[]).map((citekey) => ({ citekey })))
  }
  if (node.type === manuscriptSchema.nodes.cross_reference) return `@${node.attrs.target}`
  if (node.type === manuscriptSchema.nodes.footnote_reference) return `[^${node.attrs.label}]`
  if (node.type === manuscriptSchema.nodes.review_anchor) {
    if (node.attrs.sourceAttributes) return `[]{${node.attrs.sourceAttributes}}`
    const edge = node.attrs.edge ?? 'point'
    const affinity = node.attrs.affinity ? ` data-affinity="${node.attrs.affinity}"` : ''
    return `[]{#${node.attrs.id} .dm-anchor data-anchor="${node.attrs.anchorId}" data-edge="${edge}"${affinity}}`
  }
  return node.textContent
}

export function serializeInlineContent(node: ProseMirrorNode, ending = '\n') {
  let value = ''
  node.forEach((child) => { value += serializeInline(child) })
  return value.replace(/\r?\n/g, ending)
}

function serializeTable(node: ProseMirrorNode, ending: string) {
  const rows: string[][] = []
  const alignments: Array<string | null> = []
  node.forEach((row) => {
    const cells: string[] = []
    row.forEach((cell, _offset, index) => {
      cells.push(serializeInlineContent(cell.firstChild ?? cell, ending))
      if (rows.length === 0) alignments[index] = cell.attrs.alignment ?? null
    })
    rows.push(cells)
  })
  if (!rows.length) return ''
  const width = Math.max(...rows.map((row) => row.length))
  const normalized = rows.map((row) => [...row, ...Array.from({ length: width - row.length }, () => '')])
  const table = [
    `| ${normalized[0].join(' | ')} |`,
    `| ${Array.from({ length: width }, (_, index) => alignments[index] === 'center'
      ? ':---:'
      : alignments[index] === 'right'
        ? '---:'
        : alignments[index] === 'left'
          ? ':---'
          : '---').join(' | ')} |`,
    ...normalized.slice(1).map((row) => `| ${row.join(' | ')} |`),
  ].join(ending)
  const caption = String(node.attrs.captionMarkdown ?? '').trim()
  const attributes = node.attrs.sourceAttributes
    ? ` {${node.attrs.sourceAttributes}}`
    : node.attrs.label
      ? ` {#${node.attrs.label}}`
      : ''
  if (!caption && !attributes) return table
  return `${table}${ending}:${caption ? ` ${caption}` : ''}${attributes}`
}

export function serializeBlock(node: ProseMirrorNode, ending: string, index = 0): string {
  if (node.type === manuscriptSchema.nodes.heading) {
    const attributes = node.attrs.sourceAttributes ? ` {${node.attrs.sourceAttributes}}` : ''
    return `${'#'.repeat(node.attrs.level)} ${serializeInlineContent(node, ending)}${attributes}`
  }
  if (node.type === manuscriptSchema.nodes.paragraph) return serializeInlineContent(node, ending)
  if (node.type === manuscriptSchema.nodes.blockquote) {
    const content: string[] = []
    node.forEach((child, _offset, childIndex) => content.push(serializeBlock(child, ending, childIndex)))
    return content.join(`${ending}${ending}`).split(/\r\n|\r|\n/).map((line) => `> ${line}`).join(ending)
  }
  if (node.type === manuscriptSchema.nodes.bullet_list || node.type === manuscriptSchema.nodes.ordered_list) {
    const items: string[] = []
    node.forEach((item, _offset, itemIndex) => {
      const prefix = node.type === manuscriptSchema.nodes.ordered_list ? `${node.attrs.order + itemIndex}.` : '-'
      const children: string[] = []
      item.forEach((child, _childOffset, childIndex) => children.push(serializeBlock(child, ending, childIndex)))
      const content = children.join(`${ending}${ending}`).split(/\r\n|\r|\n/)
      const task = typeof item.attrs.checked === 'boolean' ? `[${item.attrs.checked ? 'x' : ' '}]${content[0] ? ' ' : ''}` : ''
      items.push(`${prefix} ${task}${content[0]}${content.slice(1).map((line) => `${ending}${' '.repeat(prefix.length + 1)}${line}`).join('')}`)
    })
    return items.join(ending)
  }
  if (node.type === manuscriptSchema.nodes.horizontal_rule) return '---'
  if (node.type === manuscriptSchema.nodes.equation_block) {
    const sourceAttributes = node.attrs.sourceAttributes ?? (node.attrs.label ? `#${node.attrs.label}` : null)
    const caption = String(node.attrs.captionMarkdown ?? '').trim()
    return `$$${ending}${node.attrs.tex}${ending}$$${sourceAttributes ? ` {${sourceAttributes}}` : ''}${caption ? `${ending}: ${caption}` : ''}`
  }
  if (node.type === manuscriptSchema.nodes.figure) {
    const image = node.firstChild
    const caption = node.childCount > 1 ? node.child(1) : undefined
    if (!image) return ''
    const source = String(image.attrs.src).replace(/[\r\n]/g, ' ')
    const destination = /[\s()<>\\]/.test(source) ? `<${source.replace(/([\\<>])/g, '\\$1')}>` : source
    const captionMarkdown = caption ? serializeInlineContent(caption, ' ') : ''
    const title = image.attrs.title ? ` "${String(image.attrs.title).replace(/[\r\n]/g, ' ').replace(/([\\"&])/g, '\\$1')}"` : ''
    const alt = image.attrs.alt == null ? '' : `alt="${String(image.attrs.alt).replace(/[\r\n]/g, ' ').replace(/([\\"&{}])/g, '\\$1')}"`
    const attributes = [image.attrs.sourceAttributes ?? (image.attrs.label ? `#${image.attrs.label}` : ''), alt].filter(Boolean).join(' ')
    return `![${captionMarkdown}](${destination}${title})${attributes ? `{${attributes}}` : ''}`
  }
  if (node.type === manuscriptSchema.nodes.footnote_definition) return `[^${node.attrs.label}]: ${node.attrs.contentMarkdown}`
  if (node.type === manuscriptSchema.nodes.table) return serializeTable(node, ending)
  if (node.type === manuscriptSchema.nodes.code_cell) {
    const attributes = Object.entries(node.attrs.attributes ?? {})
      .filter(([key]) => key !== 'id' && key !== 'execute')
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => value === true ? `.${key}` : `${key}="${String(value)}"`)
    const attr = [`#${node.attrs.id}`, '.execute', ...attributes].join(' ')
    const fenceLength = Math.max(3, ...[...(node.attrs.code as string).matchAll(/`+/g)].map((match) => match[0].length + 1))
    const fence = '`'.repeat(fenceLength)
    return `${fence}${node.attrs.language} {${attr}}${ending}${node.attrs.code}${ending}${fence}`
  }
  if (node.type === manuscriptSchema.nodes.output_block) return String(node.attrs.markdown).replace(/(?:\r\n|\r|\n)+$/, '')
  if (node.type === manuscriptSchema.nodes.raw_block) return String(node.attrs.raw).replace(/(?:\r\n|\r|\n)+$/, '')
  return node.textContent
}

// A prose edit inside one list item should preserve the original marker on
// every line. Otherwise the serializer's canonical '-' or '1.' becomes part
// of the tracked replacement, sometimes spanning several unrelated items.
function preserveListMarkers(raw: string, previous: ProseMirrorNode, next: string, ending: string) {
  const original = raw.split(ending), before = serializeBlock(previous, ending).split(ending), after = next.split(ending)
  if (before.length !== original.length || before.length !== after.length) return next
  const lines: string[] = []
  for (const [i, line] of after.entries()) {
    if (line === before[i]) { lines.push(original[i]); continue }
    if (before[i] === original[i]) { lines.push(line); continue }
    const marker = /^[\t ]*(?:[-+*]|\d+[.)])[\t ]+/
    const old = before[i].match(marker)?.[0], saved = original[i].match(marker)?.[0]
    if (!old || !saved || !line.startsWith(old) || original[i].slice(saved.length) !== before[i].slice(old.length)) return next
    lines.push(saved + line.slice(old.length))
  }
  return lines.join(ending)
}

export function serializeStructuredManuscript(document: ProseMirrorNode, metadata: StructuredManuscriptMetadata) {
  document = withoutReviewWording(document)
  const sourceSemanticJson = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sourceSemanticJson)
    if (!value || typeof value !== 'object') return value
    const record = value as Record<string, unknown>
    const normalized = Object.fromEntries(Object.entries(record).map(([key, item]) => [key, sourceSemanticJson(item)]))
    if ((record.type === 'citation' || record.type === 'cross_reference' || record.type === 'published_value' || record.type === 'code_cell') && normalized.attrs && typeof normalized.attrs === 'object') {
      const attrs = { ...normalized.attrs as Record<string, unknown> }
      delete attrs.rendered
      if (record.type === 'published_value') {
        delete attrs.cellId
        delete attrs.status
        delete attrs.language
      }
      if (record.type === 'code_cell') delete attrs.status
      normalized.attrs = attrs
    }
    return normalized
  }
  if (JSON.stringify(sourceSemanticJson(document.toJSON())) === JSON.stringify(sourceSemanticJson(metadata.originalDocumentJson))) return metadata.originalSource
  const ending = metadata.lineEnding
  const blocks: string[] = []
  const originals = new Map(metadata.originalBlocks?.filter((block) => block.id).map((block) => [block.id, block]))
  document.forEach((node, _offset, index) => {
    const original = originals.get(node.attrs.id)
    const raw = original?.source.replace(/(?:\r\n|\r|\n)+$/, '')
    if (original && raw && JSON.stringify(sourceSemanticJson(node.toJSON())) === JSON.stringify(sourceSemanticJson(original.documentJson))) blocks.push(raw)
    else {
      const serialized = serializeBlock(node, ending, index)
      const isList = node.type === manuscriptSchema.nodes.ordered_list || node.type === manuscriptSchema.nodes.bullet_list
      blocks.push(raw && original && isList ? preserveListMarkers(raw, manuscriptSchema.nodeFromJSON(original.documentJson), serialized, ending) : serialized)
    }
  })
  const body = blocks.filter((block) => block !== '').join(`${ending}${ending}`)
  const pieces = [metadata.frontmatter?.replace(/(?:\r\n|\r|\n)+$/, ''), body, metadata.reviewSection?.replace(/(?:\r\n|\r|\n)+$/, '')].filter((piece): piece is string => Boolean(piece))
  return `${pieces.join(`${ending}${ending}`)}${ending}`
}

/** The wording projection is editor-only. Review records own the portable text. */
export function withoutReviewWording(node: ProseMirrorNode): ProseMirrorNode {
  if (node.isLeaf) return node
  const children: ProseMirrorNode[] = []
  let changed = false
  node.forEach(child => {
    if (child.type === manuscriptSchema.nodes.review_wording) {
      changed = true
      return
    }
    const clean = withoutReviewWording(child)
    changed ||= clean !== child
    children.push(clean)
  })
  return changed ? node.copy(Fragment.fromArray(children)) : node
}
