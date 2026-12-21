import { Component, type ReactNode, type RefObject } from 'react'
import { MobileReviewContext, type MobileReview } from './mobileReview'
import type { MarkupView } from './types'

interface ReviewMarginProps {
  editorRef: RefObject<HTMLElement | null>
  display: MarkupView
  visible: boolean
  manuscriptActive: boolean
  mobile?: MobileReview
  children: ReactNode
}

interface ReadingPosition {
  block: HTMLElement
  top: number
}

/** Capture the reader's passage before React changes the manuscript width. */
export class ReviewMargin extends Component<ReviewMarginProps, unknown, ReadingPosition | null> {
  getSnapshotBeforeUpdate(previous: ReviewMarginProps): ReadingPosition | null {
    // The file workspace restores the exact scroll offset when switching tabs.
    if (!previous.manuscriptActive || !this.props.manuscriptActive) return null
    // The phone sheet floats above the page. Only the edit toolbar and
    // manuscript display mode can change the location of the text underneath.
    const layoutChanged = previous.mobile || this.props.mobile
      ? previous.mobile?.reading !== this.props.mobile?.reading
      : previous.visible !== this.props.visible
    if (!layoutChanged && previous.display === this.props.display) return null
    const editor = this.props.editorRef.current
    if (!editor || !editor.scrollTop) return null
    const bounds = editor.getBoundingClientRect()
    const line = bounds.top + bounds.height / 3
    for (const block of editor.querySelectorAll<HTMLElement>('.ProseMirror > [data-dm-id]')) {
      const rect = block.getBoundingClientRect()
      if (rect.height && rect.bottom >= line) return { block, top: rect.top }
    }
    return null
  }

  componentDidUpdate(_previous: ReviewMarginProps, _state: unknown, position: ReadingPosition | null) {
    const editor = this.props.editorRef.current
    if (!editor || !position) return
    const block = editor.contains(position.block) ? position.block : editor.querySelector<HTMLElement>(
      `.ProseMirror > [data-dm-id="${CSS.escape(position.block.dataset.dmId!)}"]`,
    )
    if (block) editor.scrollTop += block.getBoundingClientRect().top - position.top
  }

  render() {
    const { mobile, children } = this.props
    const visible = this.props.manuscriptActive && this.props.visible
    return <MobileReviewContext.Provider value={mobile && { ...mobile, visible }}>
      <aside className={mobile ? 'mobile-review-container review-margin' : 'review-panel review-margin'} aria-label="Manuscript comments" hidden={!visible}>
        {children}
      </aside>
    </MobileReviewContext.Provider>
  }
}
