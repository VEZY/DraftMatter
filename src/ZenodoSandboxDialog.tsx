import { useEffect, useRef, useState } from 'react'

import { publishedPdfUrl } from './publicationMetadata'
import { Icon } from './Icon'
import './zenodoPublication.css'

export interface SandboxPaper { title: string; authors: string[]; html: string }

export function ZenodoSandboxDialog({ paper, close, onPublished }: { paper: SandboxPaper; close: () => void; onPublished: (doi: string) => void }) {
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = modal.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const [connected, setConnected] = useState(false)
  const [allowOfflineReader, setAllowOfflineReader] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ reader: string; doi: string; record: string }>()
  useEffect(() => {
    let active = true
    async function check() {
      try {
        const response = await fetch('/api/zenodo/status')
        if (!response.ok) throw Error()
        const status = await response.json()
        if (active) setConnected(status.connected)
      } catch { if (active) setError('Cannot reach the sandbox publisher.') }
    }
    void check()
    window.addEventListener('focus', check)
    return () => { active = false; window.removeEventListener('focus', check) }
  }, [])
  async function publish() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/zenodo/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...paper, allowOfflineReader }) })
      const data = await response.json()
      if (!response.ok) throw Error(data.error)
      setResult(data)
      onPublished(data.doi)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Publication failed.') }
    finally { setBusy(false) }
  }
  return <dialog ref={modal} className="zenodo-publication" aria-labelledby="zenodo-title" onCancel={event => {
    event.preventDefault()
    if (!busy) close()
  }}>
    <header className="zenodo-heading">
      <Icon name={result ? 'check' : 'document'} size={20} />
      <h2 id="zenodo-title">{result ? 'Preprint published' : 'Publish a preprint'}</h2>
      <button className="zenodo-dismiss" aria-label="Close" disabled={busy} onClick={close}><Icon name="close" /></button>
    </header>
    <div className="zenodo-body">
      <h3>{paper.title}</h3>
      <p className="zenodo-authors">{paper.authors.join(', ')}</p>
      {result ? <div className="zenodo-receipt" role="status">
        <span>Zenodo Sandbox · Test DOI</span>
        <strong>{result.doi}</strong>
      </div> : <>
        <dl className="zenodo-metadata">
          <div><dt>Destination</dt><dd>Zenodo Sandbox · Test deposit</dd></div>
          <div><dt>Files</dt><dd>PDF and HTML with embedded figures</dd></div>
          <div><dt>Access</dt><dd>Public · CC BY 4.0</dd></div>
        </dl>
        <details className="zenodo-preview"><summary><Icon name="eye" size={16} />Preview manuscript<Icon name="chevronDown" size={14} /></summary>
          <iframe title="Publication preview" sandbox="" srcDoc={paper.html} />
        </details>
        {error && <p className="zenodo-error" role="alert">{error}</p>}
        {(allowOfflineReader || error.startsWith('The public DraftMatter reader is unavailable.')) &&
          <label className="zenodo-override"><input type="checkbox" checked={allowOfflineReader} onChange={event => setAllowOfflineReader(event.target.checked)} />
            Use the planned reader URL for this test</label>}
      </>}
    </div>
    <footer className="zenodo-actions">
      {result ? <>
        <a href={publishedPdfUrl(result.doi)} target="_blank" rel="noreferrer">Open published PDF</a>
        {!allowOfflineReader && <a href={result.reader} target="_blank" rel="noreferrer">Read on DraftMatter</a>}
        <a className="zenodo-primary" href={result.record} target="_blank" rel="noreferrer">View Zenodo record <Icon name="arrowRight" size={16} /></a>
      </> : connected
        ? <button className="zenodo-primary" disabled={busy} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish preprint'}</button>
        : <form method="post" target="_blank" rel="noopener" action="/api/zenodo/connect"><button className="zenodo-primary">Connect Zenodo <Icon name="arrowRight" size={16} /></button></form>}
    </footer>
  </dialog>
}
