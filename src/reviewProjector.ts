import { acceptedProposalCommentRange } from './proposalCommentAnchor'
import { nestedRangesOverlap, nestedReviewRange, parseReviewMarkup, reviewProposalTargetSpan, updateReviewRecordAnchorContext, type ReviewChange, type ReviewMarkupDocument } from './reviewMarkup'
import { buildReviewConflictGraph } from './reviewConflicts'
import type { DocumentDiagnostic } from './types'

export interface ReviewProjectionConflictCandidate {
  changeId: string
  anchorId: string
  authorId: string
  authorName: string
  status: string
}

export interface ReviewProjectionConflict {
  id: string
  candidates: ReviewProjectionConflictCandidate[]
}

export type ReviewProjectionResult =
  | {
      ok: true
      source: string
      diagnostics: DocumentDiagnostic[]
      appliedChangeIds: string[]
      conflicts: []
    }
  | {
      ok: false
      source: null
      diagnostics: DocumentDiagnostic[]
      appliedChangeIds: []
      conflicts: ReviewProjectionConflict[]
    }

export interface ReviewProjectionOptions {
  view: 'original' | 'final'
  selectedChangeIds?: string[]
}

const projectableStatuses = new Set(['open', 'accepted'])

interface Patch {
  start: number
  end: number
  replacement: string
}

function conflictRecord(component: ReviewChange[], authorNames: Map<string, string>): ReviewProjectionConflict {
  const candidates = component.map((change) => ({
    changeId: change.id,
    anchorId: change.anchorId,
    authorId: change.authorId,
    authorName: authorNames.get(change.authorId) ?? change.authorId,
    status: change.status,
  }))
  return {
    id: `conflict:${candidates.map((candidate) => candidate.changeId).sort().join('+')}`,
    candidates,
  }
}

function patchForChange(change: ReviewChange, markersByAnchor: Map<string, ReturnType<typeof parseReviewMarkup>['anchors']>): Patch | DocumentDiagnostic {
  const markers = markersByAnchor.get(change.anchorId) ?? []
  const point = markers.find((marker) => marker.edge === 'point')
  const start = markers.find((marker) => marker.edge === 'start')
  const end = markers.find((marker) => marker.edge === 'end')
  const replacement = change.changeKind === 'delete' ? '' : change.proposal
  if (replacement === undefined) return {
    code: `final-change-${change.id}-proposal-missing`,
    level: 'error',
    message: `Final projection cannot apply ${change.id} because its ${change.changeKind} payload is missing.`,
  }
  if (!['insert', 'delete', 'replace', 'format', 'structural'].includes(change.changeKind)) return {
    code: `final-change-${change.id}-kind-unsupported`,
    level: 'error',
    message: `Final projection cannot apply unsupported change kind ${change.changeKind} in ${change.id}.`,
  }
  if (point) return { start: point.start, end: point.end, replacement }
  if (start && end) return { start: start.start, end: end.end, replacement }
  return {
    code: `final-change-${change.id}-anchor-incomplete`,
    level: 'error',
    message: `Final projection cannot apply ${change.id} because anchor ${change.anchorId} is incomplete.`,
  }
}

function applyPatches(source: string, patches: Patch[]) {
  let projected = source
  for (const patch of [...patches].sort((left, right) => right.start - left.start || right.end - left.end)) {
    projected = `${projected.slice(0, patch.start)}${patch.replacement}${projected.slice(patch.end)}`
  }
  return projected
}

function nestedPlacements(document: ReviewMarkupDocument, change: ReviewChange, replacement: string) {
  return document.changes.flatMap((child) => {
    if (child.status !== 'open' || child.nestedTarget?.parentId !== change.id) return []
    const range = nestedReviewRange(replacement, child.nestedTarget)
    return range ? [{ child, ...range }] : []
  })
}

function placeNestedMarkers(document: ReviewMarkupDocument, change: ReviewChange, replacement: string, moved: Set<string>) {
  const patches: Patch[] = []
  const place = (anchorId: string, start: number, end: number) => {
    moved.add(anchorId)
    const marker = (edge: 'start' | 'end' | 'point') => `[]{#${anchorId}-${edge} .dm-anchor data-anchor="${anchorId}" data-edge="${edge}" data-affinity="${edge === 'end' ? 'before' : 'after'}"}`
    if (start === end) patches.push({ start, end, replacement: marker('point') })
    else patches.push({ start, end: start, replacement: marker('start') }, { start: end, end, replacement: marker('end') })
  }
  for (const { child, start, end } of nestedPlacements(document, change, replacement)) place(child.anchorId, start, end)
  for (const thread of document.threads) {
    if (thread.proposalTarget?.changeId !== change.id) continue
    const range = acceptedProposalCommentRange(replacement, thread.proposalTarget)
    // An edited-away or ambiguous quote stays a point comment at the end of the accepted wording.
    place(thread.anchorId, range?.start ?? replacement.length, range?.end ?? replacement.length)
  }
  return applyPatches(replacement, patches)
}

/** Fold decided suggestions into editable Markdown, retaining all unrelated portable records. */
export function materializeResolvedSuggestions(document: ReviewMarkupDocument): string {
  const decided = document.changes.filter((change) => change.status === 'accepted' || change.status === 'rejected' || change.status === 'applied')
  if (!decided.length || document.schema !== '1' || document.diagnostics.some((diagnostic) => diagnostic.level === 'error')) return document.source
  const ids = new Set(decided.map((change) => change.id))
  const retiredAnchors = new Set(decided.map((change) => change.anchorId))
  for (const record of [...document.changes.filter((change) => !ids.has(change.id)), ...document.threads]) retiredAnchors.delete(record.anchorId)
  for (const record of document.unknownRecords) retiredAnchors.delete(record.attributes['data-anchor'])
  const byAnchor = new Map<string, typeof document.anchors>()
  for (const anchor of document.anchors) byAnchor.set(anchor.anchorId, [...(byAnchor.get(anchor.anchorId) ?? []), anchor])

  const replacements: Patch[] = []
  const movedAnchors = new Set<string>()
  const promoted = new Set<string>()
  for (const change of decided.filter((change) => change.status === 'accepted')) {
    const markers = byAnchor.get(change.anchorId) ?? []
    const patch = patchForChange(change, byAnchor)
    // Preserve malformed or conflicting legacy records for recovery rather than guessing a base.
    if ('code' in patch || (markers.length !== 1 && markers.length !== 2) || patch.end < patch.start ||
      replacements.some((other) => patch.start < other.end && other.start < patch.end)) return document.source
    const wording = placeNestedMarkers(document, change, patch.replacement, promoted)
    const retained = document.anchors.filter((anchor) => !retiredAnchors.has(anchor.anchorId) && !promoted.has(anchor.anchorId)
      && anchor.start >= patch.start && anchor.end <= patch.end)
    for (const anchor of retained) movedAnchors.add(anchor.anchorId)
    // Comments and overlapping alternatives may share this range, or have an endpoint inside it.
    // Keep their markers attached to the new wording, even when the accepted edit deletes it.
    const before = retained.filter((anchor) => anchor.edge === 'start' || (anchor.edge === 'point' && anchor.affinity === 'before'))
    const after = retained.filter((anchor) => !before.includes(anchor))
    replacements.push({ ...patch, replacement: before.map((anchor) => anchor.raw).join('') + wording + after.map((anchor) => anchor.raw).join('') })
  }

  const edits: Patch[] = [...replacements]
  for (const anchor of document.anchors) {
    if ((retiredAnchors.has(anchor.anchorId) || promoted.has(anchor.anchorId)) && !replacements.some((patch) => anchor.start >= patch.start && anchor.end <= patch.end)) {
      edits.push({ start: anchor.start, end: anchor.end, replacement: '' })
    }
  }
  for (const thread of document.threads) {
    if (thread.proposalTarget && ids.has(thread.proposalTarget.changeId)) {
      const span = reviewProposalTargetSpan(thread)
      if (span) edits.push({ ...span, replacement: '' })
    }
  }
  const retiredRecords = [...decided, ...document.decisions.filter((decision) => ids.has(decision.changeId))]
  const { sectionStart, sectionEnd } = document
  const remove = (span: { start: number; end: number }): Patch => ({ start: span.start, end: span.end, replacement: '' })
  if (sectionStart !== undefined && sectionEnd !== undefined && document.changes.length === decided.length &&
    !document.threads.length && !document.unknownRecords.length && document.decisions.every((decision) => ids.has(decision.changeId))) {
    const emptySection = applyPatches(document.source.slice(sectionStart, sectionEnd), [...document.authors, ...retiredRecords]
      .map((record) => ({ start: record.start - sectionStart, end: record.end - sectionStart, replacement: '' })))
    if (/^(:{5,})[ \t]+\{\.draftmatter-reviews \.hidden data-schema="1"\}\s+\1\s*$/.test(emptySection)) {
      const spacer = sectionEnd === document.source.length ? document.source.slice(0, sectionStart).match(/(\r\n|\n|\r)\1$/)?.[1] : undefined
      edits.push(remove({ start: sectionStart - (spacer?.length ?? 0), end: sectionEnd }))
    } else edits.push(...retiredRecords.map(remove))
  } else edits.push(...retiredRecords.map(remove))

  const source = applyPatches(document.source, edits)
  if (!replacements.length || (!document.threads.length && !promoted.size)) return source
  for (const range of document.ranges) {
    if (replacements.some((patch) => range.start <= patch.start && patch.end <= range.end)) movedAnchors.add(range.anchorId)
  }
  let updated = parseReviewMarkup(source)
  const stripMarkers = (value: string) => value.replace(/\[\]\{[^}\r\n]*\.dm-anchor\b[^}\r\n]*\}/g, '')
  const records = [...document.threads.filter((thread) => thread.anchorContext && (movedAnchors.has(thread.anchorId) || promoted.has(thread.anchorId))),
    ...document.changes.filter((change) => promoted.has(change.anchorId))]
  for (const record of records) {
    const range = updated.ranges.find((range) => range.anchorId === record.anchorId && range.complete)
    if (range) updated = updateReviewRecordAnchorContext(updated, record.id, {
      quote: stripMarkers(updated.source.slice(range.start, range.end)),
      prefix: stripMarkers(updated.source.slice(0, range.start)).slice(-64),
      suffix: stripMarkers(updated.source.slice(range.end, updated.sectionStart)).slice(0, 64),
    })
  }
  return updated.source
}

function nestedPreview(document: ReviewMarkupDocument, change: ReviewChange, wording: string, applied: string[], depth = 0): string {
  if (depth >= 20) throw new Error('Too many nested suggestions. Review the open edits before exporting.')
  const children = document.changes.filter((child) => child.status === 'open' && child.nestedTarget?.parentId === change.id)
  const placements = nestedPlacements(document, change, wording)
  if (placements.length !== children.length) throw new Error('A nested suggestion no longer matches the proposed wording.')
  const patches: Patch[] = []
  for (const { child, start, end } of placements) {
    if (patches.some((patch) => nestedRangesOverlap(patch, { start, end }))) {
      throw new Error('Review the overlapping edits inside this suggestion before exporting.')
    }
    patches.push({ start, end, replacement: nestedPreview(document, child, child.proposal ?? '', applied, depth + 1) })
    applied.push(child.id)
  }
  return applyPatches(wording, patches)
}

export function projectPortableReviewSource(input: string | ReviewMarkupDocument, options: ReviewProjectionOptions): ReviewProjectionResult {
  const review = typeof input === 'string' ? parseReviewMarkup(input) : input
  const source = review.source
  const baseDiagnostics = review.diagnostics.filter((diagnostic) => diagnostic.level !== 'info')
  const sectionPatch = review.sectionStart !== undefined
    ? [{ start: review.sectionStart, end: review.sectionEnd ?? source.length, replacement: '' }]
    : []

  if (options.view === 'original') {
    const patches = [
      ...review.anchors.map((anchor) => ({ start: anchor.start, end: anchor.end, replacement: '' })),
      ...sectionPatch,
    ]
    return { ok: true, source: applyPatches(source, patches), diagnostics: baseDiagnostics, appliedChangeIds: [], conflicts: [] }
  }

  const errors = baseDiagnostics.filter((diagnostic) => diagnostic.level === 'error')
  if (errors.length > 0) return { ok: false, source: null, diagnostics: baseDiagnostics, appliedChangeIds: [], conflicts: [] }

  const markersByAnchor = new Map<string, typeof review.anchors>()
  for (const anchor of review.anchors) markersByAnchor.set(anchor.anchorId, [...(markersByAnchor.get(anchor.anchorId) ?? []), anchor])
  const authorNames = new Map(review.authors.map((author) => [author.id, author.name]))
  const selected = new Set(options.selectedChangeIds ?? [])
  const candidates = review.changes.filter((change) => projectableStatuses.has(change.status))
  const candidateById = new Map(candidates.map((change) => [change.id, change]))
  const components = buildReviewConflictGraph(review).components.map((component) =>
    component.changeIds.flatMap((id) => candidateById.get(id) ?? []),
  ).filter((component) => component.length > 0)
  const chosen: ReviewChange[] = []
  const conflicts: ReviewProjectionConflict[] = []

  for (const component of components) {
    const accepted = component.filter((change) => change.status === 'accepted')
    const explicitlySelected = component.filter((change) => selected.has(change.id) && change.status === 'open')
    if (accepted.length === 1) {
      chosen.push(accepted[0])
    } else if (accepted.length > 1) {
      conflicts.push(conflictRecord(component, authorNames))
    } else if (component.length === 1 && component[0].status === 'open') {
      chosen.push(component[0])
    } else if (explicitlySelected.length === 1) {
      chosen.push(explicitlySelected[0])
    } else {
      conflicts.push(conflictRecord(component, authorNames))
    }
  }

  if (conflicts.length > 0) {
    const conflictDiagnostics = conflicts.map<DocumentDiagnostic>((conflict) => ({
      code: `final-projection-${conflict.id}`,
      level: 'error',
      message: `Final projection requires one choice for ${conflict.id}: ${conflict.candidates.map((candidate) => `${candidate.changeId} (${candidate.authorName}, ${candidate.status})`).join('; ')}.`,
    }))
    return { ok: false, source: null, diagnostics: [...baseDiagnostics, ...conflictDiagnostics], appliedChangeIds: [], conflicts }
  }

  const changePatches: Patch[] = []
  const projectionDiagnostics: DocumentDiagnostic[] = [...baseDiagnostics]
  const appliedChangeIds: string[] = []
  for (const change of chosen) {
    const patch = patchForChange(change, markersByAnchor)
    if ('code' in patch) projectionDiagnostics.push(patch)
    else {
      try {
        appliedChangeIds.push(change.id)
        changePatches.push({ ...patch, replacement: nestedPreview(review, change, patch.replacement, appliedChangeIds) })
      } catch (error) {
        projectionDiagnostics.push({ code: 'final-projection-nested-suggestion', level: 'error', message: (error as Error).message })
      }
    }
  }
  if (projectionDiagnostics.some((diagnostic) => diagnostic.level === 'error')) {
    return { ok: false, source: null, diagnostics: projectionDiagnostics, appliedChangeIds: [], conflicts: [] }
  }

  const coveredAnchors = (anchor: typeof review.anchors[number]) => changePatches.some((patch) => anchor.start >= patch.start && anchor.end <= patch.end)
  const patches = [
    ...changePatches,
    ...review.anchors.filter((anchor) => !coveredAnchors(anchor)).map((anchor) => ({ start: anchor.start, end: anchor.end, replacement: '' })),
    ...sectionPatch,
  ]
  const projected = applyPatches(source, patches)
  const projectedReview = parseReviewMarkup(projected)
  if (projectedReview.anchors.length > 0 || projectedReview.sectionStart !== undefined) {
    return {
      ok: false,
      source: null,
      diagnostics: [...projectionDiagnostics, { code: 'final-projection-review-leak', level: 'error', message: 'DraftMatter review structures remained after clean projection.' }],
      appliedChangeIds: [],
      conflicts: [],
    }
  }
  return { ok: true, source: projected, diagnostics: projectionDiagnostics, appliedChangeIds, conflicts: [] }
}

/**
 * Materializes only decisions already accepted by reviewers. Open and
 * needs-rebase proposals stay out of this base so a new proposal can be
 * anchored against the manuscript that those accepted decisions created.
 */
export function projectPortableAcceptedBase(source: string): ReviewProjectionResult {
  const review = parseReviewMarkup(source)
  const baseDiagnostics = review.diagnostics.filter((diagnostic) => diagnostic.level !== 'info')
  if (baseDiagnostics.some((diagnostic) => diagnostic.level === 'error')) {
    return { ok: false, source: null, diagnostics: baseDiagnostics, appliedChangeIds: [], conflicts: [] }
  }

  const accepted = review.changes.filter((change) => change.status === 'accepted')
  const acceptedIds = new Set(accepted.map((change) => change.id))
  const authorNames = new Map(review.authors.map((author) => [author.id, author.name]))
  const conflicts = buildReviewConflictGraph(review).components.flatMap((component) => {
    const selected = component.changeIds.filter((id) => acceptedIds.has(id))
    return selected.length > 1
      ? [conflictRecord(selected.map((id) => accepted.find((change) => change.id === id)!), authorNames)]
      : []
  })
  if (conflicts.length) {
    return {
      ok: false,
      source: null,
      diagnostics: [...baseDiagnostics, {
        code: 'accepted-base-conflict',
        level: 'error',
        message: `Accepted decisions still conflict: ${conflicts.flatMap((conflict) => conflict.candidates.map((candidate) => candidate.changeId)).join(', ')}.`,
      }],
      appliedChangeIds: [],
      conflicts,
    }
  }

  const markersByAnchor = new Map<string, typeof review.anchors>()
  for (const anchor of review.anchors) markersByAnchor.set(anchor.anchorId, [...(markersByAnchor.get(anchor.anchorId) ?? []), anchor])
  const changePatches: Patch[] = []
  const diagnostics = [...baseDiagnostics]
  for (const change of accepted) {
    const patch = patchForChange(change, markersByAnchor)
    if ('code' in patch) diagnostics.push(patch)
    else changePatches.push(patch)
  }
  if (diagnostics.some((diagnostic) => diagnostic.level === 'error')) {
    return { ok: false, source: null, diagnostics, appliedChangeIds: [], conflicts: [] }
  }

  const coveredAnchors = (anchor: typeof review.anchors[number]) => changePatches.some((patch) => anchor.start >= patch.start && anchor.end <= patch.end)
  const sectionPatch = review.sectionStart === undefined
    ? []
    : [{ start: review.sectionStart, end: review.sectionEnd ?? source.length, replacement: '' }]
  const projected = applyPatches(source, [
    ...changePatches,
    ...review.anchors.filter((anchor) => !coveredAnchors(anchor)).map((anchor) => ({ start: anchor.start, end: anchor.end, replacement: '' })),
    ...sectionPatch,
  ])
  const clean = parseReviewMarkup(projected)
  if (clean.anchors.length || clean.sectionStart !== undefined) {
    return {
      ok: false,
      source: null,
      diagnostics: [...diagnostics, { code: 'accepted-base-review-leak', level: 'error', message: 'Review structures remained while materializing accepted decisions.' }],
      appliedChangeIds: [],
      conflicts: [],
    }
  }
  return { ok: true, source: projected, diagnostics, appliedChangeIds: accepted.map((change) => change.id), conflicts: [] }
}
