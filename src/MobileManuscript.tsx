import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { InstallAppButton } from './InstallAppButton'
import './mobileManuscript.css'

const phone = '(pointer: coarse) and (max-width: 700px), (pointer: coarse) and (max-width: 980px) and (max-height: 500px)'

export function usePhoneLayout() {
  const [matches, setMatches] = useState(() => Boolean(window.matchMedia?.(phone).matches))
  useEffect(() => {
    const media = window.matchMedia?.(phone)
    if (!media) return
    const update = () => setMatches(media.matches)
    media.addEventListener?.('change', update)
    return () => media.removeEventListener?.('change', update)
  }, [])
  return matches
}

export function PhoneTextSize() {
  const [size, setSize] = useState(0)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const shell = button.current?.closest<HTMLElement>('.app-shell')
    shell?.style.setProperty('--reading-size', String(18 + size * 2) + 'px')
    return () => { shell?.style.removeProperty('--reading-size') }
  }, [size])
  return <button type="button" ref={button} className="phone-size" aria-label="Change text size"
    onClick={() => setSize(size === 1 ? -1 : size + 1)}>Aa</button>
}

interface PhoneToolsProps {
  canComment: boolean
  hasSelection: boolean
  hasThread: boolean
  count: number
  outline: boolean
  demo: boolean
  onComment: () => void
  onThread: () => void
  onReview: () => void
  onOutline: () => void
  onFiles: () => void
  onSearch: () => void
  onHistory: () => void
  onSettings: () => void
  onShare: () => void
  onExport: () => void
  onCode: () => void
  onReviewOptions: () => void
  onCommands: () => void
  onFocus: () => void
  onTour: () => void
}

export function PhoneTools(props: PhoneToolsProps) {
  const [help, setHelp] = useState(false)
  const more = useRef<HTMLDialogElement>(null)
  const bar = useRef<HTMLElement>(null)
  const { hasSelection, canComment, hasThread } = props
  useEffect(() => {
    if (hasSelection || !canComment) setHelp(false)
  }, [hasSelection, canComment])

  // iOS keeps the layout viewport at its original height when the keyboard opens.
  useEffect(() => {
    const viewport = window.visualViewport
    const shell = bar.current?.closest<HTMLElement>('.app-shell')
    if (!viewport || !shell) return
    const update = () => {
      const gap = viewport.scale === 1 ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0
      shell.style.setProperty('--phone-keyboard', gap > 90 ? gap + 'px' : '0px')
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      shell.style.removeProperty('--phone-keyboard')
    }
  }, [])

  const actions = [
    ['folder', 'Files', props.onFiles],
    ['search', 'Find in document', props.onSearch],
    ['history', 'History', props.onHistory],
    ['focus', 'Enter focus mode', props.onFocus],
    ['review', 'Review options', props.onReviewOptions],
    ['users', 'Collaboration', props.demo ? null : props.onShare],
    ['download', 'Export', props.onExport],
    ['code', 'Code & computation', props.onCode],
    ['command', 'All commands', props.onCommands],
    ['settings', 'Settings', props.onSettings],
    ['spark', 'Guided tour', props.demo ? props.onTour : null],
  ] as const
  const showThread = hasThread && !hasSelection
  return <nav ref={bar} className="phone-tools" aria-label="Manuscript tools">
    {help && <div className="phone-comment-hint" role="status">
      <span>Touch and hold a word, drag the handles to select a passage, then tap <strong>Add comment</strong>.</span>
      <button type="button" aria-label="Dismiss comment tip" onClick={() => setHelp(false)}><Icon name="close"/></button>
    </div>}
    <button type="button" aria-pressed={props.outline} onClick={props.onOutline}><Icon name="document"/>Outline</button>
    {(canComment || showThread) && <button type="button" className={hasSelection || showThread ? 'phone-comment ready' : 'phone-comment'}
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        if (showThread) props.onThread()
        else if (hasSelection) props.onComment()
        else setHelp(!help)
      }}>
      <Icon name={showThread ? 'message' : 'plus'}/>{showThread ? 'Open comment' : 'Add comment'}
    </button>}
    <button type="button" aria-haspopup="dialog" aria-description={props.count ? `${props.count} open review items` : undefined} onClick={props.onReview}>
      <span><Icon name="message"/>{props.count > 0 && <b aria-hidden="true">{props.count}</b>}</span>Review
    </button>
    <button type="button" aria-haspopup="dialog" onClick={() => {setHelp(false); more.current?.showModal()}}><Icon name="more"/>More</button>
    <dialog ref={more} className="phone-more" aria-label="Paper tools" onClick={event => {
      if (event.target === event.currentTarget) more.current?.close()
    }}>
      <div><strong>Paper tools</strong><button type="button" aria-label="Close paper tools" onClick={() => more.current?.close()}><Icon name="close"/></button></div>
      {actions.map(([icon, label, action]) => action && <button type="button" key={label} onClick={() => {
        more.current?.close()
        action()
      }}><Icon name={icon}/>{label}</button>)}
      <InstallAppButton />
    </dialog>
  </nav>
}
