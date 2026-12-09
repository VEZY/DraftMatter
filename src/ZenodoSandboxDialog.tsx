import { useEffect, useRef, useState } from 'react'

import type { CollaborationServiceClient, PublishedPreprint } from './collaboration/serviceClient'
import { useZenodoConnection } from './ZenodoConnection'
import { publishedPdfUrl, type PublicationAuthor } from './publicationMetadata'
import { Icon } from './Icon'
import { PublicationFrame } from './PublicationFrame'
import './zenodoPublication.css'

export interface SandboxPaper { title: string; authors: PublicationAuthor[]; html: string }

export function ZenodoSandboxDialog({ paper, close, onPublished, client }: { client?: CollaborationServiceClient; paper: SandboxPaper; close: () => void; onPublished: (doi: string) => void }) {
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = modal.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const hosted = useZenodoConnection(client)
  const sandbox = !client || hosted.status?.environment === 'sandbox'
  const [localConnected, setConnected] = useState(false)
  const connected = client ? hosted.status?.connected : localConnected
  const [allowOfflineReader, setAllowOfflineReader] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<PublishedPreprint>()
  useEffect(() => {
    if (client) return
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
  }, [client])
  async function publish() {
    setBusy(true)
    setError('')
    try {
      let data: PublishedPreprint
      if (client) data = await client.publishPreprint(paper)
      else {
        const response = await fetch('/api/zenodo/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...paper, allowOfflineReader }) })
        const payload = await response.json()
        if (!response.ok) throw Error(payload.error)
        data = payload
      }
      setResult(data)
      onPublished(data.doi)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Publication failed.'); if (client) void hosted.check() }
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
      <p className="zenodo-authors">{paper.authors.map(author => author.name).join(', ')}</p>
      {result ? <div className="zenodo-receipt" role="status">
        <span>{sandbox ? 'Zenodo Sandbox · Test DOI' : 'Zenodo · DOI'}</span>
        <strong>{result.doi}</strong>
      </div> : <>
        <dl className="zenodo-metadata">
          <div><dt>Destination</dt><dd>{sandbox ? 'Zenodo Sandbox · Test deposit' : 'Zenodo · Public preprint'}</dd></div>
          <div><dt>Files</dt><dd>PDF and HTML with embedded figures</dd></div>
          <div><dt>Access</dt><dd>Public · CC BY 4.0</dd></div>
        </dl>
        <details className="zenodo-preview"><summary><Icon name="eye" size={16} />Preview manuscript<Icon name="chevronDown" size={14} /></summary>
          <PublicationFrame title="Publication preview" source={paper.html} />
        </details>
        {error && <p className="zenodo-error" role="alert">{error}</p>}
        {client && !connected && hosted.status?.available && <p>Connect your Zenodo account to publish this preprint. DraftMatter remembers your connection for future papers.</p>}
        {client && hosted.status && !hosted.status.available && <p role="status">Zenodo publishing is unavailable on this server.</p>}
        {hosted.working && <button onClick={hosted.cancel}>Cancel connection</button>}
        {hosted.notice && <p role="alert">{hosted.notice} {!hosted.status && <button onClick={() => void hosted.check()}>Retry</button>}</p>}
        {!client && (allowOfflineReader || error.startsWith('The public DraftMatter reader is unavailable.')) &&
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
        : client ? <button className="zenodo-primary" disabled={hosted.working || !hosted.status?.available} onClick={() => void hosted.change()}>{hosted.working ? 'Connecting…' : 'Connect Zenodo'}</button>
        : <form method="post" target="_blank" rel="noopener" action="/api/zenodo/connect"><button className="zenodo-primary">Connect Zenodo <Icon name="arrowRight" size={16} /></button></form>}
    </footer>
  </dialog>
}
