// Runs in the print document, also passed to Chromium by the Zenodo publisher.
export function numberPublicationLines(doc: Document = document) {
  const starts: { node: Text; offset: number; length: number; inset: number }[] = []
  for (const wrapper of doc.querySelectorAll('main > .publication-source-line')) {
    const block = wrapper.firstElementChild
    if (!block) continue
    const prose = block.matches('ul, ol') ? block.querySelectorAll('li')
      : block.matches('p, blockquote, h1, h2, h3, h4, h5, h6') ? [block] : []
    const gutter = wrapper.getBoundingClientRect().left
    for (const element of prose) {
      const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      const range = doc.createRange()
      let lastCenter = -Infinity
      const tolerance = parseFloat(doc.defaultView!.getComputedStyle(element).lineHeight) / 2
      while (walker.nextNode()) {
        const node = walker.currentNode as Text
        if (node.parentElement?.closest('math')) continue
        for (const match of node.data.matchAll(/\S+/gu)) {
          range.setStart(node, match.index)
          range.setEnd(node, match.index + match[0].length)
          const fragments = range.getClientRects()
          for (const rect of fragments) {
            const center = rect.top + rect.height / 2
            if (!rect.width || Math.abs(center - lastCenter) <= tolerance) continue
            // Normally a word is one fragment. Locate the start of a wrapped
            // token (e.g. hyphenated prose) on subsequent lines as well.
            let offset = match.index
            const probe = doc.createRange()
            while (offset < match.index + match[0].length) {
              const length = node.data.codePointAt(offset)! > 0xffff ? 2 : 1
              probe.setStart(node, offset)
              probe.setEnd(node, offset + length)
              const bounds = probe.getBoundingClientRect()
              if (Math.abs(bounds.top - rect.top) < 1) {
                starts.push({ node, offset, length: fragments.length === 1 ? match[0].length : length, inset: bounds.left - gutter })
                lastCenter = center
                break
              }
              offset += length
            }
          }
        }
      }
    }
  }
  // Apply after measuring so all ranges refer to the same layout.
  for (let i = starts.length - 1; i >= 0; i--) {
    const { node, offset, length, inset } = starts[i]
    const range = doc.createRange()
    range.setStart(node, offset)
    range.setEnd(node, offset + length)
    const span = doc.createElement('span')
    span.className = 'print-line-start'
    span.dataset.printLine = String(i + 1)
    span.style.setProperty('--line-inset', inset + 'px')
    range.surroundContents(span)
  }
}
