import { useEffect, useRef, useState } from 'react'

import type { CollaborationServiceClient, PublishedPreprint } from './collaboration/serviceClient'
import { useZenodoConnection } from './ZenodoConnection'
import { publishedPdfUrl, type PublicationAuthor } from './publicationMetadata'
import { Icon } from './Icon'
import { PublicationFrame } from './PublicationFrame'
import { publicationArchive, type PublicationFile } from './zenodoProjectFiles'
import './zenodoPublication.css'

export interface SandboxPaper { publishedDoi?: string; previousVersionDoi?: string; files: PublicationFile[]; title: string; authors: PublicationAuthor[]; html: string }

export function PublicationFileSelection({ files, excluded, setExcluded, busy }: {
  files: Pick<PublicationFile, 'path' | 'hint' | 'sensitive'>[]
  excluded: Set<string>
  setExcluded: (value: Set<string>) => void
  busy: boolean
}) {
  const allOrdinarySelected = files.every(file => file.sensitive || !excluded.has(file.path))
  return <fieldset className="zenodo-files" disabled={busy}>
          <legend>Project files</legend>
          <p>Checked files will be public in <code>project.zip</code>. Hints are estimates. Other files may also be needed to rerun the paper.</p>
          <div className="zenodo-selection"><span aria-live="polite">{files.filter(file => !excluded.has(file.path)).length} of {files.length} selected</span>
            <button type="button" onClick={() => setExcluded(new Set(files.filter(file => allOrdinarySelected || file.sensitive).map(file => file.path)))}>{allOrdinarySelected ? 'Clear selection' : 'Select suggested files'}</button>
          </div>
          <div className="zenodo-file-list">{files.map(file => <label key={file.path}>
            <input type="checkbox" checked={!excluded.has(file.path)} onChange={event => {
              const next = new Set(excluded)
              if (event.target.checked) next.delete(file.path)
              else next.add(file.path)
              setExcluded(next)
            }} />
            <span>{file.path}{file.sensitive && <small>Potentially sensitive · review before sharing publicly</small>}{file.hint && <small>{file.hint}</small>}</span>
          </label>)}</div>
          {files.some(file => file.hint && excluded.has(file.path)) && <p role="status">Some suggested files are excluded. Readers may need them to rerun the paper.</p>}
        </fieldset>
}

export function ZenodoSandboxDialog({ paper, close, onPublished, client }: { client?: CollaborationServiceClient; paper: SandboxPaper; close: () => void; onPublished: (doi: string) => void }) {
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = modal.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const hosted = useZenodoConnection(client)
  const sandbox = !client || hosted.status?.environment === 'sandbox'
  const prefix = sandbox ? '10.5072/zenodo.' : '10.5281/zenodo.'
  const linked = [paper.publishedDoi, paper.previousVersionDoi].find(doi => doi?.startsWith(prefix))
  const [choice, setChoice] = useState<'new' | 'version'>()
  const [typedParent, setTypedParent] = useState<string>()
  const nextVersion = choice ? choice === 'version' : Boolean(linked)
  const parent = (typedParent ?? linked ?? '').trim()
  const validParent = parent.startsWith(prefix) && /^\d+$/.test(parent.slice(prefix.length))
  const [localConnected, setConnected] = useState(false)
  const connected = client ? hosted.status?.connected : localConnected
  const [allowOfflineReader, setAllowOfflineReader] = useState(false)
  const [excluded, setExcluded] = useState(() => new Set(paper.files.filter(file => file.sensitive).map(file => file.path)))
  const selected = paper.files.filter(file => !excluded.has(file.path))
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
      const {html, title, authors} = paper
      const submission = {html, title, authors, ...(nextVersion ? {previousVersionDoi: parent} : linked ? {independentFromDoi: linked} : {}), projectArchive: await publicationArchive(selected)}
      let data: PublishedPreprint
      if (client) data = await client.publishPreprint(submission)
      else {
        const response = await fetch('/api/zenodo/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...submission, allowOfflineReader }) })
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
        {result.conceptDoi && <a href={new URL('/' + result.conceptDoi, result.reader).href} target="_blank" rel="noreferrer">Latest version · {result.conceptDoi}</a>}
      </div> : <>
        <dl className="zenodo-metadata">
          <div><dt>Destination</dt><dd>{sandbox ? 'Zenodo Sandbox · Test deposit' : 'Zenodo · Public preprint'}</dd></div>
          <div><dt>Files</dt><dd>{selected.length > 0 ? 'PDF, HTML and project.zip' : 'PDF and HTML'}</dd></div>
          <div><dt>Access</dt><dd>Public · CC BY 4.0</dd></div>
        </dl>
        <fieldset className="zenodo-history" disabled={busy}><legend>Publication history</legend>
          <label><input type="radio" name="deposit-mode" checked={!nextVersion} onChange={() => setChoice('new')} /> Create an independent deposit</label>
          <label><input type="radio" name="deposit-mode" checked={nextVersion} onChange={() => setChoice('version')} /> Publish the next version</label>
          <p>{nextVersion ? 'The versions share a DOI that opens the latest paper.' : 'This starts a separate series with its own DOI.'}</p>
          {nextVersion && <label>Latest published version DOI <input value={parent} onChange={event => setTypedParent(event.target.value)} placeholder={prefix + '…'} /></label>}
        </fieldset>
        <PublicationFileSelection files={paper.files} excluded={excluded} setExcluded={setExcluded} busy={busy} />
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
        ? <button className="zenodo-primary" disabled={busy || (nextVersion && !validParent)} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish preprint'}</button>
        : client ? <button className="zenodo-primary" disabled={hosted.working || !hosted.status?.available} onClick={() => void hosted.change()}>{hosted.working ? 'Connecting…' : 'Connect Zenodo'}</button>
        : <form method="post" target="_blank" rel="noopener" action="/api/zenodo/connect"><button className="zenodo-primary">Connect Zenodo <Icon name="arrowRight" size={16} /></button></form>}
    </footer>
  </dialog>
}
