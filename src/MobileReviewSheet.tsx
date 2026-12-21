import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Icon } from './Icon'
import type { ReviewThread } from './reviewMarkup'
import type { ReviewQueueItem } from './reviewQueue'
import './mobileReviewSheet.css'

interface MobileReviewSheetProps {
  items: ReviewQueueItem[]
  threads: ReviewThread[]
  item?: ReviewQueueItem
  composing: 'comment' | 'suggestion' | null
  quote?: string
  canComment: boolean
  onSelect: (id: string | undefined) => void
  onClose: () => void
  children: ReactNode
}

function isThread(item: ReviewQueueItem) {
  return item.kind === 'thread' || item.kind === 'unplaced-thread'
}

/** Present the same review actions as the desktop rail, one discussion at a time. */
export function MobileReviewSheet({ items, threads, item, composing, quote, canComment, onSelect, onClose, children }: MobileReviewSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const title = composing ? (composing === 'comment' ? 'New comment' : 'New suggestion')
    : item ? (isThread(item) ? 'Discussion' : 'Suggestion') : 'Comments and suggestions'
  const passage = composing ? quote : item && isThread(item) ? item.excerpt : undefined
  const list = !item && !composing
  const comments = list ? new Map(threads.map(thread => [thread.id, thread.messages[0]])) : undefined

  useLayoutEffect(() => {
    const sheet = dialog.current!
    if (sheet.showModal) sheet.showModal()
    else sheet.setAttribute('open', '')
    return () => sheet.close?.()
  }, [])

  useLayoutEffect(() => {
    const sheet = dialog.current!
    const body = sheet.querySelector<HTMLElement>('.mobile-review-body')!
    body.scrollTop = 0
    if (composing) body.querySelector('textarea')?.focus({ preventScroll: true })
    else sheet.querySelector('h2')?.focus({ preventScroll: true })
  }, [composing, item?.id])

  return <dialog ref={dialog} className="mobile-review-sheet" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => {
      if (event.target === event.currentTarget && !composing && !dialog.current?.querySelector('textarea')) onClose()
    }}>
    <header>
      {item && !composing && <button aria-label="All comments and suggestions" onClick={() => onSelect(undefined)}>
        <Icon name="arrowRight" style={{ transform: 'rotate(180deg)' }} />
      </button>}
      <h2 tabIndex={-1} id={heading}>{title}</h2>
      <button aria-label="Close comments" onClick={onClose}><Icon name="close" /></button>
    </header>
    <div className="mobile-review-body">
      {passage && <blockquote>{passage}</blockquote>}
      {list && <div className="mobile-review-list">
        {!items.length && <strong>No comments or suggestions yet</strong>}
        {canComment && <p>To add a comment, select text in the manuscript, then tap Add comment.</p>}
        {items.map(entry => <button key={entry.id} onClick={() => onSelect(entry.id)}>
          <Icon name={isThread(entry) ? 'message' : 'branch'} size={17} />
          <span>
            <strong>{entry.authorName}</strong>
            <small>{isThread(entry) ? 'Comment' : 'Suggestion'}{entry.status !== 'open' && ' · ' + entry.status}</small>
            <span>{comments?.get(entry.id) || entry.excerpt}</span>
          </span>
          <Icon name="chevronDown" size={16} style={{ transform: 'rotate(-90deg)' }} />
        </button>)}
      </div>}
      {children}
    </div>
  </dialog>
}
