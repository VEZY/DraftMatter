import { citationLabelRuns } from './citation'
import { forwardRef, startTransition, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { defaultKeymap, history as codeHistory, historyKeymap, indentWithTab } from '@codemirror/commands'
import { defaultHighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { Compartment, EditorState as CodeMirrorState } from '@codemirror/state'
import { EditorView as CodeMirrorView, highlightActiveLine, highlightSpecialChars, keymap as codeKeymap, lineNumbers } from '@codemirror/view'
import { julia } from '@codemirror/legacy-modes/mode/julia'
import { python } from '@codemirror/legacy-modes/mode/python'
import { r } from '@codemirror/legacy-modes/mode/r'
import { setBlockType, toggleMark, wrapIn } from 'prosemirror-commands'
import { closeHistory, history, isHistoryTransaction, redoNoScroll as historyRedo, undo as historyUndo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { liftListItem, wrapInList } from 'prosemirror-schema-list'
import { Fragment, Slice, type Mark as ProseMirrorMark, type Node as ProseMirrorNode } from 'prosemirror-model'
import { EditorState, NodeSelection, TextSelection, type Command, type Plugin, type Selection as EditorSelection, type Transaction } from 'prosemirror-state'
import { tableEditing } from 'prosemirror-tables'
import { Decoration, DecorationSet, EditorView, type MarkView, type NodeView } from 'prosemirror-view'
import { baseKeymap, chainCommands } from 'prosemirror-commands'
import { Mapping, ReplaceStep, Transform } from 'prosemirror-transform'
import { ySyncPluginKey, yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror'
import { normalizeCitationItems, serializeCitationCluster } from './citation'
import { formatCrossReferenceTarget, isCrossReferenceTarget } from './crossReference'
import { parseRetainedPublishedValues } from './publishedValues'
import { inferPublishedValueLanguage } from './publishedValueHints'
import { computedValueNodeView, type ComputedValueMenu, type SelectComputedValue } from './computedValueNodeView'
import { renderEquation } from './equationRenderer'
import { manuscriptSchema } from './manuscriptSchema'
import { adjacentTextUnit, joinedParagraphCaret, paragraphEdgeCaret, paragraphJoinBlocks, paragraphJoinText } from './reviewParagraphJoin'
import { splitManuscriptListItem, taskCheckboxDecorations } from './manuscriptTaskLists'
import { markdownImageOnEnter, markdownTextInput } from './manuscriptMarkdownInput'
import { updateReviewRecordStatus, amendReviewProposal, nestedRangesOverlap, nestedReviewRange, parseReviewMarkup, type NestedReviewTarget, type ReviewChange, type ReviewProposalTarget } from './reviewMarkup'
import { decidePortableSuggestion, type ReviewDecisionUndo } from './sharedEditor/collaborativeReview'
import { captureSuggestionEdits, SuggestionDependencyError, type SharedSuggestionEdit } from './sharedEditor/suggestionHistory'
import { ReviewSourceStep, replaceReviewDocument, reviewSourceTransaction, type WordingSelection, type ReviewSelection } from './reviewHistory'
import { reviewEquation, reviewProposalText } from './reviewPresentation'
import { proposalParagraphPrefix } from './inlineMarkdownTokens'
import { nestedWordingPosition, renderInlineReviewWording, type NestedWordingPatch, type ProposalCommentHighlight } from './reviewWordingEditor'
import { captureCrossBoundaryEdit, selectedWholeInsertion } from './crossBoundaryReview'
import { manuscriptView, reanchorPortableReviews } from './reviewReanchor'
import { createReviewChange } from './reviewOperations'
import { captureNestedReviewSuggestion, captureReviewSuggestion, reviewTransformationDiff, type ReviewSuggestionIntent } from './reviewSuggestionCapture'
import { figureCaptionNode, inlineReviewTargetRange, parseInlineReviewWording, parseStructuredManuscript, serializeBlock, serializeInlineContent, serializeStructuredManuscript, withoutReviewWording, type StructuredManuscript, type StructuredManuscriptMetadata } from './structuredManuscript'
import type { ExecutionFreshnessStatus } from './executionFreshness'
import { extractExecutableCells, type ExecutionLanguage } from './executionCells'
import type { CitationItem, DocumentDiagnostic, MarkupView } from './types'
import { motionAwareScrollBehavior } from './accessibility'
import { createManuscriptSearchPlugin, EMPTY_MANUSCRIPT_SEARCH, manuscriptInlinePreview, manuscriptSearchKey, navigateManuscriptSearch, replaceManuscriptSearch, setManuscriptSearch, type ManuscriptSearchSettings, type ManuscriptReplacementResult, type ManuscriptSearchOptions, type ManuscriptSearchRegions, type ManuscriptSearchState } from './manuscriptSearch'
import './manuscriptFind.css'
import { mountManuscriptLineNumbers } from './manuscriptLineNumbers'
import type { PublicationByline } from './publicationMetadata'
import { embeddedExecutionImageFromHtml, executionTableFromHtml, safeEmbeddedImageDataUrl } from './outputRenderer'
import { isPipeTableSeparator, parseTableCaptionLine } from './tableSyntax'
import { DESKTOP_RESULT_NOTE, retainedOutputBody } from './retainedOutputPresentation'
import { crossReferenceChoices, groupedCrossReferenceChoices, type CrossReferenceChoice } from './crossReferencePicker'
import { resolveSemanticReference } from './referenceIntegrity'
import { isSafePortableLinkDestination } from './portableLink'
import { normalizeProjectRelativePath } from './projectPaths'
import { createObjectReferenceNavigation, emphasizeSemanticNavigationTarget, objectReferenceMenu, objectReferenceTextPosition } from './objectReferences'
import {
  isExplicitlyUnnumbered,
  numberedCrossReferenceLabel,
  numberedObjectByNodeId,
  retainedOutputPresentation,
  type RetainedOutputPresentation,
} from './numberedObjects'
import {
  friendlyObjectLabel,
  isFriendlyObjectLabelForKind,
  isLegacyMachineObjectLabel,
  semanticCrossReferenceLabel,
  semanticLabelIsInUse,
  semanticLabelsInUse,
  semanticManuscriptObjects,
} from './semanticObjects'
import {
  COLLABORATIVE_PROSEMIRROR_ROOT,
  initializeSharedManuscript,
  projectedCollaborationPlugin,
  reconcileCollaborativeProseMirrorDocument,
  sharedManuscriptPositions,
  sharedUndoManager,
  withoutCollaborativeReviewAnchors,
  type CollaborativeEditorBinding,
} from './sharedEditor/prosemirrorCollaboration'

export interface StructuredOutlineItem {
  id: string
  level: number
  title: string
  position: number
}

export interface StructuredReviewSelection {
  quote: string
  occurrence: number
  proposalTarget?: ReviewProposalTarget
}

export type StructuredBlockMovePlacement = 'before' | 'after'

interface StructuredBlockRange {
  id: string
  start: number
  end: number
  headingLevel?: number
  node: ProseMirrorNode
}

function structuredBlockRanges(document: ProseMirrorNode) {
  const blocks: StructuredBlockRange[] = []
  document.forEach((node, start) => {
    const id = node.attrs.id ? String(node.attrs.id) : ''
    if (id) blocks.push({
      id,
      start,
      end: start + node.nodeSize,
      headingLevel: node.type === manuscriptSchema.nodes.heading ? Number(node.attrs.level) : undefined,
      node,
    })
  })
  let manuscriptEnd = document.content.size
  for (let index = blocks.length - 1; index >= 0 && isPanelManagedNode(blocks[index].node); index -= 1) manuscriptEnd = blocks[index].start
  return blocks.map((block, index) => {
    if (block.headingLevel === undefined) return block
    const nextPeer = blocks.slice(index + 1).find((candidate) => (
      candidate.headingLevel !== undefined && candidate.headingLevel <= block.headingLevel!
    ))
    return { ...block, end: Math.min(nextPeer?.start ?? document.content.size, manuscriptEnd > block.start ? manuscriptEnd : document.content.size) }
  })
}

function withRetainedOutput(doc: ProseMirrorNode, from: number, to: number) {
  const first = doc.resolve(from), last = doc.resolve(to)
  if (first.depth === 0 && last.depth === 0) {
    const source = first.nodeBefore, output = first.nodeAfter
    if (source?.type === manuscriptSchema.nodes.code_cell && output?.type === manuscriptSchema.nodes.output_block
      && source.attrs.id === output.attrs.cellId) from -= source.nodeSize
    const code = last.nodeBefore, retained = last.nodeAfter
    if (code?.type === manuscriptSchema.nodes.code_cell && retained?.type === manuscriptSchema.nodes.output_block
      && code.attrs.id === retained.attrs.cellId) to += retained.nodeSize
  }
  return { from, to }
}

function structuredHeadingText(node: ProseMirrorNode) {
  const parts: string[] = []
  node.descendants(child => {
    // A proposed paragraph can share the heading's point anchor until it is
    // accepted. It is body text, not part of the section's name.
    if (child.type === manuscriptSchema.nodes.review_wording && child.attrs.prefix) return false
    if (child.isLeaf) parts.push(child.textContent)
    return true
  })
  return parts.join('')
}

function structuredBlockLabel(range: StructuredBlockRange) {
  const isSection = range.headingLevel !== undefined
  const nodeKind = range.node.type.name.replaceAll('_', ' ')
  if (range.node.type === manuscriptSchema.nodes.code_cell) {
    const language = String(range.node.attrs.language || 'code')
    const languageName = `${language[0]?.toUpperCase() ?? ''}${language.slice(1)}`
    const outputKind = String(range.node.attrs.outputKind ?? '')
    const purpose = outputKind === 'figure'
      ? 'reproducible figure source'
      : outputKind === 'table'
        ? 'reproducible table source'
        : outputKind === 'values'
          ? 'computed value calculation'
          : outputKind === 'setup'
            ? 'project setup source'
            : 'computation source'
    return `${languageName} ${purpose}`
  }
  const preview = [range.node.textContent, range.node.attrs.alt, range.node.attrs.tex]
    .find((candidate) => typeof candidate === 'string' && candidate.trim())?.trim()
  return isSection
    ? structuredHeadingText(range.node) || 'Untitled section'
    : preview ? `${nodeKind} “${preview.slice(0, 54)}${preview.length > 54 ? '…' : ''}”` : nodeKind
}

function isPanelManagedNode(node: ProseMirrorNode) {
  if (node.type === manuscriptSchema.nodes.code_cell) {
    const attributes = (node.attrs.attributes ?? {}) as Record<string, unknown>
    return node.attrs.outputKind === 'setup'
      || node.attrs.outputKind === 'values'
      || attributes.role === 'setup'
      || attributes.output === 'values'
  }
  if (node.type !== manuscriptSchema.nodes.output_block) return false
  return !retainedOutputBody(String(node.attrs.markdown))
}

function isSetupNode(node: ProseMirrorNode) {
  if (node.type !== manuscriptSchema.nodes.code_cell) return false
  const attributes = (node.attrs.attributes ?? {}) as Record<string, unknown>
  return node.attrs.outputKind === 'setup' || attributes.role === 'setup'
}

export function moveStructuredBlock(
  document: ProseMirrorNode,
  sourceId: string,
  targetId: string,
  placement: StructuredBlockMovePlacement,
) {
  const ranges = structuredBlockRanges(document)
  const source = ranges.find((range) => range.id === sourceId)
  const target = ranges.find((range) => range.id === targetId)
  if (!source || !target || source.id === target.id) return document
  const moving = withRetainedOutput(document, source.start, source.end)
  const destination = withRetainedOutput(document, target.start, target.end)
  let insertPosition = placement === 'before' ? destination.from : destination.to
  if (insertPosition >= moving.from && insertPosition <= moving.to) return document
  if (moving.from < insertPosition) insertPosition -= moving.to - moving.from
  const moved = document.content.cut(moving.from, moving.to)
  const remaining = document.content.cut(0, moving.from).append(document.content.cut(moving.to))
  return document.copy(remaining.cut(0, insertPosition).append(moved).append(remaining.cut(insertPosition)))
}

function structuredBlockDropTarget(document: ProseMirrorNode, target: EventTarget | null, sourceId?: string) {
  const ranges = structuredBlockRanges(document)
  const blockIds = new Set(ranges.map((range) => range.id))
  let element = target instanceof Element
    ? target.closest<HTMLElement>('[data-block-id], [data-dm-id]')
    : null
  while (element) {
    const id = element.dataset.blockId ?? element.dataset.dmId
    if (id && blockIds.has(id)) {
      const source = ranges.find((range) => range.id === sourceId)
      const destination = ranges.find((range) => range.id === id)
      if (source?.headingLevel !== undefined && destination) {
        const containingSection = ranges.filter((range) => (
          range.headingLevel !== undefined
          && range.headingLevel <= source.headingLevel!
          && range.start <= destination.start
          && destination.start < range.end
        )).at(-1)
        if (containingSection) return { id: containingSection.id, element, range: containingSection }
      }
      if (destination) return { id, element, range: destination }
    }
    element = element.parentElement?.closest<HTMLElement>('[data-block-id], [data-dm-id]') ?? null
  }
  return undefined
}

export function shouldRequestStructuredCommands(state: EditorState, event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'isComposing'>, readOnly = false) {
  const selection = state.selection
  return event.key === '/'
    && !event.metaKey
    && !event.ctrlKey
    && !event.altKey
    && !event.isComposing
    && !readOnly
    && selection.empty
    && selection.$from.parent.type === manuscriptSchema.nodes.paragraph
    && selection.$from.parentOffset === 0
    && selection.$from.parent.content.size === 0
}

export interface StructuredManuscriptEditorHandle {
  focus: () => void
  clipboardAction: (action: 'copy' | 'cut' | 'paste', blockId?: string) => Promise<boolean>
  captureTextSelection: () => void
  setSearch: (query: string, settings?: ManuscriptSearchSettings) => ManuscriptSearchState
  replaceSearch: (replacement: string, all?: boolean) => ManuscriptReplacementResult
  selectFindMatch: (index: number) => void
  findNext: (direction?: 1 | -1) => ManuscriptSearchState
  toggleBold: () => boolean
  toggleItalic: () => boolean
  setLink: (href: string, title?: string) => boolean
  setParagraph: () => boolean
  setHeading: (level: number) => boolean
  insertHeading: (title: string, level?: number, label?: string) => boolean
  wrapBlockquote: () => boolean
  wrapBulletList: () => boolean
  wrapOrderedList: () => boolean
  recordSharedDecision: (entry: ReviewDecisionUndo) => void
  applyLocalReviewSource: (before: string, after: string) => void
  flushReviewEdits: () => void
  undo: () => boolean
  redo: () => boolean
  updateCodeCellSource: (cellId: string, source: string, expectedSource?: string) => boolean
  insertCodeCell: (language: 'python' | 'r' | 'julia', output?: 'figure' | 'table' | 'values') => boolean
  insertSetupCell: (language: 'python' | 'r' | 'julia', code?: string) => boolean
  consolidateSetupCells: () => boolean
  insertPublishedValue: (name: string) => boolean
  countComputedValueOccurrences: (name: string) => number
  insertEquation: (tex: string, display?: boolean, label?: string, caption?: string) => boolean
  insertCrossReference: (target: string, targetNodeId?: string) => boolean
  insertFootnote: (label: string, content: string) => boolean
  insertCitation: (items: CitationItem[], rendered?: string) => boolean
  citationSource: (items: CitationItem[], rendered?: string) => string | null
  replaceCitation: (id: string, items: CitationItem[], rendered?: string) => boolean
  citationReplacementSource: (id: string, items: CitationItem[], rendered?: string) => string | null
  insertTable: (rows?: number, columns?: number, caption?: string, label?: string) => boolean
  insertFigure: (source: string, alt: string, caption?: string, label?: string) => boolean
  scrollToNode: (id: string) => boolean
  reviewAnchorAtCaret: (eligible: Set<string>) => string | undefined
  scrollToReviewAnchor: (anchorId: string) => boolean
  source: () => string
}

/** An imported asset is retained by the project; the manuscript stores its path. */
export interface ImportedFigure {
  source: string
  alt: string
  caption?: string
  label?: string
}

type FigurePreview = string | { url?: string; problem?: string; openPdf?: () => void }

export interface StructuredManuscriptEditorProps {
  source: string
  onChange: (source: string) => void
  onSearchChange?: (result: ManuscriptSearchState) => void
  searchRegions?: () => ManuscriptSearchRegions
  publicationByline?: PublicationByline
  onDiagnostics?: (diagnostics: DocumentDiagnostic[]) => void
  onOutlineChange?: (outline: StructuredOutlineItem[]) => void
  onInspectRaw?: (nodeId: string) => void
  onCitationContextMenu?: (id: string, item: CitationItem, point: { x: number; y: number }) => void
  onCitationSelect?: (id: string, items: CitationItem[], anchor: HTMLElement) => void
  onComputedValueSelect?: SelectComputedValue
  onReviewSelectionChange?: (selection: StructuredReviewSelection | null) => void
  onReviewContextMenu?: (selection: StructuredReviewSelection | null, point: { x: number; y: number; hasSelection: boolean; blockId?: string }) => void
  onReviewAnchorSelect?: (anchorId: string, reviewId?: string, toggle?: boolean) => void
  /** Taps open threads in read-only mode. While editing they only place the caret. */
  mobileReview?: boolean
  onReviewCaretAnchorChange?: (anchorId: string | undefined) => void
  onCommandRequest?: () => void
  onLinkRequest?: () => void
  suggestionMode?: boolean
  suggestionAuthor?: { id: string; name: string }
  onSuggestionCapture?: (message: string, error?: boolean) => void
  resultDesktopHref?: string
  onCopyReference?: (label: string) => void
  renderOutputSource?: (cellId: string) => ReactNode
  resolveAssetUrl?: (path: string) => FigurePreview
  /** Change only when retained asset URLs change, including asynchronous loads. */
  assetResolutionRevision?: unknown
  onImportFigures?: (files: File[]) => Promise<ImportedFigure[]>
  onFigureImportError?: (message: string) => void
  citationLabels?: Record<string, string>
  codeCellStatuses?: Record<string, ExecutionFreshnessStatus>
  codeCellActionsEnabled?: boolean
  codeCellBrowserViewOnly?: boolean
  codeCellViewOnlyLabel?: string
  codeCellViewOnlySummary?: string
  codeCellUnavailableActionLabel?: string
  codeCellRunAboveEnabled?: Record<string, boolean>
  onRunCodeCell?: (cellId: string) => void
  onRunCodeCellAbove?: (cellId: string) => void
  onInterruptCodeCell?: (language: ExecutionLanguage) => void
  onFormatCodeCell?: (cellId: string, language: ExecutionLanguage, code: string) => Promise<string | undefined>
  markupView?: MarkupView
  reviewAuthorId?: string
  activeReviewId?: string
  activeReviewAnchorId?: string
  collaboration?: CollaborativeEditorBinding | null
  canInitializeSharedManuscript?: boolean
  readOnly?: boolean
  ariaLabel?: string
  className?: string
}

function outlineFor(document: ProseMirrorNode): StructuredOutlineItem[] {
  const outline: StructuredOutlineItem[] = []
  document.descendants((node, position) => {
    if (node.type === manuscriptSchema.nodes.heading) outline.push({
      id: String(node.attrs.id ?? `heading-${position}`),
      level: Number(node.attrs.level),
      title: structuredHeadingText(node) || 'Untitled section',
      position,
    })
    return true
  })
  return outline
}

function randomId(prefix: string) {
  const uuid = globalThis.crypto?.randomUUID?.()
  return `${prefix}-${uuid ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`}`
}

function markdownClipboardSlice(source: string) {
  const { document, metadata } = parseStructuredManuscript(source)
  if (metadata.frontmatter || metadata.reviewSection) return undefined

  let formatted = false
  let containsDocumentMetadata = false
  document.descendants((node) => {
    if (node.type === manuscriptSchema.nodes.output_block || node.type === manuscriptSchema.nodes.review_anchor) {
      containsDocumentMetadata = true
    }
    if (node.isText ? node.marks.length > 0 : node.type !== manuscriptSchema.nodes.paragraph) formatted = true
  })
  if (!formatted || containsDocumentMetadata) return undefined

  // Parsed IDs are based on the source, so pasting a snippet twice would reuse them.
  const identify = (node: ProseMirrorNode): ProseMirrorNode => {
    if (node.isText) return node
    const children: ProseMirrorNode[] = []
    node.forEach((child) => children.push(identify(child)))
    const attrs = node.attrs.id ? { ...node.attrs, id: randomId(node.type.name) } : node.attrs
    return node.type.createChecked(attrs, children, node.marks)
  }
  const content = identify(document).content
  const openStart = content.firstChild?.type === manuscriptSchema.nodes.paragraph ? 1 : 0
  const openEnd = content.lastChild?.type === manuscriptSchema.nodes.paragraph ? 1 : 0
  return new Slice(content, openStart, openEnd)
}

function citationNode(items: CitationItem[], rendered?: string) {
  const keys = items.map((item) => item.citekey)
  return manuscriptSchema.nodes.citation.createChecked({
    id: randomId('citation'),
    keys,
    items,
    prefix: '',
    suffix: '',
    locator: null,
    suppressAuthor: false,
    rendered: rendered || `(${keys.join('; ')})`,
  })
}

function insertBlock(view: EditorView, node: ProseMirrorNode, computation = false) {
  const { $from, to } = view.state.selection
  const position = $from.depth > 0 ? $from.after(1) : to
  const transaction = view.state.tr.insert(position, node).scrollIntoView()
  view.dispatch(computation ? transaction.setMeta('dm-save-code-source', true) : transaction)
}

const FIGURE_FILE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'])

function isFigureFile(file: File) {
  return FIGURE_FILE_TYPES.has(file.type.toLowerCase())
    || (!file.type && /\.(?:png|jpe?g|gif|webp|svg)$/i.test(file.name))
}

function hasTransferredFiles(transfer: DataTransfer | null) {
  return Boolean(transfer && (transfer.files.length || [...(transfer.types ?? [])].includes('Files')
    || [...(transfer.items ?? [])].some((item) => item.kind === 'file')))
}

function newFigureNode(source: string, alt: string, caption: string | undefined, label: string) {
  const children = [manuscriptSchema.nodes.image.createChecked({
    id: randomId('image'), src: source, alt: caption && alt ? alt : null, title: null,
    label, sourceAttributes: `#${label}`,
  })]
  if (caption) children.push(figureCaptionNode(randomId('caption'), caption))
  else if (alt) children.push(manuscriptSchema.nodes.caption.createChecked({ id: randomId('caption') }, manuscriptSchema.text(alt)))
  return manuscriptSchema.nodes.figure.createChecked({ id: randomId('figure') }, children)
}

function importedFigureNode(figure: ImportedFigure, labels: Set<string>) {
  if (normalizeProjectRelativePath(figure.source) !== figure.source || !isSafePortableLinkDestination(figure.source)) {
    throw new Error('The imported figure needs a file inside the project.')
  }
  const requestedLabel = figure.label?.trim().replace(/^#/, '')
  if (requestedLabel && (!isFriendlyObjectLabelForKind('figure', requestedLabel) || !isCrossReferenceTarget(requestedLabel))) {
    throw new Error('The imported figure has an invalid reference label.')
  }
  const label = requestedLabel && !semanticLabelIsInUse(labels, requestedLabel)
    ? requestedLabel
    : friendlyObjectLabel('figure', requestedLabel || figure.caption?.trim() || figure.alt.trim() || figure.source, labels)
  labels.add(label)
  return newFigureNode(figure.source, figure.alt, figure.caption, label)
}

function selectsManuscriptText(root: HTMLElement, selection = root.ownerDocument.getSelection()) {
  return Boolean(selection && !selection.isCollapsed && root.contains(selection.anchorNode) && root.contains(selection.focusNode))
}

function selectedReviewText(view: EditorView, source?: string, metadata?: StructuredManuscriptMetadata): StructuredReviewSelection | null {
  const { from, to, empty } = view.state.selection
  if (empty) return null
  const quote = view.state.doc.textBetween(from, to, ' ', ' ').trim()
  if (!quote) return null
  const insideLink = (position: number) => {
    const resolved = view.state.doc.resolve(position)
    const before = resolved.nodeBefore?.marks.find((mark) => mark.type === manuscriptSchema.marks.link)
    const after = resolved.nodeAfter?.marks.find((mark) => mark.type === manuscriptSchema.marks.link)
    return Boolean(before && after && before.eq(after))
  }
  // Portable review anchors cannot safely split the current Markdown link parser's label.
  if (insideLink(from) || insideLink(to)) return null
  if (source !== undefined && metadata) {
    // Probe an undispatched transaction: selection must never rewrite the source.
    // Only use its source coordinates if removing the markers is byte-for-byte exact.
    const nonce = randomId('dmReviewSelection').replace(/[^A-Za-z0-9]/g, '')
    const startMarker = `${nonce}Start`, endMarker = `${nonce}End`
    if (!source.includes(startMarker) && !source.includes(endMarker)) {
      try {
        const startMarks = view.state.doc.resolve(from).marks(), endMarks = view.state.doc.resolve(to).marks()
        // Prefer boundaries outside complete formatting/link syntax, preserving marks
        // only when the selection starts or ends inside a formatted text node.
        for (const inheritStart of [false, true]) for (const inheritEnd of [false, true]) {
          if ((inheritStart && !startMarks.length) || (inheritEnd && !endMarks.length)) continue
          const probe = view.state.tr.insert(to, manuscriptSchema.text(endMarker, inheritEnd ? endMarks : []))
            .insert(from, manuscriptSchema.text(startMarker, inheritStart ? startMarks : []))
          const serialized = serializeStructuredManuscript(probe.doc, metadata)
          const start = serialized.indexOf(startMarker), end = serialized.indexOf(endMarker)
          if (start < 0 || end <= start) continue
          if (serialized.indexOf(startMarker, start + startMarker.length) >= 0 || serialized.indexOf(endMarker, end + endMarker.length) >= 0) continue
          const rawQuote = serialized.slice(start + startMarker.length, end)
          const restored = serialized.slice(0, start) + rawQuote + serialized.slice(end + endMarker.length)
          if (!rawQuote || (restored !== source && restored !== source + '\n')) continue
          let occurrence = 0
          let offset = source.indexOf(rawQuote)
          while (offset >= 0 && offset < start) {
            occurrence += 1
            offset = source.indexOf(rawQuote, offset + rawQuote.length)
          }
          if (offset === start) return { quote: rawQuote, occurrence }
        }
      } catch {
        // Opaque/noncanonical blocks retain the prior plain-text selection behavior.
      }
    }
  }
  const prefix = view.state.doc.textBetween(0, from, ' ', ' ')
  let occurrence = 0
  let offset = prefix.indexOf(quote)
  while (offset >= 0) {
    occurrence += 1
    offset = prefix.indexOf(quote, offset + Math.max(1, quote.length))
  }
  return { quote, occurrence }
}

function syncCollapsedCaret(view: EditorView, native: Selection | null) {
  if (!native?.isCollapsed || !native.focusNode || !view.dom.contains(native.focusNode)) return false
  const position = view.posAtDOM(native.focusNode, native.focusOffset)
  if (!view.state.doc.resolve(position).parent.inlineContent) return false
  if (!view.state.selection.empty || view.state.selection.head !== position) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, position)))
  }
  return true
}

// A click on the trailing half of the last glyph lands at the end of the
// inline node in the browser. At a paragraph boundary it belongs to the prose.
function placeAfterFinalWording(view: EditorView, event: MouseEvent) {
  if (event.detail !== 1 || event.shiftKey || !view.dom.ownerDocument.getSelection()?.isCollapsed) return false
  const coordinates = view.posAtCoords({ left: event.clientX, top: event.clientY })
  if (!coordinates) return false
  const hit = view.state.doc.resolve(coordinates.pos)
  for (let depth = 1; depth <= hit.depth; depth++) {
    if (hit.node(depth).type !== manuscriptSchema.nodes.review_wording) continue
    const end = hit.end(depth)
    if (hit.pos !== end || hit.after(depth) !== hit.end(depth - 1)
      || hit.node(depth).lastChild?.type === manuscriptSchema.nodes.hard_break) continue
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, hit.after(depth))))
    view.focus()
    return true
  }
  return false
}

function restoreTrailingWordingCaret(view: EditorView, deletingBackward = false) {
  const native = view.dom.ownerDocument.getSelection()
  if (!native?.isCollapsed || !native.focusNode || !view.dom.contains(native.focusNode)) return false
  const position = view.state.doc.resolve(view.posAtDOM(native.focusNode, native.focusOffset))
  const wording = position.nodeBefore
  // WebKit can put the caret outside the wording that owns the line break.
  // Older drafts can also have a whitespace-only proposal immediately before
  // ordinary text: Backspace there still removes that proposal's final break.
  if ((!deletingBackward && position.parentOffset !== position.parent.content.size) || wording?.type !== manuscriptSchema.nodes.review_wording
    || wording.lastChild?.type !== manuscriptSchema.nodes.hard_break) return false
  const inside = position.pos - 1
  if (!view.state.selection.empty || view.state.selection.head !== inside) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, inside)))
  }
  return true
}

function semanticReviewTarget(view: EditorView, event: MouseEvent, source?: string, metadata?: StructuredManuscriptMetadata): StructuredReviewSelection | null {
  const selected = selectedReviewText(view, source, metadata)
  if (selected) return selected
  if (!view.state.selection.empty && !(view.state.selection instanceof NodeSelection)) return null
  const element = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-dm-id]') : null
  const id = element?.dataset.dmId
  if (!id) return null
  let quote = ''
  view.state.doc.descendants((node) => {
    if (String(node.attrs.id ?? '') !== id) return true
    const retainedOutputDescription = typeof node.attrs.markdown === 'string'
      ? node.attrs.markdown.match(/!\[([^\]]+)\]\(/)?.[1] ?? node.attrs.markdown.replace(/<!--[^>]*-->/g, '').trim()
      : undefined
    quote = [
      node.attrs.captionMarkdown,
      node.attrs.alt,
      retainedOutputDescription,
      node.attrs.tex,
      node.attrs.contentMarkdown,
      node.attrs.code,
      node.textContent,
      node.attrs.src,
    ].find((candidate) => typeof candidate === 'string' && candidate.trim())?.trim() ?? ''
    return false
  })
  return quote ? { quote, occurrence: 0 } : null
}

interface ReviewDecorationRecord {
  id: string
  anchorId: string
  kind: 'change' | 'thread'
  status: string
  authorId: string
  changeKind?: string
  proposal?: string
  proposalTarget?: ReviewProposalTarget
  nestedTarget?: NestedReviewTarget
}

interface ReviewDecorationIndex {
  byId: Map<string, ReviewDecorationRecord>
  authors: Map<string, string>
  records: Map<string, ReviewDecorationRecord[]>
  anchors: Map<string, { start?: number; end?: number; points: number[] }>
  proposalThreads: Map<string, ReviewDecorationRecord[]>
  openProposalIds: Set<string>
  pendingNested: Map<string, ReviewDecorationRecord[]>
}

function crossCommentBoundary(view: EditorView, index: ReviewDecorationIndex | null, forward: boolean, deleting: boolean) {
  const { doc, selection } = view.state
  if (!(selection instanceof TextSelection) || !selection.empty) return false
  const direction = forward ? 1 : -1
  let cursor = selection.$head
  let adjacent = forward ? cursor.nodeAfter : cursor.nodeBefore
  while (adjacent?.type === manuscriptSchema.nodes.review_anchor) {
    const records = index?.records.get(adjacent.attrs.anchorId)
    if (!records?.length || !records.every(record => record.kind === 'thread')) break
    cursor = doc.resolve(cursor.pos + direction * adjacent.nodeSize)
    adjacent = forward ? cursor.nodeAfter : cursor.nodeBefore
  }
  if (cursor.pos === selection.head || !adjacent?.isText) return false
  const target = cursor.pos + direction * adjacentTextUnit(cursor, forward)
  const tr = view.state.tr
  const start = Math.min(cursor.pos, target)
  if (deleting) tr.delete(start, Math.max(cursor.pos, target))
  tr.setSelection(TextSelection.create(tr.doc, deleting ? start : target))
  view.dispatch(tr.scrollIntoView())
  return true
}

type SharedReviewHistoryEntry = { depth: number } & (
  { kind: 'decision'; entry: ReviewDecisionUndo } |
  { kind: 'typing'; edits: SharedSuggestionEdit[]; time: number }
)

function reviewDecorationIndex(source: string, document?: ProseMirrorNode): ReviewDecorationIndex {
  const parsed = parseReviewMarkup(source)
  const records = new Map<string, ReviewDecorationRecord[]>()
  const proposalThreads = new Map<string, ReviewDecorationRecord[]>()
  const pendingNested = new Map<string, ReviewDecorationRecord[]>()
  const knownProposals = new Set(parsed.changes.map((change) => change.id))
  const openProposalIds = new Set(parsed.changes.filter((change) => change.status === 'open' && change.proposal !== undefined).map((change) => change.id))
  const items: ReviewDecorationRecord[] = [
    ...parsed.changes.map((change) => ({ id: change.id, anchorId: change.anchorId, kind: 'change' as const, status: change.status, authorId: change.authorId, changeKind: change.changeKind, proposal: change.proposal,
      ...(change.nestedTarget && knownProposals.has(change.nestedTarget.parentId) ? { nestedTarget: change.nestedTarget } : {}) })),
    ...parsed.threads.map((thread) => ({ id: thread.id, anchorId: thread.anchorId, kind: 'thread' as const, status: thread.status, authorId: thread.authorId, proposalTarget: thread.proposalTarget })),
  ]
  for (const record of items) {
    const anchored = records.get(record.anchorId) ?? []
    anchored.push(record)
    records.set(record.anchorId, anchored)
    if (record.nestedTarget && record.status === 'open') {
      const parent = record.nestedTarget.parentId
      const children = pendingNested.get(parent) ?? []
      children.push(record)
      pendingNested.set(parent, children)
    }
    if (record.proposalTarget && record.status !== 'deleted') {
      const changeId = record.proposalTarget.changeId
      const threads = proposalThreads.get(changeId) ?? []
      threads.push(record)
      proposalThreads.set(changeId, threads)
    }
  }
  const anchors = new Map<string, { start?: number; end?: number; points: number[] }>()
  let removed = 0
  const index = { records, anchors, proposalThreads, openProposalIds, pendingNested,
    byId: new Map(items.map(item => [item.id, item])), authors: new Map(parsed.authors.map(author => [author.id, author.name])) }
  if (!records.size) return index
  const anchoredDocument = document ?? parseStructuredManuscript(source).document
  anchoredDocument.descendants((node, position) => {
    if (node.type !== manuscriptSchema.nodes.review_anchor) return true
    const anchorId = String(node.attrs.anchorId)
    const anchor = anchors.get(anchorId) ?? { points: [] }
    const normalizedPosition = position - removed
    if (node.attrs.edge === 'start') anchor.start = normalizedPosition
    else if (node.attrs.edge === 'end') anchor.end = normalizedPosition
    else anchor.points.push(normalizedPosition)
    anchors.set(anchorId, anchor)
    removed += node.nodeSize
    return true
  })
  return index
}

// A DOM deletion can include the invisible closing marker when it ends at
// the paragraph boundary. Map that edge with the edit while its old position is known.
function mapDeletedCommentRanges(tr: Transaction, index: ReviewDecorationIndex) {
  const step = tr.steps[0]?.toJSON()
  if (tr.steps.length !== 1 || step.stepType !== 'replace' || step.slice || step.from >= step.to) return []
  const deleted: string[] = []
  const repairs: { pos: number; marker: ProseMirrorNode; remove: boolean }[] = []
  const touched = new Set<string>()
  tr.before.nodesBetween(Math.max(0, step.from - 1), Math.min(tr.before.content.size, step.to + 1), node => {
    if (node.type === manuscriptSchema.nodes.review_anchor) touched.add(node.attrs.anchorId)
  })
  if (!touched.size) return deleted
  const starts = new Map<string, { pos: number; node: ProseMirrorNode }>()
  tr.before.descendants((node, pos) => {
    if (node.type !== manuscriptSchema.nodes.review_anchor || !touched.has(node.attrs.anchorId)) return
    const id = String(node.attrs.anchorId)
    const records = index.records.get(id)
    if (!records?.length || !records.every(r => r.kind === 'thread' && !r.proposalTarget) || records.every(r => r.status === 'deleted')) return
    if (node.attrs.edge === 'start') starts.set(id, { pos, node })
    const start = starts.get(id)
    if (node.attrs.edge !== 'end' || !start) return
    const entire = start.pos + 1 < pos && step.from <= start.pos + 1 && step.to >= pos
    if (entire) deleted.push(...records.filter(r => r.status !== 'deleted').map(r => r.id))
    for (const edge of [start, { pos, node }]) {
      const lost = step.from <= edge.pos && edge.pos < step.to
      if (lost !== entire) repairs.push({ pos: tr.mapping.map(edge.pos), marker: edge.node, remove: entire })
    }
  })
  for (const repair of repairs.sort((a,b) => b.pos - a.pos)) {
    if (repair.remove) tr.delete(repair.pos, repair.pos + 1)
    else tr.insert(repair.pos, repair.marker)
  }
  return deleted
}

function sharedTrackDiff(view: EditorView, transaction: Transaction, metadata: StructuredManuscriptMetadata, accepted: string, intent: ReviewSuggestionIntent) {
  // The serializer appends a separator before the portable review section.
  const manuscript = (raw: string) => manuscriptView(raw).source.replace(/(?:\r?\n)+$/, '')
  accepted = accepted.replace(/(?:\r?\n)+$/, '')
  const draft = manuscript(serializeStructuredManuscript(transaction.doc, metadata))
  if (draft === accepted) return null
  if (intent === 'text' && transaction.steps.length === 1) {
    const step = transaction.steps[0].toJSON()
    if (step.stepType === 'replace' && view.state.doc.resolve(step.from).sameParent(view.state.doc.resolve(step.to))) {
      const selection = view.state.selection
      const { from, to } = !selection.empty && selection.from <= step.from && selection.to >= step.to ? selection : step
      const marker = randomId('dmSuggestionPosition').replace(/[^A-Za-z0-9]/g, '')
      const probe = manuscript(serializeStructuredManuscript(view.state.tr.insertText(marker, from, to).doc, metadata))
      const start = probe.indexOf(marker)
      if (start >= 0) {
        const prefix = probe.slice(0, start), suffix = probe.slice(start + marker.length)
        if (accepted.startsWith(prefix) && accepted.endsWith(suffix) && draft.startsWith(prefix) && draft.endsWith(suffix)
          && draft.length >= prefix.length + suffix.length && accepted.length >= prefix.length + suffix.length) {
          const end = accepted.length - suffix.length
          const proposal = draft.slice(start, draft.length - suffix.length)
          if (start === end) return { start, end, kind: 'insert' as const, proposal }
          if (proposal === '') return { start, end, kind: 'delete' as const }
          return { start, end, kind: 'replace' as const, proposal }
        }
      }
    }
  }
  return reviewTransformationDiff(accepted, draft, intent)
}

function pendingTextDecorations(accepted: ProseMirrorNode, draft: ProseMirrorNode, markupView: MarkupView) {
  if (markupView === 'original' || markupView === 'final') return []
  const start = accepted.content.findDiffStart(draft.content)
  if (start === null) return []
  const end = accepted.content.findDiffEnd(draft.content)!
  // Repeated letters can make the common prefix and suffix overlap.
  const overlap = Math.max(0, start - Math.min(end.a, end.b))
  const oldEnd = end.a + overlap
  const newEnd = end.b + overlap
  const preview: Decoration[] = []
  if (newEnd > start) preview.push(Decoration.inline(start, newEnd, { class: 'dm-review-insertion dm-review-pending' }))
  const removed = accepted.textBetween(start, oldEnd, ' ')
  if (removed) preview.push(Decoration.widget(start, () => {
    const deletion = globalThis.document.createElement('span')
    deletion.className = `dm-review-change dm-review-kind-delete dm-review-${markupView}`
    deletion.textContent = removed
    return deletion
  }, { side: -1, key: `dm-pending-deletion-${markupView}-${removed}` }))
  return preview
}

function trackedParagraphSource(accepted: ProseMirrorNode, draft: ProseMirrorNode, source: string, metadata: StructuredManuscriptMetadata) {
  const start = accepted.content.findDiffStart(draft.content)
  if (start === null || accepted.childCount !== draft.childCount || !metadata.originalBlocks || source !== metadata.originalSource) return
  const index = accepted.resolve(start).index(0)
  const before = accepted.maybeChild(index), after = draft.maybeChild(index)
  if (before?.type !== manuscriptSchema.nodes.paragraph || after?.type !== before.type || before.attrs.id !== after.attrs.id) return
  for (let sibling = 0; sibling < accepted.childCount; sibling++) {
    if (sibling !== index && !accepted.child(sibling).eq(draft.child(sibling))) return
  }
  // The general serializer normalizes separators between distant blocks.
  // Replace only the paragraph edited by this typing group in the original text.
  const range = originalBlockRange(source, metadata, before.attrs.id)
  if (range) return source.slice(0, range.start) + serializeInlineContent(after, metadata.lineEnding) + source.slice(range.end)
}

function originalBlockRange(source: string, metadata: StructuredManuscriptMetadata, id: string) {
  if (source !== metadata.originalSource || !metadata.originalBlocks) return
  let cursor = metadata.frontmatter?.length ?? 0
  for (const block of metadata.originalBlocks) {
    const raw = block.source.replace(/(?:\r\n|\r|\n)+$/, '')
    if (!raw) continue
    const offset = source.indexOf(raw, cursor)
    if (offset < 0) return
    if (block.id === id) return { start: offset, end: offset + raw.length }
    cursor = offset + raw.length
  }
}

function proposalCommentHighlight(index: ReviewDecorationIndex, changeId: string, activeId?: string): ProposalCommentHighlight | undefined {
  const thread = index.proposalThreads.get(changeId)?.find((item) => item.id === activeId)
  return thread?.proposalTarget ? { target: thread.proposalTarget, anchorId: thread.anchorId } : undefined
}

function wordingPatches(index: ReviewDecorationIndex, parent: ReviewDecorationRecord, activeId?: string, visibleIds?: Set<string>, depth = 0): NestedWordingPatch[] {
  const wording = parent.proposal
  if (wording === undefined || depth >= 20) return []
  const children = (index.pendingNested.get(parent.id) ?? []).flatMap((child) => {
    if (child.proposal === undefined || (visibleIds && !visibleIds.has(child.id))) return []
    const range = nestedReviewRange(wording, child.nestedTarget!)
    if (!range) return []
    const from = nestedWordingPosition(wording, parent.id, range.start)
    const to = nestedWordingPosition(wording, parent.id, range.end)
    return from === undefined || to === undefined ? [] : [{
      id: child.id, anchorId: child.anchorId, from, to, proposal: child.proposal,
      children: wordingPatches(index, child, activeId, visibleIds, depth + 1),
      highlight: proposalCommentHighlight(index, child.id, activeId),
    }]
  })
  const selected: NestedWordingPatch[] = []
  for (const child of children.sort((left, right) => Number(right.id === activeId) - Number(left.id === activeId))) {
    if (!selected.some((other) => nestedRangesOverlap({ start: other.from, end: other.to }, { start: child.from, end: child.to }))) selected.push(child)
  }
  return selected.sort((left, right) => left.from - right.from)
}

function withReviewWording(document: ProseMirrorNode, index: ReviewDecorationIndex) {
  const wording = (id: string, anchorId: string, source: string, patches: NestedWordingPatch[], insertion = false, nested = false): ProseMirrorNode => {
    const prefix = proposalParagraphPrefix(source)
    const content = Fragment.fromArray(parseInlineReviewWording(source.slice(prefix.length), id))
    let result = content
    for (const patch of [...patches].reverse()) {
      result = result.cut(0, patch.to).append(Fragment.from(wording(patch.id, patch.anchorId, patch.proposal, patch.children, true, true))).append(result.cut(patch.to))
    }
    return manuscriptSchema.nodes.review_wording.create({ changeId: id, anchorId, prefix, insertion, nested }, result)
  }
  const inserts: Array<{ position: number; node: ProseMirrorNode }> = []
  document.descendants((node, position) => {
    if (node.type !== manuscriptSchema.nodes.review_anchor || node.attrs.edge === 'start') return
    for (const record of index.records.get(node.attrs.anchorId) ?? []) {
      if (record.nestedTarget || record.status !== 'open' || record.proposal === undefined
        || (record.changeKind === 'insert' && record.proposal === '')
        || (record.changeKind !== 'insert' && record.changeKind !== 'replace')) continue
      inserts.push({ position: position + node.nodeSize,
        node: wording(record.id, record.anchorId, record.proposal, wordingPatches(index, record), record.changeKind === 'insert') })
    }
  })
  if (!inserts.length) return document
  const projected = new Transform(document)
  for (const { position, node } of inserts.reverse()) projected.insert(position, node)
  return projected.doc
}

function reviewWordingAt(state: EditorState, selection = state.selection) {
  const { $from, $to } = selection
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth)
    if (node.type !== manuscriptSchema.nodes.review_wording) continue
    if ($to.depth >= depth && $from.start(depth) === $to.start(depth)) return { node, start: $from.start(depth), depth }
    return undefined
  }
}

function deleteInWording(view: EditorView, forward: boolean) {
  if (!view.state.selection.empty || !reviewWordingAt(view.state)) return false
  const { $from } = view.state.selection
  const adjacent = forward ? $from.nodeAfter : $from.nodeBefore
  if (!adjacent?.isText && adjacent?.type !== manuscriptSchema.nodes.hard_break) return false
  const size = adjacentTextUnit($from, forward)
  const start = forward ? $from.pos : $from.pos - size
  const tr = view.state.tr.delete(start, start + size)
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, start)))
  return true
}

function selectedWording(state: EditorState): WordingSelection | undefined {
  const wording = reviewWordingAt(state)
  if (!wording) return
  return { id: wording.node.attrs.changeId, anchor: state.selection.anchor - wording.start, head: state.selection.head - wording.start }
}

function joinForSelection(state: EditorState, index: ReviewDecorationIndex | null, position = state.selection.$from) {
  if (!state.selection.empty || !index) return
  return joinedParagraphCaret(position, anchorId => Boolean(index.records.get(anchorId)
    ?.some(change => paragraphJoinText(change) !== undefined)))
}

function projectedReviewCaret(state: EditorState, index: ReviewDecorationIndex | null): ReviewSelection | undefined {
  // Several projected positions can collapse to one Yjs position. Preserve the
  // identity of a joined boundary when a peer changes another paragraph.
  const wording = selectedWording(state)
  if (wording) return wording
  const join = joinForSelection(state, index)
  if (join) return { anchorId: join.anchorId, edge: 'end' }
}

function captureCaret(change: ReviewChange, before: EditorSelection, after: EditorSelection, offset = Infinity): ReviewSelection {
  if (change.changeKind === 'delete') {
    // Removed text remains in the accepted manuscript until review. Leave the
    // caret on the side where the next key will reach an unreviewed character.
    return { anchorId: change.anchorId, edge: !before.empty || after.head < before.head ? 'start' : 'end' }
  }
  return { id: change.id, anchor: offset, head: offset }
}

function setReviewSelection(transaction: Transaction, target: ReviewSelection) {
  if ('acceptedPosition' in target) {
    const position = sharedManuscriptPositions(transaction.doc).invert().map(target.acceptedPosition)
    if (position > transaction.doc.content.size || !transaction.doc.resolve(position).parent.inlineContent) return false
    transaction.setSelection(TextSelection.create(transaction.doc, position))
    return true
  }
  let found = false
  transaction.doc.descendants((node, position) => {
    if (found) return false
    if ('anchorId' in target) {
      if (node.type !== manuscriptSchema.nodes.review_anchor || node.attrs.anchorId !== target.anchorId || node.attrs.edge !== target.edge) return true
      const caret = target.edge === 'start' ? position : position + node.nodeSize
      transaction.setSelection(TextSelection.create(transaction.doc, caret))
      found = true
      return false
    }
    if (node.type !== manuscriptSchema.nodes.review_wording || node.attrs.changeId !== target.id) return true
    const at = (offset: number) => position + 1 + Math.max(0, Math.min(offset, node.content.size))
    transaction.setSelection(TextSelection.create(transaction.doc, at(target.anchor), at(target.head)))
    found = true
    return false
  })
  return found
}

// A review projection changes where marks and wording appear while keeping the
// accepted text. Preserve a mouse selection even if a single replacement step
// spans the whole passage containing it.
function preserveProjectedSelection(transaction: Transaction, base: EditorState, target: ReviewSelection | undefined = selectedWording(base)) {
  if (target && setReviewSelection(transaction, target)) return
  if (!(base.selection instanceof TextSelection)) return
  const positions = new Mapping([sharedManuscriptPositions(base.doc), sharedManuscriptPositions(transaction.doc).invert()])
  transaction.setSelection(base.selection.map(transaction.doc, positions))
}

function sharedReviewProjection(canonical: ProseMirrorNode, parsed: ProseMirrorNode, index: ReviewDecorationIndex) {
  if (!index.records.size) return canonical
  const portableBody = withoutCollaborativeReviewAnchors(parsed)
  if (portableBody.content.size !== canonical.content.size || portableBody.textContent !== canonical.textContent) return canonical
  const anchors: Array<{ position: number; node: ProseMirrorNode }> = []
  const positions = sharedManuscriptPositions(parsed)
  parsed.descendants((node, position) => {
    if (node.type !== manuscriptSchema.nodes.review_anchor) return true
    anchors.push({ position: positions.map(position), node })
    return false
  })
  const projected = new Transform(canonical)
  for (const { position, node } of anchors.reverse()) {
    if (position > projected.doc.content.size || !projected.doc.resolve(position).parent.inlineContent) continue
    projected.insert(position, node)
  }
  return withReviewWording(projected.doc, index)
}

function trackedObject(node: ProseMirrorNode) {
  const { equation_block, figure, table, output_block } = manuscriptSchema.nodes
  return node.type === equation_block || node.type === figure || node.type === table
    || (node.type === output_block && ['image', 'table'].includes(node.attrs.kind))
}

function reviewBlockBetween(document: ProseMirrorNode, start?: number, end?: number) {
  if (start === undefined || end === undefined || end <= start) return
  const left = document.resolve(start)
  const right = document.resolve(end)
  const from = left.depth ? left.after(1) : start
  const to = right.depth ? right.before(1) : end
  if (from >= to) return
  const node = document.nodeAt(from)
  if (!node || !trackedObject(node) || from + node.nodeSize !== to) return
  const leafText = (leaf: ProseMirrorNode) => leaf.type === manuscriptSchema.nodes.review_anchor ? '' : '\uFFFC'
  if (document.textBetween(start, from, '', leafText).trim() || document.textBetween(to, end, '', leafText).trim()) return
  return { from, to, node }
}

function reviewDecorations(
  document: ProseMirrorNode,
  index: ReviewDecorationIndex,
  markupView: MarkupView,
  authorId?: string,
  activeReviewId?: string,
  activeAnchorId?: string,
  onAnchorSelect?: (anchorId: string, reviewId?: string, toggle?: boolean) => void,

) {
  if (!index.records.size) return []
  const wordings = new Map<string, { position: number; node: ProseMirrorNode }>()
  const documentAnchors = new Map<string, { start?: number; end?: number; points: number[] }>()
  document.descendants((node, position) => {
    if (node.type === manuscriptSchema.nodes.review_wording) {
      wordings.set(node.attrs.changeId, { node, position })
      return true
    }
    if (node.type !== manuscriptSchema.nodes.review_anchor) return true
    const id = String(node.attrs.anchorId)
    const anchor = documentAnchors.get(id) ?? { points: [] }
    if (node.attrs.edge === 'start') anchor.start = position + node.nodeSize
    else if (node.attrs.edge === 'end') anchor.end = position
    else anchor.points.push(position + node.nodeSize)
    documentAnchors.set(id, anchor)
    return true
  })
  const anchors = documentAnchors.size > 0 ? documentAnchors : index.anchors
  const decorations: Decoration[] = []
  const equationPreviews = new Map<number, { to: number; tex: string; anchorId: string }>()
  const showMarkup = markupView !== 'original' && markupView !== 'final'
  const shown = new Map<string, string>()
  const nestedEdits = new Map<string, NestedWordingPatch[]>()
  const activeThread = index.records.get(activeAnchorId ?? '')?.find((record) => record.id === activeReviewId && record.kind === 'thread')
  const activeThreadRange = activeThread && anchors.get(activeThread.anchorId)
  // Include ancestor wording as context when the filtered author edited a nested suggestion.
  const visibleIds = authorId ? new Set<string>() : undefined
  if (visibleIds) {
    for (const item of index.byId.values()) {
      if (item.authorId !== authorId) continue
      let record: ReviewDecorationRecord | undefined = item
      while (record && !visibleIds.has(record.id)) {
        visibleIds.add(record.id)
        record = record.nestedTarget && index.byId.get(record.nestedTarget.parentId)
      }
    }
  }
  const attribution = (record?: ReviewDecorationRecord): Record<string, string> => {
    const name = record && index.authors.get(record.authorId)
    return name && record?.kind === 'change' ? { title: `Suggested by ${name}` } : {}
  }
  for (const [anchorId, anchor] of showMarkup ? anchors : []) {
    const visibleRecords = (index.records.get(anchorId) ?? []).filter((record) => !record.nestedTarget && record.status !== 'deleted'
      && (!visibleIds || visibleIds.has(record.id)))
    if (!visibleRecords.length) continue
    const record = visibleRecords.find((candidate) => candidate.id === activeReviewId)
      ?? visibleRecords.find((candidate) => candidate.status === 'open' || candidate.status === 'needs-rebase')
      ?? visibleRecords[0]
    const active = (!record.proposalTarget || !index.openProposalIds.has(record.proposalTarget.changeId))
      && (anchorId === activeAnchorId || visibleRecords.some((candidate) => candidate.id === activeReviewId))
    const classes = [
      `dm-review-${record.kind}`,
      `dm-review-${record.status}`,
      record.changeKind ? `dm-review-kind-${record.changeKind}` : '',
      markupView === 'simple' ? 'dm-review-simple' : 'dm-review-all',
      markupView === 'simple' && record.status === 'open' && record.changeKind === 'replace' && record.proposal ? 'dm-review-hidden-original' : '',
      active ? 'dm-review-active' : '',
    ].filter(Boolean).join(' ')
    const equation = record.changeKind === 'structural' && record.proposal ? reviewEquation(record.proposal) : undefined
    const joinText = paragraphJoinText(record)
    const join = joinText === undefined ? undefined : paragraphJoinBlocks(document, anchor.start, anchor.end)
    if (join) {
      // Keep the accepted paragraph nodes and Yjs positions intact while their
      // contents flow together. The underlying separator reappears on rejection.
      decorations.push(Decoration.node(join.left, join.boundary, { class: 'dm-review-join-next' }))
      decorations.push(Decoration.node(join.boundary, join.rightEnd, {
        class: 'dm-review-join-previous', 'data-review-join-separator': joinText!,
      }))
    }
    const block = equation?.display || record.changeKind === 'delete' ? reviewBlockBetween(document, anchor.start, anchor.end) : undefined
    const equationBlock = equation?.display && block?.node.type === manuscriptSchema.nodes.equation_block ? block : undefined
    if (block && record.changeKind === 'delete') {
      decorations.push(Decoration.node(block.from, block.to, { class: 'dm-review-object-deletion', 'data-review-anchor': anchorId, ...attribution(record) }))
    }
    if (equationBlock && equation && record.status === 'open'
        && (!equationPreviews.has(equationBlock.from) || record.id === activeReviewId)) {
      equationPreviews.set(equationBlock.from, { to: equationBlock.to, tex: equation.tex, anchorId })
    }
    if (!equationBlock && anchor.start !== undefined && anchor.end !== undefined && anchor.start < anchor.end) {
      decorations.push(Decoration.inline(anchor.start, anchor.end, { class: classes, 'data-review-anchor': anchorId, ...attribution(record) }, {
        supersededWording: record.status === 'open' && (record.changeKind === 'replace' || record.changeKind === 'delete'),
      }))
    }
    const isInsertion = record.kind === 'change' && record.changeKind === 'insert'
    // Suggestions are reviewed through their wording or margin card. A point
    // comment can still be opened inline when it has no selected text.
    const pointPositions = record.kind === 'thread' && !record.proposalTarget ? anchor.points : []
    for (const position of pointPositions) decorations.push(Decoration.widget(position, () => {
      const marker = globalThis.document.createElement('button')
      marker.type = 'button'
      marker.className = `dm-review-point ${classes}`
      marker.dataset.reviewAnchor = anchorId
      marker.setAttribute('aria-label', 'Open point comment')
      marker.textContent = '•'
      return marker
    }, { key: `dm-review-point-${anchorId}-${position}-${record.id}-${record.status}-${active ? 'active' : 'idle'}`, side: 1 }))
    const visibleThreads = visibleRecords.filter((candidate) => candidate.kind === 'thread')
    const marginPosition = anchor.start ?? anchor.points[0] ?? anchor.end
    if (visibleThreads.length && marginPosition !== undefined) {
      decorations.push(Decoration.widget(marginPosition, () => {
        const marker = globalThis.document.createElement('button')
        const open = visibleThreads.some((thread) => thread.status === 'open')
        marker.type = 'button'
        marker.className = `dm-review-margin-marker dm-review-${open ? 'open' : visibleThreads[0].status}${active ? ' dm-review-active' : ''}`
        marker.dataset.reviewAnchor = anchorId
        marker.dataset.commentCount = String(visibleThreads.length)
        marker.setAttribute('aria-label', active ? 'Hide comments at this text' : visibleThreads.length === 1 ? 'Open comment at this text' : `Open ${visibleThreads.length} comments at this text`)
        marker.setAttribute('aria-pressed', String(active))
        marker.title = active ? 'Hide comments' : visibleThreads.length === 1 ? 'Open comment' : `Open ${visibleThreads.length} comments`
        marker.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          const selectedThread = visibleThreads.find((thread) => thread.id === activeReviewId)
            ?? visibleThreads.find((thread) => thread.status === 'open')
            ?? visibleThreads[0]
          onAnchorSelect?.(anchorId, selectedThread.id, true)
        })
        const glyph = globalThis.document.createElement('span')
        glyph.className = 'dm-review-margin-marker-glyph'
        glyph.setAttribute('aria-hidden', 'true')
        glyph.textContent = '···'
        marker.append(glyph)
        if (visibleThreads.length > 1) {
          const count = globalThis.document.createElement('span')
          count.className = 'dm-review-margin-marker-count'
          count.textContent = String(visibleThreads.length)
          marker.append(count)
        }
        return marker
      }, { key: `dm-review-margin-${anchorId}-${marginPosition}-${visibleThreads.map((thread) => `${thread.id}:${thread.status}`).join(',')}-${active ? 'active' : 'idle'}`, side: -1 }))
    }
    const proposalPosition = anchor.end ?? anchor.points[0]
    const highlight = proposalCommentHighlight(index, record.id, activeReviewId)
    const patches = wordingPatches(index, record, activeReviewId, visibleIds)
    const spansActiveThread = !activeThread?.proposalTarget && proposalPosition !== undefined
      && activeThreadRange?.start !== undefined && activeThreadRange.end !== undefined
      && activeThreadRange.start <= proposalPosition && proposalPosition <= activeThreadRange.end
    const commentClass = spansActiveThread ? ' dm-review-thread dm-review-active dm-review-proposal-comment' : ''
    const paragraphClass = isInsertion && record.proposal && proposalParagraphPrefix(record.proposal) ? ' dm-review-paragraph' : ''
    if (wordings.has(record.id)) {
      shown.set(record.id, commentClass + (active ? ' dm-review-active' : ''))
      nestedEdits.set(record.id, patches)
      for (const patch of patches) {
        const add = (item: NestedWordingPatch) => {
          shown.set(item.id, '')
          nestedEdits.set(item.id, item.children)
          item.children.forEach(add)
        }
        add(patch)
      }
    } else if (!equationBlock && (markupView === 'all' || isInsertion || (record.status === 'open' && record.changeKind === 'replace')) && record.kind === 'change' && record.changeKind !== 'delete' && record.proposal?.trim() && proposalPosition !== undefined) {
      const source = record.proposal
      const label = reviewProposalText(source)
      // A space before or after inserted wording also belongs to the manuscript.
      const proposal = isInsertion ? source.replace(source.trim(), () => label || source.trim()) : label
      decorations.push(Decoration.widget(proposalPosition, () => {
        const marker = globalThis.document.createElement('span')
        marker.setAttribute('role', 'button')
        marker.tabIndex = 0
        marker.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            marker.click()
          }
        })
        marker.className = `dm-review-proposal dm-review-${record.status}${isInsertion ? ' dm-review-insertion' : ''}${active ? ' dm-review-active' : ''}${commentClass}${paragraphClass}`
        marker.dataset.reviewAnchor = anchorId
        Object.assign(marker, attribution(record))
        if (record.status === 'open' && (isInsertion || record.changeKind === 'replace')) marker.dataset.proposalId = record.id
        marker.setAttribute('aria-label', `Open ${record.changeKind ?? 'text'} suggestion: ${proposal}`)
        if (equation) marker.innerHTML = renderEquation(equation.tex, false).html
        else if ((isInsertion || record.changeKind === 'replace') && !/[\r\n]/.test(patches.length ? source.slice(proposalParagraphPrefix(source).length) : source)) {
          marker.append(renderInlineReviewWording(source, record.id, marker.ownerDocument, highlight, patches))
        } else marker.textContent = proposal
        return marker
      }, { key: `dm-review-proposal-${record.id}-${record.proposal}-${proposalPosition}-${record.status}-${active ? 'active' : 'idle'}-${highlight?.anchorId ?? ''}-${commentClass}-${JSON.stringify(patches)}`, side: 2 }))
    }
  }
  for (const [from, { to, tex, anchorId }] of equationPreviews) {
    decorations.push(Decoration.node(from, to, { class: 'dm-reviewed-equation', 'data-review-anchor': anchorId }, { reviewedEquationTex: tex }))
  }
  for (const [id, { position, node }] of wordings) {
    if (!shown.has(id)) {
      decorations.push(Decoration.node(position, position + node.nodeSize, { class: 'dm-review-wording-hidden' }, { supersededWording: true }))
      continue
    }
    decorations.push(Decoration.node(position, position + node.nodeSize, {
      ...attribution(index.byId.get(id)),
      class: 'dm-review-proposal dm-review-wording dm-review-open'
        + (node.attrs.insertion ? ' dm-review-insertion' : '')
        + (node.attrs.nested ? ' dm-review-nested-insertion' : '')
        + (node.attrs.prefix ? ' dm-review-paragraph' : '') + shown.get(id),
    }))
    if (node.lastChild?.type === manuscriptSchema.nodes.hard_break) {
      // ProseMirror adds a trailing BR to textblocks, but wording is inline.
      // Without this second BR WebKit and Chromium place the caret before the break.
      decorations.push(Decoration.widget(position + node.nodeSize - 1, view => {
        const br = view.dom.ownerDocument.createElement('br')
        br.className = 'ProseMirror-trailingBreak'
        return br
      }, { key: `dm-wording-trailing-break-${id}`, side: 1, raw: true }))
    }
    const highlight = proposalCommentHighlight(index, id, activeReviewId)
    const range = highlight && inlineReviewTargetRange(withoutReviewWording(node).content, highlight.target)
    const deleted = nestedEdits.get(id) ?? []
    let removed = 0
    node.forEach((child, offset) => {
      if (child.type === manuscriptSchema.nodes.review_wording) { removed += child.nodeSize; return }
      const decorate = (start: number, end: number, className: string, anchor: string, owner?: ReviewDecorationRecord) => {
        const from = Math.max(offset, start + removed), to = Math.min(offset + child.nodeSize, end + removed)
        if (from < to) decorations.push(Decoration.inline(position + 1 + from, position + 1 + to, {
          class: className, 'data-review-anchor': anchor, ...attribution(owner),
        }, { supersededWording: className === 'dm-review-nested-deletion' }))
      }
      if (range) decorate(range.from, range.to, 'dm-review-thread dm-review-active dm-review-proposal-comment', highlight!.anchorId)
      for (const patch of deleted) decorate(patch.from, patch.to, 'dm-review-nested-deletion', patch.anchorId, index.byId.get(patch.id))
    })
  }
  return decorations
}

function abstractParagraphDecorations(document: ProseMirrorNode) {
  const decorations: Decoration[] = []
  let inAbstract = false
  document.forEach((node, offset, index) => {
    if (node.type !== manuscriptSchema.nodes.paragraph) {
      inAbstract = node.type === manuscriptSchema.nodes.heading && Number(node.attrs.level) === 2
        && structuredHeadingText(node).trim().toLocaleLowerCase() === 'abstract'
      return
    }
    if (!inAbstract) return
    const continues = document.maybeChild(index + 1)?.type === manuscriptSchema.nodes.paragraph
    decorations.push(Decoration.node(offset, offset + node.nodeSize, {
      class: continues ? 'structured-abstract-paragraph continues' : 'structured-abstract-paragraph',
    }))
  })
  return decorations
}

function publicationBylineDecorations(document: ProseMirrorNode, byline?: PublicationByline) {
  if (!byline?.authors.length) return []
  const title = structuredBlockRanges(document).find((range) => range.headingLevel === 1)
  if (!title) return []
  const signature = JSON.stringify(byline)
  return [Decoration.widget(title.start + title.node.nodeSize, () => {
    const container = globalThis.document.createElement('div')
    container.className = 'structured-publication-byline'
    container.contentEditable = 'false'
    container.setAttribute('aria-label', 'Publication authors and affiliations')

    const authors = globalThis.document.createElement('div')
    authors.className = 'structured-publication-author-list'
    for (const author of byline.authors) {
      const item = globalThis.document.createElement('span')
      const name = globalThis.document.createElement('strong')
      name.textContent = author.name
      item.append(name)
      if (author.affiliationNumbers.length) {
        const numbers = globalThis.document.createElement('sup')
        numbers.textContent = author.affiliationNumbers.join(',')
        numbers.setAttribute('aria-label', `Affiliation${author.affiliationNumbers.length === 1 ? '' : 's'} ${author.affiliationNumbers.join(', ')}`)
        item.append(numbers)
      }
      if (author.orcid) {
        const orcid = globalThis.document.createElement('small')
        orcid.className = 'structured-author-orcid'
        orcid.textContent = 'ORCID'
        orcid.title = `ORCID ${author.orcid}`
        item.append(orcid)
      }
      authors.append(item)
    }
    container.append(authors)

    if (byline.affiliations.length) {
      const affiliations = globalThis.document.createElement('ol')
      affiliations.className = 'structured-publication-affiliations'
      affiliations.setAttribute('aria-label', 'Author affiliations')
      for (const [index, affiliation] of byline.affiliations.entries()) {
        const item = globalThis.document.createElement('li')
        const number = globalThis.document.createElement('sup')
        const text = globalThis.document.createElement('span')
        number.textContent = String(index + 1)
        text.textContent = affiliation
        item.append(number, text)
        affiliations.append(item)
      }
      container.append(affiliations)
    }
    return container
  }, { key: `dm-publication-byline-${signature}`, side: -1 })]
}

function blockHandleDecorations(
  document: ProseMirrorNode,
  readOnly: boolean,
  onKeyboardMove: (sourceId: string, direction: 'up' | 'down') => void,
  onDragStart: (sourceId: string) => void,
  onDragMove: (sourceId: string, clientX: number, clientY: number, target: EventTarget | null) => void,
  onDrop: (sourceId: string, clientX: number, clientY: number, target: EventTarget | null) => void,
  onDragEnd: () => void,
) {
  if (readOnly) return []
  return structuredBlockRanges(document).filter((range) => range.headingLevel !== 1 && !isPanelManagedNode(range.node)).map((range) => Decoration.widget(range.start, () => {
    const handle = globalThis.document.createElement('button')
    const isSection = range.headingLevel !== undefined
    const label = structuredBlockLabel(range)
    handle.type = 'button'
    handle.className = `structured-block-drag-handle${isSection ? ' structured-section-drag-handle' : ''}`
    handle.contentEditable = 'false'
    handle.draggable = false
    handle.dataset.blockId = range.id
    handle.dataset.blockKind = isSection ? 'section' : 'block'
    handle.setAttribute('aria-label', `Move ${isSection ? 'section' : 'block'} ${label}`)
    handle.title = 'Drag to reorder · Alt+Up/Down also moves this item'
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      const ownerDocument = handle.ownerDocument
      const pointerId = event.pointerId
      const startX = event.clientX
      const startY = event.clientY
      let dragging = false
      let preview: HTMLElement | undefined
      const cleanup = () => {
        preview?.remove()
        ownerDocument.removeEventListener('pointermove', move, true)
        ownerDocument.removeEventListener('pointerup', finish, true)
        ownerDocument.removeEventListener('pointercancel', cancel, true)
      }
      const move = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return
        if (!dragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5) return
        if (!dragging) {
          dragging = true
          handle.dataset.dragging = 'true'
          const block = handle.nextElementSibling
          if (block instanceof HTMLElement) {
            preview = ownerDocument.createElement('div')
            preview.className = 'structured-block-preview'
            preview.inert = true
            preview.setAttribute('aria-hidden', 'true')
            preview.style.width = `${block.getBoundingClientRect().width}px`
            const copy = block.cloneNode(true) as HTMLElement
            copy.removeAttribute('id')
            copy.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'))
            copy.querySelectorAll('iframe, object, embed, script, button, input, textarea').forEach(element => element.remove())
            preview.append(copy)
            ownerDocument.body.append(preview)
          }
          onDragStart(range.id)
        }
        if (preview) {
          preview.style.left = `${Math.max(0, Math.min(moveEvent.clientX + 14, window.innerWidth - preview.offsetWidth))}px`
          preview.style.top = `${Math.max(0, Math.min(moveEvent.clientY + 12, window.innerHeight - preview.offsetHeight))}px`
        }
        moveEvent.preventDefault()
        const scroller = handle.closest<HTMLElement>('.editor-area')
        if (scroller) {
          const bounds = scroller.getBoundingClientRect()
          if (moveEvent.clientY < bounds.top + 48) scroller.scrollTop -= Math.max(4, Math.ceil((bounds.top + 48 - moveEvent.clientY) / 3))
          else if (moveEvent.clientY > bounds.bottom - 48) scroller.scrollTop += Math.max(4, Math.ceil((moveEvent.clientY - bounds.bottom + 48) / 3))
        }
        onDragMove(range.id, moveEvent.clientX, moveEvent.clientY, moveEvent.target)
      }
      const finish = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== pointerId) return
        cleanup()
        upEvent.preventDefault()
        upEvent.stopPropagation()
        if (!dragging) {
          handle.focus({ preventScroll: true })
          return
        }
        onDrop(range.id, upEvent.clientX, upEvent.clientY, upEvent.target)
        onDragEnd()
        delete handle.dataset.dragging
      }
      const cancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId !== pointerId) return
        cleanup()
        if (dragging) onDragEnd()
        delete handle.dataset.dragging
      }
      ownerDocument.addEventListener('pointermove', move, true)
      ownerDocument.addEventListener('pointerup', finish, true)
      ownerDocument.addEventListener('pointercancel', cancel, true)
    })
    handle.addEventListener('keydown', (event) => {
      if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
      event.preventDefault()
      event.stopPropagation()
      onKeyboardMove(range.id, event.key === 'ArrowUp' ? 'up' : 'down')
    })
    return handle
  }, { key: `dm-block-handle-${range.id}`, side: -1 }))
}

function codeCellStatusLabel(status: string) {
  if (status === 'environment-changed') return 'Environment changed'
  if (status === 'output-missing') return 'Output missing'
  if (status === 'never-run') return 'Not run'
  if (status === 'stale') return 'Needs run'
  return status[0].toUpperCase() + status.slice(1).replaceAll('-', ' ')
}

function updateCodeCellStatus(dom: HTMLElement, status: string) {
  dom.dataset.status = status
  dom.querySelector<HTMLElement>('.structured-cell-status')?.replaceChildren(codeCellStatusLabel(status))
  const run = dom.querySelector<HTMLButtonElement>('.structured-code-run')
  if (run) {
    const running = status === 'running'
    const objectName = dom.querySelector('strong')?.textContent ?? 'reproducible computation'
    run.dataset.action = running ? 'interrupt' : 'run'
    run.textContent = running ? 'Interrupt' : 'Run cell'
    run.setAttribute('aria-label', `${running ? 'Interrupt' : 'Run'} ${objectName} (${dom.dataset.language ?? ''})`.replace(/\s+/g, ' ').trim())
  }
}

function codeLanguageExtension(language: string) {
  if (language === 'julia') return StreamLanguage.define(julia)
  if (language === 'r') return StreamLanguage.define(r)
  return StreamLanguage.define(python)
}

function panelManagedCodeNodeView(initialNode: ProseMirrorNode): NodeView {
  let node = initialNode
  const dom = document.createElement('div')
  dom.className = 'structured-panel-code-placeholder'
  dom.hidden = true
  dom.style.display = 'none'
  dom.contentEditable = 'false'
  dom.setAttribute('aria-hidden', 'true')
  const updateDom = () => {
    dom.dataset.dmId = String(node.attrs.id)
    dom.dataset.language = String(node.attrs.language)
    dom.dataset.role = node.attrs.outputKind === 'setup' ? 'setup' : 'values'
  }
  updateDom()
  return {
    dom,
    ignoreMutation: () => true,
    update(next) {
      if (next.type !== node.type || !isPanelManagedNode(next)) return false
      node = next
      updateDom()
      return true
    },
  }
}

function panelManagedOutputNodeView(initialNode: ProseMirrorNode): NodeView {
  let node = initialNode
  const dom = document.createElement('div')
  dom.className = 'structured-panel-output-placeholder'
  dom.hidden = true
  dom.style.display = 'none'
  dom.contentEditable = 'false'
  dom.setAttribute('aria-hidden', 'true')
  const updateDom = () => {
    dom.dataset.dmId = String(node.attrs.id)
    dom.dataset.cellId = String(node.attrs.cellId)
  }
  updateDom()
  return {
    dom,
    ignoreMutation: () => true,
    update(next) {
      if (next.type !== node.type || !isPanelManagedNode(next)) return false
      node = next
      updateDom()
      return true
    },
  }
}

function codeCellNodeView(
  initialNode: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined,
  isEditable: () => boolean,
  presentationStatus: (cellId: string) => ExecutionFreshnessStatus | undefined,
  actionsEnabled: () => boolean,
  browserViewOnly: () => boolean,
  viewOnlyLabel: () => string,
  viewOnlySummary: () => string,
  unavailableActionLabel: () => string,
  runAboveEnabled: (cellId: string) => boolean | undefined,
  onRun: (cellId: string) => void,
  onRunAbove: (cellId: string) => void,
  onInterrupt: (language: ExecutionLanguage) => void,
  onFormat: (cellId: string, language: ExecutionLanguage, code: string) => Promise<string | undefined>,
  sourceInOutput: (cellId: string) => boolean,
): NodeView {
  let node = initialNode
  let expanded = false
  let formatting = false
  let formattingPromise: Promise<void> | undefined
  let formatTimer: number | undefined
  let needsFormat = false
  let destroyed = false
  let syncingEditor = false
  let collapseAfterSuccessfulRun = false
  let previousPresentedStatus: string | undefined
  const dom = document.createElement('section')
  dom.className = 'structured-code-cell'

  const header = document.createElement('div')
  header.className = 'structured-code-cell-header'
  const language = document.createElement('span')
  language.className = 'structured-language'
  const label = document.createElement('strong')
  label.textContent = String(node.attrs.id)
  const status = document.createElement('span')
  status.className = 'structured-cell-status'
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'structured-code-toggle'
  const run = document.createElement('button')
  run.type = 'button'
  run.className = 'structured-code-run'
  const runAbove = document.createElement('button')
  runAbove.type = 'button'
  runAbove.className = 'structured-code-run-above'
  header.append(language, label, status, runAbove, run, toggle)

  const summary = document.createElement('p')
  summary.className = 'structured-code-summary'

  const editorHost = document.createElement('div')
  editorHost.className = 'structured-code-editor'
  const editableCompartment = new Compartment()
  const editor = new CodeMirrorView({
    parent: editorHost,
    state: CodeMirrorState.create({
      doc: String(node.attrs.code),
      extensions: [
        lineNumbers(),
        highlightSpecialChars(),
        codeHistory(),
        highlightActiveLine(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        codeLanguageExtension(String(node.attrs.language)),
        editableCompartment.of([
          CodeMirrorState.readOnly.of(!isEditable()),
          CodeMirrorView.editable.of(isEditable()),
        ]),
        CodeMirrorView.contentAttributes.of({
          'aria-label': `${String(node.attrs.language)} code cell ${String(node.attrs.id)}`,
          spellcheck: 'false',
        }),
        CodeMirrorView.lineWrapping,
        CodeMirrorView.domEventHandlers({
          blur: () => {
            void formatCode()
            return false
          },
        }),
        CodeMirrorView.updateListener.of((update) => {
          if (!update.docChanged || syncingEditor || !isEditable()) return
          const position = getPos()
          if (typeof position !== 'number') return
          needsFormat = ['python', 'r', 'julia'].includes(String(node.attrs.language))
          view.dispatch(view.state.tr.setNodeMarkup(position, undefined, {
            ...node.attrs,
            code: update.state.doc.toString(),
            status: 'stale',
          }).setMeta('dm-save-code-source', true))
          scheduleFormat()
        }),
        codeKeymap.of([
          {
            key: 'Escape',
            run: () => {
              void formatCode()
              expanded = false
              updateDom()
              toggle.focus()
              return true
            },
          },
          {
            key: 'Mod-Shift-f',
            run: () => {
              if (!['python', 'r', 'julia'].includes(String(node.attrs.language)) || formatting || !isEditable()) return false
              void formatCode(true)
              return true
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
      ],
    }),
  })

  const syncEditable = () => {
    const editable = isEditable()
    editor.dispatch({
      effects: editableCompartment.reconfigure([
        CodeMirrorState.readOnly.of(!editable),
        CodeMirrorView.editable.of(editable),
      ]),
    })
  }

  const clearScheduledFormat = () => {
    if (formatTimer === undefined) return
    window.clearTimeout(formatTimer)
    formatTimer = undefined
  }

  const scheduleFormat = () => {
    clearScheduledFormat()
    if (!needsFormat || !['python', 'r', 'julia'].includes(String(node.attrs.language))) return
    formatTimer = window.setTimeout(() => {
      formatTimer = undefined
      void formatCode()
    }, 650)
  }

  const formatCode = async (force = false): Promise<void> => {
    clearScheduledFormat()
    if (formattingPromise) return formattingPromise
    const cellLanguage = String(node.attrs.language) as ExecutionLanguage
    if ((!needsFormat && !force) || !isEditable() || !actionsEnabled() || !['python', 'r', 'julia'].includes(cellLanguage)) return

    formatting = true
    needsFormat = false
    dom.dataset.formatting = 'true'
    const source = editor.state.doc.toString()
    formattingPromise = (async () => {
      try {
        const formatted = await onFormat(String(node.attrs.id), cellLanguage, source)
        const position = getPos()
        if (destroyed || formatted === undefined || typeof position !== 'number' || !isEditable()) return
        if (editor.state.doc.toString() !== source) {
          needsFormat = true
          scheduleFormat()
          return
        }
        view.dispatch(view.state.tr.setNodeMarkup(position, undefined, {
          ...node.attrs,
          code: formatted,
          status: formatted === source ? node.attrs.status : 'stale',
        }).setMeta('dm-save-code-source', true))
      } finally {
        formatting = false
        delete dom.dataset.formatting
        formattingPromise = undefined
      }
    })()
    return formattingPromise
  }

  const updateDom = () => {
    const code = String(node.attrs.code)
    const cellId = String(node.attrs.id)
    const cellLanguage = String(node.attrs.language)
    const lines = code ? code.split(/\r\n|\r|\n/).length : 0
    const output = node.attrs.outputKind ? String(node.attrs.outputKind) : 'result'
    const objectName = output === 'values' ? 'computed values' : output
    const presentedStatus = presentationStatus(cellId) ?? String(node.attrs.status)
    const completedOutputRun = ['figure', 'table'].includes(output)
      && ['queued', 'running'].includes(previousPresentedStatus ?? '')
      && presentedStatus === 'current'
    if ((collapseAfterSuccessfulRun && presentedStatus === 'current') || completedOutputRun) {
      expanded = false
      collapseAfterSuccessfulRun = false
    } else if (collapseAfterSuccessfulRun && ['failed', 'interrupted', 'output-missing'].includes(presentedStatus)) {
      collapseAfterSuccessfulRun = false
    }
    previousPresentedStatus = presentedStatus
    dom.dataset.dmId = cellId
    dom.dataset.language = cellLanguage
    dom.dataset.outputKind = output
    dom.dataset.expanded = expanded ? 'true' : 'false'
    dom.hidden = sourceInOutput(cellId)
    dom.dataset.sourceStatus = String(node.attrs.status)
    language.textContent = cellLanguage === 'r' ? 'R' : cellLanguage
    label.textContent = `Reproducible ${objectName}`
    label.title = expanded ? `Computation cell ${cellId}` : ''
    const viewOnly = browserViewOnly()
    const canRunAbove = runAboveEnabled(cellId)
    dom.dataset.status = presentedStatus
    dom.dataset.executionMode = viewOnly ? 'browser-view-only' : 'desktop'
    status.textContent = viewOnly ? viewOnlyLabel() : codeCellStatusLabel(presentedStatus)
    summary.textContent = viewOnly
      ? `${viewOnlySummary()} · ${lines} ${lines === 1 ? 'line' : 'lines'}`
      : `Source saved with the manuscript · ${lines} ${lines === 1 ? 'line' : 'lines'}`
    summary.hidden = expanded
    editorHost.hidden = !expanded
    editorHost.id = `dm-code-${cellId.replace(/[^a-zA-Z0-9_.:-]+/g, '-')}`
    toggle.textContent = expanded ? 'Close source' : viewOnly ? 'View source' : 'Edit source'
    toggle.setAttribute('aria-label', `${expanded ? 'Close' : viewOnly ? 'View' : 'Edit'} saved computation source for reproducible ${objectName}`)
    toggle.setAttribute('aria-controls', editorHost.id)
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false')
    runAbove.hidden = viewOnly || canRunAbove === undefined
    runAbove.textContent = runAbove.hidden ? '' : 'Run above'
    runAbove.disabled = !actionsEnabled() || canRunAbove === false
    runAbove.setAttribute('aria-label', `Run all computations above reproducible ${objectName}`)
    updateCodeCellStatus(dom, presentedStatus)
    if (viewOnly) {
      status.textContent = viewOnlyLabel()
      run.dataset.action = 'unavailable'
      run.textContent = unavailableActionLabel()
      run.setAttribute('aria-label', `Execution unavailable in browser for reproducible ${objectName} (${cellLanguage})`)
      run.disabled = true
    } else {
      run.disabled = !actionsEnabled() && presentedStatus !== 'running'
    }
    if (editor.state.doc.toString() !== code) {
      syncingEditor = true
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: code } })
      syncingEditor = false
    }
    syncEditable()
    if (needsFormat && actionsEnabled() && !formatting) scheduleFormat()
    if (expanded) window.requestAnimationFrame(() => editor.requestMeasure())
  }
  updateDom()
  toggle.addEventListener('click', () => {
    if (expanded) void formatCode()
    expanded = !expanded
    updateDom()
    if (expanded) {
      editor.focus()
    } else toggle.focus()
  })
  run.addEventListener('click', () => {
    const cellLanguage = String(node.attrs.language) as ExecutionLanguage
    if (dom.dataset.status === 'running') onInterrupt(cellLanguage)
    else {
      collapseAfterSuccessfulRun = ['figure', 'table'].includes(String(node.attrs.outputKind))
      onRun(String(node.attrs.id))
    }
  })
  runAbove.addEventListener('click', () => {
    if (!runAbove.disabled) onRunAbove(String(node.attrs.id))
  })
  dom.addEventListener('dm-code-read-only-change', syncEditable)
  dom.addEventListener('dm-code-presentation-change', updateDom)
  dom.append(header, summary, editorHost)
  const stopSemanticRefresh = registerSemanticRefresh(view, () => { dom.hidden = sourceInOutput(String(node.attrs.id)) })
  return {
    dom,
    stopEvent: (event) => dom.contains(event.target as Node),
    ignoreMutation: () => true,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
    destroy() {
      destroyed = true
      stopSemanticRefresh()
      clearScheduledFormat()
      editor.destroy()
    },
  }
}

function rawNodeView(initialNode: ProseMirrorNode, view: EditorView, getPos: () => number | undefined, isEditable: () => boolean, onInspect: (nodeId: string) => void): NodeView {
  let node = initialNode
  let expanded = false
  const dom = document.createElement('aside')
  dom.className = 'structured-raw-node'
  dom.contentEditable = 'false'
  const summary = document.createElement('div')
  summary.className = 'structured-raw-summary'
  const badge = document.createElement('span')
  badge.textContent = 'Preserved source'
  const copy = document.createElement('span')
  copy.className = 'structured-raw-copy'
  const description = document.createElement('strong')
  const detail = document.createElement('small')
  detail.textContent = 'Unsupported syntax is kept byte-for-byte and hidden during normal writing.'
  copy.append(description, detail)
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'structured-raw-toggle'
  toggle.textContent = 'Inspect source'
  const inspector = document.createElement('section')
  inspector.className = 'structured-raw-inspector'
  inspector.hidden = true
  const inspectorHead = document.createElement('div')
  inspectorHead.className = 'structured-raw-inspector-head'
  const inspectorStatus = document.createElement('small')
  inspectorHead.append(inspectorStatus)
  const textarea = document.createElement('textarea')
  textarea.className = 'structured-raw-editor'
  textarea.spellcheck = false
  const actions = document.createElement('div')
  actions.className = 'structured-raw-actions'
  const fullSource = document.createElement('button')
  fullSource.type = 'button'
  fullSource.textContent = 'Open full source inspector'
  const close = document.createElement('button')
  close.type = 'button'
  close.textContent = 'Close'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'primary-button structured-raw-save'
  save.textContent = 'Save raw block'
  actions.append(fullSource, close, save)
  inspector.append(inspectorHead, textarea, actions)
  summary.append(badge, copy, toggle)
  dom.append(summary, inspector)

  const updateSave = () => { save.disabled = !isEditable() || textarea.value.length === 0 }
  const updateDom = () => {
    const nodeId = String(node.attrs.id)
    const format = String(node.attrs.format ?? 'Markdown')
    const raw = String(node.attrs.raw)
    const inspectorId = `dm-raw-inspector-${nodeId.replace(/[^a-zA-Z0-9_.:-]+/g, '-')}`
    dom.dataset.dmId = nodeId
    dom.dataset.format = format
    description.textContent = `${format} block`
    toggle.textContent = expanded ? 'Hide source' : 'Inspect source'
    toggle.setAttribute('aria-expanded', String(expanded))
    toggle.setAttribute('aria-controls', inspectorId)
    inspector.id = inspectorId
    inspector.hidden = !expanded
    textarea.setAttribute('aria-label', `Preserved ${format} source`)
    textarea.readOnly = !isEditable()
    inspectorStatus.textContent = `${raw.split(/\r\n|\r|\n/).length} lines · ${new TextEncoder().encode(raw).length} UTF-8 bytes${isEditable() ? '' : ' · read-only'}`
    if (!expanded) textarea.value = raw
    updateSave()
  }
  const closeInspector = () => {
    expanded = false
    textarea.value = String(node.attrs.raw)
    updateDom()
    toggle.focus()
  }
  const saveInspector = () => {
    const position = getPos()
    if (typeof position !== 'number' || !isEditable() || textarea.value.length === 0) return
    view.dispatch(view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, raw: textarea.value }))
    closeInspector()
  }
  toggle.addEventListener('click', () => {
    expanded = !expanded
    if (expanded) textarea.value = String(node.attrs.raw)
    updateDom()
    if (expanded) {
      textarea.focus()
      textarea.setSelectionRange(0, 0)
    } else toggle.focus()
  })
  fullSource.addEventListener('click', () => onInspect(String(node.attrs.id)))
  close.addEventListener('click', closeInspector)
  save.addEventListener('click', saveInspector)
  textarea.addEventListener('input', updateSave)
  textarea.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeInspector()
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      saveInspector()
    }
  })
  updateDom()
  return {
    dom,
    stopEvent: (event) => dom.contains(event.target as Node),
    ignoreMutation: () => true,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
  }
}

function citationNodeView(initialNode: ProseMirrorNode, view: EditorView, getPos: () => number | undefined, labelFor: (items: CitationItem[]) => string | undefined, onSelect: (id: string, items: CitationItem[], anchor: HTMLElement) => void): NodeView {
  let node = initialNode
  const dom = document.createElement('button')
  dom.type = 'button'
  dom.className = 'structured-citation'
  dom.contentEditable = 'false'
  const updateDom = () => {
    const keys = Array.isArray(node.attrs.keys) ? node.attrs.keys : []
    const label = labelFor(node.attrs.items ?? []) || String(node.attrs.rendered || `(${keys.join('; ')})`)
    dom.replaceChildren(...citationLabelRuns(label).map(run => {
      if (!run.tag) return document.createTextNode(run.text)
      const element = document.createElement(run.tag)
      element.textContent = run.text
      return element
    }))
    dom.title = keys.map((key: string) => `@${key}`).join('; ')
    dom.setAttribute('aria-label', `Edit citation ${keys.map((key: string) => `@${key}`).join(', ')}`)
    dom.dataset.dmId = String(node.attrs.id)
  }
  updateDom()
  dom.addEventListener('mousedown', (event) => event.preventDefault())
  dom.addEventListener('click', () => {
    const position = getPos()
    if (typeof position === 'number') view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, position)))
    onSelect(String(node.attrs.id), Array.isArray(node.attrs.items) ? node.attrs.items : [], dom)
  })
  return {
    dom,
    stopEvent: (event) => event.target instanceof Node && dom.contains(event.target),
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
  }
}

function linkMarkView(initialMark: ProseMirrorMark, view: EditorView, isEditable: () => boolean): MarkView {
  let mark = initialMark
  let editing = false
  const dom = document.createElement('span')
  dom.className = 'structured-link-mark'
  const link = document.createElement('a')
  link.className = 'structured-link-content'
  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'structured-link-edit'
  edit.contentEditable = 'false'
  edit.textContent = 'Link details'

  const backdrop = document.createElement('div')
  backdrop.className = 'structured-link-dialog-backdrop'
  const editor = document.createElement('div')
  editor.className = 'structured-link-editor'
  editor.contentEditable = 'false'
  editor.setAttribute('role', 'dialog')
  editor.setAttribute('aria-modal', 'true')
  editor.setAttribute('aria-label', 'Link details')
  const header = document.createElement('div')
  header.className = 'structured-link-dialog-head'
  const heading = document.createElement('strong')
  heading.textContent = 'Link details'
  const subtitle = document.createElement('small')
  header.append(heading, subtitle)
  const field = (text: string, input: HTMLInputElement, hint: string) => {
    const label = document.createElement('label')
    const caption = document.createElement('span')
    caption.textContent = text
    const note = document.createElement('small')
    note.textContent = hint
    label.append(caption, input, note)
    return label
  }
  const destination = document.createElement('input')
  destination.type = 'text'
  destination.className = 'structured-link-input'
  destination.setAttribute('aria-label', 'Link destination')
  destination.placeholder = 'https://example.org or notes/methods.md'
  destination.spellcheck = false
  const title = document.createElement('input')
  title.type = 'text'
  title.className = 'structured-link-input'
  title.setAttribute('aria-label', 'Link title')
  title.placeholder = 'Optional hover title'
  const validation = document.createElement('p')
  validation.className = 'structured-link-validation'
  validation.hidden = true
  const actions = document.createElement('div')
  actions.className = 'structured-link-actions'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'primary-button structured-link-save'
  save.textContent = 'Save link'
  actions.append(cancel, save)
  editor.append(
    header,
    field('Destination', destination, 'Use a web address, fragment, or project-relative path.'),
    field('Title', title, 'Optional; shown as supplementary hover text.'),
    validation,
    actions,
  )
  backdrop.append(editor)

  const updateSave = () => {
    const valid = isSafePortableLinkDestination(destination.value)
    validation.textContent = valid ? '' : 'Enter a portable destination without spaces or an unsafe script/data scheme.'
    validation.hidden = valid
    save.disabled = !isEditable() || !valid
  }
  const updateDom = () => {
    const href = String(mark.attrs.href)
    const linkTitle = mark.attrs.title ? String(mark.attrs.title) : ''
    if (isSafePortableLinkDestination(mark.attrs.href)) link.setAttribute('href', href)
    else link.removeAttribute('href')
    if (linkTitle) link.setAttribute('title', linkTitle)
    else link.removeAttribute('title')
    edit.disabled = !isEditable()
    edit.setAttribute('aria-label', 'Edit link details')
    if (!editing) {
      destination.value = href
      title.value = linkTitle
    }
    updateSave()
  }
  const closeEditor = () => {
    editing = false
    backdrop.remove()
    destination.value = String(mark.attrs.href)
    title.value = mark.attrs.title ? String(mark.attrs.title) : ''
    updateSave()
    edit.focus()
  }
  const saveEditor = () => {
    const href = destination.value.trim()
    if (!isEditable() || !isSafePortableLinkDestination(href) || !link.isConnected) return
    const from = view.posAtDOM(link, 0)
    const to = view.posAtDOM(link, link.childNodes.length)
    if (from >= to) return
    const nextMark = manuscriptSchema.marks.link.create({ href, title: title.value.trim() || null })
    view.dispatch(view.state.tr.removeMark(from, to, manuscriptSchema.marks.link).addMark(from, to, nextMark))
    closeEditor()
  }
  edit.addEventListener('mousedown', (event) => event.preventDefault())
  edit.addEventListener('click', () => {
    if (!isEditable()) return
    editing = true
    subtitle.textContent = link.textContent || String(mark.attrs.href)
    destination.value = String(mark.attrs.href)
    title.value = mark.attrs.title ? String(mark.attrs.title) : ''
    document.body.append(backdrop)
    updateSave()
    destination.focus()
    destination.select()
  })
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) closeEditor()
  })
  editor.addEventListener('mousedown', (event) => event.stopPropagation())
  cancel.addEventListener('click', closeEditor)
  save.addEventListener('click', saveEditor)
  destination.addEventListener('input', updateSave)
  const handleEditorKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeEditor()
      return
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      saveEditor()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = [...editor.querySelectorAll<HTMLElement>('input, button:not([disabled])')]
    if (!focusable.length) return
    const current = focusable.indexOf(document.activeElement as HTMLElement)
    const next = event.shiftKey
      ? (current <= 0 ? focusable.length - 1 : current - 1)
      : (current < 0 || current === focusable.length - 1 ? 0 : current + 1)
    event.preventDefault()
    focusable[next].focus()
  }
  editor.addEventListener('keydown', handleEditorKeydown)

  dom.append(link, edit)
  updateDom()
  return {
    dom,
    contentDOM: link,
    ignoreMutation: (mutation) => mutation.type === 'attributes' || !link.contains(mutation.target),
    update(next) {
      if (next.type !== mark.type) return false
      mark = next
      updateDom()
      return true
    },
    destroy() {
      backdrop.remove()
    },
  }
}

function crossReferenceNodeView(initialNode: ProseMirrorNode, view: EditorView, getPos: () => number | undefined, isEditable: () => boolean): NodeView {
  let node = initialNode
  let editing = false
  let selectedChoice: CrossReferenceChoice | undefined
  const dom = document.createElement('span')
  dom.className = 'structured-cross-reference'
  dom.contentEditable = 'false'
  const link = document.createElement('a')
  link.className = 'structured-cross-reference-link'
  link.setAttribute('data-dm-node', 'cross-reference')
  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'structured-cross-reference-edit'
  edit.textContent = 'Edit'
  const editor = document.createElement('span')
  editor.className = 'structured-cross-reference-editor'
  editor.hidden = true
  const search = document.createElement('input')
  search.type = 'search'
  search.className = 'structured-cross-reference-input'
  search.setAttribute('aria-label', 'Search cross-reference targets')
  search.placeholder = 'Search manuscript objects'
  search.spellcheck = false
  const select = document.createElement('select')
  select.className = 'structured-cross-reference-select'
  select.setAttribute('aria-label', 'Cross-reference target')
  select.size = 6
  const validation = document.createElement('small')
  validation.className = 'structured-cross-reference-validation'
  validation.hidden = true
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'primary-button'
  save.textContent = 'Save reference'
  editor.append(search, select, validation, cancel, save)

  const updateSave = () => {
    validation.textContent = selectedChoice
      ? ''
      : select.hidden
        ? `No manuscript objects match “${search.value}”.`
        : 'Choose a figure, table, equation, or section.'
    validation.hidden = Boolean(selectedChoice)
    save.disabled = !isEditable() || !selectedChoice
  }
  const updatePicker = () => {
    const objects = semanticManuscriptObjects(view.state.doc)
    const groups = groupedCrossReferenceChoices(objects, search.value)
    const choices = groups.flatMap((group) => group.items)
    select.replaceChildren()
    for (const group of groups) {
      const optgroup = document.createElement('optgroup')
      optgroup.label = group.label
      for (const choice of group.items) {
        const option = document.createElement('option')
        option.value = choice.key
        option.textContent = choice.text
        optgroup.append(option)
      }
      select.append(optgroup)
    }
    if (selectedChoice && choices.some((choice) => choice.key === selectedChoice?.key)) select.value = selectedChoice.key
    else {
      selectedChoice = undefined
      select.selectedIndex = -1
    }
    select.hidden = choices.length === 0
    updateSave()
  }
  const updateDom = () => {
    const target = String(node.attrs.target)
    const resolution = resolveSemanticReference(view.state.doc, target)
    dom.dataset.dmId = String(node.attrs.id)
    dom.dataset.target = target
    dom.dataset.referenceStatus = resolution.status
    link.dataset.dmId = String(node.attrs.id)
    link.tabIndex = 0
    if (resolution.objects.length === 1) link.href = `#${target}`
    else link.removeAttribute('href')
    const resolvedLabel = semanticCrossReferenceLabel(view.state.doc, target) ?? numberedCrossReferenceLabel(view.state.doc, target)
    link.textContent = resolution.status === 'duplicate' ? `${resolvedLabel} · ambiguous` : resolvedLabel
    link.title = resolution.status === 'valid'
      ? `Go to ${link.textContent}`
      : resolution.status === 'missing'
        ? `Missing cross-reference target @${target}`
        : resolution.status === 'duplicate'
          ? `Ambiguous cross-reference target @${target}`
          : `Target @${target} resolves to the wrong object kind`
    if (resolution.status === 'valid') link.removeAttribute('aria-invalid')
    else link.setAttribute('aria-invalid', 'true')
    edit.disabled = !isEditable()
    edit.setAttribute('aria-label', `Change ${link.textContent} reference`)
    search.readOnly = !isEditable()
    select.disabled = !isEditable()
    updateSave()
  }
  const closeEditor = () => {
    editing = false
    editor.hidden = true
    link.hidden = false
    edit.hidden = false
    search.value = ''
    selectedChoice = undefined
    updateSave()
    edit.focus()
  }
  const saveEditor = () => {
    const position = getPos()
    if (typeof position !== 'number' || !isEditable() || !selectedChoice) return
    const object = semanticManuscriptObjects(view.state.doc).find((candidate) => candidate.nodeId === selectedChoice?.nodeId)
    if (!object || selectedChoice.target !== (object.label ?? object.suggestedLabel)) return
    let transaction = view.state.tr
    if (!object.label) {
      const assigned = assignSemanticObjectLabel(transaction, object.nodeId, selectedChoice.target)
      if (!assigned) return
      transaction = assigned
    }
    view.dispatch(transaction.setNodeMarkup(position, undefined, {
      ...node.attrs,
      target: selectedChoice.target,
      rendered: formatCrossReferenceTarget(selectedChoice.target),
    }))
    closeEditor()
  }
  edit.addEventListener('mousedown', (event) => event.preventDefault())
  link.addEventListener('click', (event) => {
    event.preventDefault()
    const resolution = resolveSemanticReference(view.state.doc, String(node.attrs.target))
    if (resolution.objects.length === 1) navigateToSemanticObject(view, resolution.objects[0].nodeId)
    else if (isEditable()) edit.click()
  })
  edit.addEventListener('click', () => {
    if (!isEditable()) return
    editing = true
    link.hidden = true
    edit.hidden = true
    editor.hidden = false
    search.value = ''
    selectedChoice = crossReferenceChoices(semanticManuscriptObjects(view.state.doc))
      .find((choice) => choice.target === String(node.attrs.target))
    updatePicker()
    search.focus()
  })
  cancel.addEventListener('click', closeEditor)
  save.addEventListener('click', saveEditor)
  search.addEventListener('input', updatePicker)
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeEditor()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      const first = crossReferenceChoices(semanticManuscriptObjects(view.state.doc), search.value)[0]
      if (first) {
        selectedChoice = first
        updatePicker()
        select.focus()
      }
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      saveEditor()
    }
  })
  select.addEventListener('change', () => {
    selectedChoice = crossReferenceChoices(semanticManuscriptObjects(view.state.doc), search.value)
      .find((choice) => choice.key === select.value)
    updateSave()
  })

  dom.append(link, edit, editor)
  updateDom()
  const stopSemanticRefresh = registerSemanticRefresh(view, updateDom)
  return {
    dom,
    stopEvent: (event) => dom.contains(event.target as Node),
    ignoreMutation: () => true,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
    destroy: stopSemanticRefresh,
  }
}

// Read-only rendered surfaces still belong to the enclosing editable manuscript.
// Give the object a native editor selection so Delete, Backspace and undo work.
function selectObjectOnClick(view: EditorView, getPos: () => number | undefined, ...surfaces: HTMLElement[]) {
  for (const surface of surfaces) surface.addEventListener('click', event => {
    if (!view.editable || event.detail > 1 || event.shiftKey || event.metaKey || event.ctrlKey) return
    const position = getPos()
    if (position === undefined) return
    const resolved = view.state.doc.resolve(position)
    const start = resolved.parent.type === manuscriptSchema.nodes.figure ? resolved.before() : position
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, start)))
    view.focus()
  })
}

function equationNodeView(initialNode: ProseMirrorNode, view: EditorView, getPos: () => number | undefined, displayMode: boolean,
  isEditable: () => boolean, saveEquation: (position: number, current: ProseMirrorNode, edit: Transaction) => boolean,
  initialDecorations: readonly Decoration[] = []): NodeView {
  let node = initialNode
  let decorations = initialDecorations
  let editing = false
  const dom = document.createElement(displayMode ? 'figure' : 'span')
  dom.className = displayMode ? 'structured-equation structured-equation-display' : 'structured-equation structured-equation-inline'

  const header = document.createElement('div')
  header.className = 'structured-equation-header'
  const label = document.createElement('span')
  label.className = 'structured-equation-label'
  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'structured-equation-edit'
  edit.textContent = 'Edit'
  const references = document.createElement('button')
  references.type = 'button'
  references.className = 'semantic-object-references'
  references.addEventListener('click', () => {
    const target = node.attrs.label ? String(node.attrs.label) : ''
    if (target) navigateToSemanticReference(view, target)
  })
  if (displayMode) header.append(label, references, edit)

  const rendered = document.createElement(displayMode ? 'div' : 'span')
  rendered.className = 'structured-equation-render'
  const number = document.createElement('span')
  number.className = 'structured-equation-number'
  number.setAttribute('aria-hidden', 'true')
  const error = document.createElement(displayMode ? 'p' : 'span')
  error.className = 'structured-equation-error'
  const captionPreview = document.createElement('figcaption')
  captionPreview.className = 'structured-equation-caption'

  const editor = document.createElement(displayMode ? 'div' : 'span')
  editor.className = displayMode
    ? 'structured-equation-editor semantic-object-inspector'
    : 'structured-equation-editor'
  editor.hidden = true
  const inspectorHead = semanticInspectorHeader('Object details', 'Display equation')
  const input = document.createElement(displayMode ? 'textarea' : 'input')
  input.className = 'structured-equation-input'
  if (input instanceof HTMLInputElement) input.type = 'text'
  input.spellcheck = false
  input.autocapitalize = 'none'
  const labelField = document.createElement('label')
  labelField.className = 'structured-equation-label-field'
  const labelText = document.createElement('span')
  labelText.textContent = 'Cross-reference label'
  const labelInput = document.createElement('input')
  labelInput.type = 'text'
  labelInput.className = 'structured-equation-label-input'
  labelInput.setAttribute('aria-label', 'Display equation label')
  labelInput.placeholder = 'eq-model'
  labelInput.spellcheck = false
  const labelHint = document.createElement('small')
  labelHint.textContent = 'Optional; changing it also updates matching equation references.'
  labelField.append(labelText, labelInput, labelHint)
  const captionField = document.createElement('label')
  captionField.className = 'structured-equation-label-field'
  const captionText = document.createElement('span')
  captionText.textContent = 'Equation caption'
  const captionInput = document.createElement('textarea')
  captionInput.className = 'structured-equation-input structured-equation-caption-input'
  captionInput.setAttribute('aria-label', 'Display equation caption')
  captionInput.placeholder = 'Optional explanation shown below the equation'
  captionField.append(captionText, captionInput)
  const numbering = semanticNumberingField('Display equation numbering')
  const texField = document.createElement('label')
  texField.className = 'structured-equation-label-field semantic-object-source-field'
  const texLabel = document.createElement('span')
  texLabel.textContent = 'Equation source'
  const texHint = document.createElement('small')
  texHint.textContent = 'TeX used to render the equation.'
  texField.append(texLabel, input, texHint)
  const validation = document.createElement('p')
  validation.className = 'structured-equation-validation'
  validation.hidden = true
  const actions = document.createElement('span')
  actions.className = 'structured-equation-actions'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'primary-button'
  save.textContent = 'Save equation'
  actions.append(cancel, save)
  if (displayMode) editor.append(inspectorHead.header, captionField, labelField, numbering.field, texField, validation, actions)
  else editor.append(input, actions)

  const normalizedLabel = () => labelInput.value.trim().replace(/^#/, '')
  const updateSave = () => {
    const nextLabel = normalizedLabel()
    const previousLabel = displayMode && node.attrs.label ? String(node.attrs.label) : ''
    const validSyntax = !nextLabel || /^[a-zA-Z][\w.:-]*$/.test(nextLabel)
    const validEquationLabel = !displayMode
      || !nextLabel
      || nextLabel === previousLabel
      || (nextLabel.startsWith('eq-') && isCrossReferenceTarget(nextLabel))
    const referenced = displayMode && hasCrossReferences(view.state.doc, previousLabel)
    const keepsReferences = !referenced || (Boolean(nextLabel) && nextLabel.startsWith('eq-') && isCrossReferenceTarget(nextLabel))
    const unique = !displayMode || !nextLabel || !labelUsedByAnotherNode(view.state.doc, nextLabel, String(node.attrs.id))
    validation.textContent = !validSyntax
      ? 'Labels must start with a letter and contain only letters, numbers, dots, colons, underscores, or hyphens.'
      : !validEquationLabel
        ? 'New equation labels must use the portable eq-… form.'
        : !keepsReferences
          ? 'This equation is referenced in the manuscript. Keep a valid eq-… label so those links remain portable.'
          : !unique
            ? 'That label already belongs to another manuscript object.'
            : ''
    validation.hidden = validSyntax && validEquationLabel && keepsReferences && unique
    save.disabled = !isEditable() || !input.value.trim() || !validSyntax || !validEquationLabel || !keepsReferences || !unique
  }
  const updateDom = () => {
    const tex = String(node.attrs.tex)
    const equationLabel = displayMode && node.attrs.label ? String(node.attrs.label) : ''
    const equationCaption = displayMode ? String(node.attrs.captionMarkdown ?? '').trim() : ''
    const numbered = displayMode ? numberedObjectByNodeId(view.state.doc, String(node.attrs.id)) : undefined
    const description = displayMode ? (equationLabel ? `display equation ${equationLabel}` : 'display equation') : 'inline equation'
    const proposedTex = decorations.find(decoration => typeof decoration.spec.reviewedEquationTex === 'string')?.spec.reviewedEquationTex as string | undefined
    const result = renderEquation(proposedTex ?? tex, displayMode)
    dom.dataset.dmNode = displayMode ? 'equation' : 'equation-inline'
    dom.dataset.dmId = String(node.attrs.id)
    if (displayMode) {
      if (equationLabel) dom.id = equationLabel
      else dom.removeAttribute('id')
      dom.dataset.label = equationLabel
      label.textContent = numbered?.number ? `Equation ${numbered.number}` : 'Display equation'
      number.textContent = numbered?.number ? `(${numbered.number})` : ''
      number.hidden = !numbered?.number
      captionPreview.textContent = equationCaption
        ? `${numbered?.number ? `Equation ${numbered.number}. ` : ''}${manuscriptInlinePreview(equationCaption)}`
        : ''
      captionPreview.hidden = editing || !equationCaption
      updateObjectReferenceButton(references, view, equationLabel, numbered?.number ? `Equation ${numbered.number}` : 'display equation')
    }
    rendered.innerHTML = result.html
    const display = rendered.querySelector<HTMLElement>('.katex-display')
    if (display) display.tabIndex = 0
    rendered.hidden = Boolean(result.error)
    error.textContent = result.error ?? ''
    error.hidden = !result.error
    dom.classList.toggle('has-error', Boolean(result.error))
    edit.disabled = !isEditable()
    edit.setAttribute('aria-label', `Edit ${description}`)
    input.setAttribute('aria-label', `${description[0].toUpperCase()}${description.slice(1)} TeX`)
    input.readOnly = !isEditable()
    labelInput.readOnly = !isEditable()
    if (!editing) {
      input.value = tex
      labelInput.value = equationLabel
      captionInput.value = equationCaption
      numbering.select.value = isExplicitlyUnnumbered(node.attrs.sourceAttributes) ? 'unnumbered' : 'numbered'
    }
    captionInput.readOnly = !isEditable()
    labelInput.readOnly = !isEditable()
    numbering.select.disabled = !isEditable()
    updateSave()
  }
  const closeEditor = () => {
    editing = false
    editor.hidden = true
    rendered.hidden = dom.classList.contains('has-error')
    error.hidden = !dom.classList.contains('has-error')
    number.hidden = !numberedObjectByNodeId(view.state.doc, String(node.attrs.id))?.number
    captionPreview.hidden = !String(node.attrs.captionMarkdown ?? '').trim()
    edit.hidden = false
    input.value = String(node.attrs.tex)
    labelInput.value = displayMode && node.attrs.label ? String(node.attrs.label) : ''
    captionInput.value = displayMode ? String(node.attrs.captionMarkdown ?? '') : ''
    numbering.select.value = isExplicitlyUnnumbered(node.attrs.sourceAttributes) ? 'unnumbered' : 'numbered'
    updateSave()
    edit.focus()
  }
  const saveEditor = () => {
    const tex = input.value.trim()
    const position = getPos()
    const nextLabel = normalizedLabel()
    const previousLabel = displayMode && node.attrs.label ? String(node.attrs.label) : ''
    const referenced = displayMode && hasCrossReferences(view.state.doc, previousLabel)
    if (
      !tex
      || typeof position !== 'number'
      || !isEditable()
      || (displayMode && nextLabel && !/^[a-zA-Z][\w.:-]*$/.test(nextLabel))
      || (displayMode && nextLabel !== previousLabel && nextLabel && (!nextLabel.startsWith('eq-') || !isCrossReferenceTarget(nextLabel)))
      || (referenced && (!nextLabel || !nextLabel.startsWith('eq-') || !isCrossReferenceTarget(nextLabel)))
      || (displayMode && nextLabel && labelUsedByAnotherNode(view.state.doc, nextLabel, String(node.attrs.id)))
    ) return
    let transaction = view.state.tr.setNodeMarkup(position, undefined, displayMode ? {
      ...node.attrs,
      tex,
      label: nextLabel || null,
      captionMarkdown: captionInput.value.trim(),
      sourceAttributes: updatePortableAttributeClass(
        updatePortableAttributeId(node.attrs.sourceAttributes, previousLabel, nextLabel),
        'unnumbered',
        numbering.select.value === 'unnumbered',
      ),
    } : { ...node.attrs, tex })
    if (displayMode) transaction = retargetCrossReferences(transaction, previousLabel, nextLabel)
    if (saveEquation(position, node, transaction)) closeEditor()
  }
  edit.addEventListener('click', () => {
    if (!isEditable()) return
    editing = true
    rendered.hidden = true
    error.hidden = true
    number.hidden = true
    captionPreview.hidden = true
    edit.hidden = true
    editor.hidden = false
    input.value = String(node.attrs.tex)
    updateSave()
    input.focus()
    input.select()
    if (displayMode) revealSemanticInspector(editor)
  })
  cancel.addEventListener('click', closeEditor)
  save.addEventListener('click', saveEditor)
  input.addEventListener('input', updateSave)
  labelInput.addEventListener('input', updateSave)
  captionInput.addEventListener('input', updateSave)
  numbering.select.addEventListener('change', updateSave)
  const handleEditorKeydown = (event: Event) => {
    const keyboard = event as KeyboardEvent
    if (keyboard.key === 'Escape') {
      keyboard.preventDefault()
      closeEditor()
    } else if (keyboard.key === 'Enter' && (keyboard.metaKey || keyboard.ctrlKey)) {
      keyboard.preventDefault()
      saveEditor()
    }
  }
  input.addEventListener('keydown', handleEditorKeydown)
  labelInput.addEventListener('keydown', handleEditorKeydown)
  captionInput.addEventListener('keydown', handleEditorKeydown)
  numbering.select.addEventListener('keydown', handleEditorKeydown)

  if (displayMode) selectObjectOnClick(view, getPos, label, rendered)
  if (displayMode) dom.append(header, rendered, number, error, captionPreview, editor)
  else dom.append(rendered, error, edit, editor)
  updateDom()
  const stopSemanticRefresh = registerSemanticRefresh(view, updateDom)
  return {
    dom,
    stopEvent: (event) => dom.contains(event.target as Node),
    ignoreMutation: () => true,
    update(next, nextDecorations) {
      if (next.type !== node.type) return false
      node = next
      decorations = nextDecorations
      updateDom()
      return true
    },
    destroy: stopSemanticRefresh,
  }
}

function footnoteNumbers(document: ProseMirrorNode) {
  const numbers = new Map<string, number>()
  document.descendants((node) => {
    if (node.type === manuscriptSchema.nodes.footnote_reference) {
      const label = String(node.attrs.label)
      if (!numbers.has(label)) numbers.set(label, numbers.size + 1)
    }
    return true
  })
  return numbers
}

function footnoteDefinitionLabelUsedByAnotherNode(document: ProseMirrorNode, label: string, currentNodeId?: string) {
  let found = false
  document.descendants((candidate) => {
    if (
      candidate.type === manuscriptSchema.nodes.footnote_definition
      && String(candidate.attrs.id ?? '') !== currentNodeId
      && candidate.attrs.label === label
    ) found = true
    return !found
  })
  return found
}

function retargetFootnoteReferences(transaction: Transaction, previousLabel: string, nextLabel: string) {
  if (!previousLabel || !nextLabel || previousLabel === nextLabel) return transaction
  let updated = transaction
  transaction.doc.descendants((candidate, position) => {
    if (candidate.type === manuscriptSchema.nodes.footnote_reference && candidate.attrs.label === previousLabel) {
      updated = updated.setNodeMarkup(position, undefined, { ...candidate.attrs, label: nextLabel })
    }
    return true
  })
  return updated
}


function footnoteDomId(label: string) {
  return `dm-footnote-${label.replace(/[^a-zA-Z0-9_.:-]+/g, '-') || 'note'}`
}

function refreshFootnotePresentation(view: EditorView) {
  const numbers = footnoteNumbers(view.state.doc)
  view.dom.querySelectorAll<HTMLElement>('[data-footnote-label]').forEach((element) => {
    const label = element.dataset.footnoteLabel ?? ''
    const number = numbers.get(label)
    const descriptor = number ? `Footnote ${number}` : `Unreferenced footnote ${label}`
    if (element.classList.contains('structured-footnote-reference')) {
      const button = element.querySelector('button')
      if (button) {
        button.textContent = number ? String(number) : '?'
        button.setAttribute('aria-label', number ? `Go to footnote ${number}` : `Go to footnote ${label}`)
        button.setAttribute('aria-controls', footnoteDomId(label))
      }
    } else if (element.classList.contains('structured-footnote-definition')) {
      element.id = footnoteDomId(label)
      element.setAttribute('aria-label', descriptor)
      element.querySelector<HTMLElement>('.structured-footnote-number')?.replaceChildren(descriptor)
      const edit = element.querySelector<HTMLButtonElement>('.structured-footnote-edit')
      if (edit) edit.setAttribute('aria-label', number ? `Edit footnote ${number}` : `Edit unreferenced footnote ${label}`)
      element.querySelector<HTMLTextAreaElement>('.structured-footnote-textarea')
        ?.setAttribute('aria-label', number ? `Footnote ${number} content` : `Footnote ${label} content`)
    }
  })
}

function footnoteReferenceNodeView(initialNode: ProseMirrorNode, view: EditorView): NodeView {
  let node = initialNode
  const dom = document.createElement('sup')
  dom.className = 'structured-footnote-reference'
  dom.dataset.dmNode = 'footnote-reference'
  const button = document.createElement('button')
  button.type = 'button'
  const updateDom = () => {
    dom.dataset.dmId = String(node.attrs.id)
    dom.dataset.footnoteLabel = String(node.attrs.label)
    const number = footnoteNumbers(view.state.doc).get(String(node.attrs.label))
    button.textContent = number ? String(number) : '?'
    button.setAttribute('aria-label', number ? `Go to footnote ${number}` : `Go to footnote ${String(node.attrs.label)}`)
    button.setAttribute('aria-controls', footnoteDomId(String(node.attrs.label)))
  }
  updateDom()
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', () => {
    const definition = [...view.dom.querySelectorAll<HTMLElement>('.structured-footnote-definition')]
      .find((candidate) => candidate.dataset.footnoteLabel === String(node.attrs.label))
    definition?.scrollIntoView({ behavior: motionAwareScrollBehavior(), block: 'center' })
    definition?.focus({ preventScroll: true })
  })
  dom.append(button)
  return {
    dom,
    stopEvent: () => true,
    ignoreMutation: () => true,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
  }
}

function footnoteDefinitionNodeView(initialNode: ProseMirrorNode, view: EditorView, getPos: () => number | undefined, isEditable: () => boolean): NodeView {
  let node = initialNode
  let editing = false
  const dom = document.createElement('aside')
  dom.className = 'structured-footnote-definition'
  dom.dataset.dmNode = 'footnote'
  dom.tabIndex = -1

  const header = document.createElement('div')
  header.className = 'structured-footnote-header'
  const numberLabel = document.createElement('span')
  numberLabel.className = 'structured-footnote-number'
  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'structured-footnote-edit'
  edit.textContent = 'Edit'
  header.append(numberLabel, edit)

  const preview = document.createElement('p')
  preview.className = 'structured-footnote-preview'
  const editor = document.createElement('div')
  editor.className = 'structured-footnote-editor'
  editor.hidden = true
  const labelField = document.createElement('label')
  labelField.className = 'structured-footnote-label-field'
  const labelText = document.createElement('span')
  labelText.textContent = 'Portable label'
  const labelInput = document.createElement('input')
  labelInput.type = 'text'
  labelInput.className = 'structured-footnote-label-input'
  labelInput.setAttribute('aria-label', 'Footnote label')
  labelInput.placeholder = 'methods'
  labelInput.spellcheck = false
  const labelHint = document.createElement('small')
  labelHint.textContent = 'Changing this updates every matching reference.'
  labelField.append(labelText, labelInput, labelHint)
  const textarea = document.createElement('textarea')
  textarea.className = 'structured-footnote-textarea'
  const validation = document.createElement('p')
  validation.className = 'structured-footnote-validation'
  validation.hidden = true
  const actions = document.createElement('div')
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'primary-button'
  save.textContent = 'Save note'
  actions.append(cancel, save)
  editor.append(labelField, textarea, validation, actions)

  const descriptor = () => footnoteNumbers(view.state.doc).get(String(node.attrs.label))
  const normalizedLabel = () => labelInput.value.trim().replace(/^\[\^|\]$/g, '')
  const updateSave = () => {
    const nextLabel = normalizedLabel()
    const validLabel = /^[a-zA-Z0-9_.:-]+$/.test(nextLabel)
    const unique = validLabel && !footnoteDefinitionLabelUsedByAnotherNode(view.state.doc, nextLabel, String(node.attrs.id))
    validation.textContent = !validLabel
      ? 'Use a portable label containing letters, numbers, dots, colons, underscores, or hyphens.'
      : !unique
        ? 'That label already belongs to another footnote.'
        : ''
    validation.hidden = validLabel && unique
    save.disabled = !isEditable() || !textarea.value.trim() || !validLabel || !unique
  }
  const updateDom = () => {
    const number = descriptor()
    dom.dataset.dmId = String(node.attrs.id)
    dom.dataset.footnoteLabel = String(node.attrs.label)
    dom.id = footnoteDomId(String(node.attrs.label))
    numberLabel.textContent = number ? `Footnote ${number}` : `Unreferenced footnote ${String(node.attrs.label)}`
    dom.setAttribute('aria-label', number ? `Footnote ${number}` : `Unreferenced footnote ${String(node.attrs.label)}`)
    preview.textContent = manuscriptInlinePreview(String(node.attrs.contentMarkdown)) || 'Empty footnote'
    edit.disabled = !isEditable()
    edit.setAttribute('aria-label', number ? `Edit footnote ${number}` : `Edit unreferenced footnote ${String(node.attrs.label)}`)
    textarea.setAttribute('aria-label', number ? `Footnote ${number} content` : `Footnote ${String(node.attrs.label)} content`)
    textarea.readOnly = !isEditable()
    labelInput.readOnly = !isEditable()
    if (!editing) {
      labelInput.value = String(node.attrs.label)
      textarea.value = String(node.attrs.contentMarkdown)
    }
    updateSave()
  }
  const closeEditor = () => {
    editing = false
    editor.hidden = true
    preview.hidden = false
    edit.hidden = false
    labelInput.value = String(node.attrs.label)
    textarea.value = String(node.attrs.contentMarkdown)
    updateSave()
    edit.focus()
  }
  const saveEditor = () => {
    const content = textarea.value.trim()
    const nextLabel = normalizedLabel()
    const previousLabel = String(node.attrs.label)
    const position = getPos()
    if (
      !content
      || typeof position !== 'number'
      || !isEditable()
      || !/^[a-zA-Z0-9_.:-]+$/.test(nextLabel)
      || footnoteDefinitionLabelUsedByAnotherNode(view.state.doc, nextLabel, String(node.attrs.id))
    ) return
    let transaction = view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, label: nextLabel, contentMarkdown: content })
    transaction = retargetFootnoteReferences(transaction, previousLabel, nextLabel)
    view.dispatch(transaction)
    closeEditor()
  }
  edit.addEventListener('click', () => {
    if (!isEditable()) return
    editing = true
    preview.hidden = true
    edit.hidden = true
    editor.hidden = false
    labelInput.value = String(node.attrs.label)
    textarea.value = String(node.attrs.contentMarkdown)
    updateSave()
    textarea.focus()
    textarea.select()
  })
  cancel.addEventListener('click', closeEditor)
  save.addEventListener('click', saveEditor)
  labelInput.addEventListener('input', updateSave)
  textarea.addEventListener('input', updateSave)
  const handleEditorKeydown = (event: Event) => {
    const keyboard = event as KeyboardEvent
    if (keyboard.key === 'Escape') {
      keyboard.preventDefault()
      closeEditor()
    } else if (keyboard.key === 'Enter' && (keyboard.metaKey || keyboard.ctrlKey)) {
      keyboard.preventDefault()
      saveEditor()
    }
  }
  labelInput.addEventListener('keydown', handleEditorKeydown)
  textarea.addEventListener('keydown', handleEditorKeydown)
  dom.append(header, preview, editor)
  updateDom()
  return {
    dom,
    stopEvent: (event) => dom.contains(event.target as Node),
    ignoreMutation: () => true,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
  }
}

function retainedMarkdownImage(markdown: string) {
  const match = markdown.match(/!\[([^\]]*)\]\((<[^>\r\n]+>|[^)\s]+)(?:\s+["'][^"']*["'])?\)\s*(?:\{([^}\r\n]+)\})?/)
  if (!match) return undefined
  const rawSource = match[2]
  return {
    alt: match[1],
    source: rawSource.startsWith('<') && rawSource.endsWith('>') ? rawSource.slice(1, -1) : rawSource,
    sourceAttributes: match[3]?.trim(),
  }
}

function retainedMarkdownTable(markdown: string) {
  const lines = markdown.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
  const separator = lines.findIndex(isPipeTableSeparator)
  if (separator < 1) return undefined
  const headers = lines[separator - 1].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
  const alignments = lines[separator].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => {
    const value = cell.trim()
    return value.startsWith(':') && value.endsWith(':') ? 'center' : value.endsWith(':') ? 'right' : 'left'
  })
  const rows: string[][] = []
  let index = separator + 1
  while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
    rows.push(lines[index].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim().replaceAll('\\|', '|')))
    index += 1
  }
  return { headers, alignments, rows }
}

function safeOutputCaption(value: string) {
  return value.trim().replace(/<!--\s*dm-output:/gi, '&lt;!-- dm-output:').replaceAll('\r', ' ').replaceAll('\n', ' ')
}

export interface RetainedOutputPresentationEdit {
  caption: string
  label: string
  alt?: string
  numbered?: boolean
}

export function rewriteRetainedOutputPresentation(
  markdown: string,
  edit: RetainedOutputPresentationEdit,
  declaredKind: unknown,
) {
  const ending = markdown.includes('\r\n') ? '\r\n' : markdown.includes('\r') ? '\r' : '\n'
  const start = markdown.match(/<!-- dm-output:start[^>]*-->/)?.[0]
  const end = '<!-- dm-output:end -->'
  const publishedValues = [...markdown.matchAll(/^\s*<!-- dm-published-value\b[^>]*-->\s*$/gm)].map((match) => match[0].trim())
  const body = retainedOutputBody(markdown)
  const presentation = retainedOutputPresentation(markdown, declaredKind)
  const nextCaption = safeOutputCaption(edit.caption)
  const withLabel = updatePortableAttributeId(presentation.sourceAttributes, presentation.label ?? '', edit.label)
  const nextAttributes = edit.numbered === undefined
    ? withLabel
    : updatePortableAttributeClass(withLabel, 'unnumbered', !edit.numbered)
  let nextBody = body

  if (presentation.kind === 'image') {
    const markdownImage = retainedMarkdownImage(body)
    const htmlImage = markdownImage ? undefined : embeddedExecutionImageFromHtml(body)
    const imageSource = markdownImage?.source ?? htmlImage?.source
    if (!imageSource) return markdown
    const alt = edit.alt ?? markdownImage?.alt ?? htmlImage?.alt ?? 'Generated image output'
    const portableSource = /^data:/i.test(imageSource) ? imageSource : imageSource.includes(' ') ? `<${imageSource}>` : imageSource
    nextBody = `![${alt.replaceAll(']', '\\]')}](${portableSource})${nextAttributes ? `{${nextAttributes}}` : ''}${nextCaption ? `${ending}: ${nextCaption}` : ''}`
  } else if (presentation.kind === 'table') {
    const lines = body.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
    const separator = lines.findIndex(isPipeTableSeparator)
    if (separator >= 1) {
      let index = separator + 1
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) index += 1
      while (index < lines.length && !lines[index].trim()) index += 1
      if (parseTableCaptionLine(lines[index] ?? '')) lines.splice(index, 1)
    } else {
      if (!executionTableFromHtml(body)) return markdown
      if (parseTableCaptionLine(lines.at(-1) ?? '')) lines.pop()
    }
    while (lines.at(-1) === '') lines.pop()
    if (nextCaption || nextAttributes) {
      if (separator < 1) lines.push('')
      lines.push(`:${nextCaption ? ` ${nextCaption}` : ''}${nextAttributes ? ` {${nextAttributes}}` : ''}`)
    }
    nextBody = lines.join(ending)
  }

  return [start, ...publishedValues, nextBody, end].filter(Boolean).join(ending)
}

function assignSemanticObjectLabel(transaction: Transaction, nodeId: string, label: string) {
  let found = false
  transaction.doc.descendants((candidate, position) => {
    if (found || String(candidate.attrs.id ?? '') !== nodeId) return !found
    if (
      candidate.type === manuscriptSchema.nodes.heading
      || candidate.type === manuscriptSchema.nodes.table
      || candidate.type === manuscriptSchema.nodes.equation_block
      || candidate.type === manuscriptSchema.nodes.image
    ) {
      const previousLabel = candidate.attrs.label ? String(candidate.attrs.label) : ''
      transaction = transaction.setNodeMarkup(position, undefined, {
        ...candidate.attrs,
        label,
        sourceAttributes: updatePortableAttributeId(candidate.attrs.sourceAttributes, previousLabel, label),
      })
      found = true
      return false
    }
    if (candidate.type === manuscriptSchema.nodes.output_block) {
      const presentation = retainedOutputPresentation(String(candidate.attrs.markdown), candidate.attrs.kind)
      const markdown = rewriteRetainedOutputPresentation(
        String(candidate.attrs.markdown),
        {
          caption: presentation.caption ?? '',
          label,
          alt: presentation.alt,
          numbered: !presentation.unnumbered,
        },
        candidate.attrs.kind,
      )
      if (retainedOutputPresentation(markdown, candidate.attrs.kind).label !== label) return false
      transaction = transaction.setNodeMarkup(position, undefined, { ...candidate.attrs, markdown })
      transaction = updateCodeCellSemanticReference(transaction, String(candidate.attrs.cellId), label)
      found = true
      return false
    }
    return true
  })
  return found ? transaction : undefined
}

function insertSemanticCrossReference(view: EditorView, target: string, targetNodeId?: string, position?: number) {
  const normalized = target.trim().replace(/^@/, '')
  if (!isCrossReferenceTarget(normalized)) return false
  let transaction = view.state.tr
  if (position !== undefined) {
    if (!objectReferenceTextPosition(transaction.doc, position)) return false
    transaction.setSelection(TextSelection.create(transaction.doc, position))
  }
  if (targetNodeId) {
    const object = semanticManuscriptObjects(transaction.doc).find((candidate) => candidate.nodeId === targetNodeId)
    if (!object || normalized !== (object.label ?? object.suggestedLabel)) return false
    if (!object.label) {
      const assigned = assignSemanticObjectLabel(transaction, targetNodeId, normalized)
      if (!assigned) return false
      transaction = assigned
    }
  }
  const reference = manuscriptSchema.nodes.cross_reference.createChecked({
    id: randomId('cross-reference'), target: normalized, rendered: formatCrossReferenceTarget(normalized),
  })
  if (position === undefined) view.dispatch(transaction.replaceSelectionWith(reference))
  else {
    const { $from } = transaction.selection
    const left = /[\p{L}\p{N})\].]$/u.test($from.nodeBefore?.text ?? '') ? [manuscriptSchema.text(' ')] : []
    const right = /^[\w.:-]*[a-zA-Z0-9]/.test($from.nodeAfter?.text ?? '') ? [manuscriptSchema.text(' ')] : []
    transaction.insert($from.pos, Fragment.fromArray([...left, reference, ...right]))
    transaction.setSelection(TextSelection.create(transaction.doc, $from.pos + left.length + reference.nodeSize))
    view.dispatch(closeHistory(transaction))
    view.dispatch(closeHistory(view.state.tr))
  }
  view.focus()
  return true
}

const outputSourceCells = new WeakMap<ProseMirrorNode, Set<string>>()

function cellsShownInOutputs(document: ProseMirrorNode) {
  const previous = outputSourceCells.get(document)
  if (previous) return previous
  const cells = new Set<string>()
  document.forEach(node => {
    if (node.type === manuscriptSchema.nodes.output_block && !isPanelManagedNode(node)
      && retainedOutputPresentation(String(node.attrs.markdown), node.attrs.kind).kind !== 'markdown') cells.add(String(node.attrs.cellId))
  })
  outputSourceCells.set(document, cells)
  return cells
}

type ObjectReferenceNavigation = ReturnType<typeof createObjectReferenceNavigation>

function outputNodeView(
  initialNode: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined,
  resolveAssetUrl: (path: string) => string,
  isEditable: () => boolean,
  objectReferenceNavigation: ObjectReferenceNavigation,
  mountOutputSource: (element: HTMLElement, cellId?: string) => void,
  isDesktopRequired: () => boolean,
  desktopHref: () => string | undefined,
  codeStatus: (cellId: string) => ExecutionFreshnessStatus | undefined,
  onCopyReference?: (label: string) => void,
): NodeView {
  let node = initialNode
  let editing = false
  const dom = document.createElement('section')
  dom.className = 'structured-output'
  const header = document.createElement('div')
  header.className = 'structured-output-header'
  const descriptor = document.createElement('span')
  descriptor.className = 'structured-output-label'
  descriptor.textContent = 'Retained output'
  let objectName = ''
  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'structured-output-edit'
  const reference = objectReferenceMenu(view, dom, () => {
    const presentation = retainedOutputPresentation(String(node.attrs.markdown), node.attrs.kind)
    return {
      id: String(node.attrs.id), name: objectName,
      kind: presentation.kind === 'table' ? 'table' : 'figure', label: presentation.label,
    }
  }, isEditable, objectReferenceNavigation, onCopyReference)
  header.append(descriptor, reference.trigger, edit)

  const content = document.createElement('div')
  content.className = 'structured-output-content'
  const captionPreview = document.createElement('figcaption')
  captionPreview.className = 'structured-output-caption'
  const editor = document.createElement('div')
  editor.className = 'structured-output-editor semantic-object-inspector'
  editor.hidden = true
  const captionField = document.createElement('label')
  captionField.append(document.createTextNode('Caption'))
  const captionInput = document.createElement('textarea')
  captionInput.className = 'structured-output-input'
  captionInput.setAttribute('aria-label', 'Generated output caption')
  captionField.append(captionInput)
  const altField = document.createElement('label')
  altField.append(document.createTextNode('Alt text (image description)'))
  const altInput = document.createElement('textarea')
  altInput.className = 'structured-output-input'
  altInput.setAttribute('aria-label', 'Alt text (image description)')
  const altHint = document.createElement('small')
  altHint.textContent = 'Describe what someone would miss if they could read the caption but couldn’t see the figure.'
  altField.append(altInput, altHint)
  const labelField = document.createElement('label')
  labelField.append(document.createTextNode('Cross-reference label'))
  const labelInput = document.createElement('input')
  labelInput.className = 'structured-output-input'
  labelInput.setAttribute('aria-label', 'Generated output label')
  labelInput.spellcheck = false
  labelField.append(labelInput)
  const numbering = semanticNumberingField('Generated output numbering')
  const provenance = document.createElement('details')
  provenance.className = 'semantic-object-provenance'
  const provenanceSummary = document.createElement('summary')
  const sourceTitle = document.createTextNode('')
  const sourceNote = document.createElement('small')
  sourceNote.className = 'generated-source-note'
  sourceNote.textContent = DESKTOP_RESULT_NOTE
  provenanceSummary.append(sourceTitle)
  const provenanceText = document.createElement('p')
  const sourceEditor = document.createElement('div')
  sourceEditor.className = 'output-source-editor'
  sourceEditor.id = randomId('output-source')
  provenance.append(provenanceSummary, sourceNote, provenanceText, sourceEditor)
  provenance.addEventListener('toggle', () => {
    if (editing && provenance.open) updateDom()
  })
  const validation = document.createElement('p')
  validation.className = 'structured-output-validation'
  validation.hidden = true
  const actions = document.createElement('div')
  actions.className = 'structured-output-actions'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'primary-button'
  save.textContent = 'Save details'
  actions.append(cancel, save)
  editor.append(captionField, altField, labelField, numbering.field, provenance, validation, actions)

  const normalizedLabel = () => labelInput.value.trim().replace(/^#/, '')
  const updateSave = () => {
    const presentation = retainedOutputPresentation(String(node.attrs.markdown), node.attrs.kind)
    const nextLabel = normalizedLabel()
    const isTable = presentation.kind === 'table'
    const expectedPrefix = isTable ? 'tbl-' : 'fig-'
    const validSyntax = !nextLabel || /^[a-zA-Z][\w.:-]*$/.test(nextLabel)
    const hasPortableLabel = nextLabel.startsWith(expectedPrefix) && isCrossReferenceTarget(nextLabel)
    const validKind = !nextLabel || nextLabel === presentation.label || hasPortableLabel
    const keepsReferences = !hasCrossReferences(view.state.doc, presentation.label ?? '')
      || hasPortableLabel
    const unique = !semanticLabelUsedByAnotherObject(view.state.doc, nextLabel, String(node.attrs.id))
    validation.textContent = !validSyntax
      ? 'Labels must start with a letter and contain only letters, numbers, dots, colons, underscores, or hyphens.'
      : !validKind
        ? `${isTable ? 'Table' : 'Figure'} labels must use the portable ${expectedPrefix}… form.`
        : !keepsReferences
        ? `Keep a valid ${expectedPrefix}… label so references to this ${isTable ? 'table' : 'figure'} continue to work.`
        : !unique
          ? 'That label already belongs to another manuscript object.'
          : ''
    validation.hidden = validSyntax && validKind && keepsReferences && unique
    save.disabled = !isEditable() || !validSyntax || !validKind || !keepsReferences || !unique
  }
  let renderedOutput: { markdown: string; kind: RetainedOutputPresentation['kind'] } | undefined
  let renderedImage: { element: HTMLImageElement; source: string } | undefined
  const refreshImageSource = () => {
    if (!renderedImage) return
    const { element, source } = renderedImage
    const url = safeEmbeddedImageDataUrl(source) ?? resolveAssetUrl(source)
    if (element.getAttribute('src') === url) return
    // Decode previews we already have before scrolling reaches them.
    element.loading = url.startsWith('data:') || url.startsWith('blob:') ? 'eager' : 'lazy'
    element.src = url
  }
  const updateContent = (markdown: string, kind: RetainedOutputPresentation['kind']) => {
    if (renderedOutput?.markdown === markdown && renderedOutput.kind === kind) {
      refreshImageSource()
      return
    }
    renderedOutput = { markdown, kind }
    renderedImage = undefined
    content.replaceChildren()
    const markdownImage = retainedMarkdownImage(markdown)
    const htmlImage = markdownImage ? undefined : embeddedExecutionImageFromHtml(markdown)
    if (kind === 'image' && (markdownImage || htmlImage)) {
      const element = document.createElement('img')
      selectObjectOnClick(view, getPos, element)
      element.alt = markdownImage?.alt ?? htmlImage?.alt ?? 'Generated image output'
      element.decoding = 'async'
      renderedImage = { element, source: markdownImage?.source ?? htmlImage!.source }
      refreshImageSource()
      content.append(element)
    } else if (kind === 'table') {
      const retainedTable = retainedMarkdownTable(markdown)
      const retainedHtmlTable = retainedTable ? undefined : executionTableFromHtml(markdown)
      const tableData = retainedTable ?? (retainedHtmlTable ? {
        headers: retainedHtmlTable.columns,
        alignments: retainedHtmlTable.columns.map(() => 'left'),
        rows: retainedHtmlTable.rows.map((row) => row.map((value) => String(value ?? ''))),
      } : undefined)
      if (tableData) {
        const table = document.createElement('table')
        selectObjectOnClick(view, getPos, table)
        const head = document.createElement('thead')
        const headRow = document.createElement('tr')
        tableData.headers.forEach((value, index) => {
          const cell = document.createElement('th')
          cell.textContent = manuscriptInlinePreview(value)
          cell.style.textAlign = tableData.alignments[index]
          headRow.append(cell)
        })
        head.append(headRow)
        const body = document.createElement('tbody')
        tableData.rows.forEach((values) => {
          const row = document.createElement('tr')
          tableData.headers.forEach((_header, index) => {
            const cell = document.createElement('td')
            cell.textContent = manuscriptInlinePreview(values[index] ?? '')
            cell.style.textAlign = tableData.alignments[index]
            row.append(cell)
          })
          body.append(row)
        })
        table.append(head, body)
        content.append(table)
      }
    } else {
      const preview = document.createElement('pre')
      preview.textContent = markdown
      content.append(preview)
    }
  }
  const updateDom = () => {
    const markdown = retainedOutputBody(String(node.attrs.markdown))
    const presentation = retainedOutputPresentation(String(node.attrs.markdown), node.attrs.kind)
    const numbered = numberedObjectByNodeId(view.state.doc, String(node.attrs.id))
    const isObject = presentation.kind !== 'markdown'
    const kindLabel = presentation.kind === 'table' ? 'Table' : presentation.kind === 'image' ? 'Figure' : 'Retained output'
    let sourceCell: ProseMirrorNode | undefined
    view.state.doc.descendants((candidate) => {
      if (candidate.type === manuscriptSchema.nodes.code_cell && String(candidate.attrs.id) === String(node.attrs.cellId)) sourceCell = candidate
      return !sourceCell
    })
    dom.dataset.dmId = String(node.attrs.id)
    dom.dataset.cellId = String(node.attrs.cellId)
    dom.dataset.outputKind = presentation.kind
    dom.classList.toggle('values-only', !markdown)
    dom.classList.toggle('structured-output-image', presentation.kind === 'image')
    dom.classList.toggle('structured-output-table', presentation.kind === 'table')
    if (!markdown) dom.setAttribute('aria-hidden', 'true')
    else dom.removeAttribute('aria-hidden')
    objectName = numbered?.number ? `${kindLabel} ${numbered.number}` : kindLabel
    descriptor.hidden = isObject
    header.classList.toggle('semantic-object-header', isObject)
    if (isObject) {
      reference.refresh()
    } else {
      reference.close()
      reference.trigger.hidden = true
      editing = false
      editor.hidden = true
      provenance.open = false
    }
    edit.hidden = !isObject || editing
    edit.textContent = isEditable() ? 'Edit' : 'Details'
    edit.setAttribute('aria-label', `${isEditable() ? 'Edit' : 'Details for'} ${objectName}`)
    editor.setAttribute('aria-label', `Details for ${objectName}`)
    cancel.textContent = isEditable() ? 'Cancel' : 'Close'
    save.hidden = !isEditable()
    altField.hidden = presentation.kind !== 'image'
    const language = sourceCell && String(sourceCell.attrs.language).replace(/^./, char => char.toUpperCase())
    const sourceId = sourceCell && String(sourceCell.attrs.id)
    sourceTitle.textContent = language ? `Source · Generated in ${language}` : 'Source'
    if (desktopHref()) {
      const link = document.createElement('a')
      link.href = desktopHref()!
      link.textContent = DESKTOP_RESULT_NOTE
      sourceNote.replaceChildren(link)
    } else sourceNote.textContent = DESKTOP_RESULT_NOTE
    sourceNote.hidden = !sourceId || !isDesktopRequired()
    provenanceText.textContent = sourceId
      ? isLegacyMachineObjectLabel(sourceId) ? '' : `Code cell ${sourceId}`
      : `The code that generated this ${kindLabel.toLowerCase()} is unavailable.`
    const status = sourceId && (codeStatus(sourceId) ?? String(sourceCell?.attrs.status))
    if (status && ['stale', 'output-missing', 'failed', 'queued', 'running', 'interrupted'].includes(status)) {
      provenanceText.textContent = [provenanceText.textContent, codeCellStatusLabel(status)].filter(Boolean).join(' · ')
    }
    provenanceText.hidden = !provenanceText.textContent
    if (isObject && editing && provenance.open && sourceId) mountOutputSource(sourceEditor, sourceId)
    if (!isObject || !sourceId) mountOutputSource(sourceEditor)
    updateContent(markdown, presentation.kind)
    const caption = presentation.caption ? manuscriptInlinePreview(presentation.caption) : ''
    captionPreview.textContent = `${numbered?.number ? `${kindLabel} ${numbered.number}.` : ''}${caption ? `${numbered?.number ? ' ' : ''}${caption}` : ''}`
    captionPreview.hidden = !numbered?.number && !caption
    if (presentation.kind === 'table') dom.insertBefore(captionPreview, content)
    else content.after(captionPreview)
    if (!editing) {
      captionInput.value = presentation.caption ?? ''
      altInput.value = presentation.alt ?? ''
      labelInput.value = presentation.label ?? ''
      numbering.select.value = presentation.unnumbered ? 'unnumbered' : 'numbered'
    }
    captionInput.readOnly = !isEditable()
    altInput.readOnly = !isEditable()
    labelInput.readOnly = !isEditable()
    numbering.select.disabled = !isEditable()
    updateSave()
  }
  const closeEditor = () => {
    editing = false
    editor.hidden = true
    provenance.open = false
    mountOutputSource(sourceEditor)
    updateDom()
    edit.focus()
  }
  const saveEditor = () => {
    const position = getPos()
    if (typeof position !== 'number' || save.disabled || !isEditable()) return
    const presentation = retainedOutputPresentation(String(node.attrs.markdown), node.attrs.kind)
    const previousLabel = presentation.label ?? ''
    const nextLabel = normalizedLabel()
    const markdown = rewriteRetainedOutputPresentation(
      String(node.attrs.markdown),
      {
        caption: captionInput.value,
        label: nextLabel,
        alt: altInput.value.trim(),
        numbered: numbering.select.value === 'numbered',
      },
      node.attrs.kind,
    )
    let transaction = view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, markdown })
    transaction = updateCodeCellSemanticReference(transaction, String(node.attrs.cellId), nextLabel)
    transaction = retargetCrossReferences(transaction, previousLabel, nextLabel)
    view.dispatch(transaction)
    closeEditor()
  }
  edit.addEventListener('click', () => {
    editing = true
    editor.hidden = false
    edit.hidden = true
    updateSave()
    captionInput.focus()
    captionInput.select()
    revealSemanticInspector(editor)
  })
  cancel.addEventListener('click', closeEditor)
  save.addEventListener('click', saveEditor)
  captionInput.addEventListener('input', updateSave)
  altInput.addEventListener('input', updateSave)
  labelInput.addEventListener('input', updateSave)
  numbering.select.addEventListener('change', updateSave)
  editor.addEventListener('keydown', (keyboard) => {
    if (keyboard.key === 'Escape') {
      keyboard.preventDefault()
      closeEditor()
    } else if (keyboard.key === 'Enter' && (keyboard.metaKey || keyboard.ctrlKey) && !sourceEditor.contains(keyboard.target as Node)) {
      keyboard.preventDefault()
      saveEditor()
    }
  })
  selectObjectOnClick(view, getPos, descriptor, captionPreview)
  dom.append(header, content, captionPreview, editor)
  dom.addEventListener('dm-code-presentation-change', updateDom)
  updateDom()
  const stopSemanticRefresh = registerSemanticRefresh(view, updateDom)
  return {
    dom,
    stopEvent: (event) => dom.contains(event.target as Node),
    ignoreMutation: () => true,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
    destroy() {
      stopSemanticRefresh()
      reference.close()
      mountOutputSource(sourceEditor)
    },
  }
}

function updatePortableAttributeId(sourceAttributes: unknown, previousLabel: string, nextLabel: string) {
  if (previousLabel === nextLabel) return sourceAttributes ? String(sourceAttributes) : (nextLabel ? `#${nextLabel}` : null)
  const source = sourceAttributes ? String(sourceAttributes) : ''
  const id = /(^|\s)#[a-zA-Z][\w.:-]*(?=\s|$)/
  if (nextLabel) {
    if (id.test(source)) return source.replace(id, (_match, prefix: string) => `${prefix}#${nextLabel}`)
    return [`#${nextLabel}`, source.trim()].filter(Boolean).join(' ')
  }
  const withoutId = source.replace(id, '$1').replace(/\s+/g, ' ').trim()
  return withoutId || null
}

export function updatePortableAttributeClass(sourceAttributes: unknown, className: string, enabled: boolean) {
  const classToken = `.${className.replace(/^\./, '')}`
  const tokens = String(sourceAttributes ?? '').trim().split(/\s+/).filter(Boolean)
  const retained = tokens.filter((token) => token !== classToken)
  if (enabled) retained.push(classToken)
  return retained.join(' ') || null
}

function semanticInspectorHeader(title: string, context: string) {
  const header = document.createElement('div')
  header.className = 'semantic-object-inspector-head'
  const heading = document.createElement('strong')
  heading.textContent = title
  const detail = document.createElement('small')
  detail.textContent = context
  header.append(heading, detail)
  return { header, detail }
}

function semanticNumberingField(ariaLabel: string) {
  const field = document.createElement('label')
  field.className = 'semantic-object-numbering-field'
  const label = document.createElement('span')
  label.textContent = 'Numbering'
  const select = document.createElement('select')
  select.className = 'semantic-object-numbering'
  select.setAttribute('aria-label', ariaLabel)
  const numbered = document.createElement('option')
  numbered.value = 'numbered'
  numbered.textContent = 'Number automatically'
  const unnumbered = document.createElement('option')
  unnumbered.value = 'unnumbered'
  unnumbered.textContent = 'Do not number'
  select.append(numbered, unnumbered)
  const hint = document.createElement('small')
  hint.textContent = 'Stored portably in the manuscript source.'
  field.append(label, select, hint)
  return { field, select }
}

function revealSemanticInspector(inspector: HTMLElement) {
  requestAnimationFrame(() => inspector.scrollIntoView?.({ block: 'center', behavior: motionAwareScrollBehavior() }))
}

const semanticRefreshCallbacks = new WeakMap<EditorView, Set<() => void>>()

function registerSemanticRefresh(view: EditorView, callback: () => void) {
  const callbacks = semanticRefreshCallbacks.get(view) ?? new Set<() => void>()
  callbacks.add(callback)
  semanticRefreshCallbacks.set(view, callbacks)
  return () => callbacks.delete(callback)
}

function refreshSemanticPresentation(view: EditorView) {
  semanticRefreshCallbacks.get(view)?.forEach((callback) => callback())
}

function isPlainProseEdit(transaction: Transaction) {
  return transaction.steps.every((step, index) => {
    if (!(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false
    const before = transaction.docs[index]
    const start = before.resolve(step.from)
    if (start.parent.type !== manuscriptSchema.nodes.paragraph || !start.sameParent(before.resolve(step.to))) return false
    for (const fragment of [before.slice(step.from, step.to).content, step.slice.content]) {
      for (let child = 0; child < fragment.childCount; child++) {
        if (!fragment.child(child).isText) return false
      }
    }
    return true
  })
}

function semanticDomSelector(value: string) {
  return globalThis.CSS?.escape ? globalThis.CSS.escape(value) : value.replace(/["\\]/g, '\\$&')
}

function navigateToSemanticObject(view: EditorView, nodeId: string) {
  const target = view.dom.querySelector<HTMLElement>(`[data-dm-id="${semanticDomSelector(nodeId)}"]`)
  if (!target) return false
  emphasizeSemanticNavigationTarget(target)
  return true
}

function referenceElements(view: EditorView, target: string) {
  return [...view.dom.querySelectorAll<HTMLElement>(`.structured-cross-reference[data-target="${semanticDomSelector(target)}"]`)]
}

function navigateToSemanticReference(view: EditorView, target: string) {
  const reference = referenceElements(view, target)[0]
  if (!reference) return false
  emphasizeSemanticNavigationTarget(reference)
  reference.querySelector<HTMLAnchorElement>('.structured-cross-reference-link')?.focus({ preventScroll: true })
  return true
}

function updateObjectReferenceButton(button: HTMLButtonElement, view: EditorView, target: string, objectName: string) {
  const count = target ? referenceElements(view, target).length : 0
  button.hidden = count === 0
  button.textContent = count === 1 ? '1 reference' : `${count} references`
  button.setAttribute('aria-label', count
    ? `Go to ${count === 1 ? 'the' : 'the first of'} ${count} reference${count === 1 ? '' : 's'} to ${objectName}`
    : `No references to ${objectName}`)
}

function hasCrossReferences(document: ProseMirrorNode, target: string) {
  let found = false
  if (!target) return found
  document.descendants((candidate) => {
    if (candidate.type === manuscriptSchema.nodes.cross_reference && candidate.attrs.target === target) found = true
    return !found
  })
  return found
}

function retargetCrossReferences(transaction: Transaction, previousTarget: string, nextTarget: string) {
  if (!previousTarget || !nextTarget || previousTarget === nextTarget) return transaction
  let updated = transaction
  transaction.doc.descendants((candidate, position) => {
    if (candidate.type === manuscriptSchema.nodes.cross_reference && candidate.attrs.target === previousTarget) {
      updated = updated.setNodeMarkup(position, undefined, {
        ...candidate.attrs,
        target: nextTarget,
        rendered: formatCrossReferenceTarget(nextTarget),
      })
    }
    return true
  })
  return updated
}

function updateCodeCellSemanticReference(transaction: Transaction, cellId: string, nextLabel: string) {
  let updated = transaction
  transaction.doc.descendants((candidate, position) => {
    if (candidate.type !== manuscriptSchema.nodes.code_cell || String(candidate.attrs.id) !== cellId) return true
    const attributes = { ...((candidate.attrs.attributes ?? {}) as Record<string, unknown>) }
    if (nextLabel) attributes.reference = nextLabel
    else delete attributes.reference
    updated = updated.setNodeMarkup(position, undefined, { ...candidate.attrs, attributes })
    return false
  })
  return updated
}

function labelUsedByAnotherNode(document: ProseMirrorNode, label: string, currentNodeId?: string) {
  let found = false
  if (!label) return found
  document.descendants((candidate) => {
    if (String(candidate.attrs.id ?? '') !== currentNodeId && candidate.attrs.label === label) found = true
    return !found
  })
  return found
}

function semanticLabelUsedByAnotherObject(document: ProseMirrorNode, label: string, currentNodeId?: string) {
  if (!label) return false
  return semanticManuscriptObjects(document)
    .some((object) => object.nodeId !== currentNodeId && object.label === label)
}

function positionForNodeId(document: ProseMirrorNode, nodeType: ProseMirrorNode['type'], id: string) {
  let found: number | undefined
  document.descendants((candidate, position) => {
    if (candidate.type === nodeType && candidate.attrs.id === id) found = position
    return found === undefined
  })
  return found
}

function headingNodeView(
  initialNode: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined,
  isEditable: () => boolean,
): NodeView {
  let node = initialNode
  let editing = false
  const level = Number(node.attrs.level)
  const dom = document.createElement('div')
  dom.className = 'structured-heading-card'
  const heading = document.createElement(`h${Math.min(6, Math.max(1, level))}`)
  heading.className = 'structured-heading-content'

  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'structured-heading-edit'
  edit.textContent = 'Object details'
  edit.contentEditable = 'false'
  const references = document.createElement('button')
  references.type = 'button'
  references.className = 'semantic-object-references structured-heading-references'
  references.contentEditable = 'false'
  references.addEventListener('click', () => {
    const target = node.attrs.label ? String(node.attrs.label) : ''
    if (target) navigateToSemanticReference(view, target)
  })

  const backdrop = document.createElement('div')
  backdrop.className = 'structured-heading-dialog-backdrop'
  const editor = document.createElement('div')
  editor.className = 'structured-heading-editor semantic-object-inspector'
  editor.contentEditable = 'false'
  editor.setAttribute('role', 'dialog')
  editor.setAttribute('aria-modal', 'true')
  editor.setAttribute('aria-label', 'Section object details')
  const editorHeader = document.createElement('div')
  editorHeader.className = 'structured-heading-dialog-head'
  const editorTitle = document.createElement('strong')
  editorTitle.textContent = 'Object details'
  const editorSubtitle = document.createElement('small')
  editorHeader.append(editorTitle, editorSubtitle)
  const label = document.createElement('label')
  const labelText = document.createElement('span')
  labelText.textContent = 'Cross-reference label'
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'structured-heading-input'
  input.setAttribute('aria-label', 'Section label')
  input.placeholder = 'sec-methods'
  input.spellcheck = false
  const hint = document.createElement('small')
  hint.textContent = 'Optional; changing it also updates matching section references.'
  label.append(labelText, input, hint)
  const numbering = semanticNumberingField('Section numbering')
  const validation = document.createElement('p')
  validation.className = 'structured-heading-validation'
  validation.hidden = true
  const actions = document.createElement('div')
  actions.className = 'structured-heading-actions'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'primary-button structured-heading-save'
  save.textContent = 'Save section'
  actions.append(cancel, save)
  editor.append(editorHeader, label, numbering.field, validation, actions)

  const normalizedLabel = () => input.value.trim().replace(/^#/, '')
  const updateSave = () => {
    const nextLabel = normalizedLabel()
    const previousLabel = node.attrs.label ? String(node.attrs.label) : ''
    const validSyntax = !nextLabel || /^[a-zA-Z][\w.:-]*$/.test(nextLabel)
    const validSectionLabel = !nextLabel
      || nextLabel === previousLabel
      || (nextLabel.startsWith('sec-') && isCrossReferenceTarget(nextLabel))
    const referenced = hasCrossReferences(view.state.doc, previousLabel)
    const keepsReferences = !referenced || (Boolean(nextLabel) && nextLabel.startsWith('sec-') && isCrossReferenceTarget(nextLabel))
    const unique = !nextLabel || !labelUsedByAnotherNode(view.state.doc, nextLabel, String(node.attrs.id))
    validation.textContent = !validSyntax
      ? 'Labels must start with a letter and contain only letters, numbers, dots, colons, underscores, or hyphens.'
      : !validSectionLabel
        ? 'New section labels must use the portable sec-… form.'
        : !keepsReferences
          ? 'This section is referenced in the manuscript. Keep a valid sec-… label so those links remain portable.'
          : !unique
            ? 'That label already belongs to another manuscript object.'
            : ''
    validation.hidden = validSyntax && validSectionLabel && keepsReferences && unique
    save.disabled = !isEditable() || !validSyntax || !validSectionLabel || !keepsReferences || !unique
  }
  const updateDom = () => {
    const sectionLabel = node.attrs.label ? String(node.attrs.label) : ''
    const headingText = structuredHeadingText(node)
    const sectionTitle = headingText.trim().toLocaleLowerCase()
    const sourceAttributes = node.attrs.sourceAttributes ? String(node.attrs.sourceAttributes) : ''
    dom.dataset.dmId = String(node.attrs.id)
    dom.dataset.label = sectionLabel
    dom.dataset.level = String(node.attrs.level)
    if (Number(node.attrs.level) === 2) {
      dom.dataset.sectionKind = sectionTitle === 'abstract'
        ? 'abstract'
        : /(?:^|\s)\.unnumbered(?:\s|$)/.test(sourceAttributes) ? 'unnumbered' : 'numbered'
    } else {
      delete dom.dataset.sectionKind
    }
    editorSubtitle.textContent = headingText || 'Untitled section'
    if (heading.id !== sectionLabel) {
      if (sectionLabel) heading.id = sectionLabel
      else heading.removeAttribute('id')
    }
    edit.disabled = !isEditable()
    edit.setAttribute('aria-label', sectionLabel
      ? `Edit section ${sectionLabel} details`
      : `Add a cross-reference label to ${headingText || 'this section'}`)
    if (!editing) input.value = sectionLabel
    updateObjectReferenceButton(references, view, sectionLabel, headingText || 'section')
    numbering.select.value = isExplicitlyUnnumbered(sourceAttributes) ? 'unnumbered' : 'numbered'
    numbering.select.disabled = !isEditable()
    updateSave()
  }
  const closeEditor = () => {
    editing = false
    backdrop.remove()
    edit.hidden = false
    input.value = node.attrs.label ? String(node.attrs.label) : ''
    numbering.select.value = isExplicitlyUnnumbered(node.attrs.sourceAttributes) ? 'unnumbered' : 'numbered'
    updateSave()
    const escapedId = globalThis.CSS?.escape ? globalThis.CSS.escape(String(node.attrs.id)) : String(node.attrs.id).replace(/["\\]/g, '\\$&')
    const focusReturnTarget = () => {
      const returnTarget = edit.isConnected
        ? edit
        : view.dom.querySelector<HTMLButtonElement>(`[data-dm-id="${escapedId}"] .structured-heading-edit`)
      returnTarget?.focus()
    }
    focusReturnTarget()
    queueMicrotask(focusReturnTarget)
    window.setTimeout(focusReturnTarget, 0)
  }
  const saveEditor = () => {
    const position = getPos() ?? positionForNodeId(view.state.doc, node.type, String(node.attrs.id))
    const nextLabel = normalizedLabel()
    const previousLabel = node.attrs.label ? String(node.attrs.label) : ''
    const referenced = hasCrossReferences(view.state.doc, previousLabel)
    if (
      typeof position !== 'number'
      || !isEditable()
      || (nextLabel && !/^[a-zA-Z][\w.:-]*$/.test(nextLabel))
      || (nextLabel !== previousLabel && nextLabel && (!nextLabel.startsWith('sec-') || !isCrossReferenceTarget(nextLabel)))
      || (referenced && (!nextLabel || !nextLabel.startsWith('sec-') || !isCrossReferenceTarget(nextLabel)))
      || (nextLabel && labelUsedByAnotherNode(view.state.doc, nextLabel, String(node.attrs.id)))
    ) return
    let transaction = view.state.tr.setNodeMarkup(position, undefined, {
      ...node.attrs,
      label: nextLabel || null,
      sourceAttributes: updatePortableAttributeClass(
        updatePortableAttributeId(node.attrs.sourceAttributes, previousLabel, nextLabel),
        'unnumbered',
        numbering.select.value === 'unnumbered',
      ),
    })
    transaction = retargetCrossReferences(transaction, previousLabel, nextLabel)
    view.dispatch(transaction)
    closeEditor()
  }
  edit.addEventListener('click', () => {
    if (!isEditable()) return
    editing = true
    edit.hidden = true
    document.body.append(backdrop)
    updateDom()
    input.focus()
    input.select()
  })
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) closeEditor()
  })
  editor.addEventListener('mousedown', (event) => event.stopPropagation())
  cancel.addEventListener('click', closeEditor)
  save.addEventListener('click', saveEditor)
  input.addEventListener('input', updateSave)
  numbering.select.addEventListener('change', updateSave)
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      saveEditor()
    }
  })
  editor.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeEditor()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = [...editor.querySelectorAll<HTMLElement>('input, select, button:not([disabled])')]
    if (!focusable.length) return
    const current = focusable.indexOf(document.activeElement as HTMLElement)
    const next = event.shiftKey
      ? (current <= 0 ? focusable.length - 1 : current - 1)
      : (current < 0 || current === focusable.length - 1 ? 0 : current + 1)
    event.preventDefault()
    focusable[next].focus()
  })

  backdrop.append(editor)
  dom.append(heading, references, edit)
  updateDom()
  const stopSemanticRefresh = registerSemanticRefresh(view, updateDom)
  return {
    dom,
    contentDOM: heading,
    stopEvent: (event) => !heading.contains(event.target as Node) && dom.contains(event.target as Node),
    // The wrapper owns the reference ID. Only the heading's editable content
    // participates in ProseMirror's DOM reconciliation.
    ignoreMutation: (mutation) => !heading.contains(mutation.target)
      || (mutation.type === 'attributes' && mutation.target === heading && mutation.attributeName === 'id'),
    update(next) {
      if (next.type !== node.type || next.attrs.level !== node.attrs.level) return false
      node = next
      updateDom()
      return true
    },
    destroy() {
      stopSemanticRefresh()
      if (!editing) backdrop.remove()
    },
  }
}

function captionNodeView(initialNode: ProseMirrorNode, view: EditorView, getPos: () => number | undefined): NodeView {
  let node = initialNode
  const dom = document.createElement('figcaption')
  dom.className = 'structured-figure-caption'
  const prefix = document.createElement('strong')
  prefix.className = 'structured-object-number'
  prefix.contentEditable = 'false'
  const contentDOM = document.createElement('span')
  contentDOM.className = 'structured-figure-caption-content'
  dom.append(prefix, contentDOM)
  const updateDom = () => {
    const position = getPos()
    const resolved = typeof position === 'number' ? view.state.doc.resolve(position) : undefined
    const image = resolved?.parent.type === manuscriptSchema.nodes.figure ? resolved.parent.firstChild : undefined
    const numbered = image ? numberedObjectByNodeId(view.state.doc, String(image.attrs.id)) : undefined
    prefix.textContent = numbered?.number ? `Figure ${numbered.number}. ` : ''
    prefix.hidden = !numbered?.number
    dom.dataset.dmId = String(node.attrs.id)
  }
  updateDom()
  const stopSemanticRefresh = registerSemanticRefresh(view, updateDom)
  return {
    dom,
    contentDOM,
    ignoreMutation: (mutation) => mutation.type !== 'selection' && !contentDOM.contains(mutation.target),
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
    destroy: stopSemanticRefresh,
  }
}

function imageNodeView(
  initialNode: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined,
  resolveAssetUrl: (path: string) => FigurePreview,
  isEditable: () => boolean,
  objectReferenceNavigation: ObjectReferenceNavigation,
  onCopyReference?: (label: string) => void,
): NodeView {
  let node = initialNode
  let editing = false
  const dom = document.createElement('div')
  dom.className = 'structured-figure-media'
  dom.contentEditable = 'false'

  const header = document.createElement('div')
  header.className = 'structured-figure-header semantic-object-header'
  let objectName = 'Figure'
  const reference = objectReferenceMenu(view, dom, () => ({ id: String(node.attrs.id),
    kind: 'figure', name: objectName, label: node.attrs.label ? String(node.attrs.label) : undefined,
  }), isEditable, objectReferenceNavigation, onCopyReference)
  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'structured-figure-edit'
  const openPdf = document.createElement('button')
  openPdf.type = 'button'
  openPdf.textContent = 'Open PDF'
  openPdf.title = 'Open the original PDF in a project tab'
  header.append(reference.trigger, edit)

  const image = document.createElement('img')
  selectObjectOnClick(view, getPos, image)
  image.loading = 'lazy'
  image.decoding = 'async'
  const externalImageNotice = document.createElement('p')
  externalImageNotice.className = 'structured-figure-external-notice'
  const numberline = document.createElement('figcaption')
  numberline.className = 'structured-figure-numberline'
  selectObjectOnClick(view, getPos, numberline, externalImageNotice)

  const editor = document.createElement('div')
  editor.className = 'structured-figure-editor semantic-object-inspector'
  editor.hidden = true
  const fields = document.createElement('div')
  fields.className = 'structured-figure-fields'
  const field = (text: string, input: HTMLInputElement, note?: string) => {
    const label = document.createElement('label')
    const caption = document.createElement('span')
    caption.textContent = text
    label.append(caption, input)
    if (note) {
      const hint = document.createElement('small')
      hint.textContent = note
      label.append(hint)
    }
    return label
  }
  const source = document.createElement('input')
  source.type = 'text'
  source.className = 'structured-figure-input'
  source.setAttribute('aria-label', 'Figure source path')
  source.spellcheck = false
  const alt = document.createElement('input')
  alt.type = 'text'
  alt.className = 'structured-figure-input'
  alt.setAttribute('aria-label', 'Alt text (image description)')
  const title = document.createElement('input')
  title.type = 'text'
  title.className = 'structured-figure-input'
  title.setAttribute('aria-label', 'Figure title')
  const captionInput = document.createElement('input')
  captionInput.type = 'text'
  captionInput.className = 'structured-figure-input'
  captionInput.setAttribute('aria-label', 'Figure caption')
  const labelInput = document.createElement('input')
  labelInput.type = 'text'
  labelInput.className = 'structured-figure-input'
  labelInput.setAttribute('aria-label', 'Figure label')
  labelInput.spellcheck = false
  const numbering = semanticNumberingField('Figure numbering')
  fields.append(
    field('Caption', captionInput),
    field('Alt text (image description)', alt, 'Describe what someone would miss if they could read the caption but couldn’t see the figure.'),
    field('Cross-reference label', labelInput, 'Optional; changing it also updates matching references.'),
    numbering.field,
  )
  const provenance = document.createElement('details')
  provenance.className = 'semantic-object-provenance figure-image-source'
  const sourceSummary = document.createElement('summary')
  sourceSummary.textContent = 'Source · Image file'
  provenance.append(sourceSummary, field('Image source', source, 'Use a project-relative path.'), field('Hover title', title))
  const validation = document.createElement('p')
  validation.className = 'structured-figure-validation'
  validation.hidden = true
  const actions = document.createElement('div')
  actions.className = 'structured-figure-actions'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'primary-button'
  save.textContent = 'Save figure'
  actions.append(cancel, save)
  editor.append(fields, provenance, validation, actions)

  const normalizedLabel = () => labelInput.value.trim().replace(/^#/, '')
  const figureContext = () => {
    const position = getPos()
    if (typeof position !== 'number') return undefined
    const resolved = view.state.doc.resolve(position)
    if (resolved.parent.type !== manuscriptSchema.nodes.figure) return undefined
    return {
      node: resolved.parent,
      position: resolved.before(resolved.depth),
      caption: resolved.parent.childCount > 1 ? resolved.parent.child(1) : undefined,
    }
  }
  const updateSave = () => {
    const nextLabel = normalizedLabel()
    const previousLabel = node.attrs.label ? String(node.attrs.label) : ''
    const validLabelSyntax = !nextLabel || /^[a-zA-Z][\w.:-]*$/.test(nextLabel)
    const validFigureLabel = !nextLabel
      || nextLabel === previousLabel
      || (nextLabel.startsWith('fig-') && isCrossReferenceTarget(nextLabel))
    const referenced = hasCrossReferences(view.state.doc, previousLabel)
    const keepsReferences = !referenced || (Boolean(nextLabel) && nextLabel.startsWith('fig-') && isCrossReferenceTarget(nextLabel))
    const unique = !semanticLabelUsedByAnotherObject(view.state.doc, nextLabel, String(node.attrs.id))
    validation.textContent = !validLabelSyntax
      ? 'Labels must start with a letter and contain only letters, numbers, dots, colons, underscores, or hyphens.'
      : !validFigureLabel
        ? 'New figure labels must use the portable fig-… form.'
      : !keepsReferences
        ? 'This figure is referenced in the manuscript. Keep a valid fig-… label so those links remain portable.'
        : !unique
          ? 'That label already belongs to another manuscript object.'
          : ''
    validation.hidden = validLabelSyntax && validFigureLabel && keepsReferences && unique
    save.disabled = !isEditable() || !source.value.trim() || !validLabelSyntax || !validFigureLabel || !keepsReferences || !unique
  }
  const updateDom = () => {
    const sourcePath = String(node.attrs.src)
    const figureLabel = node.attrs.label ? String(node.attrs.label) : ''
    const imageTitle = node.attrs.title ? String(node.attrs.title) : ''
    const context = figureContext()
    const numbered = numberedObjectByNodeId(view.state.doc, String(node.attrs.id))
    dom.dataset.dmNode = 'figure-image'
    dom.dataset.dmId = String(node.attrs.id)
    dom.dataset.label = figureLabel
    if (figureLabel) dom.id = figureLabel
    else dom.removeAttribute('id')
    objectName = numbered?.number ? `Figure ${numbered.number}` : 'Figure'
    reference.refresh()
    edit.textContent = isEditable() ? 'Edit' : 'Details'
    edit.setAttribute('aria-label', `${isEditable() ? 'Edit' : 'Details for'} ${objectName}`)
    editor.setAttribute('aria-label', `Details for ${objectName}`)
    cancel.textContent = isEditable() ? 'Cancel' : 'Close'
    save.hidden = !isEditable()
    const url = URL.canParse(sourcePath, image.baseURI) ? new URL(sourcePath, image.baseURI) : undefined
    const external = Boolean(url && /^https?:$/.test(url.protocol) && url.origin !== image.ownerDocument.location.origin)
    const altText = String(node.attrs.alt ?? context?.caption?.textContent ?? '')
    const preview = external ? undefined : resolveAssetUrl(sourcePath)
    const pdf = typeof preview === 'object' ? preview : undefined
    const resolvedSource = typeof preview === 'string' ? preview : pdf?.url
    if (pdf?.openPdf && !openPdf.parentNode) header.prepend(openPdf)
    if (!pdf?.openPdf) openPdf.remove()
    openPdf.onclick = pdf?.openPdf ?? null
    externalImageNotice.hidden = Boolean(resolvedSource)
    if (external) {
      externalImageNotice.textContent = `${altText ? `${altText} · ` : ''}External image. Add a copy to the project with Insert → Figure or drop the image file into the manuscript.`
    } else if (!resolvedSource) {
      externalImageNotice.textContent = pdf ? pdf.problem ?? 'Loading the first PDF page…' : 'Image unavailable.'
    } else externalImageNotice.textContent = ''
    if (!resolvedSource) image.removeAttribute('src')
    else if (image.getAttribute('src') !== resolvedSource) image.src = resolvedSource
    image.hidden = !resolvedSource
    image.alt = altText
    if (imageTitle) image.title = imageTitle
    else image.removeAttribute('title')
    numberline.textContent = numbered?.number ? `Figure ${numbered.number}.` : ''
    numberline.hidden = Boolean(context?.caption) || !numbered?.number
    if (!editing) {
      source.value = sourcePath
      alt.value = String(node.attrs.alt ?? '')
      title.value = imageTitle
      captionInput.value = context?.caption ? serializeInlineContent(context.caption) : ''
      labelInput.value = figureLabel
      numbering.select.value = isExplicitlyUnnumbered(node.attrs.sourceAttributes) ? 'unnumbered' : 'numbered'
    }
    for (const input of [source, alt, title, captionInput, labelInput]) input.readOnly = !isEditable()
    numbering.select.disabled = !isEditable()
    updateSave()
  }
  const closeEditor = () => {
    editing = false
    editor.hidden = true
    provenance.open = false
    edit.hidden = false
    source.value = String(node.attrs.src)
    alt.value = String(node.attrs.alt ?? '')
    title.value = node.attrs.title ? String(node.attrs.title) : ''
    const caption = figureContext()?.caption
    captionInput.value = caption ? serializeInlineContent(caption) : ''
    labelInput.value = node.attrs.label ? String(node.attrs.label) : ''
    numbering.select.value = isExplicitlyUnnumbered(node.attrs.sourceAttributes) ? 'unnumbered' : 'numbered'
    updateSave()
    edit.focus()
  }
  const saveEditor = () => {
    const position = getPos()
    const sourcePath = source.value.trim()
    const nextLabel = normalizedLabel()
    const previousLabel = node.attrs.label ? String(node.attrs.label) : ''
    const referenced = hasCrossReferences(view.state.doc, previousLabel)
    if (
      typeof position !== 'number'
      || !isEditable()
      || !sourcePath
      || (nextLabel && !/^[a-zA-Z][\w.:-]*$/.test(nextLabel))
      || (nextLabel !== previousLabel && nextLabel && (!nextLabel.startsWith('fig-') || !isCrossReferenceTarget(nextLabel)))
      || (referenced && (!nextLabel || !nextLabel.startsWith('fig-') || !isCrossReferenceTarget(nextLabel)))
      || semanticLabelUsedByAnotherObject(view.state.doc, nextLabel, String(node.attrs.id))
    ) return
    const nextImage = node.type.createChecked({
      ...node.attrs,
      src: sourcePath,
      alt: alt.value.trim() || (node.attrs.alt === '' ? '' : null),
      title: title.value.trim() || null,
      label: nextLabel || null,
      sourceAttributes: updatePortableAttributeClass(
        updatePortableAttributeId(node.attrs.sourceAttributes, previousLabel, nextLabel),
        'unnumbered',
        numbering.select.value === 'unnumbered',
      ),
    })
    const context = figureContext()
    const nextCaption = captionInput.value.trim()
    const captionNodes = !nextCaption
      ? []
      : context?.caption && nextCaption === serializeInlineContent(context.caption).trim()
        ? [context.caption]
        : [figureCaptionNode(context?.caption?.attrs.id ?? randomId('caption'), nextCaption)]
    let transaction = context
      ? view.state.tr.replaceWith(
          context.position,
          context.position + context.node.nodeSize,
          manuscriptSchema.nodes.figure.createChecked(
            context.node.attrs,
            [
              nextImage,
              ...captionNodes,
            ],
          ),
        )
      : view.state.tr.setNodeMarkup(position, undefined, nextImage.attrs)
    transaction = retargetCrossReferences(transaction, previousLabel, nextLabel)
    view.dispatch(transaction)
    closeEditor()
  }
  edit.addEventListener('click', () => {
    editing = true
    edit.hidden = true
    editor.hidden = false
    updateDom()
    captionInput.focus()
    captionInput.select()
    revealSemanticInspector(editor)
  })
  cancel.addEventListener('click', closeEditor)
  save.addEventListener('click', saveEditor)
  for (const input of [source, alt, title, captionInput, labelInput]) input.addEventListener('input', updateSave)
  numbering.select.addEventListener('change', updateSave)
  editor.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeEditor()
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      saveEditor()
    }
  })

  dom.append(header, image, externalImageNotice, numberline, editor)
  updateDom()
  const stopSemanticRefresh = registerSemanticRefresh(view, updateDom)
  return {
    dom,
    stopEvent: (event) => dom.contains(event.target as Node),
    ignoreMutation: () => true,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
    destroy() {
      stopSemanticRefresh()
      reference.close()
    },
  }
}

function tableNodeView(
  initialNode: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined,
  isEditable: () => boolean,
  objectReferenceNavigation: ObjectReferenceNavigation,
  onCopyReference?: (label: string) => void,
): NodeView {
  let node = initialNode
  let editing = false
  const dom = document.createElement('figure')
  dom.className = 'structured-table-card'

  const header = document.createElement('div')
  header.className = 'structured-table-header semantic-object-header'
  header.contentEditable = 'false'
  let objectName = 'Table'
  const reference = objectReferenceMenu(view, dom, () => ({
    id: String(node.attrs.id), kind: 'table', name: objectName,
    label: node.attrs.label ? String(node.attrs.label) : undefined,
  }), isEditable, objectReferenceNavigation, onCopyReference)
  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'structured-table-edit'
  header.append(reference.trigger, edit)

  const scroll = document.createElement('div')
  scroll.className = 'structured-table-scroll'
  const table = document.createElement('table')
  const contentDOM = document.createElement('tbody')
  table.append(contentDOM)
  scroll.append(table)

  const preview = document.createElement('figcaption')
  preview.className = 'structured-table-caption'
  preview.contentEditable = 'false'
  selectObjectOnClick(view, getPos, preview)

  const editor = document.createElement('div')
  editor.className = 'structured-table-editor semantic-object-inspector'
  editor.contentEditable = 'false'
  editor.hidden = true
  const captionLabel = document.createElement('label')
  const captionDescriptor = document.createElement('span')
  captionDescriptor.textContent = 'Caption'
  const caption = document.createElement('textarea')
  caption.className = 'structured-table-input'
  caption.setAttribute('aria-label', 'Table caption')
  captionLabel.append(captionDescriptor, caption)
  const labelLabel = document.createElement('label')
  const labelDescriptor = document.createElement('span')
  labelDescriptor.textContent = 'Cross-reference label'
  const labelInput = document.createElement('input')
  labelInput.type = 'text'
  labelInput.className = 'structured-table-input'
  labelInput.setAttribute('aria-label', 'Table label')
  labelInput.spellcheck = false
  labelLabel.append(labelDescriptor, labelInput)
  const numbering = semanticNumberingField('Table numbering')
  const provenance = document.createElement('details')
  provenance.className = 'semantic-object-provenance'
  const provenanceSummary = document.createElement('summary')
  provenanceSummary.textContent = 'Source · Manuscript'
  const provenanceText = document.createElement('p')
  provenance.append(provenanceSummary, provenanceText)
  const validation = document.createElement('p')
  validation.className = 'structured-table-validation'
  validation.hidden = true
  const actions = document.createElement('div')
  actions.className = 'structured-table-actions'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'primary-button'
  save.textContent = 'Save table details'
  actions.append(cancel, save)
  editor.append(captionLabel, labelLabel, numbering.field, provenance, validation, actions)

  const normalizedLabel = () => labelInput.value.trim().replace(/^#/, '')
  const updateSave = () => {
    const nextLabel = normalizedLabel()
    const previousLabel = node.attrs.label ? String(node.attrs.label) : ''
    const validLabelSyntax = !nextLabel || /^[a-zA-Z][\w.:-]*$/.test(nextLabel)
    const validTableLabel = !nextLabel
      || nextLabel === previousLabel
      || (nextLabel.startsWith('tbl-') && isCrossReferenceTarget(nextLabel))
    const referenced = hasCrossReferences(view.state.doc, previousLabel)
    const keepsReferences = !referenced || (Boolean(nextLabel) && nextLabel.startsWith('tbl-') && isCrossReferenceTarget(nextLabel))
    const unique = !semanticLabelUsedByAnotherObject(view.state.doc, nextLabel, String(node.attrs.id))
    validation.textContent = !validLabelSyntax
      ? 'Labels must start with a letter and contain only letters, numbers, dots, colons, underscores, or hyphens.'
      : !validTableLabel
        ? 'New table labels must use the portable tbl-… form.'
        : !keepsReferences
            ? 'This table is referenced in the manuscript. Keep a valid tbl-… label so those links remain portable.'
            : !unique
              ? 'That label already belongs to another manuscript object.'
              : ''
    validation.hidden = validLabelSyntax && validTableLabel && keepsReferences && unique
    save.disabled = !isEditable() || !validLabelSyntax || !validTableLabel || !keepsReferences || !unique
  }
  const updateDom = () => {
    const tableLabel = node.attrs.label ? String(node.attrs.label) : ''
    const captionMarkdown = String(node.attrs.captionMarkdown ?? '')
    const numbered = numberedObjectByNodeId(view.state.doc, String(node.attrs.id))
    const captionId = `dm-table-caption-${String(node.attrs.id).replace(/[^a-zA-Z0-9_.:-]+/g, '-')}`
    dom.dataset.dmNode = 'table'
    dom.dataset.dmId = String(node.attrs.id)
    dom.dataset.label = tableLabel
    if (tableLabel) dom.id = tableLabel
    else dom.removeAttribute('id')
    objectName = numbered?.number ? `Table ${numbered.number}` : 'Table'
    reference.refresh()
    edit.textContent = isEditable() ? 'Edit' : 'Details'
    edit.setAttribute('aria-label', `${isEditable() ? 'Edit' : 'Details for'} ${objectName}`)
    editor.setAttribute('aria-label', `Details for ${objectName}`)
    cancel.textContent = isEditable() ? 'Cancel' : 'Close'
    save.hidden = !isEditable()
    provenanceText.textContent = isEditable() ? 'Edit the cells directly in the manuscript.' : 'The table is stored in the manuscript.'
    preview.id = captionId
    preview.textContent = `${numbered?.number ? `Table ${numbered.number}.` : ''}${captionMarkdown ? `${numbered?.number ? ' ' : ''}${manuscriptInlinePreview(captionMarkdown)}` : ''}`
    preview.hidden = !numbered?.number && !captionMarkdown
    if (numbered?.number || captionMarkdown) table.setAttribute('aria-describedby', captionId)
    else table.removeAttribute('aria-describedby')
    table.setAttribute('aria-label', tableLabel ? `Table ${tableLabel}` : 'Editable table')
    if (!editing) {
      caption.value = captionMarkdown
      labelInput.value = tableLabel
      numbering.select.value = isExplicitlyUnnumbered(node.attrs.sourceAttributes) ? 'unnumbered' : 'numbered'
    }
    caption.readOnly = !isEditable()
    labelInput.readOnly = !isEditable()
    numbering.select.disabled = !isEditable()
    updateSave()
  }
  const closeEditor = () => {
    editing = false
    editor.hidden = true
    edit.hidden = false
    provenance.open = false
    updateDom()
    edit.focus()
  }
  const saveEditor = () => {
    const position = getPos()
    const nextCaption = caption.value.trim()
    const nextLabel = normalizedLabel()
    const previousLabel = node.attrs.label ? String(node.attrs.label) : ''
    const referenced = hasCrossReferences(view.state.doc, previousLabel)
    if (
      typeof position !== 'number'
      || !isEditable()
      || (nextLabel && !/^[a-zA-Z][\w.:-]*$/.test(nextLabel))
      || (nextLabel !== previousLabel && nextLabel && (!nextLabel.startsWith('tbl-') || !isCrossReferenceTarget(nextLabel)))
      || (referenced && (!nextLabel || !nextLabel.startsWith('tbl-') || !isCrossReferenceTarget(nextLabel)))
      || semanticLabelUsedByAnotherObject(view.state.doc, nextLabel, String(node.attrs.id))
    ) return
    let transaction = view.state.tr.setNodeMarkup(position, undefined, {
      ...node.attrs,
      captionMarkdown: nextCaption,
      label: nextLabel || null,
      sourceAttributes: updatePortableAttributeClass(
        updatePortableAttributeId(node.attrs.sourceAttributes, previousLabel, nextLabel),
        'unnumbered',
        numbering.select.value === 'unnumbered',
      ),
    })
    transaction = retargetCrossReferences(transaction, previousLabel, nextLabel)
    view.dispatch(transaction)
    closeEditor()
  }
  edit.addEventListener('click', () => {
    editing = true
    edit.hidden = true
    editor.hidden = false
    updateDom()
    caption.focus()
    caption.select()
    revealSemanticInspector(editor)
  })
  cancel.addEventListener('click', closeEditor)
  save.addEventListener('click', saveEditor)
  caption.addEventListener('input', updateSave)
  labelInput.addEventListener('input', updateSave)
  numbering.select.addEventListener('change', updateSave)
  editor.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeEditor()
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      saveEditor()
    }
  })

  dom.append(header, preview, scroll, editor)
  updateDom()
  const stopSemanticRefresh = registerSemanticRefresh(view, updateDom)
  return {
    dom,
    contentDOM,
    stopEvent: (event) => !contentDOM.contains(event.target as Node) && dom.contains(event.target as Node),
    ignoreMutation: (mutation) => mutation.type !== 'selection' && !contentDOM.contains(mutation.target),
    update(next) {
      if (next.type !== node.type) return false
      node = next
      updateDom()
      return true
    },
    destroy() {
      stopSemanticRefresh()
      reference.close()
    },
  }
}

function editorState(document: ProseMirrorNode, collaboration?: Plugin, search?: ManuscriptSearchOptions) {
  const base = EditorState.create({
    schema: manuscriptSchema,
    doc: document,
    plugins: collaboration ? [collaboration] : [history(), keymap({
      'Mod-z': historyUndo,
      'Mod-y': historyRedo,
      'Shift-Mod-z': historyRedo,
    })],
  })
  return base.reconfigure({
    plugins: [
      ...base.plugins,
      createManuscriptSearchPlugin(search),
      keymap({
        'Mod-b': toggleMark(manuscriptSchema.marks.strong),
        'Mod-i': toggleMark(manuscriptSchema.marks.emphasis),
      }),
      keymap({ Enter: chainCommands(splitManuscriptListItem, liftListItem(manuscriptSchema.nodes.list_item)) }),
      keymap(baseKeymap),
      tableEditing(),
    ],
  })
}

export const StructuredManuscriptEditor = forwardRef<StructuredManuscriptEditorHandle, StructuredManuscriptEditorProps>(function StructuredManuscriptEditor({
  source,
  onChange,
  onSearchChange,
  searchRegions,
  publicationByline,
  onDiagnostics,
  onOutlineChange,
  onInspectRaw,
  onCitationContextMenu,
  onCitationSelect,
  onComputedValueSelect,
  onReviewSelectionChange,
  onReviewContextMenu,
  onReviewAnchorSelect,
  mobileReview = false,
  onReviewCaretAnchorChange,
  onCommandRequest,
  onLinkRequest,
  suggestionMode = false,
  suggestionAuthor = { id: 'dm-local-author', name: 'Local author' },
  onSuggestionCapture,
  onCopyReference,
  renderOutputSource,
  resolveAssetUrl,
  assetResolutionRevision,
  onImportFigures,
  onFigureImportError,
  citationLabels,
  codeCellStatuses,
  codeCellActionsEnabled = false,
  codeCellBrowserViewOnly = false,
  codeCellViewOnlyLabel = 'Browser view only',
  codeCellViewOnlySummary = 'Code is view-only in this browser · Open the project in DraftMatter desktop to run it',
  codeCellUnavailableActionLabel = 'Desktop required',
  codeCellRunAboveEnabled,
  onRunCodeCell,
  onRunCodeCellAbove,
  onInterruptCodeCell,
  onFormatCodeCell,
  markupView = 'all',
  reviewAuthorId,
  activeReviewId,
  activeReviewAnchorId,
  collaboration: session,
  readOnly = false,
  canInitializeSharedManuscript = !readOnly,
  resultDesktopHref,
  ariaLabel = 'Rendered manuscript editor',
  className = '',
}, forwardedRef) {
  // The first editor seeds the shared document. Until then, a reviewer
  // renders the live portable source without writing to the protected text.
  const collaboration = session && !canInitializeSharedManuscript
    && !session.document.getXmlFragment(COLLABORATIVE_PROSEMIRROR_ROOT).length ? null : session
  const hostRef = useRef<HTMLDivElement>(null)
  const [computedMenu, setComputedMenu] = useState<ComputedValueMenu | null>(null)
  const [outputSources, setOutputSources] = useState(new Map<HTMLElement, string>())
  const computedMenuButton = useRef<HTMLButtonElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const metadataRef = useRef<StructuredManuscriptMetadata | undefined>(undefined)
  const sourceRef = useRef(source)
  const loadedSourceRef = useRef(source)
  const onChangeRef = useRef(onChange)
  const onSearchChangeRef = useRef(onSearchChange)
  const searchRegionsRef = useRef(searchRegions)
  const searchQueryRef = useRef('')
  const searchSettingsRef = useRef<ManuscriptSearchSettings>({ regex: false, wholeWord: false, matchCase: false })
  const publicationBylineRef = useRef(publicationByline)
  const onDiagnosticsRef = useRef(onDiagnostics)
  const onOutlineRef = useRef(onOutlineChange)
  const onInspectRawRef = useRef(onInspectRaw)
  const citationContextRef = useRef(onCitationContextMenu)
  citationContextRef.current = onCitationContextMenu
  const citationLabelsRef = useRef(citationLabels)
  citationLabelsRef.current = citationLabels
  const onCitationSelectRef = useRef(onCitationSelect)
  const onComputedValueSelectRef = useRef(onComputedValueSelect)
  const onReviewSelectionRef = useRef(onReviewSelectionChange)
  const onReviewContextMenuRef = useRef(onReviewContextMenu)
  const onReviewAnchorSelectRef = useRef(onReviewAnchorSelect)
  const mobileReviewRef = useRef(mobileReview)
  const onReviewCaretAnchorChangeRef = useRef(onReviewCaretAnchorChange)
  const onCommandRequestRef = useRef(onCommandRequest)
  const onLinkRequestRef = useRef(onLinkRequest)
  const suggestionModeRef = useRef(suggestionMode)
  const suggestionAuthorRef = useRef(suggestionAuthor)
  const onSuggestionCaptureRef = useRef(onSuggestionCapture)
  const onCopyReferenceRef = useRef(onCopyReference)
  const renderOutputSourceRef = useRef(renderOutputSource)
  const objectReferenceNavigationRef = useRef<ObjectReferenceNavigation | undefined>(undefined)
  // Review records live outside the Yjs rich-text fragment. Interleave this
  // editor's proposal and decision history with its native text undo groups.
  const sharedHistory = useRef<{ undo: SharedReviewHistoryEntry[]; redo: SharedReviewHistoryEntry[] }>({ undo: [], redo: [] })
  const pendingSharedWording = useRef<{ id: string; original: string; wording: string; timer: number } | undefined>(undefined)
  const pendingSuggestionRef = useRef<{ acceptedState: EditorState; acceptedSource: string; draft: EditorState; mapping: Mapping; timeout: number } | undefined>(undefined)
  const reviewSelectionSignatureRef = useRef('')
  const draggedBlockIdRef = useRef<string | undefined>(undefined)
  const resolveAssetUrlRef = useRef(resolveAssetUrl)
  const onImportFiguresRef = useRef(onImportFigures)
  const onFigureImportErrorRef = useRef(onFigureImportError)
  const pendingFigureImportsRef = useRef(new Set<{ view: EditorView; position: number; cancelled: boolean }>())
  const codeCellStatusesRef = useRef(codeCellStatuses)
  const codeCellActionsEnabledRef = useRef(codeCellActionsEnabled)
  const desktopHrefRef = useRef(resultDesktopHref)
  desktopHrefRef.current = resultDesktopHref
  const codeCellBrowserViewOnlyRef = useRef(codeCellBrowserViewOnly)
  const codeCellViewOnlyLabelRef = useRef(codeCellViewOnlyLabel)
  const codeCellViewOnlySummaryRef = useRef(codeCellViewOnlySummary)
  const codeCellUnavailableActionLabelRef = useRef(codeCellUnavailableActionLabel)
  const codeCellRunAboveEnabledRef = useRef(codeCellRunAboveEnabled)
  const onRunCodeCellRef = useRef(onRunCodeCell)
  const onRunCodeCellAboveRef = useRef(onRunCodeCellAbove)
  const onInterruptCodeCellRef = useRef(onInterruptCodeCell)
  const onFormatCodeCellRef = useRef(onFormatCodeCell)
  const readOnlyRef = useRef(readOnly)
  const markupViewRef = useRef(markupView)
  const reviewAuthorIdRef = useRef(reviewAuthorId)
  const activeReviewIdRef = useRef(activeReviewId)
  const activeReviewAnchorIdRef = useRef(activeReviewAnchorId)
  const collaborationRef = useRef(collaboration)
  const reviewDecorationRef = useRef<ReviewDecorationIndex | null>(null)
  // Building the index parses the manuscript; do it only once during mounting.
  if (reviewDecorationRef.current === null) reviewDecorationRef.current = reviewDecorationIndex(source)
  onChangeRef.current = onChange
  onSearchChangeRef.current = onSearchChange
  searchRegionsRef.current = searchRegions
  publicationBylineRef.current = publicationByline
  onDiagnosticsRef.current = onDiagnostics
  onOutlineRef.current = onOutlineChange
  onInspectRawRef.current = onInspectRaw
  onCitationSelectRef.current = onCitationSelect
  onComputedValueSelectRef.current = onComputedValueSelect
  onReviewSelectionRef.current = onReviewSelectionChange
  onReviewContextMenuRef.current = onReviewContextMenu
  onReviewAnchorSelectRef.current = onReviewAnchorSelect
  mobileReviewRef.current = mobileReview
  onReviewCaretAnchorChangeRef.current = onReviewCaretAnchorChange
  onCommandRequestRef.current = onCommandRequest
  onLinkRequestRef.current = onLinkRequest
  suggestionModeRef.current = suggestionMode
  suggestionAuthorRef.current = suggestionAuthor
  onSuggestionCaptureRef.current = onSuggestionCapture
  onCopyReferenceRef.current = onCopyReference
  renderOutputSourceRef.current = renderOutputSource
  resolveAssetUrlRef.current = resolveAssetUrl
  onImportFiguresRef.current = onImportFigures
  onFigureImportErrorRef.current = onFigureImportError
  codeCellStatusesRef.current = codeCellStatuses
  codeCellActionsEnabledRef.current = codeCellActionsEnabled
  codeCellBrowserViewOnlyRef.current = codeCellBrowserViewOnly
  codeCellViewOnlyLabelRef.current = codeCellViewOnlyLabel
  codeCellViewOnlySummaryRef.current = codeCellViewOnlySummary
  codeCellUnavailableActionLabelRef.current = codeCellUnavailableActionLabel
  codeCellRunAboveEnabledRef.current = codeCellRunAboveEnabled
  onRunCodeCellRef.current = onRunCodeCell
  onRunCodeCellAboveRef.current = onRunCodeCellAbove
  onInterruptCodeCellRef.current = onInterruptCodeCell
  onFormatCodeCellRef.current = onFormatCodeCell
  readOnlyRef.current = readOnly
  markupViewRef.current = markupView
  reviewAuthorIdRef.current = reviewAuthorId
  activeReviewIdRef.current = activeReviewId
  activeReviewAnchorIdRef.current = activeReviewAnchorId
  collaborationRef.current = collaboration

  const searchOptions = (): ManuscriptSearchOptions => ({
    initialQuery: searchQueryRef.current,
    initialSettings: searchSettingsRef.current,
    regions: () => searchRegionsRef.current?.() ?? {},
    inlineRegions: (document) => {
      const view = viewRef.current
      if (!view || view.state.doc !== document) return undefined
      const regions: Array<{ position: number; elements: HTMLElement[] }> = []
      document.descendants((node, position) => {
        if (node.type !== manuscriptSchema.nodes.output_block) return true
        const element = view.nodeDOM(position)
        if (element instanceof HTMLElement) regions.push({ position, elements: [...element.querySelectorAll<HTMLElement>('.structured-output-content, .structured-output-caption')] })
        return false
      })
      return regions
    },
    onChange: (result) => { searchQueryRef.current = result.query; onSearchChangeRef.current?.(result) },
  })

  const metadataForEditor = (parsed: ReturnType<typeof parseStructuredManuscript>) => collaborationRef.current
    ? { ...parsed.metadata, originalDocumentJson: withoutCollaborativeReviewAnchors(parsed.document).toJSON() }
    : parsed.metadata

  const serializeEditorDocument = (document: ProseMirrorNode, metadata: StructuredManuscriptMetadata) => {
    const serialized = serializeStructuredManuscript(collaborationRef.current ? withoutCollaborativeReviewAnchors(document) : document, metadata)
    return collaborationRef.current ? reanchorPortableReviews(serialized).source : serialized
  }

  const publishSourceChange = (nextSource: string) => {
    const canonicalSource = collaborationRef.current?.publishPortableSource?.(nextSource) ?? nextSource
    onChangeRef.current(canonicalSource)
  }

  const emitSelection = (selection: StructuredReviewSelection | null) => {
    const target = selection?.proposalTarget
    const signature = target ? `${target.changeId}:${target.from}:${target.to}:${target.quote}`
      : selection ? `${selection.occurrence}:${selection.quote}` : ''
    if (signature === reviewSelectionSignatureRef.current) return
    reviewSelectionSignatureRef.current = signature
    onReviewSelectionRef.current?.(selection)
  }

  const wordingSelection = (view: EditorView): StructuredReviewSelection | null => {
    const wording = reviewWordingAt(view.state)
    if (wording && !view.state.selection.empty) {
      const { from, to } = view.state.selection
      const start = from - wording.start, end = to - wording.start
      let crossesProposal = false
      wording.node.content.cut(start, end).forEach(node => { crossesProposal ||= node.type === manuscriptSchema.nodes.review_wording })
      if (crossesProposal) return null
      const quote = wording.node.textBetween(start, end, '', '\uFFFC')
      const offset = withoutReviewWording(wording.node.copy(wording.node.content.cut(0, start))).content.size
      return quote.trim() ? { quote, occurrence: 0,
        proposalTarget: { quote, from: offset, to: offset + end - start, changeId: wording.node.attrs.changeId } } : null
    }
    const native = view.dom.ownerDocument.getSelection()
    const focus = native?.focusNode?.parentElement
    const wrapper = focus?.closest<HTMLElement>('.dm-review-proposal')
    if (!wrapper || !view.dom.contains(wrapper) || !native?.rangeCount || native.isCollapsed) return null
    let target: ReviewProposalTarget | undefined
    if (!target && wrapper.dataset.proposalId) {
      const range = native.getRangeAt(0)
      if (wrapper.contains(range.startContainer) && wrapper.contains(range.endContainer)) {
        const prefix = wrapper.ownerDocument.createRange()
        prefix.selectNodeContents(wrapper)
        prefix.setEnd(range.startContainer, range.startOffset)
        const from = prefix.toString().length
        const quote = range.toString()
        if (quote.trim()) target = { quote, from, to: from + quote.length, changeId: wrapper.dataset.proposalId }
      }
    }
    return target ? { quote: target.quote, occurrence: 0, proposalTarget: target } : null
  }
  const emitReviewSelection = (view: EditorView) => {
    if (mobileReviewRef.current && readOnlyRef.current && !view.state.selection.empty
      && !selectsManuscriptText(view.dom)) return emitSelection(null)
    // Reading the native DOM selection immediately after replacing editable
    // text forces layout in the typing path. Widget selections report through
    // selectionchange; the editor already knows whether its caret is collapsed.
    emitSelection(view.state.selection.empty && !reviewSelectionSignatureRef.current ? null
      : wordingSelection(view) ?? selectedReviewText(view, sourceRef.current, metadataRef.current))
  }

  const replaceEditorSource = (view: EditorView, nextSource: string, target: ReviewSelection | undefined = projectedReviewCaret(view.state, reviewDecorationRef.current)) => {
    const parsed = parseStructuredManuscript(nextSource)
    loadedSourceRef.current = nextSource
    sourceRef.current = nextSource
    reviewDecorationRef.current = reviewDecorationIndex(nextSource, parsed.document)
    metadataRef.current = metadataForEditor(parsed)
    onDiagnosticsRef.current?.(parsed.diagnostics)
    onOutlineRef.current?.(outlineFor(parsed.document))
    // Review metadata can arrive separately from the accepted Yjs fragment.
    // Projection must not write an older portable body back into that fragment.
    const binding = collaborationRef.current
    if (binding && !binding.portableSourceIsProjection && !readOnlyRef.current) {
      const portable = withoutCollaborativeReviewAnchors(parsed.document)
      if (!withoutCollaborativeReviewAnchors(view.state.doc).eq(portable)) reconcileCollaborativeProseMirrorDocument(binding, portable)
    }
    const canonical = withoutCollaborativeReviewAnchors(view.state.doc)
    const transaction = replaceReviewDocument(view.state, sharedReviewProjection(canonical, parsed.document, reviewDecorationRef.current))
    preserveProjectedSelection(transaction, view.state, target)
    view.dispatch(transaction.setMeta('dm-presentation-only', true).setMeta('addToHistory', false))
    refreshFootnotePresentation(view)
    emitReviewSelection(view)
  }

  const applyLocalReviewSource = (view: EditorView, before: string, after: string, base = view.state, toBase?: Mapping,
    target?: ReviewSelection, historyTarget = target) => {
    const parsed = parseStructuredManuscript(after)
    const index = reviewDecorationIndex(after, parsed.document)
    const projected = withReviewWording(parsed.document, index)
    const transaction = reviewSourceTransaction(base, projected, before, after, historyTarget, selectedWording(base))
    if (toBase) preserveProjectedSelection(transaction, base, target)
    else if (target) setReviewSelection(transaction, target)
    view.dispatch(transaction
      .setMeta('dm-prepared-review', { parsed, index, base, toBase }))
  }

  const editWording = (view: EditorView, transaction: Transaction, next: EditorState) => {
    const before = reviewWordingAt(view.state)
    if (!before) return false
    const after = reviewWordingAt(next)
    if (!suggestionModeRef.current || readOnlyRef.current || !after || after.node.attrs.changeId !== before.node.attrs.changeId) return true
    const diffStart = view.state.doc.content.findDiffStart(next.doc.content)
    const diffEnd = view.state.doc.content.findDiffEnd(next.doc.content)
    const onlyThisWording = before.start === after.start && diffStart !== null && diffStart >= before.start
      && diffEnd !== null && diffEnd.a <= before.start + before.node.content.size && diffEnd.b <= after.start + after.node.content.size
    if (!onlyThisWording && !withoutReviewWording(view.state.doc).eq(withoutReviewWording(next.doc))) return true
    try {
      const source = parseReviewMarkup(sourceRef.current)
      const record = source.changes.find(change => change.id === before.node.attrs.changeId)
      if (!record || record.status !== 'open') return true
      const value = after.node.attrs.prefix + serializeInlineContent(after.node, metadataRef.current?.lineEnding)
      if (value.length > 200_000) return true
      if (!value && record.changeKind === 'insert' && record.authorId === suggestionAuthorRef.current.id) {
        const acceptedPosition = sharedManuscriptPositions(view.state.doc).map(before.start)
        withdrawSuggestion(view, source, record.id, acceptedPosition)
        return true
      }
      if (value === record.proposal) {
        const pending = pendingSharedWording.current
        if (pending?.id === record.id) {
          window.clearTimeout(pending.timer)
          pendingSharedWording.current = undefined
          view.updateState(next)
        }
        return true
      }
      if (collaborationRef.current && record.authorId !== suggestionAuthorRef.current.id && record.proposal !== undefined) {
        const pending = pendingSharedWording.current
        if (pending) window.clearTimeout(pending.timer)
        pendingSharedWording.current = { id: record.id, original: record.proposal, wording: value,
          timer: window.setTimeout(() => flushSharedWording(view), 180) }
        view.updateState(next)
        return true
      }
      const nested = record.authorId === suggestionAuthorRef.current.id
        ? undefined
        : captureNestedReviewSuggestion(source, record, value, suggestionAuthorRef.current)
      const updated = nested?.document.source ?? amendReviewProposal(source, record.id, suggestionAuthorRef.current.id, value)
      const target = nested ? { id: nested.change.id, anchor: Infinity, head: Infinity } : {
        id: record.id, anchor: transaction.selection.anchor - after.start, head: transaction.selection.head - after.start,
      }
      const metadata = metadataRef.current
      const index = reviewDecorationRef.current
      const decoration = index?.byId.get(record.id)
      // Editing one's own wording changes only a literal in the review section.
      // Reuse the native editing transaction when it already represents the same
      // inline Markdown the full projector would produce. Other authors' edits,
      // nested patches and syntax that just became formatted still get projected.
      if (onlyThisWording && !nested && record.authorId === suggestionAuthorRef.current.id && metadata?.originalSource === source.source
        && source.sectionStart !== undefined && source.sectionEnd !== undefined && index && decoration
        && !decoration.nestedTarget && !index.pendingNested.has(record.id)
        && after.node.attrs.prefix === proposalParagraphPrefix(value)
        && after.node.content.eq(Fragment.fromArray(parseInlineReviewWording(value.slice(after.node.attrs.prefix.length), record.id)))) {
        const shared = collaborationRef.current
        const canonical = shared ? publishSharedSource(view, updated, false) : updated
        if (canonical !== updated || view.state.doc !== transaction.before) {
          replaceEditorSource(view, canonical, target)
        } else {
          const sectionEnd = source.sectionEnd + updated.length - source.source.length
          metadataRef.current = { ...metadata, originalSource: updated, reviewSection: updated.slice(source.sectionStart, sectionEnd) }
          loadedSourceRef.current = sourceRef.current = updated
          const amended = { ...decoration, proposal: value }
          const byId = new Map(index.byId).set(record.id, amended)
          const records = new Map(index.records).set(record.anchorId,
            index.records.get(record.anchorId)!.map(item => item === decoration ? amended : item))
          reviewDecorationRef.current = { ...index, byId, records }
          if (!shared) {
            const history = closeHistory(transaction).step(new ReviewSourceStep(source.source, updated, target, selectedWording(view.state)))
            next = view.state.apply(history)
            next = next.apply(closeHistory(next.tr))
          }
          view.updateState(next)
          emitReviewSelection(view)
        }
        onChangeRef.current(canonical)
        return true
      }
      if (nested) activeReviewIdRef.current = nested.change.id
      if (collaborationRef.current) publishSharedReview(view, updated, false, target)
      else {
        applyLocalReviewSource(view, source.source, updated, view.state, undefined, target)
        publishSourceChange(updated)
      }
      if (nested) onReviewAnchorSelectRef.current?.(nested.change.anchorId, nested.change.id)
    } catch (error) {
      onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The suggestion could not be updated.', true)
    }
    return true
  }

  const publishSharedSource = (view: EditorView, source: string, historyOperation: boolean) => {
    const shared = collaborationRef.current!
    const publish = () => shared.publishPortableSource?.(source) ?? source
    if (historyOperation || !shared.review) return publish()
    const { result, edits } = captureSuggestionEdits(shared.document, suggestionAuthorRef.current.id, publish)
    if (!edits.length) return result
    const manager = sharedUndoManager(view)!
    const history = sharedHistory.current
    const previous = history.undo.at(-1)
    const time = Date.now()
    const edit = edits[0]
    // Keep an uninterrupted word, including its initial proposal creation, as
    // one action. A separate proposal or intervening normal edit starts another.
    if (edits.length === 1 && !edit.created && previous?.kind === 'typing' && previous.edits.length === 1
      && !history.redo.length && previous.depth === manager.undoStack.length && time - previous.time < 500
      && previous.edits[0].id === edit.id && previous.edits[0].after === edit.before) {
      previous.edits[0].after = edit.after
      previous.time = time
      if (!previous.edits[0].created && previous.edits[0].before === edit.after) history.undo.pop()
    } else {
      manager.stopCapturing()
      history.undo.push({ kind: 'typing', edits, time, depth: manager.undoStack.length })
    }
    history.redo = []
    manager.clear(false, true)
    return result
  }

  const publishSharedReview = (view: EditorView, source: string, historyOperation = false, target?: ReviewSelection) => {
    const canonical = publishSharedSource(view, source, historyOperation)
    replaceEditorSource(view, canonical, target)
    onChangeRef.current(canonical)
  }

  const publishReviewEdit = (view: EditorView, before: string, after: string, target?: ReviewSelection) => {
    if (collaborationRef.current) publishSharedReview(view, after, false, target)
    else {
      applyLocalReviewSource(view, before, after, view.state, undefined, target)
      publishSourceChange(after)
    }
  }

  const recordSharedDecision = (view: EditorView, entry: ReviewDecisionUndo) => {
    const manager = sharedUndoManager(view)
    if (!manager) return
    manager.stopCapturing()
    manager.clear(false, true)
    sharedHistory.current.redo = []
    sharedHistory.current.undo.push({ kind: 'decision', entry, depth: manager.undoStack.length })
  }

  const withdrawSuggestion = (view: EditorView, source: ReturnType<typeof parseReviewMarkup>, id: string, acceptedPosition: number) => {
    const decision = decidePortableSuggestion(source, id, 'rejected', suggestionAuthorRef.current, collaborationRef.current?.review)
    publishReviewEdit(view, source.source, decision.source, { acceptedPosition })
    if (decision.undo) recordSharedDecision(view, decision.undo)
  }

  const saveReviewedEquation = (view: EditorView, position: number, current: ProseMirrorNode, edit: Transaction) => {
    if (!suggestionModeRef.current) { view.dispatch(edit); return true }
    const updated = edit.doc.nodeAt(position)
    if (!updated || updated.eq(current)) return true
    try {
      if (edit.steps.length > 1) throw Error('Keep the label of a referenced equation while tracking changes.')
      let source = sourceRef.current
      const parsed = parseStructuredManuscript(source)
      const ending = parsed.metadata.lineEnding
      let start: number, end: number, proposal: string
      if (current.type === manuscriptSchema.nodes.equation_block) {
        const index = view.state.doc.resolve(position).index(0)
        const original = parsed.document.maybeChild(index)
        const range = original?.type === current.type && originalBlockRange(source, parsed.metadata, original.attrs.id)
        if (!range) throw Error('The display equation could not be located in the manuscript source.')
        if (range.end === source.length) source += ending
        if (range.start === 0) {
          source = ending + source
          range.start += ending.length
          range.end += ending.length
        }
        if (!source.slice(0, range.start).endsWith(ending) || !source.startsWith(ending, range.end)) {
          throw Error('The equation needs a line break on each side before it can be reviewed.')
        }
        // Keep both fences on their own lines when the portable anchors are present.
        start = range.start - ending.length
        end = range.end + ending.length
        proposal = ending + serializeBlock(updated, ending) + ending
      } else {
        const marker = randomId('dmEquationPosition').replace(/[^A-Za-z0-9]/g, '')
        const marked = view.state.tr.replaceWith(position, position + current.nodeSize, manuscriptSchema.text(marker)).doc
        const accepted = manuscriptView(source)
        const probe = manuscriptView(trackedParagraphSource(view.state.doc, marked, source, metadataRef.current!)
          ?? serializeStructuredManuscript(marked, metadataRef.current!)).source
        const offset = probe.indexOf(marker)
        const suffix = probe.slice(offset + marker.length)
        if (offset < 0 || !accepted.source.startsWith(probe.slice(0, offset)) || !accepted.source.endsWith(suffix)) {
          throw Error('The inline equation could not be located in the manuscript source.')
        }
        start = accepted.toOriginal(offset, 1)
        end = accepted.toOriginal(accepted.source.length - suffix.length)
        proposal = serializeInlineContent(manuscriptSchema.nodes.paragraph.create(null, updated), ending)
      }
      const change = createReviewChange(source, { start, end, kind: 'structural', proposal, author: suggestionAuthorRef.current })
      publishReviewEdit(view, sourceRef.current, change.document.source)
      return true
    } catch (error) {
      onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The equation suggestion could not be saved.', true)
      return false
    }
  }

  const flushSharedWording = (view: EditorView) => {
    const pending = pendingSharedWording.current
    if (!pending || view.isDestroyed) return
    window.clearTimeout(pending.timer)
    pendingSharedWording.current = undefined
    if (readOnlyRef.current) { replaceEditorSource(view, sourceRef.current); return }
    try {
      const source = parseReviewMarkup(sourceRef.current)
      const record = source.changes.find(change => change.id === pending.id)
      if (!record || record.proposal !== pending.original || record.status !== 'open') {
        throw new Error('The suggestion changed in another session. Review its latest wording.')
      }
      const nested = captureNestedReviewSuggestion(source, record, pending.wording, suggestionAuthorRef.current)
      if (!nested) { replaceEditorSource(view, source.source); return }
      const keepCaret = selectedWording(view.state)?.id === pending.id
      activeReviewIdRef.current = nested.change.id
      publishSharedReview(view, nested.document.source, false, keepCaret ? { id: nested.change.id, anchor: Infinity, head: Infinity } : undefined)
      onReviewAnchorSelectRef.current?.(nested.change.anchorId, nested.change.id)
    } catch (error) {
      replaceEditorSource(view, sourceRef.current)
      onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The suggestion could not be updated.', true)
    }
  }

  const captureSharedSuggestion = (view: EditorView, transaction: Transaction, intent: ReviewSuggestionIntent) => {
    const source = sourceRef.current
    const accepted = manuscriptView(source)
    const difference = sharedTrackDiff(view, transaction, metadataRef.current!, accepted.source, intent)
    if (!difference) return
    try {
      const start = accepted.toOriginal(difference.start, 1)
      const end = difference.start === difference.end ? start : accepted.toOriginal(difference.end)
      const author = suggestionAuthorRef.current
      const document = parseReviewMarkup(source)
      const ranges = new Map(document.ranges.filter((range) => range.complete).map((range) => [range.anchorId, range]))
      const existing = intent === 'text' && document.changes.find((change) => {
        if (change.authorId !== author.id || change.status !== 'open' || change.changeKind !== 'replace') return false
        const range = ranges.get(change.anchorId)
        return range && range.start <= start && end <= range.end
          && (start !== end || (range.start < start && end < range.end))
      })
      const matchingRange = existing && ranges.get(existing.anchorId)
      if (existing && matchingRange) {
        const wording = manuscriptView(source.slice(matchingRange.start, start)).source
          + (difference.proposal ?? '') + manuscriptView(source.slice(end, matchingRange.end)).source
        publishSharedReview(view, amendReviewProposal(document, existing.id, author.id, wording), false,
          captureCaret(existing, view.state.selection, transaction.selection))
      } else {
        const captured = createReviewChange(source, { ...difference, start, end, author })
        publishSharedReview(view, captured.document.source, false,
          captureCaret(captured.change, view.state.selection, transaction.selection))
      }
    } catch (error) {
      onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The suggestion could not be captured.', true)
    }
  }

  const captureSuggestion = (
    view: EditorView,
    acceptedSource: string,
    draftSource: string,
    intent: ReviewSuggestionIntent,
    continueTyping = false,
    caret?: number,
    base = view.state,
    toBase?: Mapping,
    draftSelection = view.state.selection,
  ) => {
    try {
      const captured = captureReviewSuggestion(acceptedSource, draftSource, suggestionAuthorRef.current, intent)
      if (!captured) return false
      const target = captureCaret(captured.change, base.selection, draftSelection, caret)
      applyLocalReviewSource(view, acceptedSource, captured.document.source, base, toBase,
        continueTyping ? target : undefined, target)
      publishSourceChange(captured.document.source)
      return true
    } catch (error) {
      onSuggestionCaptureRef.current?.(
        error instanceof Error ? `Suggestion was not captured: ${error.message}` : 'Suggestion was not captured.',
        true,
      )
      return false
    }
  }

  const finishPendingSuggestion = (view: EditorView, continueTyping = false) => {
    const pending = pendingSuggestionRef.current
    if (!pending) return
    window.clearTimeout(pending.timeout)
    pendingSuggestionRef.current = undefined
    const { acceptedState, draft } = pending
    const caretMoved = !view.state.selection.eq(draft.selection)
    const scroller = view.dom.closest<HTMLElement>('.editor-area')
    let keepTyping = continueTyping && view.hasFocus() && !caretMoved && draft.selection.empty
    if (keepTyping && scroller?.clientHeight) {
      const viewport = scroller.getBoundingClientRect()
      const caret = view.coordsAtPos(draft.selection.head)
      keepTyping = caret.bottom > viewport.top && caret.top < viewport.bottom
    }
    const toAccepted = pending.mapping.invert()
    const restored = caretMoved ? acceptedState.apply(acceptedState.tr.setSelection(
      view.state.selection.map(acceptedState.doc, toAccepted),
    )) : acceptedState
    const scrollTop = scroller?.scrollTop
    let captured = false
    if (!draft.doc.eq(acceptedState.doc) && !readOnlyRef.current) {
      const metadata = metadataRef.current!
      const draftSource = trackedParagraphSource(acceptedState.doc, draft.doc, pending.acceptedSource, metadata)
        ?? serializeEditorDocument(draft.doc, metadata)
      const start = acceptedState.doc.content.findDiffStart(draft.doc.content)
      const caret = draft.selection.empty && start !== null ? Math.max(0, draft.selection.head - start) : undefined
      // Build the review transaction from the accepted text, but keep the draft
      // on screen until its final markup and selection can be installed together.
      captured = captureSuggestion(view, pending.acceptedSource, draftSource, 'text', keepTyping, caret, restored, toAccepted, draft.selection)
    }
    if (!captured) view.updateState(restored)
    if (!scroller || scrollTop === undefined) return
    if (scroller.scrollTop !== scrollTop) scroller.scrollTop = scrollTop
  }

  const queueSuggestion = (view: EditorView, acceptedState: EditorState, draft: EditorState, edit: Transaction) => {
    const current = pendingSuggestionRef.current
    if (current) window.clearTimeout(current.timeout)
    const acceptedSource = current?.acceptedSource ?? sourceRef.current
    const commitWhenIdle = () => {
      // Keep the native IME composition alive, including pauses when selecting a candidate.
      if (view.composing && pendingSuggestionRef.current) {
        pendingSuggestionRef.current.timeout = window.setTimeout(commitWhenIdle, 450)
      } else finishPendingSuggestion(view, true)
    }
    const timeout = window.setTimeout(commitWhenIdle, 450)
    const mapping = current?.mapping ?? new Mapping()
    mapping.appendMapping(edit.mapping)
    pendingSuggestionRef.current = { acceptedState: current?.acceptedState ?? acceptedState, acceptedSource, draft, mapping, timeout }
  }

  const run = (command: Command) => {
    const view = viewRef.current
    if (!view || readOnlyRef.current) return false
    const result = command(view.state, view.dispatch, view)
    if (result && !view.hasFocus()) view.focus()
    return result
  }

  const formatSelection = (name: 'strong' | 'emphasis') => {
    const view = viewRef.current
    if (!view || readOnlyRef.current) return false
    return run(toggleMark(manuscriptSchema.marks[name]))
  }

  const performHistory = (redo: boolean) => {
    const view = viewRef.current
    if (!view || readOnlyRef.current) return false
    finishPendingSuggestion(view)
    flushSharedWording(view)
    const shared = collaborationRef.current
    if (!shared) return run(redo ? historyRedo : historyUndo)
    const manager = sharedUndoManager(view)!
    const entries = redo ? sharedHistory.current.redo : sharedHistory.current.undo
    const pending = entries.at(-1)
    if (shared.review && pending && (redo ? manager.redoStack : manager.undoStack).length <= pending.depth) {
      try {
        const author = suggestionAuthorRef.current
        let next: SharedReviewHistoryEntry
        if (pending.kind === 'typing') {
          const result = shared.review.repeatOrUndoSuggestionEdits(pending.edits, author, redo)
          publishSharedReview(view, result.source, true)
          next = { ...pending, edits: result.edits, time: -Infinity }
        } else {
          const result = shared.review.repeatOrUndoDecision(pending.entry, author, redo)
          publishSharedReview(view, result.source, true)
          next = { ...pending, entry: result.entry }
        }
        entries.pop()
        const opposite = redo ? sharedHistory.current.undo : sharedHistory.current.redo
        opposite.push({ ...next, depth: (redo ? manager.undoStack : manager.redoStack).length })
        manager.stopCapturing()
        view.focus()
      } catch (error) {
        // A collaborator may depend on this wording. Keep the action available
        // for retry once that dependency is resolved.
        if (!(error instanceof SuggestionDependencyError)) entries.pop()
        onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The suggestion changed.', true)
      }
      return true
    }
    return (redo ? manager.redo() : manager.undo()) != null
  }

  const moveBlock = (
    view: EditorView,
    sourceId: string,
    targetId: string,
    placement: StructuredBlockMovePlacement,
  ) => {
    if (readOnlyRef.current) return false
    const moved = moveStructuredBlock(view.state.doc, sourceId, targetId, placement)
    if (moved.eq(view.state.doc)) return false
    view.dispatch(
      view.state.tr
        .replaceWith(0, view.state.doc.content.size, moved.content)
        .setMeta('dm-suggestion-intent', 'structural')
        .scrollIntoView(),
    )
    return true
  }

  const moveBlockByKeyboard = (view: EditorView, sourceId: string, direction: 'up' | 'down') => {
    const ranges = structuredBlockRanges(view.state.doc)
    const sourceRange = ranges.find((range) => range.id === sourceId)
    if (!sourceRange) return false
    let target: StructuredBlockRange | undefined
    let placement: StructuredBlockMovePlacement
    if (sourceRange.headingLevel !== undefined) {
      const peers = ranges.filter((range) => range.headingLevel !== undefined && range.headingLevel !== 1 && range.headingLevel <= sourceRange.headingLevel!)
      target = direction === 'up'
        ? peers.filter((range) => range.start < sourceRange.start).at(-1)
        : peers.find((range) => range.start >= sourceRange.end)
      placement = direction === 'up' ? 'before' : 'after'
    } else {
      const index = ranges.findIndex((range) => range.id === sourceId)
      target = ranges[index + (direction === 'up' ? -1 : 1)]
      placement = direction === 'up' ? 'before' : 'after'
    }
    if (!target || !moveBlock(view, sourceId, target.id, placement)) return false
    window.requestAnimationFrame(() => {
      const escaped = globalThis.CSS?.escape ? globalThis.CSS.escape(sourceId) : sourceId.replace(/["\\]/g, '\\$&')
      hostRef.current?.querySelector<HTMLButtonElement>(`.structured-block-drag-handle[data-block-id="${escaped}"]`)?.focus()
    })
    return true
  }

  // Keep the original fragment private to this editor. Clipboard HTML is a
  // presentation format and can lose provenance, labels and review markers.
  const lastCut = useRef<{ view: EditorView; token: string; slice: Slice; statuses: Map<string, string> } | null>(null)
  const prepareCut = (view: EditorView, from: number, to: number) => {
    const doc = view.state.doc
    const left = doc.resolve(from).nodeBefore, right = doc.resolve(to).nodeAfter
    if (left?.type === manuscriptSchema.nodes.review_anchor && left.attrs.edge === 'start'
      && right?.type === left.type && right.attrs.edge === 'end' && right.attrs.anchorId === left.attrs.anchorId) {
      from -= left.nodeSize
      to += right.nodeSize
    }
    const slice = doc.slice(from, to)
    const { dom, text } = view.serializeForClipboard(slice)
    const wrapper = dom.ownerDocument.createElement('div')
    const token = crypto.randomUUID()
    wrapper.dataset.dmCut = token
    wrapper.append(...Array.from(dom.childNodes))
    return { html: wrapper.outerHTML, text, from, to, entry: { view, token, slice, statuses: new Map<string, string>() } }
  }
  const pasteLocalCut = (view: EditorView, html: string) => {
    const entry = lastCut.current
    if (!entry || entry.view !== view || !html.includes(`data-dm-cut="${entry.token}"`) || readOnlyRef.current) return false
    const tr = view.state.tr.replaceSelection(entry.slice).setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView()
    tr.setMeta('dm-restored-threads', entry.statuses)
    view.dispatch(tr)
    lastCut.current = null
    return true
  }

  useImperativeHandle(forwardedRef, () => ({
    focus: () => viewRef.current?.focus(),
    clipboardAction: async (action, blockId) => {
      const view = viewRef.current
      if (!view || (action !== 'copy' && readOnlyRef.current)) return false
      if (blockId && action !== 'paste') {
        const doc = view.state.doc
        const range = structuredBlockRanges(doc).find(block => block.id === blockId)
        if (!range) return false
        const { from: start, to: end } = withRetainedOutput(doc, range.start, range.end)
        const cut = action === 'cut' ? prepareCut(view, start, end) : undefined
        const { dom, text } = view.serializeForClipboard(doc.slice(start, end))
        try {
          await navigator.clipboard.write([new ClipboardItem({
            'text/html': new Blob([cut?.html ?? dom.innerHTML], { type: 'text/html' }),
            'text/plain': new Blob([text], { type: 'text/plain' }),
          })])
        } catch { return false }
        if (action === 'cut') {
          if (view.isDestroyed || readOnlyRef.current || view.state.doc !== doc) return false
          lastCut.current = cut!.entry
          view.dispatch(view.state.tr.delete(cut!.from, cut!.to).setMeta('uiEvent', 'cut').setMeta('dm-suggestion-intent', 'structural'))
        }
        return true
      }
      view.focus()
      if (action !== 'paste') return !view.state.selection.empty && view.dom.ownerDocument.execCommand(action)
      const { selection, doc } = view.state
      const clipboard = navigator.clipboard
      if (!clipboard) return false
      try {
        const items = clipboard.read ? await clipboard.read() : []
        const item = items.find(item => item.types.includes('text/html') || item.types.includes('text/plain'))
        const html = item?.types.includes('text/html')
        const text = item ? await (await item.getType(html ? 'text/html' : 'text/plain')).text() : await clipboard.readText()
        if (!text || view.isDestroyed || readOnlyRef.current || doc !== view.state.doc || !selection.eq(view.state.selection)) return false
        view.dispatch(closeHistory(view.state.tr))
        return html ? pasteLocalCut(view, text) || view.pasteHTML(text) : view.pasteText(text)
      } catch {
        return false
      }
    },
    captureTextSelection: () => {
      const view = viewRef.current
      if (!view?.hasFocus() || view.composing || !(view.state.selection instanceof TextSelection)) return
      // A shortcut can move focus before the browser delivers selectionchange for an arrow key.
      const native = view.dom.ownerDocument.getSelection()
      if (native?.rangeCount !== 1 || !native.anchorNode || !native.focusNode
        || !view.dom.contains(native.anchorNode) || !view.dom.contains(native.focusNode)) return
      const anchor = view.posAtDOM(native.anchorNode, native.anchorOffset, 1)
      const head = view.posAtDOM(native.focusNode, native.focusOffset, 1)
      if (anchor === view.state.selection.anchor && head === view.state.selection.head) return
      const $anchor = view.state.doc.resolve(anchor), $head = view.state.doc.resolve(head)
      if ($anchor.parent.inlineContent && $head.parent.inlineContent) {
        view.dispatch(view.state.tr.setSelection(new TextSelection($anchor, $head)))
      }
    },
    countComputedValueOccurrences: (name) => {
      let count = 0
      viewRef.current?.state.doc.descendants((node) => {
        if (node.type === manuscriptSchema.nodes.published_value && node.attrs.name === name) count++
      })
      return count
    },
    setSearch: (query, settings) => {
      searchQueryRef.current = query
      if (settings) searchSettingsRef.current = settings
      return viewRef.current ? setManuscriptSearch(viewRef.current, query, searchSettingsRef.current) : { ...EMPTY_MANUSCRIPT_SEARCH, query }
    },
    replaceSearch: (replacement, all = false) => {
      const view = viewRef.current
      if (!view || readOnlyRef.current) return { replaced: 0, skipped: 0, error: 'Editing access is required to replace text.' }
      if (suggestionModeRef.current) return { replaced: 0, skipped: 0, error: 'Turn off Track Changes to replace text. No text was changed.' }
      finishPendingSuggestion(view)
      return replaceManuscriptSearch(view, replacement, all)
    },
    selectFindMatch: (index) => {
      const view = viewRef.current
      if (view) view.dispatch(view.state.tr.setMeta(manuscriptSearchKey, { active: index }).setMeta('addToHistory', false))
    },
    findNext: (direction = 1) => viewRef.current ? navigateManuscriptSearch(viewRef.current, direction) : EMPTY_MANUSCRIPT_SEARCH,
    toggleBold: () => formatSelection('strong'),
    toggleItalic: () => formatSelection('emphasis'),
    setLink: (href, title) => {
      const view = viewRef.current
      if (!view || view.state.selection.empty || !isSafePortableLinkDestination(href)) return false
      return run(toggleMark(manuscriptSchema.marks.link, { href, title: title ?? null }))
    },
    setParagraph: () => run(setBlockType(manuscriptSchema.nodes.paragraph)),
    setHeading: (level) => {
      const view = viewRef.current
      const selection = view?.state.selection
      const selectedHeading = selection && selection.$from.parent === selection.$to.parent && selection.$from.parent.type === manuscriptSchema.nodes.heading
        ? selection.$from.parent
        : undefined
      return run(setBlockType(manuscriptSchema.nodes.heading, selectedHeading
        ? { ...selectedHeading.attrs, level }
        : { id: randomId('heading'), level, section: null }))
    },
    insertHeading: (title, level = 2, label) => {
      const view = viewRef.current
      if (!view || readOnlyRef.current || !title.trim()) return false
      const requestedLabel = label?.trim().replace(/^#/, '')
      if (requestedLabel && (!isFriendlyObjectLabelForKind('section', requestedLabel) || !isCrossReferenceTarget(requestedLabel))) return false
      const labels = semanticLabelsInUse(view.state.doc)
      if (requestedLabel && semanticLabelIsInUse(labels, requestedLabel)) return false
      const normalizedLabel = requestedLabel || friendlyObjectLabel('section', title, labels)
      const heading = manuscriptSchema.nodes.heading.createChecked({
        id: randomId('heading'),
        level: Math.min(6, Math.max(1, level)),
        section: null,
        label: normalizedLabel,
        sourceAttributes: normalizedLabel ? `#${normalizedLabel}` : null,
      }, manuscriptSchema.text(title.trim()))
      insertBlock(view, heading)
      view.focus()
      return true
    },
    wrapBlockquote: () => run(wrapIn(manuscriptSchema.nodes.blockquote, { id: randomId('quote') })),
    wrapBulletList: () => run(wrapInList(manuscriptSchema.nodes.bullet_list, { id: randomId('list') })),
    wrapOrderedList: () => run(wrapInList(manuscriptSchema.nodes.ordered_list, { id: randomId('list'), order: 1 })),
    recordSharedDecision: (entry) => {
      const view = viewRef.current
      if (!view || !collaborationRef.current?.review) return
      recordSharedDecision(view, entry)
    },
    applyLocalReviewSource: (before, after) => {
      const view = viewRef.current
      if (view && !collaborationRef.current && before !== after) applyLocalReviewSource(view, before, after)
    },
    flushReviewEdits: () => {
      if (viewRef.current) {
        finishPendingSuggestion(viewRef.current)
        flushSharedWording(viewRef.current)
      }
    },
    undo: () => performHistory(false),
    redo: () => performHistory(true),
    updateCodeCellSource: (cellId, code, expectedSource) => {
      const view = viewRef.current
      if (!view || readOnlyRef.current) return false
      finishPendingSuggestion(view)
      const matches: number[] = []
      view.state.doc.descendants((candidate, position) => {
        if (candidate.type === manuscriptSchema.nodes.code_cell && candidate.attrs.id === cellId) matches.push(position)
      })
      if (matches.length !== 1) return false
      const [position] = matches
      const node = view.state.doc.nodeAt(position)
      if (!node || (expectedSource !== undefined && node.attrs.code !== expectedSource)) return false
      if (String(node.attrs.code) === code) return true
      view.dispatch(view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, code, status: 'stale' })
        .setMeta('dm-save-code-source', true))
      return true
    },
    insertCodeCell: (language, output = 'figure') => {
      const view = viewRef.current
      if (!view || readOnlyRef.current) return false
      finishPendingSuggestion(view)
      const id = randomId(`cell-${language}`)
      const reference = output === 'figure' || output === 'table'
        ? friendlyObjectLabel(output, 'result', semanticLabelsInUse(view.state.doc))
        : undefined
      const valueTemplate = output === 'values'
        ? language === 'python'
          ? '# Publish only the values used in prose:\n# publish("mean_height", mean_height, unit="cm", digits=1)'
          : language === 'r'
            ? '# Publish only the values used in prose:\n# publish("mean_height", mean_height, unit = "cm", digits = 1)'
            : '# Publish only the values used in prose:\n# @publish mean_height unit="cm" digits=1'
        : ''
      const node = manuscriptSchema.nodes.code_cell.createChecked({
        id,
        language,
        code: valueTemplate,
        outputKind: output,
        status: 'stale',
        attributes: { execute: true, output, ...(reference ? { reference } : {}) },
      })
      if (output === 'values') view.dispatch(view.state.tr.insert(view.state.doc.content.size, node).setMeta('dm-save-code-source', true))
      else {
        insertBlock(view, node, true)
        view.focus()
      }
      return true
    },
    insertSetupCell: (language, code) => {
      const view = viewRef.current
      if (!view || readOnlyRef.current) return false
      finishPendingSuggestion(view)
      let setupExists = false
      view.state.doc.forEach((child) => {
        if (isSetupNode(child)) setupExists = true
      })
      if (setupExists) return false
      const id = randomId(`setup-${language}`)
      const node = manuscriptSchema.nodes.code_cell.createChecked({
        id,
        language,
        code: code?.trim() || (language === 'python' ? '# Import packages and load reusable data here.' : '# Load packages and reusable data here.'),
        outputKind: 'setup',
        status: 'stale',
        attributes: { execute: true, role: 'setup' },
      })
      view.dispatch(view.state.tr.insert(view.state.doc.content.size, node).setMeta('dm-save-code-source', true))
      return true
    },
    consolidateSetupCells: () => {
      const view = viewRef.current
      if (!view || readOnlyRef.current) return false
      finishPendingSuggestion(view)
      const setups: Array<{ node: ProseMirrorNode; position: number }> = []
      view.state.doc.forEach((node, position) => {
        if (isSetupNode(node)) setups.push({ node, position })
      })
      if (setups.length < 2) return false
      const language = String(setups[0].node.attrs.language)
      if (setups.some((setup) => String(setup.node.attrs.language) !== language)) return false
      const distinctSources = setups.filter((setup, index) => setups.findIndex((candidate) => (
        String(candidate.node.attrs.code).trim() === String(setup.node.attrs.code).trim()
      )) === index)
      const mergedCode = distinctSources.map((setup, index) => {
        const source = String(setup.node.attrs.code).trim()
        return index === 0 ? source : `# Merged from ${String(setup.node.attrs.id)}\n${source}`
      }).filter(Boolean).join('\n\n')
      let transaction = view.state.tr.setNodeMarkup(setups[0].position, undefined, {
        ...setups[0].node.attrs,
        code: mergedCode,
        status: 'stale',
      })
      for (let index = setups.length - 1; index >= 1; index -= 1) {
        transaction = transaction.delete(setups[index].position, setups[index].position + setups[index].node.nodeSize)
      }
      view.dispatch(transaction.setMeta('dm-save-code-source', true))
      return true
    },
    insertPublishedValue: (name) => {
      const view = viewRef.current
      const normalized = name.trim()
      if (!view || readOnlyRef.current || !/^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(normalized)) return false
      const parsed = parseRetainedPublishedValues(sourceRef.current).values[normalized]
      const language = parsed?.provenance.language
        ?? inferPublishedValueLanguage(normalized, extractExecutableCells(sourceRef.current).cells)
      view.dispatch(view.state.tr.replaceSelectionWith(manuscriptSchema.nodes.published_value.createChecked({
        id: randomId('published-value'),
        name: normalized,
        rendered: parsed?.rendered ?? 'Value unavailable',
        cellId: parsed?.provenance.cellId ?? null,
        status: parsed ? 'current' : 'missing',
        language: language ?? null,
      })))
      view.focus()
      return true
    },
    insertEquation: (tex, display = false, label, caption) => {
      const view = viewRef.current
      if (!view || readOnlyRef.current || !tex.trim()) return false
      const requestedLabel = label?.trim().replace(/^[#@]/, '')
      const labels = semanticLabelsInUse(view.state.doc)
      if (display && requestedLabel && (!isFriendlyObjectLabelForKind('equation', requestedLabel) || semanticLabelIsInUse(labels, requestedLabel))) return false
      const normalizedLabel = display
        ? requestedLabel || friendlyObjectLabel('equation', caption?.trim() || tex, labels)
        : undefined
      const node = display
        ? manuscriptSchema.nodes.equation_block.createChecked({
            id: randomId('equation'),
            tex: tex.trim(),
            label: normalizedLabel,
            captionMarkdown: caption?.trim() ?? '',
            sourceAttributes: `#${normalizedLabel}`,
          })
        : manuscriptSchema.nodes.equation_inline.createChecked({ id: randomId('equation-inline'), tex: tex.trim() })
      if (display) insertBlock(view, node)
      else view.dispatch(view.state.tr.replaceSelectionWith(node))
      view.focus()
      return true
    },
    insertCrossReference: (target, targetNodeId) => {
      const view = viewRef.current
      return Boolean(view && !readOnlyRef.current && insertSemanticCrossReference(view, target, targetNodeId))
    },
    insertFootnote: (label, content) => {
      const view = viewRef.current
      const normalized = label.trim().replace(/^\[\^|\]$/g, '')
      if (!view || readOnlyRef.current || !/^[a-zA-Z0-9_.:-]+$/.test(normalized) || !content.trim()) return false
      if (footnoteDefinitionLabelUsedByAnotherNode(view.state.doc, normalized)) return false
      let transaction = view.state.tr.replaceSelectionWith(manuscriptSchema.nodes.footnote_reference.createChecked({
        id: randomId('footnote-reference'),
        label: normalized,
      }))
      transaction = transaction.insert(transaction.doc.content.size, manuscriptSchema.nodes.footnote_definition.createChecked({
        id: randomId('footnote-definition'),
        label: normalized,
        contentMarkdown: content.trim(),
      }))
      view.dispatch(transaction)
      view.focus()
      return true
    },
    insertCitation: (items, rendered) => {
      const view = viewRef.current
      if (!view || readOnlyRef.current || !items.length) return false
      view.dispatch(view.state.tr.replaceSelectionWith(citationNode(items, rendered)).scrollIntoView())
      view.focus()
      return true
    },
    citationSource: (items, rendered) => {
      const view = viewRef.current
      const metadata = metadataRef.current
      if (!view || !metadata || !items.length) return null
      const transaction = view.state.tr.replaceSelectionWith(citationNode(items, rendered))
      return serializeEditorDocument(transaction.doc, metadata)
    },
    replaceCitation: (id, items, rendered) => {
      const view = viewRef.current
      if (!view || readOnlyRef.current || !items.length) return false
      let position: number | undefined
      let citation: ProseMirrorNode | undefined
      view.state.doc.descendants((node, offset) => {
        if (node.type === manuscriptSchema.nodes.citation && node.attrs.id === id) {
          position = offset
          citation = node
          return false
        }
        return position === undefined
      })
      if (position === undefined || !citation) return false
      view.dispatch(view.state.tr.setNodeMarkup(position, undefined, {
        ...citation.attrs,
        keys: items.map((item) => item.citekey),
        items,
        rendered: rendered || `(${items.map((item) => item.citekey).join('; ')})`,
      }))
      return true
    },
    citationReplacementSource: (id, items, rendered) => {
      const view = viewRef.current
      const metadata = metadataRef.current
      if (!view || !metadata || !items.length) return null
      let position: number | undefined
      let citation: ProseMirrorNode | undefined
      view.state.doc.descendants((node, offset) => {
        if (node.type === manuscriptSchema.nodes.citation && node.attrs.id === id) {
          position = offset
          citation = node
          return false
        }
        return position === undefined
      })
      if (position === undefined || !citation) return null
      const transaction = view.state.tr.setNodeMarkup(position, undefined, {
        ...citation.attrs,
        keys: items.map((item) => item.citekey),
        items,
        rendered: rendered || `(${items.map((item) => item.citekey).join('; ')})`,
      })
      return serializeEditorDocument(transaction.doc, metadata)
    },
    insertTable: (rows = 2, columns = 2, caption = '', label) => {
      const view = viewRef.current
      if (!view || readOnlyRef.current || rows < 1 || columns < 1) return false
      const requestedLabel = label?.trim().replace(/^#/, '')
      const labels = semanticLabelsInUse(view.state.doc)
      if (requestedLabel && (!isFriendlyObjectLabelForKind('table', requestedLabel) || !isCrossReferenceTarget(requestedLabel) || semanticLabelIsInUse(labels, requestedLabel))) return false
      const normalizedLabel = requestedLabel || friendlyObjectLabel('table', caption.trim() || 'table', labels)
      const tableRows = Array.from({ length: rows }, (_, rowIndex) => manuscriptSchema.nodes.table_row.createChecked(
        { id: randomId('row') },
        Array.from({ length: columns }, () => {
          const type = rowIndex === 0 ? manuscriptSchema.nodes.table_header : manuscriptSchema.nodes.table_cell
          return type.createChecked({ id: randomId('cell'), colspan: 1, rowspan: 1, colwidth: null }, [
            manuscriptSchema.nodes.paragraph.createChecked({ id: randomId('paragraph'), section: null }),
          ])
        }),
      ))
      insertBlock(view, manuscriptSchema.nodes.table.createChecked({
        id: randomId('table'),
        captionMarkdown: caption.trim(),
        label: normalizedLabel,
        sourceAttributes: normalizedLabel ? `#${normalizedLabel}` : null,
      }, tableRows))
      view.focus()
      return true
    },
    insertFigure: (path, alt, caption, label) => {
      const view = viewRef.current
      if (!view || readOnlyRef.current || !path) return false
      const requestedLabel = label?.trim().replace(/^#/, '')
      const labels = semanticLabelsInUse(view.state.doc)
      if (requestedLabel && (!isFriendlyObjectLabelForKind('figure', requestedLabel) || !isCrossReferenceTarget(requestedLabel) || semanticLabelIsInUse(labels, requestedLabel))) return false
      const normalizedLabel = requestedLabel || friendlyObjectLabel('figure', caption?.trim() || alt.trim() || path, labels)
      insertBlock(view, newFigureNode(path, alt, caption, normalizedLabel))
      view.focus()
      return true
    },
    scrollToNode: (id) => {
      const escaped = globalThis.CSS?.escape ? globalThis.CSS.escape(id) : id.replace(/["\\]/g, '\\$&')
      const element = hostRef.current?.querySelector<HTMLElement>(`[data-dm-id="${escaped}"]`)
      if (!element) return false
      element.scrollIntoView({ behavior: 'auto', block: 'center' })
      return true
    },
    reviewAnchorAtCaret: (eligible) => {
      const view = viewRef.current
      if (!view) return undefined
      const caret = view.state.selection.head
      const ranges = new Map<string, { from: number; to: number }>()
      view.state.doc.descendants((node, pos) => {
        if (node.type !== manuscriptSchema.nodes.review_anchor && node.type !== manuscriptSchema.nodes.review_wording) return
        const id = String(node.attrs.anchorId)
        if (!eligible.has(id)) return
        const range = ranges.get(id)
        if (range) range.to = Math.max(range.to, pos + node.nodeSize)
        else ranges.set(id, { from: pos, to: pos + node.nodeSize })
      })
      let nearest: string | undefined
      let distance = Infinity
      for (const [id, range] of ranges) {
        if (range.to <= caret) continue
        const delta = Math.max(0, range.from - caret)
        if (delta < distance) {
          nearest = id
          distance = delta
        }
      }
      return nearest
    },
    scrollToReviewAnchor: (anchorId) => {
      const element = [...(hostRef.current?.querySelectorAll<HTMLElement>('[data-review-anchor]') ?? [])]
        .find((candidate) => candidate.dataset.reviewAnchor === anchorId && !candidate.classList.contains('dm-review-hidden-original'))
      if (!element || typeof element.scrollIntoView !== 'function') return false
      element.scrollIntoView({ behavior: motionAwareScrollBehavior(), block: 'center' })
      return true
    },
    source: () => {
      const view = viewRef.current
      return view && metadataRef.current ? serializeEditorDocument(view.state.doc, metadataRef.current) : sourceRef.current
    },
  }))

  useLayoutEffect(() => {
    if (!hostRef.current) return
    const host = hostRef.current
    const navigation = createObjectReferenceNavigation(host, () => !readOnlyRef.current, (view, id, position) => {
      const object = semanticManuscriptObjects(view.state.doc).find(candidate =>
        candidate.nodeId === id && (candidate.kind === 'figure' || candidate.kind === 'table'))
      return Boolean(object && insertSemanticCrossReference(view, object.label ?? object.suggestedLabel, id, position))
    })
    objectReferenceNavigationRef.current = navigation
    const mountOutputSource = (element: HTMLElement, cellId?: string) => {
      if (!renderOutputSourceRef.current) return
      setOutputSources(previous => {
        if (previous.get(element) === cellId) return previous
        const next = new Map(previous)
        if (cellId) next.set(element, cellId)
        else next.delete(element)
        return next
      })
    }
    const copyReference = onCopyReferenceRef.current ? (label: string) => onCopyReferenceRef.current?.(label) : undefined
    // A room binding and its portable source can arrive in the same render.
    // Use that source to initialize rooms that still have no rich-text fragment.
    const parsed = parseStructuredManuscript(source)
    if (source !== loadedSourceRef.current) reviewDecorationRef.current = reviewDecorationIndex(source, parsed.document)
    sourceRef.current = source
    metadataRef.current = metadataForEditor(parsed)
    onDiagnosticsRef.current?.(parsed.diagnostics)
    onOutlineRef.current?.(outlineFor(parsed.document))
    const dropIndicator = globalThis.document.createElement('div')
    dropIndicator.className = 'structured-block-drop-indicator'
    dropIndicator.hidden = true
    dropIndicator.setAttribute('aria-hidden', 'true')
    const dropIndicatorLabel = globalThis.document.createElement('span')
    dropIndicator.append(dropIndicatorLabel)
    const dropTargetHighlight = globalThis.document.createElement('div')
    dropTargetHighlight.className = 'structured-block-drop-target'
    dropTargetHighlight.hidden = true
    dropTargetHighlight.setAttribute('aria-hidden', 'true')
    host.append(dropTargetHighlight, dropIndicator)
    const visualBounds = (editorView: EditorView, target: NonNullable<ReturnType<typeof structuredBlockDropTarget>>) => {
      const ranges = target.range.headingLevel === undefined
        ? [target.range]
        : structuredBlockRanges(editorView.state.doc).filter((range) => range.start >= target.range.start && range.start < target.range.end)
      const bounds = ranges.flatMap((range) => {
        const escaped = globalThis.CSS?.escape ? globalThis.CSS.escape(range.id) : range.id.replace(/["\\]/g, '\\$&')
        const element = host.querySelector<HTMLElement>(`[data-dm-id="${escaped}"]`)
        if (!element) return []
        const rect = element.getBoundingClientRect()
        return rect.width || rect.height ? [rect] : []
      })
      if (!bounds.length) return target.element.getBoundingClientRect()
      const left = Math.min(...bounds.map((rect) => rect.left))
      const right = Math.max(...bounds.map((rect) => rect.right))
      const top = Math.min(...bounds.map((rect) => rect.top))
      const bottom = Math.max(...bounds.map((rect) => rect.bottom))
      return { left, right, top, bottom, width: right - left, height: bottom - top }
    }
    const pointerTarget = (editorView: EditorView, sourceId: string, clientX: number, clientY: number, fallback: EventTarget | null) => {
      const hit = host.ownerDocument.elementFromPoint?.(clientX, clientY) ?? fallback
      const target = structuredBlockDropTarget(editorView.state.doc, hit, sourceId)
      if (!target || target.id === sourceId) return undefined
      const bounds = visualBounds(editorView, target)
      const placement: StructuredBlockMovePlacement = clientY > bounds.top + bounds.height / 2 ? 'after' : 'before'
      return { ...target, bounds, placement, label: structuredBlockLabel(target.range) }
    }
    const hidePointerTarget = () => {
      dropIndicator.hidden = true
      dropTargetHighlight.hidden = true
      dropIndicator.style.height = ''
    }
    const showPointerTarget = (editorView: EditorView, sourceId: string, clientX: number, clientY: number, fallback: EventTarget | null) => {
      const target = pointerTarget(editorView, sourceId, clientX, clientY, fallback)
      if (!target) {
        hidePointerTarget()
        return
      }
      const hostBounds = host.getBoundingClientRect()
      const left = Math.max(0, target.bounds.left - hostBounds.left)
      dropIndicator.style.left = `${left}px`
      dropIndicator.style.top = `${(target.placement === 'before' ? target.bounds.top : target.bounds.bottom) - hostBounds.top}px`
      dropIndicator.style.width = `${target.bounds.width}px`
      dropIndicator.dataset.placement = target.placement
      dropIndicatorLabel.textContent = `${target.placement === 'before' ? 'Before' : 'After'} ${target.label}`
      dropTargetHighlight.style.left = `${left}px`
      dropTargetHighlight.style.top = `${target.bounds.top - hostBounds.top}px`
      dropTargetHighlight.style.width = `${target.bounds.width}px`
      dropTargetHighlight.style.height = `${target.bounds.height}px`
      dropTargetHighlight.hidden = false
      dropIndicator.hidden = false
    }
    const figureDropPosition = (editorView: EditorView, event: DragEvent) => {
      // Resolve the pointer rather than the previous text selection. This also
      // allows a figure to split a paragraph at the actual drop location.
      try {
        const hit = editorView.posAtCoords({ left: event.clientX, top: event.clientY })
        if (hit && (editorView.state.doc.resolve(hit.pos).parent.isTextblock || editorView.state.doc.resolve(hit.pos).depth === 0)) return hit.pos
      } catch { /* Some WebViews cannot resolve text coordinates at a block edge. */ }
      const target = structuredBlockDropTarget(editorView.state.doc, event.target)
      if (target) {
        const bounds = target.element.getBoundingClientRect()
        return event.clientY > bounds.top + bounds.height / 2
          ? target.range.start + target.range.node.nodeSize
          : target.range.start
      }
      return editorView.state.doc.content.size
    }
    const showFigureDropTarget = (editorView: EditorView, event: DragEvent) => {
      hidePointerTarget()
      try {
        const coordinates = editorView.coordsAtPos(figureDropPosition(editorView, event))
        const bounds = host.getBoundingClientRect()
        dropIndicator.style.left = `${Math.max(0, coordinates.left - bounds.left)}px`
        dropIndicator.style.top = `${coordinates.top - bounds.top}px`
        dropIndicator.style.width = '3px'
        dropIndicator.style.height = `${Math.max(16, coordinates.bottom - coordinates.top)}px`
        dropIndicator.dataset.placement = 'figure'
        dropIndicatorLabel.textContent = 'Insert figure here'
        dropIndicator.hidden = false
      } catch { /* Import still works if this WebView cannot draw a caret. */ }
    }
    const importFiguresAt = async (editorView: EditorView, files: File[], position: number) => {
      const reportError = (message: string) => onFigureImportErrorRef.current?.(message)
      if (readOnlyRef.current) {
        reportError('You need editing access to insert a figure.')
        return
      }
      if (!files.length || files.some((file) => !isFigureFile(file))) {
        reportError('Drop image files to insert figures: PNG, JPEG, GIF, WebP, or SVG.')
        return
      }
      const importer = onImportFiguresRef.current
      if (!importer) {
        reportError('Open a project before importing figure files.')
        return
      }
      const bookmark = { view: editorView, position, cancelled: false }
      pendingFigureImportsRef.current.add(bookmark)
      host.setAttribute('aria-busy', 'true')
      try {
        const figures = await importer(files)
        if (bookmark.cancelled || viewRef.current !== editorView) return
        if (readOnlyRef.current) throw new Error('Editing access changed before the figure could be inserted. The imported file remains in the project.')
        if (!figures.length) return
        const labels = semanticLabelsInUse(editorView.state.doc)
        const nodes = figures.map((figure) => importedFigureNode(figure, labels))
        pendingFigureImportsRef.current.delete(bookmark)
        const transaction = editorView.state.tr.replaceRange(bookmark.position, bookmark.position, new Slice(Fragment.fromArray(nodes), 0, 0))
        editorView.dispatch(closeHistory(transaction).scrollIntoView())
        editorView.focus()
      } catch (error) {
        if (!bookmark.cancelled) reportError(error instanceof Error ? error.message : 'The figure could not be imported. Try again.')
      } finally {
        pendingFigureImportsRef.current.delete(bookmark)
        if (![...pendingFigureImportsRef.current].some((pending) => pending.view === editorView)) host.removeAttribute('aria-busy')
      }
    }
    const proposeParagraph = (editor: EditorView) => {
      const {$from, empty } = editor.state.selection
      const atStart = $from.parentOffset === 0
      if (!empty || $from.depth !== 1 || $from.parent.type !== manuscriptSchema.nodes.paragraph
        || (!atStart && $from.parentOffset !== $from.parent.content.size) || !$from.parent.textContent.trim()) return false
      const source = sourceRef.current
      const accepted = manuscriptView(source)
      const marker = randomId('dmParagraphPosition').replace(/[^A-Za-z0-9]/g, '')
      const metadata = metadataRef.current!
      const marked = editor.state.tr.insertText(marker).doc
      const probe = manuscriptView(collaborationRef.current
        ? serializeStructuredManuscript(marked, metadata)
        : trackedParagraphSource(editor.state.doc, marked, source, metadata) ?? serializeStructuredManuscript(marked, metadata)).source
      const offset = probe.indexOf(marker)
      if (offset < 0 || (probe.slice(0, offset) + probe.slice(offset + marker.length)).trimEnd() !== accepted.source.trimEnd()) return false
      try {
        const position = accepted.toOriginal(offset, 1)
        const ending = metadataRef.current!.lineEnding
        const change = createReviewChange(source, { start: position, end: position, kind: 'insert', proposal: ending + ending, author: suggestionAuthorRef.current })
        const target = atStart
          ? { acceptedPosition: sharedManuscriptPositions(editor.state.doc).map($from.pos) }
          : { id: change.change.id, anchor: 0, head: 0 }
        if (collaborationRef.current) publishSharedReview(editor, change.document.source, false, target)
        else {
          applyLocalReviewSource(editor, source, change.document.source, editor.state, undefined, target)
          publishSourceChange(change.document.source)
        }
        return true
      } catch (error) {
        onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The suggested paragraph could not be added.', true)
        return true
      }
    }
    const restoreOwnParagraphBreak = (editor: EditorView) => {
      const native = editor.dom.ownerDocument.getSelection()
      if (native?.isCollapsed && native.focusNode && editor.dom.contains(native.focusNode)) {
        const caret = editor.state.doc.resolve(editor.posAtDOM(native.focusNode, native.focusOffset))
        if (joinForSelection(editor.state, reviewDecorationRef.current, caret)) syncCollapsedCaret(editor, native)
      }
      const join = joinForSelection(editor.state, reviewDecorationRef.current)
      if (!join) return false
      const source = parseReviewMarkup(sourceRef.current)
      const change = source.changes.find(change => change.anchorId === join.anchorId
        && change.authorId === suggestionAuthorRef.current.id && paragraphJoinText(change) !== undefined)
      if (!change) return false
      const acceptedPosition = sharedManuscriptPositions(editor.state.doc).map(join.rightCaret)
      try {
        withdrawSuggestion(editor, source, change.id, acceptedPosition)
      } catch (error) {
        onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The paragraph break could not be restored.', true)
      }
      return true
    }
    const removeParagraphBreak = (editor: EditorView, forward: boolean) => {
      const { $from, empty } = editor.state.selection
      const paragraph = manuscriptSchema.nodes.paragraph
      if (!empty || $from.depth !== 1 || $from.parent.type !== paragraph) return false
      const index = $from.index(0)
      const edge = forward ? $from.parent.content.cut($from.parentOffset) : $from.parent.content.cut(0, $from.parentOffset)
      let atBoundary = true
      edge.forEach(node => { atBoundary &&= node.type === manuscriptSchema.nodes.review_anchor })
      if (!atBoundary) return false
      const left = editor.state.doc.maybeChild(forward ? index : index - 1)
      const right = editor.state.doc.maybeChild(forward ? index + 1 : index)
      if (left?.type !== paragraph || right?.type !== paragraph) return false
      // An entirely erased burst may still have an idle capture queued. It
      // must finish before a structural edit, or its old snapshot can replay
      // over the new join and move the caret back to the previous wording.
      if (pendingSuggestionRef.current) {
        finishPendingSuggestion(editor, true)
        return removeParagraphBreak(editor, forward)
      }
      const source = sourceRef.current
      const metadata = metadataRef.current!
      if (!forward) {
        // A projected paragraph can end in several suggested line breaks.
        // Remove those before proposing a join of the accepted paragraphs.
        let trailing: ProseMirrorNode | undefined
        left.forEach(node => {
          if (node.type !== manuscriptSchema.nodes.review_anchor) {
            trailing = node
          }
        })
        if (trailing?.type === manuscriptSchema.nodes.review_wording) {
          const hasBreak = trailing.lastChild?.type === manuscriptSchema.nodes.hard_break
          const emptyParagraph = Boolean(trailing.attrs.prefix) && trailing.content.size === 0
          if (hasBreak || emptyParagraph) {
            const reviews = parseReviewMarkup(source)
            const record = reviews.changes.find(change => change.id === trailing!.attrs.changeId)
            if (record?.status === 'open' && record.authorId === suggestionAuthorRef.current.id) {
              try {
                const acceptedPosition = sharedManuscriptPositions(editor.state.doc).map($from.pos)
                if (hasBreak) {
                  const updated = amendReviewProposal(reviews, record.id, record.authorId, trailing.attrs.prefix
                    + serializeInlineContent(trailing.cut(0, trailing.content.size - 1), metadata.lineEnding))
                  publishReviewEdit(editor, source, updated, { acceptedPosition })
                } else withdrawSuggestion(editor, reviews, record.id, acceptedPosition)
              } catch (error) {
                onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The suggested break could not be removed.', true)
              }
              return true
            }
          }
        }
      }
      const start = originalBlockRange(source, metadata, left.attrs.id)?.end
      const end = originalBlockRange(source, metadata, right.attrs.id)?.start
      if (start === undefined || end === undefined || !/^(?:[ \t]*(?:\r\n|\r|\n)){2,}[ \t]*$/.test(source.slice(start, end))) return false
      try {
        const reviews = parseReviewMarkup(source)
        const existing = reviews.ranges.find(range => range.complete && range.start === start && range.end === end)
        if (existing && reviews.changes.some(change => change.anchorId === existing.anchorId && paragraphJoinText(change) !== undefined)) {
          // Both ends now occupy the same visual caret. Continue the native
          // deletion on the text on the other side (including proposed text).
          const position = forward
            ? paragraphEdgeCaret(right, $from.after() + 1, false)
            : paragraphEdgeCaret(left, $from.before() - left.nodeSize + 1, true)
          editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, position)))
          return deleteInWording(editor, forward)
        }
        const change = createReviewChange(source, { start, end, kind: 'delete', author: suggestionAuthorRef.current })
        publishReviewEdit(editor, source, change.document.source, { anchorId: change.change.anchorId, edge: forward ? 'start' : 'end' })
        return true
      } catch (error) {
        onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The paragraph break could not be tracked.', true)
        return true
      }
    }
    const replaceAcrossWording = (editor: EditorView, text: string | Fragment) => {
      if (!suggestionModeRef.current || readOnlyRef.current) return false
      const source = sourceRef.current
      try {
        let state = editor.state
        const native = editor.dom.ownerDocument.getSelection()
        if (native?.anchorNode && native.focusNode && editor.dom.contains(native.anchorNode) && editor.dom.contains(native.focusNode)) {
          if (native.isCollapsed) return false
          const anchor = state.doc.resolve(editor.posAtDOM(native.anchorNode, native.anchorOffset))
          const head = state.doc.resolve(editor.posAtDOM(native.focusNode, native.focusOffset))
          if (anchor.parent.inlineContent && head.parent.inlineContent && (anchor.pos !== state.selection.anchor || head.pos !== state.selection.head)) {
            state = state.apply(state.tr.setSelection(new TextSelection(anchor, head)))
          }
        }
        if (state.selection.empty) return false
        if (text === '') {
          const insertion = selectedWholeInsertion(state)
          const record = insertion && reviewDecorationRef.current?.byId.get(insertion.id)
          if (insertion && record?.status === 'open' && record.changeKind === 'insert'
            && record.authorId === suggestionAuthorRef.current.id) {
            const caret = sharedManuscriptPositions(state.doc).map(insertion.pos)
            withdrawSuggestion(editor, parseReviewMarkup(source), insertion.id, caret)
            return true
          }
        }
        const decorations = editor.props.decorations?.(state)
        const superseded = decorations instanceof DecorationSet
          ? decorations.find(state.selection.from, state.selection.to, spec => spec.supersededWording) : []
        let parsed: StructuredManuscript | undefined
        const result = captureCrossBoundaryEdit(state, source, suggestionAuthorRef.current, text, superseded,
          metadataRef.current!.lineEnding, (index) => {
            parsed ??= parseStructuredManuscript(source)
            return originalBlockRange(source, parsed.metadata, parsed.document.child(index).attrs.id)
          })
        if (!result) return false
        publishReviewEdit(editor, source, result.source, result.target)
      } catch (error) {
        onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The selected text could not be revised.', true)
      }
      return true
    }
    let decorationCache: { inputs: readonly unknown[]; set: DecorationSet } | undefined
    const typeMarkdown = (editor: EditorView, from: number, to: number, input: string) => {
      if (readOnlyRef.current || suggestionModeRef.current || editor.composing || !/[ *_`)]$/.test(input)) return false
      const transaction = markdownTextInput(editor.state, from, to, input, randomId)
      if (!transaction) return false
      editor.dispatch(transaction.scrollIntoView())
      return true
    }
    const fragment = collaboration && initializeSharedManuscript(collaboration.document, parsed.document)
    const sharedPlugin = fragment && collaboration ? projectedCollaborationPlugin(fragment, manuscriptSchema, collaboration.awareness,
      (view, canonical, selection, undoRedo) => {
        const source = serializeEditorDocument(canonical, metadataRef.current!)
        const projected = parseStructuredManuscript(source)
        reviewDecorationRef.current = reviewDecorationIndex(source, projected.document)
        const wording = projectedReviewCaret(view.state, reviewDecorationRef.current)
        const document = sharedReviewProjection(canonical, projected.document, reviewDecorationRef.current)
        const transaction = replaceReviewDocument(view.state, document)
        if (!wording || !setReviewSelection(transaction, wording)) {
          transaction.setSelection(selection.map(transaction.doc, sharedManuscriptPositions(transaction.doc).invert()))
        }
        view.dispatch(transaction.setMeta(ySyncPluginKey, { isChangeOrigin: true, isUndoRedoOperation: undoRedo })
          .setMeta('addToHistory', false))
      }) : undefined
    const projectedDocument = fragment
      ? sharedReviewProjection(yXmlFragmentToProseMirrorRootNode(fragment, manuscriptSchema), parsed.document, reviewDecorationRef.current!)
      : withReviewWording(parsed.document, reviewDecorationRef.current!)
    // A long press can produce a synthetic click after the native handles appear.
    // Dismissing an existing selection by tapping should not also open a thread.
    let selectionGesture = false
    const view = new EditorView(host, {
      createSelectionBetween: (editor, anchor, head) => {
        const start = anchor.pos < head.pos ? anchor : head
        if (Math.abs(anchor.pos - head.pos) === 1 && start.nodeAfter?.type === manuscriptSchema.nodes.citation) {
          return NodeSelection.create(editor.state.doc, start.pos)
        }
        return null
      },
      state: editorState(projectedDocument, sharedPlugin, searchOptions()),
      editable: () => !readOnlyRef.current,
      attributes: () => ({
        role: 'textbox',
        'aria-label': ariaLabel,
        'aria-multiline': 'true',
        'aria-readonly': String(readOnlyRef.current),
        spellcheck: 'true',
        class: 'structured-editor-content',
      }),
      decorations: (state) => {
        const pending = pendingSuggestionRef.current
        const byline = publicationBylineRef.current
        const reviewIndex = reviewDecorationRef.current!
        const markup = markupViewRef.current
        const authorFilter = reviewAuthorIdRef.current
        const activeReview = activeReviewIdRef.current
        const activeAnchor = activeReviewAnchorIdRef.current
        const shared = Boolean(collaborationRef.current)
        const tracking = suggestionModeRef.current
        const author = suggestionAuthorRef.current.id
        const readOnly = readOnlyRef.current
        // Moving the caret or changing focus leaves these decorations intact.
        const inputs = [state.doc, pending, byline, reviewIndex, markup, authorFilter, activeReview,
          activeAnchor, shared, tracking, author, readOnly]
        const cached = decorationCache
        if (cached && inputs.every((value, index) => value === cached.inputs[index])) return cached.set
        const set = DecorationSet.create(state.doc, [
          ...(pending?.draft.doc === state.doc
            && (!authorFilter || authorFilter === author)
            ? pendingTextDecorations(pending.acceptedState.doc, state.doc, markup) : []),
          ...abstractParagraphDecorations(state.doc),
          ...publicationBylineDecorations(state.doc, byline),
          ...taskCheckboxDecorations(state.doc, () => !readOnlyRef.current && !suggestionModeRef.current),
          ...reviewDecorations(
            state.doc,
            reviewIndex,
            markup,
            authorFilter,
            activeReview,
            activeAnchor,
            (anchorId, reviewId, toggle) => onReviewAnchorSelectRef.current?.(anchorId, reviewId, toggle),
          ),
          ...blockHandleDecorations(state.doc, readOnly, (sourceId, direction) => {
            moveBlockByKeyboard(viewRef.current ?? view, sourceId, direction)
          }, (sourceId) => {
            draggedBlockIdRef.current = sourceId
            host.dataset.pointerBlockDragging = 'true'
          }, (sourceId, clientX, clientY, target) => {
            showPointerTarget(viewRef.current ?? view, sourceId, clientX, clientY, target)
          }, (sourceId, clientX, clientY, fallback) => {
            const editorView = viewRef.current ?? view
            const target = pointerTarget(editorView, sourceId, clientX, clientY, fallback)
            if (target) moveBlock(editorView, sourceId, target.id, target.placement)
          }, () => {
            draggedBlockIdRef.current = undefined
            hidePointerTarget()
            delete host.dataset.pointerBlockDragging
          }),
        ])
        decorationCache = { inputs, set }
        return set
      },
      handleDOMEvents: {
        pointerdown: (editorView) => {
          if (mobileReviewRef.current) selectionGesture = selectsManuscriptText(editorView.dom)
          return false
        },
        cut: (editor, event) => {
          if (!event.clipboardData || editor.state.selection.empty || readOnlyRef.current) return false
          const { from, to } = withRetainedOutput(editor.state.doc, editor.state.selection.from, editor.state.selection.to)
          const cut = prepareCut(editor, from, to)
          event.clipboardData.setData('text/html', cut.html)
          event.clipboardData.setData('text/plain', cut.text)
          event.preventDefault()
          lastCut.current = cut.entry
          editor.dispatch(editor.state.tr.delete(cut.from, cut.to).setMeta('uiEvent', 'cut').scrollIntoView())
          return true
        },
        beforeinput: (editorView, event) => {
          if (event.cancelable && !event.isComposing && !readOnlyRef.current
            && (event.inputType === 'deleteContentBackward' || event.inputType === 'deleteContentForward')
            && crossCommentBoundary(editorView, reviewDecorationRef.current, event.inputType === 'deleteContentForward', true)) {
            event.preventDefault()
            return true
          }
          const caret = editorView.state.selection
          if (event.inputType === 'insertText' && event.data && event.cancelable && !event.isComposing
            && !readOnlyRef.current && caret.empty && caret.$from.nodeBefore?.type === manuscriptSchema.nodes.review_wording
            && caret.$from.parentOffset === caret.$from.parent.content.size
            && caret.$from.nodeBefore.lastChild?.type !== manuscriptSchema.nodes.hard_break) {
            event.preventDefault()
            editorView.dispatch(editorView.state.tr.insertText(event.data))
            return true
          }
          if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
            // Leave embedded inputs to the browser or their own code editor.
            if (event.target instanceof Element && event.target.closest('input,textarea,.cm-editor')) return true
            event.preventDefault()
            performHistory(event.inputType === 'historyRedo')
            return true
          }
          if (event.inputType === 'insertText' && event.data && event.cancelable && !event.isComposing
            && !readOnlyRef.current && !suggestionModeRef.current && !editorView.composing) {
            const range = event.getTargetRanges?.()[0]
            if (range?.collapsed && editorView.dom.contains(range.startContainer)) {
              const from = editorView.posAtDOM(range.startContainer, range.startOffset)
              const { state } = editorView
              if (from >= 0 && from <= state.doc.content.size) {
                if (typeMarkdown(editorView, from, from, event.data)) {
                  event.preventDefault()
                  return true
                }
                const caret = state.doc.resolve(from)
                const link = manuscriptSchema.marks.link
                const previousLink = link.isInSet(caret.nodeBefore?.marks ?? [])
                const nextLink = link.isInSet(caret.nodeAfter?.marks ?? [])
                // Chromium can put text between the link and its details button,
                // outside the MarkView's editable content.
                if (previousLink && (!nextLink || !previousLink.eq(nextLink)) && caret.parent.inlineContent) {
                  const transaction = state.tr.insertText(event.data, from, from)
                  event.preventDefault()
                  editorView.dispatch(transaction.setSelection(TextSelection.create(transaction.doc, from + event.data.length)))
                  return true
                }
              }
            }
          }
          if (!suggestionModeRef.current || readOnlyRef.current || event.isComposing) return false
          if (event.inputType === 'insertParagraph' && event.cancelable && restoreOwnParagraphBreak(editorView)) {
            event.preventDefault()
            return true
          }
          if (event.cancelable && (event.inputType === 'deleteContentBackward' || event.inputType === 'deleteContentForward')) {
            const forward = event.inputType === 'deleteContentForward'
            if (forward || !restoreTrailingWordingCaret(editorView, true)) syncCollapsedCaret(editorView, editorView.dom.ownerDocument.getSelection())
            if (!replaceAcrossWording(editorView, '') && !deleteInWording(editorView, forward) && !removeParagraphBreak(editorView, forward)) return false
            event.preventDefault()
            return true
          }
          if (event.inputType !== 'insertText') return false
          // Typing can arrive before selectionchange after an arrow key collapses a selection.
          // Use the browser's insertion point before the DOM mutation becomes a suggestion.
          if (!restoreTrailingWordingCaret(editorView) && !editorView.state.selection.empty) {
            syncCollapsedCaret(editorView, editorView.dom.ownerDocument.getSelection())
          }
          if (event.data && event.cancelable && replaceAcrossWording(editorView, event.data)) {
            event.preventDefault()
            return true
          }
          if (event.data !== ' ' || !event.cancelable || !reviewWordingAt(editorView.state)) return false
          event.preventDefault()
          editorView.dispatch(editorView.state.tr.insertText(' '))
          return true
        },
        focus: (editorView) => {
          // Keyboard navigation can focus the contenteditable while the DOM
          // selection is empty. Restore the model selection after the native
          // focus action so there is a visible caret without framing the paper.
          requestAnimationFrame(() => {
            if (editorView.isDestroyed || readOnlyRef.current || !editorView.hasFocus()) return
            const selection = editorView.dom.ownerDocument.getSelection()
            if (!selection?.focusNode || !editorView.dom.contains(selection.focusNode)) editorView.focus()
          })
          return false
        },
        click: (editorView, event) => {
          if (navigation.place(editorView, event)) { event.preventDefault(); return true }
          if (!readOnlyRef.current && placeAfterFinalWording(editorView, event)) return true
          if (mobileReviewRef.current && event.target instanceof Element) {
            const point = event.target.closest('.dm-review-point')
            if (!point && (!readOnlyRef.current || selectionGesture || selectsManuscriptText(editorView.dom)
              || event.target.closest('button, a, input, textarea, .cm-editor, [data-dm-node="published-value"]'))) return false
            const anchor = event.target.closest<HTMLElement>('[data-review-anchor]')?.dataset.reviewAnchor
            if (anchor) {
              const threads = reviewDecorationRef.current?.records.get(anchor)?.filter(record =>
                record.kind === 'thread' && record.status !== 'deleted'
                && (!reviewAuthorIdRef.current || record.authorId === reviewAuthorIdRef.current))
              const thread = threads?.find(record => record.status === 'open') ?? threads?.[0]
              onReviewAnchorSelectRef.current?.(anchor, thread?.id)
            }
            return false
          }
          if (wordingSelection(editorView)) return false
          if (event.target instanceof Element && event.target.closest('.structured-link-edit')) return true
          if (suggestionModeRef.current && !readOnlyRef.current && restoreTrailingWordingCaret(editorView)) return false
          if (suggestionModeRef.current && event.target instanceof Element
            && event.target.closest('.dm-review-wording')) return false
          const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-review-anchor]') : null
          if (target?.dataset.reviewAnchor) onReviewAnchorSelectRef.current?.(target.dataset.reviewAnchor)
          return false
        },
        blur: (editorView) => {
          if (pendingSuggestionRef.current) finishPendingSuggestion(editorView)
          flushSharedWording(editorView)
          collaborationRef.current?.flushPendingUpdates?.()
          return false
        },
        dragover: (editorView, event) => {
          if (hasTransferredFiles(event.dataTransfer)) {
            event.preventDefault()
            if (event.dataTransfer) event.dataTransfer.dropEffect = readOnlyRef.current ? 'none' : 'copy'
            if (!readOnlyRef.current) showFigureDropTarget(editorView, event)
            return true
          }
          const sourceId = draggedBlockIdRef.current
            || event.dataTransfer?.getData('application/x-draftmatter-block')
            || event.dataTransfer?.getData('text/plain')
          const target = structuredBlockDropTarget(editorView.state.doc, event.target, sourceId)
          if (!target || readOnlyRef.current) return false
          event.preventDefault()
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
          return true
        },
        drop: (editorView, event) => {
          if (hasTransferredFiles(event.dataTransfer)) {
            event.preventDefault()
            hidePointerTarget()
            void importFiguresAt(editorView, [...(event.dataTransfer?.files ?? [])], figureDropPosition(editorView, event))
            return true
          }
          const sourceId = draggedBlockIdRef.current
            || event.dataTransfer?.getData('application/x-draftmatter-block')
            || event.dataTransfer?.getData('text/plain')
          const target = structuredBlockDropTarget(editorView.state.doc, event.target, sourceId)
          const targetId = target?.id
          if (!sourceId || !targetId || readOnlyRef.current) return false
          event.preventDefault()
          const bounds = target.element.getBoundingClientRect()
          const placement: StructuredBlockMovePlacement = event.clientY > bounds.top + bounds.height / 2 ? 'after' : 'before'
          moveBlock(editorView, sourceId, targetId, placement)
          draggedBlockIdRef.current = undefined
          return true
        },
        dragleave: (_editorView, event) => {
          if (!(event.relatedTarget instanceof Node) || !host.contains(event.relatedTarget)) hidePointerTarget()
          return false
        },
        paste: (editorView, event) => {
          if (pasteLocalCut(editorView, event.clipboardData?.getData('text/html') ?? '')) {
            event.preventDefault()
            return true
          }
          const files = [...(event.clipboardData?.files ?? [])]
          if (!files.some(isFigureFile)) return false
          event.preventDefault()
          void importFiguresAt(editorView, files, editorView.state.selection.from)
          return true
        },
      },
      handlePaste: (editor, event, slice) => {
        const plain = event.clipboardData?.getData('text/plain')
        // Keep pasted paragraphs inside the editable suggestion so the normal
        // wording transaction preserves authorship, history, and the caret.
        if (suggestionModeRef.current && !readOnlyRef.current
          && slice.content.childCount > 1 && slice.content.content.every(node => node.type === manuscriptSchema.nodes.paragraph)) {
          let content = Fragment.empty
          slice.content.forEach((paragraph, _, index) => {
            if (index) content = content.append(Fragment.from(manuscriptSchema.nodes.hard_break.create({ paragraph: true })))
            content = content.append(paragraph.content)
          })
          if (replaceAcrossWording(editor, content)) return true
          if (reviewWordingAt(editor.state)) {
            editor.dispatch(editor.state.tr.replaceSelection(new Slice(content, 0, 0)).setMeta('paste', true).scrollIntoView())
            return true
          }
        }
        if (slice.content.childCount && slice.content.content.every(node => node.isInline)
          && slice.content.content.some(node => node.type === manuscriptSchema.nodes.citation)
          && replaceAcrossWording(editor, slice.content)) return true
        if (plain && !/[\r\n]/.test(plain) && replaceAcrossWording(editor, plain)) return true
        if (readOnlyRef.current || suggestionModeRef.current || editor.state.selection.$from.parent.type.spec.code) return false
        const clipboard = event.clipboardData
        const source = clipboard?.getData('text/plain')
        if (!source?.trim() || clipboard?.getData('text/html')) return false
        const markdown = markdownClipboardSlice(source)
        if (!markdown) return false
        editor.dispatch(editor.state.tr.replaceSelection(markdown).setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView())
        return true
      },
      handleTextInput: (editor, from, to, text) => (from !== to && replaceAcrossWording(editor, text)) || typeMarkdown(editor, from, to, text),
      handleKeyDown: (editorView, event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k'
          && !event.altKey && !event.shiftKey && !event.isComposing && !readOnlyRef.current
          && onLinkRequestRef.current
          && !(event.target instanceof Element && event.target.closest('input,textarea,select,.cm-editor,[role="dialog"]'))) {
          onLinkRequestRef.current()
          return true
        }
        const { selection, doc } = editorView.state
        if (!event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing
          && !readOnlyRef.current && ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight'].includes(event.key)
          && crossCommentBoundary(editorView, reviewDecorationRef.current, event.key === 'Delete' || event.key === 'ArrowRight',
            event.key === 'Backspace' || event.key === 'Delete')) return true
        if (selection.empty && event.shiftKey && !event.metaKey && !event.isComposing
          && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          const backward = event.key === 'ArrowLeft'
          const adjacent = backward ? selection.$head.nodeBefore : selection.$head.nodeAfter
          if (adjacent?.type === manuscriptSchema.nodes.citation) {
            const position = backward ? selection.head - adjacent.nodeSize : selection.head
            editorView.dispatch(editorView.state.tr.setSelection(NodeSelection.create(doc, position)))
            return true
          }
        }
        const enter = event.key === 'Enter' && !event.isComposing && !event.metaKey && !event.ctrlKey && !event.altKey
        if (enter && !event.shiftKey && navigation.placeAtSelection(editorView)) return true
        const tracking = suggestionModeRef.current && !readOnlyRef.current
        if (enter && !event.shiftKey && !tracking && !readOnlyRef.current && !editorView.composing) {
          const transaction = markdownImageOnEnter(editorView.state, randomId)
          if (transaction) {
            editorView.dispatch(transaction.scrollIntoView())
            return true
          }
        }
        // Use the same wording and caret whether Enter comes before or after the typing pause.
        if (enter && tracking) {
          finishPendingSuggestion(editorView, true)
          if (!event.shiftKey && restoreOwnParagraphBreak(editorView)) return true
        }
        const removing = !event.isComposing && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
          && (event.key === 'Backspace' || event.key === 'Delete') && tracking
        const objectSelection = editorView.state.selection
        if (removing && objectSelection instanceof NodeSelection && objectSelection.$from.depth === 0 && trackedObject(objectSelection.node)) {
          try {
            const source = sourceRef.current
            const parsed = parseStructuredManuscript(source)
            const block = parsed.document.maybeChild(objectSelection.$from.index(0))
            const range = block?.type === objectSelection.node.type && originalBlockRange(source, parsed.metadata, block.attrs.id)
            if (!range) throw Error('This object could not be located in the manuscript.')
            const ending = parsed.metadata.lineEnding
            // Portable markers must sit outside the object, on separate lines.
            const prefix = range.start === 0 ? ending : ''
            const suffix = range.end === source.length ? ending : ''
            const previousBreak = source.slice(0, range.start).match(/(?:\r\n|\r|\n)$/)?.[0] ?? prefix
            const nextBreak = source.slice(range.end).match(/^(?:\r\n|\r|\n)/)?.[0] ?? suffix
            if (!previousBreak || !nextBreak) throw Error('A tracked object needs a line break on each side.')
            const start = prefix.length + range.start - previousBreak.length
            const end = prefix.length + range.end + nextBreak.length
            const reviews = parseReviewMarkup(source)
            const existing = reviews.ranges.find(anchor => anchor.start === start && anchor.end === end
              && reviews.changes.some(change => change.anchorId === anchor.anchorId && change.changeKind === 'delete' && change.status === 'open'))
            if (existing) { onReviewAnchorSelectRef.current?.(existing.anchorId); return true }
            const updated = createReviewChange(prefix + source + suffix, {
              start, end, kind: 'delete', author: suggestionAuthorRef.current,
            })
            publishReviewEdit(editorView, source, updated.document.source)
            onReviewAnchorSelectRef.current?.(updated.change.anchorId, updated.change.id)
          } catch (error) {
            onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The object deletion could not be tracked.', true)
          }
          return true
        }
        if (removing) {
          const native = editorView.dom.ownerDocument.getSelection()
          const onTrailingBreak = event.key === 'Backspace' && restoreTrailingWordingCaret(editorView, true)
          // A rapid Backspace can arrive before selectionchange from the last
          // arrow. Delete at the visible caret when it is inside proposed text.
          if (!onTrailingBreak && (native?.focusNode?.parentElement?.closest('.dm-review-wording') || !reviewWordingAt(editorView.state))) {
            syncCollapsedCaret(editorView, native)
          }
          if (replaceAcrossWording(editorView, '')) return true
        }
        const selectWording = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a'
        if (selectWording && !event.isComposing) {
          const native = editorView.dom.ownerDocument.getSelection()
          if (native?.focusNode?.parentElement?.closest('.dm-review-wording')) syncCollapsedCaret(editorView, native)
        }
        const wording = reviewWordingAt(editorView.state)
        if (wording && !event.isComposing) {
          if (removing && editorView.state.selection.empty) {
            const { $from } = editorView.state.selection
            const forward = event.key === 'Delete'
            if (deleteInWording(editorView, forward)) return true
            if (!forward && $from.parentOffset === 0 && wording.node.attrs.prefix) {
              const source = parseReviewMarkup(sourceRef.current)
              const record = source.changes.find(change => change.id === wording.node.attrs.changeId)
              if (record?.status === 'open' && record.authorId === suggestionAuthorRef.current.id) {
                try {
                  const value = serializeInlineContent(wording.node, metadataRef.current?.lineEnding)
                  if (value) {
                    const updated = amendReviewProposal(source, record.id, record.authorId, value)
                    publishReviewEdit(editorView, source.source, updated, { id: record.id, anchor: 0, head: 0 })
                  } else {
                    withdrawSuggestion(editorView, source, record.id, sharedManuscriptPositions(editorView.state.doc).map(wording.start))
                  }
                } catch (error) {
                  onSuggestionCaptureRef.current?.(error instanceof Error ? error.message : 'The suggested break could not be removed.', true)
                }
              }
              return true
            }
          }
          if (enter) {
            if (tracking) {
              editorView.dispatch(editorView.state.tr.replaceSelectionWith(manuscriptSchema.nodes.hard_break.create()))
            }
            return true
          }
          if (selectWording) {
            editorView.dispatch(editorView.state.tr.setSelection(TextSelection.create(
              editorView.state.doc, wording.start, wording.start + wording.node.content.size,
            )))
            return true
          }
        }
        if (removing && removeParagraphBreak(editorView, event.key === 'Delete')) return true
        if (enter && !event.shiftKey && tracking && proposeParagraph(editorView)) return true
        const key = event.key.toLowerCase()
        if ((event.metaKey || event.ctrlKey) && !event.altKey && (key === 'z' || key === 'y')) {
          // Handle shortcuts while a card is active using the same command as
          // toolbar clicks. Embedded text fields keep their own native history.
          if (event.target instanceof Element && event.target.closest('input,textarea,.cm-editor')) return false
          if (!readOnlyRef.current) performHistory(key === 'y' || event.shiftKey)
          // An empty Redo must still consume Shift-Mod-z. A later keymap can
          // otherwise match Mod-z and undo the most recent ordinary edit.
          return true
        }
        // Keep the visual caret and the model in step when an immediate letter follows
        // a horizontal arrow. A selectionchange event may only arrive after that letter.
        if (suggestionModeRef.current && editorView.state.selection instanceof TextSelection
          && !event.isComposing && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
          && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          const native = editorView.dom.ownerDocument.getSelection()
          // A second arrow may arrive before the first native selectionchange.
          if (native?.isCollapsed) syncCollapsedCaret(editorView, native)
          const join = joinForSelection(editorView.state, reviewDecorationRef.current)
          if (join && native?.isCollapsed) {
            const forward = event.key === 'ArrowRight'
            const side = forward ? join.rightCaret : join.leftCaret
            const size = adjacentTextUnit(editorView.state.doc.resolve(side), forward)
            if (size) {
              const next = side + (forward ? size : -size)
              editorView.dispatch(editorView.state.tr.setSelection(TextSelection.create(editorView.state.doc, next)))
              return true
            }
          }
          if (native && !native.isCollapsed && native.modify && editorView.dom.contains(native.anchorNode)
            && editorView.dom.contains(native.focusNode)) {
            native.modify('move', event.key === 'ArrowLeft' ? 'left' : 'right', 'character')
            return syncCollapsedCaret(editorView, native)
          }
        }
        if (event.key === 'Enter' && !event.isComposing && selection instanceof NodeSelection
          && selection.node.type === manuscriptSchema.nodes.published_value && onComputedValueSelectRef.current) {
          const anchor = editorView.nodeDOM(selection.from)
          if (anchor instanceof HTMLElement) {
            onComputedValueSelectRef.current(selection.node.attrs.name, anchor, event.metaKey || event.ctrlKey ? 'source' : 'inspect')
            return true
          }
        }
        if (!shouldRequestStructuredCommands(editorView.state, event, readOnlyRef.current)) return false
        if (!onCommandRequestRef.current) return false
        onCommandRequestRef.current()
        return true
      },
      markViews: {
        link: (mark, editorView) => linkMarkView(mark, editorView, () => !readOnlyRef.current),
      },
      nodeViews: {
        heading: (node, editorView, getPos) => headingNodeView(node, editorView, getPos, () => !readOnlyRef.current),
        code_cell: (node, editorView, getPos) => isPanelManagedNode(node)
          ? panelManagedCodeNodeView(node)
          : codeCellNodeView(
            node,
            editorView,
            getPos,
            () => !readOnlyRef.current && !codeCellBrowserViewOnlyRef.current,
            (cellId) => codeCellStatusesRef.current?.[cellId],
            () => codeCellActionsEnabledRef.current,
            () => codeCellBrowserViewOnlyRef.current,
            () => codeCellViewOnlyLabelRef.current,
            () => codeCellViewOnlySummaryRef.current,
            () => codeCellUnavailableActionLabelRef.current,
            (cellId) => codeCellRunAboveEnabledRef.current?.[cellId],
            (cellId) => onRunCodeCellRef.current?.(cellId),
            (cellId) => onRunCodeCellAboveRef.current?.(cellId),
            (language) => onInterruptCodeCellRef.current?.(language),
            (cellId, language, code) => onFormatCodeCellRef.current?.(cellId, language, code) ?? Promise.resolve(undefined),
            (cellId) => Boolean(renderOutputSourceRef.current) && cellsShownInOutputs(editorView.state.doc).has(cellId),
          ),
        raw_block: (node, editorView, getPos) => rawNodeView(node, editorView, getPos, () => !readOnlyRef.current, (nodeId) => onInspectRawRef.current?.(nodeId)),
        citation: (node, editorView, getPos) => citationNodeView(node, editorView, getPos, items => citationLabelsRef.current?.[serializeCitationCluster(items)], (id, items, anchor) => onCitationSelectRef.current?.(id, items, anchor)),
        published_value: (node) => computedValueNodeView(node, () => codeCellStatusesRef.current, () => onComputedValueSelectRef.current, setComputedMenu),
        cross_reference: (node, editorView, getPos) => crossReferenceNodeView(node, editorView, getPos, () => !readOnlyRef.current),
        equation_inline: (node, editorView, getPos) => equationNodeView(node, editorView, getPos, false, () => !readOnlyRef.current,
          (position, current, edit) => saveReviewedEquation(editorView, position, current, edit)),
        equation_block: (node, editorView, getPos, decorations) => equationNodeView(node, editorView, getPos, true, () => !readOnlyRef.current,
          (position, current, edit) => saveReviewedEquation(editorView, position, current, edit), decorations),
        footnote_reference: (node, editorView) => footnoteReferenceNodeView(node, editorView),
        footnote_definition: (node, editorView, getPos) => footnoteDefinitionNodeView(node, editorView, getPos, () => !readOnlyRef.current),
        table: (node, editorView, getPos) => tableNodeView(node, editorView, getPos, () => !readOnlyRef.current, navigation, copyReference),
        output_block: (node, editorView, getPos) => isPanelManagedNode(node)
          ? panelManagedOutputNodeView(node)
          : outputNodeView(
            node,
            editorView,
            getPos,
            (path) => {
              const asset = resolveAssetUrlRef.current?.(path) ?? path
              return typeof asset === 'string' ? asset : asset.url ?? 'data:,'
            },
            () => !readOnlyRef.current,
            navigation,
            mountOutputSource,
            () => codeCellBrowserViewOnlyRef.current,
            () => desktopHrefRef.current,
            (cellId) => codeCellStatusesRef.current?.[cellId],
            copyReference,
          ),
        caption: (node, editorView, getPos) => captionNodeView(node, editorView, getPos),
        image: (node, editorView, getPos) => imageNodeView(
          node,
          editorView,
          getPos,
          (path) => resolveAssetUrlRef.current?.(path) ?? path,
          () => !readOnlyRef.current,
          navigation,
          copyReference,
        ),
      },
    })
    const openReviewContextMenu = (event: MouseEvent) => {
      if (mobileReviewRef.current) {
        // Let iOS and Android handle selection, magnification and copying.
        selectionGesture = true
        return
      }
      const handle = event.target instanceof Element && event.target.closest<HTMLElement>('.structured-block-drag-handle')
      if (handle && handle.dataset.blockId && onReviewContextMenuRef.current) {
        event.preventDefault()
        event.stopPropagation()
        onReviewContextMenuRef.current(null, { x: event.clientX, y: event.clientY, hasSelection: true, blockId: handle.dataset.blockId })
        return
      }
      if (onComputedValueSelectRef.current && event.target instanceof Element && event.target.closest('[data-dm-node="published-value"]')) return
      const button = event.target instanceof Element && event.target.closest('.structured-citation')
      if (button && citationContextRef.current && !readOnlyRef.current) {
        const node = view.state.doc.nodeAt(view.posAtDOM(button, 0))
        const items = node && normalizeCitationItems(node.attrs.items, node.attrs.keys)
        if (node?.type === manuscriptSchema.nodes.citation && items?.length === 1) {
          event.preventDefault()
          event.stopPropagation()
          citationContextRef.current(String(node.attrs.id), items[0], { x: event.clientX, y: event.clientY })
          return
        }
      }
      if (!onReviewContextMenuRef.current || !(event.target instanceof Element)
        || !view.dom.contains(event.target) || event.target.closest('input, textarea, button, a, .cm-editor')) return
      const hit = view.posAtCoords({ left: event.clientX, top: event.clientY })
      const { from, to } = view.state.selection
      if (hit && (from === to || hit.pos < from || hit.pos > to) && view.state.doc.resolve(hit.pos).parent.inlineContent) {
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, hit.pos)))
      }
      const target = wordingSelection(view) ?? semanticReviewTarget(view, event, sourceRef.current, metadataRef.current)
      if (!target && !event.target.closest('p,h1,h2,h3,h4,h5,h6')) return
      event.preventDefault()
      event.stopPropagation()
      onReviewSelectionRef.current?.(target)
      onReviewContextMenuRef.current(target, { x: event.clientX, y: event.clientY, hasSelection: !view.state.selection.empty })
    }
    host.addEventListener('contextmenu', openReviewContextMenu, true)
    const readNativeSelection = () => {
      navigation.rememberCaret(view)
      if (mobileReviewRef.current) {
        const native = host.ownerDocument.getSelection()
        if (!readOnlyRef.current) {
          const node = native?.focusNode
          const element = node instanceof Element ? node : node?.parentElement
          const anchor = native?.isCollapsed && element && view.dom.contains(element)
            ? element.closest<HTMLElement>('.dm-review-thread[data-review-anchor]')?.dataset.reviewAnchor
            : undefined
          onReviewCaretAnchorChangeRef.current?.(anchor)
        }
        if (!selectsManuscriptText(view.dom, native)) {
          emitSelection(null)
          return
        }
        selectionGesture = true
        // ProseMirror can retain the previous range when native handles are
        // dismissed. Reselecting the same words won't trigger a new transaction.
        if (readOnlyRef.current && !reviewSelectionSignatureRef.current && !view.state.selection.empty) {
          emitReviewSelection(view)
        }
      }
      const selection = wordingSelection(view)
      if (selection) emitSelection(selection)
    }
    host.ownerDocument.addEventListener('selectionchange', readNativeSelection)
    view.setProps({
      dispatchTransaction(transaction) {
        if (view.isDestroyed) return
        const stepTypes = transaction.steps.map((step) => step.toJSON().stepType)
        const collaborationMeta = transaction.getMeta(ySyncPluginKey)
        const collaborativeOrigin = Boolean(collaborationMeta?.isChangeOrigin)
        const collaborativeUndoRedo = Boolean(collaborationMeta?.isUndoRedoOperation)
        const requestedSuggestionIntent = transaction.getMeta('dm-suggestion-intent') as ReviewSuggestionIntent | undefined
        const reviewStep = transaction.steps.find((step) => step instanceof ReviewSourceStep)
        const suggestionIntent: ReviewSuggestionIntent | undefined = transaction.docChanged
          && !reviewStep && !isHistoryTransaction(transaction)
          && suggestionModeRef.current
          && !collaborativeOrigin
          && !transaction.getMeta('dm-presentation-only')
          && !transaction.getMeta('dm-save-code-source')
          ? requestedSuggestionIntent ?? (stepTypes.every((stepType) => stepType === 'replace')
            ? 'text'
            : stepTypes.every((stepType) => stepType === 'addMark' || stepType === 'removeMark')
              ? 'format'
              : 'structural')
          : undefined
        if (!suggestionIntent && !reviewStep && !collaborationRef.current && !isHistoryTransaction(transaction)
          && !transaction.getMeta('dm-presentation-only') && transaction.docChanged && reviewDecorationRef.current && metadataRef.current) {
          const removed = mapDeletedCommentRanges(transaction, reviewDecorationRef.current)
          const restored = transaction.getMeta('dm-restored-threads') as Map<string, string> | undefined
          if (removed.length || restored?.size) {
            let updated = parseReviewMarkup(serializeEditorDocument(transaction.doc, metadataRef.current))
            for (const id of removed) {
              const record = reviewDecorationRef.current.byId.get(id)
              if (record && transaction.getMeta('uiEvent') === 'cut') lastCut.current?.statuses.set(id, record.status)
              updated = updateReviewRecordStatus(updated, id, 'deleted')
            }
            for (const [id, status] of restored ?? []) updated = updateReviewRecordStatus(updated, id, status)
            const caret = projectedReviewCaret(view.state.apply(transaction), reviewDecorationRef.current)
            publishReviewEdit(view, sourceRef.current, updated.source, caret)
            return
          }
        }
        if (collaborationRef.current && suggestionIntent && metadataRef.current && !reviewWordingAt(view.state)) {
          // Applying even briefly would send proposed prose through ySync as an accepted edit.
          // The editor updates the wording widget and the shared document synchronously.
          // Let React refresh the outline and margin after the browser paints the typed text.
          startTransition(() => captureSharedSuggestion(view, transaction, suggestionIntent))
          return
        }
        if (pendingSuggestionRef.current && suggestionIntent && suggestionIntent !== 'text') {
          finishPendingSuggestion(view)
          onSuggestionCaptureRef.current?.('The text suggestion was captured first. Repeat the separate formatting action.')
          return
        }
        const preparedReview = transaction.getMeta('dm-prepared-review') as {
          parsed: StructuredManuscript; index: ReviewDecorationIndex; base: EditorState; toBase?: Mapping
        } | undefined
        if (transaction.docChanged || preparedReview?.toBase) {
          for (const pending of pendingFigureImportsRef.current) {
            if (pending.view !== view) continue
            const position = preparedReview?.toBase?.map(pending.position, 1) ?? pending.position
            pending.position = transaction.mapping.map(position, 1)
          }
        }
        const previous = view.state
        if (reviewStep instanceof ReviewSourceStep && reviewStep.wording && isHistoryTransaction(transaction)) {
          setReviewSelection(transaction, reviewStep.wording)
        }
        let next = (preparedReview?.base ?? previous).apply(transaction)
        if (preparedReview) next = next.apply(closeHistory(next.tr))
        if (!collaborativeOrigin && !reviewStep && !isHistoryTransaction(transaction) && transaction.docChanged
          && !transaction.getMeta('dm-presentation-only') && editWording(view, transaction, next)) return
        if (pendingSuggestionRef.current && transaction.selectionSet && !transaction.docChanged
          && !previous.selection.eq(next.selection) && !view.composing) {
          const pending = pendingSuggestionRef.current
          const accepted = pending.acceptedState.doc.content
          const start = accepted.findDiffStart(next.doc.content)
          const end = accepted.findDiffEnd(next.doc.content)?.b
          // Arrows within freshly typed words can stay in the ordinary
          // editing selection until the suggestion is written.
          if (next.selection.empty && start !== null && end !== undefined && start <= next.selection.head && next.selection.head <= end) {
            pending.draft = next
            view.updateState(next)
            return
          }
          view.updateState(next)
          finishPendingSuggestion(view)
          return
        }
        if (suggestionIntent === 'text' && metadataRef.current) {
          // Render the grouped edit in this transaction. Serialize it and refresh manuscript-wide
          // presentation once, when it becomes a portable suggestion.
          queueSuggestion(view, previous, next, transaction)
          view.updateState(next)
          emitReviewSelection(view)
          return
        }
        if (reviewStep instanceof ReviewSourceStep) {
          const parsed = preparedReview?.parsed ?? parseStructuredManuscript(reviewStep.after)
          metadataRef.current = metadataForEditor(parsed)
          sourceRef.current = loadedSourceRef.current = reviewStep.after
          reviewDecorationRef.current = preparedReview?.index ?? reviewDecorationIndex(reviewStep.after, parsed.document)
          onDiagnosticsRef.current?.(parsed.diagnostics)
        }
        view.updateState(next)
        if (!transaction.docChanged && !view.composing && pendingSharedWording.current
          && selectedWording(next)?.id !== pendingSharedWording.current.id) {
          flushSharedWording(view)
        }
        if (transaction.getMeta(manuscriptSearchKey) && !transaction.docChanged) return
        // A prose-only replacement cannot change numbering, reference targets, or figure bodies.
        if (next.doc !== previous.doc && (next.doc !== transaction.doc || !isPlainProseEdit(transaction))) {
          refreshSemanticPresentation(view)
          refreshFootnotePresentation(view)
        }
        emitReviewSelection(view)
        if (next.doc !== previous.doc) onOutlineRef.current?.(outlineFor(next.doc))
        if (reviewStep instanceof ReviewSourceStep) {
          if (!preparedReview) publishSourceChange(reviewStep.after)
          return
        }
        if (transaction.docChanged && !transaction.getMeta('dm-presentation-only') && metadataRef.current) {
          const serialized = serializeEditorDocument(next.doc, metadataRef.current)
          if (collaborativeOrigin && !collaborativeUndoRedo) {
            loadedSourceRef.current = serialized
            sourceRef.current = serialized
            return
          }
          if (suggestionIntent) {
            view.updateState(previous)
            captureSuggestion(view, sourceRef.current, serialized, suggestionIntent)
            return
          }
          loadedSourceRef.current = serialized
          sourceRef.current = serialized
          publishSourceChange(serialized)
        }
      },
    })
    viewRef.current = view
    const unmountLineNumbers = mountManuscriptLineNumbers(host, view.dom)
    const manager = collaborationRef.current ? sharedUndoManager(view)! : undefined
    sharedHistory.current = { undo: [], redo: [] }
    const discardReviewRedo = () => {
      if (manager && !manager.undoing && !manager.redoing) sharedHistory.current.redo = []
    }
    manager?.on('stack-item-added', discardReviewRedo)
    refreshSemanticPresentation(view)
    refreshFootnotePresentation(view)
    emitReviewSelection(view)
    return () => {
      for (const pending of pendingFigureImportsRef.current) {
        if (pending.view === view) { pending.cancelled = true; pendingFigureImportsRef.current.delete(pending) }
      }
      manager?.off('stack-item-added', discardReviewRedo)
      flushSharedWording(view)
      host.removeAttribute('aria-busy')
      if (pendingSuggestionRef.current) window.clearTimeout(pendingSuggestionRef.current.timeout)
      pendingSuggestionRef.current = undefined
      document.querySelectorAll('.structured-heading-dialog-backdrop, .structured-link-dialog-backdrop').forEach((dialog) => dialog.remove())
      host.removeEventListener('contextmenu', openReviewContextMenu, true)
      host.ownerDocument.removeEventListener('selectionchange', readNativeSelection)
      navigation.dispose()
      objectReferenceNavigationRef.current = undefined
      viewRef.current = null
      unmountLineNumbers()
      view.destroy()
      dropIndicator.remove()
      dropTargetHighlight.remove()
    }
  }, [ariaLabel, collaboration])

  useEffect(() => {
    if (suggestionMode) return
    const view = viewRef.current
    if (view && pendingSuggestionRef.current) finishPendingSuggestion(view)
  }, [suggestionMode])

  useLayoutEffect(() => {
    sourceRef.current = source
    if (source === loadedSourceRef.current) return
    const view = viewRef.current
    if (!view) return
    if (collaborationRef.current) { replaceEditorSource(view, source); return }
    const parsed = parseStructuredManuscript(source)
    loadedSourceRef.current = source
    reviewDecorationRef.current = reviewDecorationIndex(source, parsed.document)
    metadataRef.current = metadataForEditor(parsed)
    onDiagnosticsRef.current?.(parsed.diagnostics)
    onOutlineRef.current?.(outlineFor(parsed.document))
    const acceptedDocument = withReviewWording(parsed.document, reviewDecorationRef.current)
    if (!view.state.doc.eq(acceptedDocument)) {
      for (const pending of pendingFigureImportsRef.current) pending.cancelled = true
      view.updateState(editorState(acceptedDocument, undefined, searchOptions()))
      refreshSemanticPresentation(view)
      refreshFootnotePresentation(view)
      emitReviewSelection(view)
    } else {
      view.dispatch(view.state.tr.setMeta('dm-decoration-refresh', true))
    }
  }, [source])

  useLayoutEffect(() => {
    markupViewRef.current = markupView
    reviewAuthorIdRef.current = reviewAuthorId
    activeReviewIdRef.current = activeReviewId
    activeReviewAnchorIdRef.current = activeReviewAnchorId
    const view = viewRef.current
    if (view) {
      view.dispatch(view.state.tr.setMeta('dm-decoration-refresh', true))
    }
  }, [activeReviewAnchorId, activeReviewId, markupView, reviewAuthorId, suggestionMode, suggestionAuthor.id, readOnly])

  useEffect(() => {
    viewRef.current?.dispatch(viewRef.current.state.tr.setMeta('dm-decoration-refresh', true))
  }, [publicationByline])

  useEffect(() => {
    const view = viewRef.current
    if (view) refreshSemanticPresentation(view)
  }, [assetResolutionRevision])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !citationLabels) return
    let transaction = view.state.tr
    view.state.doc.descendants((node, position) => {
      if (node.type !== manuscriptSchema.nodes.citation) return true
      const items = Array.isArray(node.attrs.items) ? node.attrs.items as CitationItem[] : []
      const rendered = citationLabels[serializeCitationCluster(items)]
      if (rendered && rendered !== node.attrs.rendered) {
        transaction = transaction.setNodeMarkup(position, undefined, { ...node.attrs, rendered })
      }
      return true
    })
    if (transaction.docChanged) view.dispatch(transaction.setMeta('addToHistory', false).setMeta('dm-presentation-only', true))
  }, [citationLabels])

  useEffect(() => {
    viewRef.current?.setProps({ editable: () => !readOnly })
    viewRef.current?.dispatch(viewRef.current.state.tr.setMeta('dm-decoration-refresh', true))
    if (viewRef.current) refreshSemanticPresentation(viewRef.current)
    objectReferenceNavigationRef.current?.checkAccess()
    hostRef.current?.querySelectorAll<HTMLElement>('.structured-code-cell').forEach((cell) => {
      cell.dispatchEvent(new Event('dm-code-read-only-change'))
    })
    hostRef.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.structured-footnote-label-input, .structured-footnote-textarea').forEach((editor) => { editor.readOnly = readOnly })
    hostRef.current?.querySelectorAll<HTMLButtonElement>('.structured-footnote-edit').forEach((button) => { button.disabled = readOnly })
    hostRef.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.structured-equation-input, .structured-equation-label-input').forEach((editor) => { editor.readOnly = readOnly })
    hostRef.current?.querySelectorAll<HTMLButtonElement>('.structured-equation-edit').forEach((button) => { button.disabled = readOnly })
    hostRef.current?.querySelectorAll<HTMLInputElement>('.structured-cross-reference-input').forEach((editor) => { editor.readOnly = readOnly })
    hostRef.current?.querySelectorAll<HTMLButtonElement>('.structured-cross-reference-edit').forEach((button) => { button.disabled = readOnly })
    hostRef.current?.querySelectorAll<HTMLInputElement>('.structured-figure-input').forEach((editor) => { editor.readOnly = readOnly })
    hostRef.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.structured-table-input').forEach((editor) => { editor.readOnly = readOnly })
    hostRef.current?.querySelectorAll<HTMLButtonElement>('.structured-table-edit').forEach((button) => { button.disabled = readOnly })
    document.querySelectorAll<HTMLInputElement>('.structured-heading-input').forEach((editor) => { editor.readOnly = readOnly })
    hostRef.current?.querySelectorAll<HTMLButtonElement>('.structured-heading-edit').forEach((button) => { button.disabled = readOnly })
    document.querySelectorAll<HTMLButtonElement>('.structured-heading-save').forEach((button) => { button.disabled = readOnly })
    document.querySelectorAll<HTMLInputElement>('.structured-link-input').forEach((editor) => { editor.readOnly = readOnly })
    hostRef.current?.querySelectorAll<HTMLButtonElement>('.structured-link-edit').forEach((button) => { button.disabled = readOnly })
    document.querySelectorAll<HTMLButtonElement>('.structured-link-save').forEach((button) => { button.disabled = readOnly })
    hostRef.current?.querySelectorAll<HTMLTextAreaElement>('.structured-raw-editor').forEach((editor) => { editor.readOnly = readOnly })
    hostRef.current?.querySelectorAll<HTMLButtonElement>('.structured-raw-save').forEach((button) => { button.disabled = readOnly })
  }, [readOnly])

  useEffect(() => {
    hostRef.current?.querySelectorAll<HTMLElement>('.structured-code-cell').forEach((cell) => {
      cell.dispatchEvent(new Event('dm-code-read-only-change'))
      cell.dispatchEvent(new Event('dm-code-presentation-change'))
    })
  }, [codeCellActionsEnabled, codeCellBrowserViewOnly, codeCellRunAboveEnabled, codeCellUnavailableActionLabel, codeCellViewOnlyLabel, codeCellViewOnlySummary])

  useEffect(() => {
    // Freshness is local execution state. Updating its presentation must never
    // write local status into a collaborator's document or replace an open anchor.
    hostRef.current?.querySelectorAll<HTMLElement>('[data-dm-node="published-value"]').forEach((value) => {
      value.dispatchEvent(new Event('dm-computed-value-presentation'))
    })
    hostRef.current?.querySelectorAll<HTMLElement>('.structured-code-cell, .structured-output-image, .structured-output-table').forEach((cell) => {
      cell.dispatchEvent(new Event('dm-code-presentation-change'))
    })
  }, [codeCellStatuses, codeCellBrowserViewOnly, Boolean(onComputedValueSelect)])

  useEffect(() => {
    if (!computedMenu) return
    computedMenuButton.current?.focus({ preventScroll: true })
    const dismiss = (event: Event) => {
      if (event.target !== computedMenuButton.current) setComputedMenu(null)
    }
    window.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [computedMenu])

  return <>
    <div ref={hostRef} className={`structured-manuscript-editor ${className}`.trim()} data-collaborative={session ? 'true' : 'false'} data-read-only={readOnly ? 'true' : 'false'} />
    {renderOutputSource && [...outputSources].map(([host, cellId]) => createPortal(renderOutputSource(cellId), host, host.id))}
    {computedMenu && createPortal(<div className="editor-review-context-menu" role="menu" aria-label="Computed value actions"
      style={{ left: Math.max(4, Math.min(computedMenu.x, window.innerWidth - 184)), top: Math.max(4, Math.min(computedMenu.y, window.innerHeight - 48)) }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        computedMenu.anchor.focus({ preventScroll: true })
        setComputedMenu(null)
      }}>
      <button ref={computedMenuButton} type="button" role="menuitem" onBlur={() => setComputedMenu(null)} onClick={() => {
        if (computedMenu.anchor.isConnected) onComputedValueSelect?.(computedMenu.name, computedMenu.anchor, 'source')
        setComputedMenu(null)
      }}>Go to source</button>
    </div>, document.body)}
  </>
})
