import { buildReviewConflictGraph } from './reviewConflicts'
import type { ReviewMarkupDocument } from './reviewMarkup'

export type ReviewQueueItemKind = 'change' | 'thread' | 'unplaced-change' | 'unplaced-thread'

export interface ReviewQueueItem {
  id: string
  kind: ReviewQueueItemKind
  anchorId: string
  authorId: string
  authorName: string
  status: string
  start?: number
  end?: number
  excerpt: string
  conflictId?: string
  waitingForParent?: boolean
}

export interface ReviewQueueFilters {
  authorIds?: string[]
  statuses?: string[]
  kinds?: Array<'change' | 'thread'>
  includeDeleted?: boolean
}

export function whitespaceReviewLabel(text: string) {
  if (text.length && !text.trim()) return /[\r\n]/.test(text) ? 'Paragraph break' : 'Space'
}

function plainExcerpt(source: string, start: number, end: number) {
  const selected = source.slice(start, end).replace(/\[\]\{[^}\r\n]*\.dm-anchor\b[^}\r\n]*\}/g, '')
  return whitespaceReviewLabel(selected) ?? (selected.replace(/[\r\n]+/g, ' ').trim() || 'Point review')
}

export function buildReviewQueue(document: ReviewMarkupDocument, filters: ReviewQueueFilters = {}) {
  const authorNames = new Map(document.authors.map((author) => [author.id, author.name]))
  const ranges = new Map(document.ranges.filter((range) => range.complete).map((range) => [range.anchorId, range]))
  const changeIds = new Set(document.changes.map((change) => change.id))
  const conflicts = buildReviewConflictGraph(document).components
  const conflictByChange = new Map(conflicts.flatMap((conflict) => conflict.changeIds.length > 1
    ? conflict.changeIds.map((changeId) => [changeId, conflict.id] as const)
    : []))
  const authorFilter = filters.authorIds ? new Set(filters.authorIds) : undefined
  const statusFilter = filters.statuses ? new Set(filters.statuses) : undefined
  const kindFilter = filters.kinds ? new Set(filters.kinds) : undefined
  const records = [
    ...document.changes.map((change) => ({ ...change, queueKind: 'change' as const })),
    ...document.threads.map((thread) => ({ ...thread, queueKind: 'thread' as const })),
  ]

  return records.flatMap<ReviewQueueItem>((record) => {
    if (!filters.includeDeleted && (record.status === 'deleted' || record.status === 'applied' || record.status === 'rebased')) return []
    if (authorFilter && !authorFilter.has(record.authorId)) return []
    if (statusFilter && !statusFilter.has(record.status)) return []
    if (kindFilter && !kindFilter.has(record.queueKind)) return []
    const range = ranges.get(record.anchorId)
    const unplaced = !range
    return [{
      id: record.id,
      kind: unplaced ? `unplaced-${record.queueKind}` : record.queueKind,
      anchorId: record.anchorId,
      authorId: record.authorId,
      authorName: authorNames.get(record.authorId) ?? record.authorId,
      status: record.status,
      ...(range ? { start: range.start, end: range.end } : {}),
      excerpt: record.queueKind === 'change' && record.changeKind === 'insert' && range
        ? record.proposal?.trim() || 'Insertion'
        : range ? plainExcerpt(document.source, range.start, range.end) : record.anchorContext?.quote ?? 'Review location unavailable',
      ...(record.queueKind === 'change' && conflictByChange.has(record.id) ? { conflictId: conflictByChange.get(record.id) } : {}),
      ...(record.queueKind === 'change' && record.nestedTarget && changeIds.has(record.nestedTarget.parentId) ? { waitingForParent: true } : {}),
    }]
  }).sort((left, right) =>
    (left.start ?? Number.MAX_SAFE_INTEGER) - (right.start ?? Number.MAX_SAFE_INTEGER)
    || (left.end ?? Number.MAX_SAFE_INTEGER) - (right.end ?? Number.MAX_SAFE_INTEGER)
    || left.id.localeCompare(right.id),
  )
}

export function navigateReviewQueue(
  queue: ReviewQueueItem[],
  currentId: string | undefined,
  direction: 'next' | 'previous',
) {
  if (queue.length === 0) return undefined
  const current = queue.findIndex((item) => item.id === currentId)
  if (current < 0) return direction === 'next' ? queue[0] : queue.at(-1)
  const offset = direction === 'next' ? 1 : -1
  return queue[(current + offset + queue.length) % queue.length]
}

export function isPendingReviewChange(item: ReviewQueueItem) {
  return item.kind === 'change' && item.status === 'open' && !item.waitingForParent
}

/** Keep the selected open change, or continue from its position in manuscript order. */
export function currentReviewChange(queue: ReviewQueueItem[], activeId?: string) {
  const start = queue.findIndex((item) => item.id === activeId)
  return queue.find((item, index) => index >= start && isPendingReviewChange(item))
    ?? queue.find(isPendingReviewChange)
}

/** The reviewed item may have disappeared and its overlapping alternatives may now need a rebase. */
export function nextChangeAfterDecision(before: ReviewQueueItem[], after: ReviewQueueItem[], decidedId: string) {
  const pending = new Map(after.filter(isPendingReviewChange).map((item) => [item.id, item]))
  const start = before.findIndex((item) => item.id === decidedId) + 1
  for (const item of before.slice(start)) {
    const next = pending.get(item.id)
    if (next) return next
  }
  return currentReviewChange(after)
}
