import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import logo from '/draftmatter-pencil-lockup.svg?url&inline'
import { PublicationFrame } from './PublicationFrame'
import './paperReader.css'

const pattern = /^(10\.5072|10\.5281)\/zenodo\.(\d+)$/i
const maxHtml = 24 * 1024 * 1024
const unsupported = 'This record does not contain a compatible DraftMatter preprint.'
const invalid = 'Enter a full Zenodo DOI or a doi.org link.'
function normalize(input: string) { return input.trim().replace(/^https?:\/\/doi\.org\//i, '').replace(/\/$/, '').toLowerCase() }

interface Paper { html: string; pdf: string; preview: string; record: string; title: string; reader: string }
class ReaderError extends Error {}

// Check the downloaded size as well as the size declared in the record.
async function readHtml(response: Response) {
  const stream = response.body?.getReader()
  if (!stream) throw new ReaderError(unsupported)
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  while (true) {
    const { done, value } = await stream.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > maxHtml) {
      await stream.cancel()
      throw new ReaderError('The HTML file exceeds the 24 MiB reader limit.')
    }
    text += decoder.decode(value, { stream: true })
  }
}

async function openPaper(doi: string, base: string, id: string, signal: AbortSignal): Promise<Paper> {
  const options = { signal, credentials: 'omit' as const }
  const response = await fetch(base + '/api/records/' + id, options)
  if ([401, 403, 404, 410].includes(response.status))
    throw new ReaderError('This Zenodo record is unavailable. Check the DOI and whether the record is public.')
  if (!response.ok) throw Error()
  const record = await response.json()
  if (![record.doi, record.conceptdoi].includes(doi) || !pattern.test(record.doi) || !/^\d+$/.test(String(record.id)))
    throw new ReaderError('The Zenodo record does not match this DOI.')
  const reader = location.origin + '/' + record.doi
  if (!Array.isArray(record.files) || !record.files.some((f: { key: string }) => f.key === 'paper.html'))
    throw new ReaderError('This Zenodo record has no paper.html file. Open the record to see the available files.')
  if (!record.metadata?.related_identifiers?.some((link: { identifier: string; relation: string }) =>
    link.identifier === reader && link.relation?.toLowerCase() === 'isvariantformof') ||
    !record.files.some((f: { key: string }) => f.key === 'paper.pdf')) throw new ReaderError(unsupported)
  const htmlFile = record.files.find((f: { key: string }) => f.key === 'paper.html')
  if (!Number.isSafeInteger(htmlFile.size) || htmlFile.size < 1) throw new ReaderError(unsupported)
  if (htmlFile.size > maxHtml) throw new ReaderError('The HTML file exceeds the 24 MiB reader limit.')
  const fileBase = base + '/api/records/' + record.id + '/files/'
  const html = await fetch(fileBase + 'paper.html/content', options)
  if (!html.ok) throw Error()
  return { html: await readHtml(html), reader, pdf: fileBase + 'paper.pdf/content', preview: base + '/records/' + record.id + '/preview/paper.pdf', record: base + '/records/' + record.id, title: record.metadata.title }
}

function Reader() {
  const path = normalize(location.pathname.slice(1))
  const doi = path === 'papers' ? '' : path
  const match = pattern.exec(doi)
  const id = match?.[2]
  const sandbox = match?.[1] === '10.5072'
  const base = sandbox ? 'https://sandbox.zenodo.org' : 'https://zenodo.org'
  const [input, setInput] = useState(doi)
  const inputRef = useRef<HTMLInputElement>(null)
  const [editing, setEditing] = useState(!id)
  const [paper, setPaper] = useState<Paper>()
  const [message, setMessage] = useState(doi && !id ? invalid : '')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (editing) { inputRef.current?.select(); return }
    if (!id) return
    const abort = new AbortController()
    const timeout = window.setTimeout(() => abort.abort(), 30000)
    let active = true
    void openPaper(doi, base, id, abort.signal).then(result => {
      if (active) setPaper(result)
    }).catch(reason => {
      if (active) setMessage(reason instanceof ReaderError ? reason.message : 'Zenodo could not load this paper right now. Try again in a moment.')
    }).finally(() => window.clearTimeout(timeout))
    return () => { active = false; window.clearTimeout(timeout); abort.abort() }
  }, [doi, base, id, editing, attempt])

  const brand = <img className="reader-brand" src={logo} alt="DraftMatter" />
  const test = <span className="reader-test">Zenodo Sandbox · Test deposit</span>
  if (paper) return <main className="paper-reader">
    <header>{brand}{sandbox && test}
      <a className="reader-primary" href={paper.preview} target="_blank" rel="noreferrer">Open PDF</a>
      <a href={paper.pdf}>Download PDF</a>
      <a href={paper.record}>Zenodo record</a>
    </header>
    <PublicationFrame title={paper.title} source={paper.html} reader={paper.reader} />
  </main>

  return <main className="reader-home"><section>
    {brand}
    {editing ? <form onSubmit={event => {
      event.preventDefault()
      const value = normalize(input)
      if (!pattern.test(value)) { setMessage(invalid); inputRef.current?.focus(); return }
      if (value === doi) { setMessage(''); setEditing(false) }
      else location.assign('/' + value)
    }}>
      <h1>Read a preprint</h1>
      <label htmlFor="paper-doi">Open a paper by DOI</label>
      <input id="paper-doi" ref={inputRef} value={input} onChange={event => { setInput(event.target.value); setMessage('') }}
        aria-describedby="doi-example" aria-invalid={!!message} autoCapitalize="none" spellCheck={false} required />
      <small id="doi-example">For example, 10.5281/zenodo.1234567. DOIs starting with 10.5072 identify Sandbox test deposits.</small>
      {normalize(input).startsWith('10.5072/') && test}
      {message && <p role="alert">{message}</p>}
      <button className="reader-primary">Open paper</button>
    </form> : <>
      <h1>{message ? 'Paper unavailable' : 'Opening paper…'}</h1>
      <p className="reader-doi">{doi}</p>
      {sandbox && test}
      {message && <>
        <p role="alert">{message}</p>
        <div className="reader-actions">
          <button className="reader-primary" onClick={() => { setMessage(''); setAttempt(attempt + 1) }}>Retry</button>
          <a href={base + '/records/' + id} target="_blank" rel="noreferrer">View Zenodo record</a>
          <button onClick={() => { setMessage(''); setEditing(true) }}>Enter another DOI</button>
        </div>
      </>}
    </>}
  </section></main>
}
createRoot(document.getElementById('root')!).render(<Reader />)
