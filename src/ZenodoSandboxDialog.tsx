import { useEffect, useMemo, useRef, useState } from 'react'

import type { CollaborationServiceClient, PreviousPublication, PublishedPreprint } from './collaboration/serviceClient'
import { useZenodoConnection } from './ZenodoConnection'
import { publishedPdfUrl, type PublicationAuthor } from './publicationMetadata'
import { Icon } from './Icon'
import { PreprintPreview } from './PreprintPreview'
import { archiveLimit, preparePublicationFiles, publicationArchive, type PreparedPublicationFile, type PublicationFile } from './zenodoProjectFiles'
import { storedZipByteLength } from './zipArchive'
import './zenodoPublication.css'

const requestLimit = 24 * 1024 * 1024
const requestSizeWarning = 'The publication exceeds 24 MiB including the HTML and encoded ZIP. Deselect files or reduce the manuscript assets.'

export interface SandboxPaper {
  publishedDoi?: string
  previousVersionDoi?: string
  pending: { id: string; anchorId: string }[]
  files: PublicationFile[]
  title: string
  authors: PublicationAuthor[]
  html: string
}

function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  const unit = bytes < 1024 * 1024 ? 'KiB' : 'MiB'
  return Number((bytes / (unit === 'KiB' ? 1024 : 1024 * 1024)).toFixed(2)) + ' ' + unit
}

type FileChoice = Pick<PublicationFile, 'path' | 'hint' | 'sensitive'> & { size?: number }

export function PublicationFileSelection({ files, excluded, setExcluded, busy, practice = false }: {
  files: FileChoice[]
  excluded: Set<string>
  setExcluded: (value: Set<string>) => void
  busy: boolean
  practice?: boolean
}) {
  const selected = files.filter(file => !excluded.has(file.path))
  const total = selected.reduce((sum, file) => sum + (file.size ?? 0), 0)
  const optional = selected.filter(file => !file.hint && !file.sensitive).length
  const sensitive = selected.filter(file => file.sensitive).length
  const select = (include: (file: FileChoice) => boolean) => setExcluded(new Set(files.filter(file => !include(file)).map(file => file.path)))
  return <fieldset className="zenodo-files" disabled={busy}>
    <legend>Project files</legend>
    {practice
      ? <p>In a real deposit, checked files become public in <code>project.zip</code>.</p>
      : <p>Checked files will be public in <code>project.zip</code>. Suggestions are estimates. Readers may need other files to rerun the paper.</p>}
    <div className="zenodo-selection">
      <button type="button" onClick={() => select(file => !!file.hint && !file.sensitive)}>Select suggested only</button>
      <button type="button" onClick={() => select(file => !file.sensitive)}>Select all non-sensitive</button>
      <button type="button" onClick={() => select(() => false)}>Clear selection</button>
    </div>
    <div className="zenodo-file-list">{files.map(file => <label key={file.path}>
      <input type="checkbox" checked={!excluded.has(file.path)} onChange={event => {
        const next = new Set(excluded)
        if (event.target.checked) next.delete(file.path)
        else next.add(file.path)
        setExcluded(next)
      }} />
      <span>{file.path}
        {file.sensitive && <small>Potentially sensitive · review before sharing publicly</small>}
        {file.hint && <small>{file.hint}</small>}
      </span>
      {file.size !== undefined && <span className="zenodo-file-size" title={file.size + ' bytes'}>{formatSize(file.size)}</span>}
    </label>)}</div>
    <div className="zenodo-size" aria-live="polite">
      <span>{selected.length} of {files.length} selected</span>
      {files.every(file => file.size !== undefined) && <>
        <span>{formatSize(total)} / 16 MiB</span>
        <meter aria-label="Project archive size" min={0} max={archiveLimit} value={Math.min(total, archiveLimit)} />
        <small>{total.toLocaleString('en-US')} bytes before packaging. The 16 MiB total is separate from online storage and the 32 MiB sync limit per file.</small>
      </>}
    </div>
    {selected.length > 0 && <details className="zenodo-contents">
      <summary>View project.zip contents · {optional} optional · {sensitive} potentially sensitive</summary>
      <ul>{selected.map(file => <li key={file.path}>{file.path}{file.sensitive ? ' · Potentially sensitive' : !file.hint ? ' · Optional' : ''}</li>)}</ul>
    </details>}
    {sensitive > 0 && <p className="zenodo-warning">Potentially sensitive files are selected. Check their contents before making them public.</p>}
    {files.some(file => file.hint && excluded.has(file.path)) && <p role="status">Some suggested files are excluded. Readers may need them to rerun the paper.</p>}
  </fieldset>
}

function usePreviousPublication(client: CollaborationServiceClient | undefined, doi: string) {
  const [lookup, setLookup] = useState<{ doi: string; record?: PreviousPublication; error?: string }>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    setLookup(undefined)
    if (!doi) return
    const controller = new AbortController()
    const { signal } = controller
    async function check() {
      try {
        let record: PreviousPublication
        if (client) record = await client.previousPublication(doi, signal)
        else {
          const response = await fetch('/api/zenodo/previous?doi=' + encodeURIComponent(doi), { signal })
          const payload = await response.json()
          if (!response.ok) throw Error(payload.error)
          record = payload
        }
        if (record.doi !== doi || !record.title || !record.authors?.length || !Number.isSafeInteger(record.version) || record.version < 1)
          throw Error('Could not verify the previous Zenodo record.')
        if (!signal.aborted) setLookup({ doi, record })
      } catch (reason) {
        if (!signal.aborted) setLookup({ doi, error: reason instanceof Error ? reason.message : 'Could not verify the previous Zenodo record.' })
      }
    }
    const timer = window.setTimeout(check, 300)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [client, doi, attempt])
  return { ...(lookup?.doi === doi ? lookup : {}), retry: () => retry(attempt + 1) }
}

export function ZenodoSandboxDialog({ paper, close, review, onPublished, client }: {
  client?: CollaborationServiceClient
  paper: SandboxPaper
  close: () => void
  review: () => void
  onPublished: (doi: string) => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = modal.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const hosted = useZenodoConnection(client)
  const sandbox = !client || hosted.status?.environment === 'sandbox'
  const prefix = sandbox ? '10.5072/zenodo.' : '10.5281/zenodo.'
  const ready = !client || !!hosted.status?.environment
  const linked = ready ? [paper.publishedDoi, paper.previousVersionDoi].find(doi => doi?.startsWith(prefix)) : undefined
  const [choice, setChoice] = useState<'new' | 'version'>()
  const [typedParent, setTypedParent] = useState<string>()
  const nextVersion = choice ? choice === 'version' : Boolean(linked)
  const parent = (typedParent ?? linked ?? '').trim()
  const validParent = parent.startsWith(prefix) && /^\d+$/.test(parent.slice(prefix.length))
  const previous = usePreviousPublication(client, ready && nextVersion && validParent ? parent : '')
  const [confirmedParent, setConfirmedParent] = useState<PreviousPublication>()
  const version = !nextVersion ? 1 : previous.record ? previous.record.version + 1 : undefined
  const [localConnected, setConnected] = useState(false)
  const connected = client ? hosted.status?.connected : localConnected
  const [allowOfflineReader, setAllowOfflineReader] = useState(false)
  const [excluded, setExcluded] = useState(() => new Set(paper.files.filter(file => file.sensitive).map(file => file.path)))
  const selected = useMemo(() => paper.files.filter(file => !excluded.has(file.path)), [paper.files, excluded])
  const [check, setCheck] = useState<{ selected: PublicationFile[]; files?: PreparedPublicationFile[]; error?: string }>()
  const [confirmedFiles, setConfirmedFiles] = useState<PreparedPublicationFile[]>()
  useEffect(() => {
    const controller = new AbortController()
    void preparePublicationFiles(selected, controller.signal).then(files => {
      if (!controller.signal.aborted) setCheck({ selected, files })
    }, reason => {
      if (!controller.signal.aborted) setCheck({ selected, error: reason instanceof Error ? reason.message : 'Could not check the selected files.' })
    })
    return () => controller.abort()
  }, [selected])
  const prepared = check?.selected === selected ? check.files : undefined
  const checkedFiles = new Map(prepared?.map(file => [file.path, file]))
  const pendingFiles = prepared?.filter(file => file.pending) ?? []
  const pending = paper.pending.length + pendingFiles.reduce((sum, file) => sum + file.pending, 0)
  const confirmed = !!prepared && confirmedFiles === prepared
  const publication = useMemo(() => ({
    html: paper.html, title: paper.title, authors: paper.authors,
    ...(nextVersion ? { previousVersionDoi: parent } : linked ? { independentFromDoi: linked } : {}),
    ...(!client && { allowOfflineReader }),
  }), [paper, nextVersion, parent, linked, client, allowOfflineReader])
  // Base64 carries three bytes per four characters and never needs JSON escaping.
  // Account for packaging before asking for confirmation or downloading large files.
  const bodyBytes = useMemo(() => new Blob([JSON.stringify(publication)]).size, [publication])
  const requestTooLarge = prepared && bodyBytes + (prepared.length
    ? ',"projectArchive":""'.length + 4 * Math.ceil(storedZipByteLength(prepared) / 3)
    : 0) > requestLimit
  const canPublish = prepared && !requestTooLarge && (!pending || confirmed) && (!nextVersion || (previous.record && confirmedParent === previous.record))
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
    if (!prepared || !canPublish || !connected || busy) return
    setBusy(true)
    setError('')
    try {
      const submission = { ...publication, projectArchive: await publicationArchive(prepared, confirmed) }
      const body = JSON.stringify(submission)
      if (new Blob([body]).size > requestLimit) throw Error(requestSizeWarning)
      let data: PublishedPreprint
      if (client) data = await client.publishPreprint(submission)
      else {
        const response = await fetch('/api/zenodo/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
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
          <div><dt>Destination</dt><dd>{!ready ? 'Checking Zenodo…' : sandbox ? 'Zenodo Sandbox · Test deposit' : 'Zenodo · Public preprint'}</dd></div>
          <div><dt>Files</dt><dd>{selected.length > 0 ? 'PDF, HTML and project.zip' : 'PDF and HTML'}</dd></div>
          <div><dt>Access</dt><dd>Public · CC BY 4.0</dd></div>
        </dl>
        <fieldset className="zenodo-history" disabled={busy || !ready}><legend>Publication history</legend>
          <label><input type="radio" name="deposit-mode" checked={!nextVersion} onChange={() => setChoice('new')} /> Create an independent deposit</label>
          <label><input type="radio" name="deposit-mode" checked={nextVersion} onChange={() => setChoice('version')} /> Publish the next version</label>
          <p>{nextVersion ? 'The versions share a DOI that opens the latest paper.' : 'This starts a separate series with its own DOI.'}</p>
          {nextVersion && <>
            <label>Latest published version DOI <input value={parent} onChange={event => setTypedParent(event.target.value)} placeholder={prefix + '…'} /></label>
            {!validParent ? <p>Enter a version DOI starting with {prefix}</p> : previous.error ? <p role="alert">{previous.error} <button type="button" onClick={previous.retry}>Retry</button></p>
              : previous.record ? <div className="zenodo-previous">
                <strong>Version {previous.record.version} · {previous.record.title}</strong>
                <p>{previous.record.authors.join(', ')}</p>
                <label><input type="checkbox" checked={confirmedParent === previous.record} onChange={event => setConfirmedParent(event.target.checked ? previous.record : undefined)} />This is the paper I am updating to version {version}.</label>
              </div> : <p>Checking the published record…</p>}
          </>}
        </fieldset>
        <PublicationFileSelection files={paper.files.map(file => checkedFiles.get(file.path) ?? file)} excluded={excluded}
          setExcluded={next => { setExcluded(next); setError('') }} busy={busy} />
        {check?.selected !== selected ? <p>Checking selected files…</p> : check.error && <p className="zenodo-error" role="alert">{check.error}</p>}
        {requestTooLarge && <p className="zenodo-error" role="alert">{requestSizeWarning}</p>}
        <PreprintPreview key={version} renderPublication={async () => paper.html} version={version} mode={sandbox ? 'sandbox' : 'public'} disabled={busy || !ready} />
        {error && <p className="zenodo-error" role="alert">{error}</p>}
        {client && !connected && hosted.status?.available && <p>Connect your Zenodo account to publish this preprint. DraftMatter remembers your connection for future papers.</p>}
        {client && hosted.status && !hosted.status.available && <p role="status">Zenodo publishing is unavailable on this server.</p>}
        {hosted.working && <button onClick={hosted.cancel}>Cancel connection</button>}
        {hosted.notice && <p role="alert">{hosted.notice} {!hosted.status && <button onClick={() => void hosted.check()}>Retry</button>}</p>}
        {!client && (allowOfflineReader || error.startsWith('The public DraftMatter reader is unavailable.')) &&
          <label className="zenodo-override"><input type="checkbox" checked={allowOfflineReader} onChange={event => setAllowOfflineReader(event.target.checked)} />
            Use the planned reader URL for this test</label>}
        {prepared && pending > 0 && <div className="zenodo-pending">
          <strong>{pending} pending {pending === 1 ? 'suggestion' : 'suggestions'}</strong>
          {paper.pending.length > 0 && <p>The PDF, HTML and any included manuscript source use the proposed wording. <button type="button" disabled={busy} onClick={review}>Review suggestions</button></p>}
          {pendingFiles.length > 0 && <p>Additional files with proposed wording in project.zip · {pendingFiles.map(file => file.path + ' (' + file.pending + ')').join(', ')}</p>}
          <label><input type="checkbox" disabled={busy} checked={confirmed} onChange={event => setConfirmedFiles(event.target.checked ? prepared : undefined)} />
            Include pending suggestions in this deposit. They will stay open in the project.</label>
        </div>}
      </>}
    </div>
    <footer className="zenodo-actions">
      {result ? <>
        <a href={publishedPdfUrl(result.doi)} target="_blank" rel="noreferrer">Open published PDF</a>
        {!allowOfflineReader && <a href={result.reader} target="_blank" rel="noreferrer">Read on DraftMatter</a>}
        <a className="zenodo-primary" href={result.record} target="_blank" rel="noreferrer">View Zenodo record <Icon name="arrowRight" size={16} /></a>
      </> : connected
        ? <button className="zenodo-primary" disabled={busy || !canPublish} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish preprint'}</button>
        : client ? <button className="zenodo-primary" disabled={hosted.working || !hosted.status?.available} onClick={() => void hosted.change()}>{hosted.working ? 'Connecting…' : 'Connect Zenodo'}</button>
        : <form method="post" target="_blank" rel="noopener" action="/api/zenodo/connect"><button className="zenodo-primary">Connect Zenodo <Icon name="arrowRight" size={16} /></button></form>}
    </footer>
  </dialog>
}
