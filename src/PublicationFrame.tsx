import { useEffect, useMemo, useRef } from 'react'
import { observePublicationLines } from './publicationScreenLines.mjs'
import screenStyles from './publicationScreen.css?raw'

const elements = new Set('style header main section h1 h2 h3 h4 h5 h6 p span strong em b i blockquote sup sub a img figure figcaption div table caption thead tbody tr th td ul ol li pre code samp br hr cite'.split(' '))
const math = new Set('math semantics annotation mrow mi mn mo mtext ms mspace mfrac msqrt mroot mstyle merror mpadded mphantom mfenced menclose msub msup msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mtd maligngroup malignmark'.split(' '))
const attributes = new Set(['id', 'class', 'alt', 'title', 'colspan', 'rowspan', 'display', 'mathvariant', 'stretchy', 'aria-label', 'aria-labelledby', 'lang'])
const policy = "default-src 'none'; script-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"

// Public records may be uploaded by anyone. The frame gets a fresh document,
// exposes only local references, and never executes the deposited markup.
function inertPaper(source: string, reader?: string) {
  const template = document.createElement('template')
  template.innerHTML = source
  for (const el of template.content.querySelectorAll('*')) {
    const allowed = el.namespaceURI === 'http://www.w3.org/1998/Math/MathML' ? math : elements
    if (!allowed.has(el.localName)) { el.remove(); continue }
    for (const attr of Array.from(el.attributes)) {
      if (attributes.has(attr.name)) continue
      if (el.localName === 'a' && attr.name === 'href' && (attr.value.startsWith('#') || attr.value === reader)) continue
      if (el.localName === 'img' && attr.name === 'src' && /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/i.test(attr.value)) continue
      if (attr.name === 'role' && ['math', 'doc-noteref', 'doc-endnotes', 'doc-backlink'].includes(attr.value)) continue
      if (/^(td|th)$/.test(el.localName) && attr.name === 'style' && /^text-align:\s*(left|right|center);?$/i.test(attr.value)) continue
      el.removeAttribute(attr.name)
    }
  }
  const language = source.match(/^<!doctype html>\s*<html\s+lang="([a-z0-9-]{1,63})"/i)?.[1] ?? 'en'
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}"></head><body>${template.innerHTML}</body></html>`
}

export function PublicationFrame({ source, title, reader }: { source: string; title: string; reader?: string }) {
  const html = useMemo(() => inertPaper(source, reader), [source, reader])
  const cleanup = useRef<() => void>(undefined)
  useEffect(() => () => cleanup.current?.(), [])
  return <iframe title={title} sandbox="allow-same-origin" referrerPolicy="no-referrer" srcDoc={html} onLoad={event => {
    cleanup.current?.()
    const doc = event.currentTarget.contentDocument
    if (!doc?.body) return
    // Apply trusted screen layout after historic deposits' paragraph-number CSS.
    const style = doc.createElement('style')
    style.textContent = screenStyles
    doc.body.append(style)
    const stop = observePublicationLines(doc)
    const navigate = (click: MouseEvent) => {
      const link = (click.target as Element | null)?.closest?.('a')
      const href = link?.getAttribute('href')
      if (!href) return
      click.preventDefault()
      if (href === reader) {
        window.location.assign(reader)
      } else if (href.startsWith('#')) {
        // A srcdoc fragment otherwise resolves against the outer reader URL.
        let id = href.slice(1)
        try { id = decodeURIComponent(id) } catch { return }
        const destination = doc.getElementById(id)
        if (destination) {
          destination.setAttribute('tabindex', '-1')
          destination.focus({ preventScroll: true })
          destination.scrollIntoView({ block: 'start' })
        }
      }
    }
    doc.addEventListener('click', navigate)
    cleanup.current = () => { stop(); doc.removeEventListener('click', navigate) }
  }} />
}
