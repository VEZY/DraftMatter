import { parse } from 'parse5'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// The public upload should contain only the static manuscript produced by the
// exporter. Validate before handing it to Chromium or returning it for deposit.
const tags = new Set(('html head body title meta style header main section h1 h2 h3 h4 h5 h6 p span strong em b i blockquote sup sub a img figure figcaption div table caption thead tbody tr th td ul ol li pre code samp br hr cite').split(' '))
const mathTags = new Set(('math semantics annotation mrow mi mn mo mtext ms mspace mfrac msqrt mroot mstyle merror mpadded mphantom mfenced menclose msub msup msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mtd maligngroup malignmark').split(' '))
const observer = readFileSync(new URL('../../src/publicationScreenLines.mjs', import.meta.url), 'utf8') + '\nobservePublicationLines(document)\n'
const hash = createHash('sha256').update(observer).digest('base64')

export function passiveManuscript(html) {
  const head = html.indexOf('<head>')
  if (head < 0 || !/^<!doctype html>\s*<html(?:\s+lang="[\w-]+")?>\s*$/i.test(html.slice(0, head))) throw Error('Invalid publication header.')
  const pending = [parse(html)]
  let numbered = false
  while (pending.length) {
    const node = pending.pop()
    if (node.childNodes) for (const child of node.childNodes) pending.push(child)
    if (!node.tagName) continue
    const allowed = node.namespaceURI === 'http://www.w3.org/1998/Math/MathML' ? mathTags : tags
    if (!allowed.has(node.tagName)) throw Error('Unexpected publication element.')
    for (const { name, value } of node.attrs) {
      if (name === 'class' && value.split(/\s+/).includes('publication-source-line')) numbered = true
      if (/^(on|http-equiv$|srcdoc$|srcset$|ping$)/i.test(name)) throw Error('Unexpected publication attribute.')
      if (name === 'src' && !(node.tagName === 'img' && /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,/i.test(value))) throw Error('Figure must be embedded.')
      if (name === 'href' && !(node.tagName === 'a' && /^(?:#|https?:\/\/|mailto:)/i.test(value))) throw Error('Unexpected publication link.')
    }
  }
  // Only the renderer-owned, hash-pinned module can run in a downloaded copy.
  // Every author-provided script was rejected during validation above. The
  // public DOI reader strips this module and measures its frame from outside.
  const scriptPolicy = numbered ? `'sha256-${hash}'` : "'none'"
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${scriptPolicy}; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">`
  const passive = html.replace('<head>', '<head>' + policy)
  if (!numbered) return passive
  return passive.replace(/<\/body>(\s*<\/html>\s*)$/i, () => '<script type="module">' + observer + '</script></body></html>')
}
