import './manuscriptLineNumbers.css'

const proseBlocks = 'p[data-dm-id], .structured-heading-content, figcaption'
const inlineControls = 'button, [hidden], [aria-hidden="true"], .sr-only, .katex-mathml'

function appendLineCenters(block: HTMLElement, range: Range, lines: number[]) {
  const document = block.ownerDocument
  const text = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => !node.textContent?.trim() || node.parentElement?.closest(inlineControls)
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  const centers: number[] = []
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    range.selectNodeContents(node)
    for (const rect of range.getClientRects()) {
      if (rect.width > 0 && rect.height > 1) centers.push((rect.top + rect.bottom) / 2)
    }
  }
  const style = getComputedStyle(block)
  const lineHeight = parseFloat(style.lineHeight) || 1.2 * parseFloat(style.fontSize)
  // Marks can have different baselines. A tracked join can also put the end
  // of one paragraph and the start of the next on the same visible row.
  const tolerance = lineHeight * 0.45
  for (const center of centers.sort((a, b) => a - b)) {
    const previous = lines.at(-1)
    if (previous === undefined || Math.abs(center - previous) > tolerance) lines.push(center)
  }
}

export function mountManuscriptLineNumbers(host: HTMLElement, editor: HTMLElement) {
  const document = host.ownerDocument
  const window = document.defaultView
  const range = document.createRange()
  if (!window || typeof range.getClientRects !== 'function') return () => {}

  const gutter = document.createElement('div')
  gutter.className = 'manuscript-line-gutter'
  gutter.setAttribute('aria-hidden', 'true')
  host.append(gutter)

  let frame: number | undefined
  function measure() {
    frame = undefined
    if (!editor.isConnected) return
    const origin = gutter.getBoundingClientRect().top
    const positions: number[] = []
    for (const block of editor.querySelectorAll<HTMLElement>(proseBlocks)) {
      if (!block.closest('table, .semantic-object-inspector')) appendLineCenters(block, range, positions)
    }
    while (gutter.childElementCount > positions.length) gutter.lastElementChild?.remove()
    positions.forEach((position, index) => {
      let marker = gutter.children[index] as HTMLElement | undefined
      if (!marker) {
        marker = document.createElement('span')
        marker.textContent = String(index + 1)
        gutter.append(marker)
      }
      const top = `${position - origin}px`
      if (marker.style.top !== top) marker.style.top = top
    })
  }

  const schedule = () => {
    if (frame === undefined) frame = window.requestAnimationFrame(measure)
  }

  const content = new MutationObserver(schedule)
  content.observe(editor, {
    subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ['class', 'hidden', 'open'],
  })
  const size = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
  size?.observe(editor)
  window.addEventListener('resize', schedule)
  document.fonts?.addEventListener('loadingdone', schedule)
  schedule()

  return () => {
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    content.disconnect()
    size?.disconnect()
    window.removeEventListener('resize', schedule)
    document.fonts?.removeEventListener('loadingdone', schedule)
    gutter.remove()
  }
}
