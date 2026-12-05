// Shared by standalone HTML, the trusted public reader and the PDF renderer.
// The PDF renderer also passes this function directly to Playwright.
export function numberPublicationLines(doc = document, root = doc) {
  const view = doc.defaultView
  if (!view) return
  const previousParents = new Set()
  for (const marker of root.querySelectorAll('span.print-line-start[data-print-line]')) {
    previousParents.add(marker.parentNode)
    marker.replaceWith(...marker.childNodes)
  }
  for (const parent of previousParents) parent.normalize()

  const starts = []
  const range = doc.createRange()
  const probe = doc.createRange()
  const wrappers = Array.from(root.querySelectorAll('main > .publication-source-line'))
  const abstract = wrappers.findIndex(wrapper => {
    const heading = wrapper.firstElementChild
    return heading?.matches('h1,h2,h3,h4,h5,h6') && /^(abstract|résumé)$/i.test(heading.textContent.trim())
  })
  for (const wrapper of wrappers.slice(Math.max(0, abstract))) {
    const block = wrapper.firstElementChild
    if (!block) continue
    const prose = block.matches('ul, ol') ? block.querySelectorAll('li')
      : block.matches('p, blockquote, h1, h2, h3, h4, h5, h6') ? [block] : []
    if (!prose.length) continue
    // A block can have one fragment per column. Each has its own margin.
    const fragments = Array.from(wrapper.getClientRects())
    for (const element of prose) {
      let lastCenter = -Infinity
      let lastColumn
      let partialWord = false
      const style = view.getComputedStyle(element)
      const tolerance = (parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2) / 2
      const needsMarker = (rect, wholeWord) => {
        if (!rect.width || !rect.height) return
        const column = fragments.find(item => rect.left >= item.left - 1 && rect.left < item.right)
        if (!column) return
        const center = rect.top + rect.height / 2
        if (column.left === lastColumn && Math.abs(center - lastCenter) <= tolerance) {
          // Prefer the next intact word to anchoring a number inside a
          // hyphenated word. Splitting its text would change the line breaks.
          if (!partialWord || !wholeWord) return
          starts.pop()
        }
        lastCenter = center
        lastColumn = column.left
        partialWord = false
        return true
      }
      // Do not pass a JS filter into a DOM API. The isolated PDF renderer
      // deliberately disables document scripts, including DOM callbacks.
      const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (!node.classList.contains('inline-equation')) continue
          if (needsMarker(node.getBoundingClientRect(), true)) starts.push({ node, columnLeft: lastColumn })
          continue
        }
        if (node.parentElement.closest('math, .inline-equation')) continue
        for (const match of node.data.matchAll(/\S+/gu)) {
          range.setStart(node, match.index)
          range.setEnd(node, match.index + match[0].length)
          const rects = range.getClientRects()
          let offset = match.index
          for (let index = 0; index < rects.length; index++) {
            const rect = rects[index]
            if (!needsMarker(rect, rects.length === 1)) continue
            if (rects.length === 1) {
              starts.push({ node, offset: match.index, length: match[0].length, columnLeft: lastColumn })
              continue
            }
            if (index === rects.length - 1) {
              // A short final line may consist solely of the tail of a
              // hyphenated word. Anchor *after* that word so its spelling and
              // native hyphenation are untouched, even at a page break.
              starts.push({ node, offset: match.index + match[0].length, length: 0, columnLeft: lastColumn })
              partialWord = true
              continue
            }
            // Long tokens may break over multiple lines, including inside CJK
            // text. Keep a marker with the first character on each actual row.
            while (offset < match.index + match[0].length) {
              const length = node.data.codePointAt(offset) > 0xffff ? 2 : 1
              probe.setStart(node, offset)
              probe.setEnd(node, offset + length)
              const bounds = probe.getBoundingClientRect()
              if (Math.abs(bounds.top - rect.top) < 1 && bounds.left < rect.right && bounds.right > rect.left) {
                starts.push({ node, offset, length, columnLeft: lastColumn })
                partialWord = true
                break
              }
              offset += length
            }
          }
        }
      }
    }
  }

  // Reverse order keeps offsets valid in a text node which spans several rows.
  for (let index = starts.length - 1; index >= 0; index--) {
    const { node, offset, length } = starts[index]
    if (offset === undefined) range.selectNode(node)
    else {
      range.setStart(node, offset)
      range.setEnd(node, offset + length)
    }
    const span = doc.createElement('span')
    span.className = 'print-line-start'
    span.dataset.printLine = String(index + 1)
    range.surroundContents(span)
    starts[index].marker = span
  }
  // Justification can redistribute spaces when text gains an inline wrapper.
  // Read the final positions in one pass so every label shares its column's
  // gutter, even when its anchor follows a hyphenated word.
  // Some engines choose a different automatic hyphen once text is wrapped.
  // Preserve the word and keep a zero-width anchor at its measured row.
  const splitMarkers = starts.filter(({marker}) => marker.getClientRects().length > 1)
  for (const {marker} of splitMarkers) marker.before(...marker.childNodes)
  const insets = starts.map(({marker, columnLeft}) => marker.getBoundingClientRect().left - columnLeft)
  starts.forEach(({marker}, index) => marker.style.setProperty('--line-inset', insets[index] + 'px'))
}

export function observePublicationLines(doc) {
  const view = doc.defaultView
  const main = doc.querySelector('main')
  if (!view || !main?.querySelector(':scope > .publication-source-line')) return () => {}
  let frame = 0
  let active = true
  const measure = () => {
    frame = 0
    if (active) numberPublicationLines(doc)
  }
  const schedule = () => {
    if (active && !frame) frame = view.requestAnimationFrame(measure)
  }
  const observer = new view.ResizeObserver(schedule)
  observer.observe(main)
  doc.fonts.addEventListener('loadingdone', schedule)
  void doc.fonts.ready.then(schedule)
  view.addEventListener('resize', schedule)
  view.addEventListener('beforeprint', measure)
  view.addEventListener('afterprint', schedule)
  schedule()
  return () => {
    active = false
    view.cancelAnimationFrame(frame)
    observer.disconnect()
    doc.fonts.removeEventListener('loadingdone', schedule)
    view.removeEventListener('resize', schedule)
    view.removeEventListener('beforeprint', measure)
    view.removeEventListener('afterprint', schedule)
  }
}
