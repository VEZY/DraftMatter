import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

const pattern = /^(10\.5072|10\.5281)\/zenodo\.(\d+)$/i
function normalize(input: string) { return input.trim().replace(/^https?:\/\/doi\.org\//i, '').toLowerCase() }

// Build an inert manuscript from the public upload. Only embedded images and
// in-document links are needed by the reader. A record can belong to anyone.
function inertPaper(source: string) {
  const template = document.createElement('template')
  template.innerHTML = source
  const allowed = new Set('style header main section h1 h2 h3 h4 h5 h6 p span strong em b i blockquote sup sub a img figure figcaption div table caption thead tbody tr th td ul ol li pre code samp br hr cite math mrow mi mn mo mfrac msqrt msup msub msubsup mtext mtable mtr mtd semantics annotation munder mover munderover mfenced mspace'.split(' '))
  for (const el of template.content.querySelectorAll('*')) {
    if (!allowed.has(el.localName)) { el.remove(); continue }
    for (const attr of Array.from(el.attributes)) {
      if (['id','class','alt','data-line','colspan','rowspan','display'].includes(attr.name)) continue
      if (el.localName === 'a' && attr.name === 'href' && attr.value.startsWith('#')) continue
      if (el.localName === 'img' && attr.name === 'src' && /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/i.test(attr.value)) continue
      el.removeAttribute(attr.name)
    }
  }
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' + template.innerHTML
}

function Reader() {
  const doi = normalize(location.pathname.slice(1))
  const [input, setInput] = useState('')
  const [paper, setPaper] = useState<{ html: string; pdf: string; preview: string; record: string; title: string }>()
  const [message, setMessage] = useState('')
  useEffect(() => {
    const match = pattern.exec(doi)
    if (!match) return
    const base = match[1] === '10.5072' ? 'https://sandbox.zenodo.org' : 'https://zenodo.org'
    const abort = new AbortController()
    async function read() {
      const options = { signal: abort.signal, credentials: 'omit' as const }
      const response = await fetch(base + '/api/records/' + match![2], options)
      if (!response.ok) throw Error()
      const record = await response.json()
      if (![record.doi, record.conceptdoi].includes(doi) || !pattern.test(record.doi) || !/^\d+$/.test(String(record.id))) throw Error()
      if (!record.metadata?.related_identifiers?.some((link: { identifier: string; relation: string }) =>
        link.identifier === location.origin + '/' + record.doi && link.relation?.toLowerCase() === 'isvariantformof')) throw Error()
      const fileBase = base + '/api/records/' + record.id + '/files/'
      const htmlFile = record.files?.find((f: { key: string }) => f.key === 'paper.html')
      if (!htmlFile || htmlFile.size > 24 * 1024 * 1024 || !record.files?.some((f: { key: string }) => f.key === 'paper.pdf')) throw Error()
      const html = await fetch(fileBase + 'paper.html/content', options)
      if (!html.ok) throw Error()
      setPaper({ html: inertPaper(await html.text()), pdf: fileBase + 'paper.pdf/content', preview: base + '/records/' + record.id + '/preview/paper.pdf', record: base + '/records/' + record.id, title: record.metadata.title })
    }
    void read().catch(() => { if (!abort.signal.aborted) setMessage('This paper could not be opened on DraftMatter.') })
    return () => abort.abort()
  }, [doi])
  if (paper) return <main><header><strong>DraftMatter</strong> · <a className="open-pdf" href={paper.preview} target="_blank" rel="noreferrer">Open PDF</a> · <a href={paper.pdf}>Download PDF</a> · <a href={paper.record}>Zenodo record</a></header><iframe sandbox="" title={paper.title} srcDoc={paper.html} /></main>
  if (doi && doi !== 'papers') return <main><p role="status">{message || (pattern.test(doi) ? 'Opening paper…' : 'No DraftMatter paper found.')}</p><a href={'https://doi.org/' + encodeURI(doi)}>Open DOI</a></main>
  return <form onSubmit={e => { e.preventDefault(); const value = normalize(input); if (pattern.test(value)) location.assign('/' + value); else setMessage('Enter the full Zenodo DOI.') }}><h1>DraftMatter papers</h1><label>Open a paper by DOI <input value={input} onChange={e => setInput(e.target.value)} required /></label> <button>Open paper</button><p role="status">{message}</p></form>
}
document.head.insertAdjacentHTML('beforeend', '<style>body{margin:0;color:#26312c;font:16px system-ui}header,form,main>p{padding:1rem}a{color:#375d4c}.open-pdf{display:inline-block;background:#375d4c;color:white;border-radius:.4rem;padding:.4rem .8rem;text-decoration:none}main{display:flex;flex-direction:column;min-height:100vh}iframe{border:0;flex:1;min-height:88vh;width:100%}</style>')
createRoot(document.getElementById('root')!).render(<Reader />)
