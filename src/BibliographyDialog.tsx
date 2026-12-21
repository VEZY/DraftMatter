import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './Icon'
import { bibliographyMimeTypes, exportBibliography, type BibliographyExportFormat } from './bibliographyExport'
import type { GeneratedFileExport } from './fileExport'
import { assignLibraryImport, previewBibliographyMigration, readBibliographyImport, type MigrationPreview } from './projectBibliography'
import type { ProjectSnapshot } from './desktopHost'
import type { CitationRecord } from './types'
import './bibliographyDialog.css'

const formats = { json: 'CSL JSON', bib: 'BibTeX', biblatex: 'BibLaTeX', ris: 'RIS', enw: 'EndNote tagged text' }
const extension = (format: string) => format === 'biblatex' ? 'bib' : format
const count = (n: number) => `${n} reference${n === 1 ? '' : 's'}`

interface Props {
  project: ProjectSnapshot | null
  manuscript: string
  source: string
  records: CitationRecord[]
  shared: CitationRecord[]
  legacy: string[]
  problem: string
  editable: boolean
  online: boolean
  onSave: (records: CitationRecord[], migration?: MigrationPreview, sync?: boolean) => Promise<void>
  onExport: (file: GeneratedFileExport) => void
  onClose: (converted?: boolean) => void
}

export function BibliographyDialog(props: Props) {
  const { project, manuscript, source, records, legacy, editable, onClose } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [format, setFormat] = useState<BibliographyExportFormat>('json')
  const [preview, setPreview] = useState<MigrationPreview>()
  const [incoming, setIncoming] = useState<CitationRecord[]>([])
  const [sync, setSync] = useState(false)
  const migrating = Boolean(project && legacy.length)
  const assignment = useMemo(() => {
    try { return { ...assignLibraryImport(records, incoming), error: '' } }
    catch { return { records: [], renamed: [], error: 'Check the existing bibliography before importing these references.' } }
  }, [records, incoming])
  const message = (error: unknown) => error instanceof Error ? error.message : String(error)
  useEffect(() => {
    const element = dialog.current!
    if (element.showModal) element.showModal()
    else element.open = true
    return () => element.close?.()
  }, [])
  useEffect(() => {
    if (!project || !migrating) return
    let cancelled = false
    setPreview(undefined)
    setSync(false)
    setProblem('')
    void previewBibliographyMigration(project, source, manuscript, props.shared).then(result => {
      if (!cancelled) setPreview(result)
    }).catch(error => { if (!cancelled) setProblem(message(error)) })
    return () => { cancelled = true }
  }, [project, source, manuscript, migrating, props.shared])

  const readFile = async (file: File) => {
    setBusy(true)
    setIncoming([])
    setProblem('')
    try { setIncoming(await readBibliographyImport(file)) }
    catch (error) { setProblem(message(error)) }
    finally { setBusy(false) }
  }
  const save = async () => {
    if (busy || !editable || (migrating ? !preview : !assignment.records.length)) return
    setProblem('')
    setBusy(true)
    try {
      await props.onSave(assignment.records, preview, sync)
      onClose(migrating)
    } catch (error) { setProblem(message(error)); setBusy(false) }
  }
  const download = () => {
    try {
      const bytes = new TextEncoder().encode(exportBibliography(preview?.records ?? records, format))
      props.onExport({
        suggestedName: `references.${extension(format)}`, bytes, mimeType: bibliographyMimeTypes[format],
        formatLabel: `${formats[format]} bibliography`, successMessage: 'Bibliography exported',
      })
      onClose()
    } catch (error) { setProblem(message(error)) }
  }
  return <dialog ref={dialog} className="bibliography-dialog" aria-labelledby="library-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
    onKeyDown={event => event.stopPropagation()}>
    <header>
      <div><h2 id="library-title">Bibliography</h2><small>{count(preview?.records.length ?? records.length)} in this project</small></div>
      <button type="button" className="icon-button" disabled={busy} onClick={() => onClose()} aria-label="Close bibliography"><Icon name="close" /></button>
    </header>
    {editable && <section>
      {migrating ? <>
        <h3>Move references to references.json</h3>
        <p>DraftMatter will update this manuscript and keep the original files unchanged.</p>
        <ul>{legacy.map(path => <li key={path}>{path}</li>)}</ul>
        {preview && <p>{count(preview.additions.length)} to add · {preview.records.length} total, including uncited works.</p>}
        {project?.config.collaboration && <label className="library-share"><input type="checkbox" checked={sync} onChange={event => setSync(event.target.checked)} />
          Sync all references with everyone who has access to this paper</label>}
        {project?.config.collaboration && !sync && <small>The converted library will stay on this computer. Existing online files are kept.</small>}
      </> : <>
        <h3>Import references</h3>
        <p>Choose BibTeX, BibLaTeX, CSL JSON, RIS or EndNote tagged text. The references will be available in Cite without inserting them in the text.</p>
        <input aria-label="Import bibliography file" type="file" accept=".bib,.bibtex,.biblatex,.json,.ris,.enw,.txt" disabled={busy} onChange={event => {
          const file = event.currentTarget.files?.[0]
          if (file) void readFile(file)
          event.currentTarget.value = ''
        }} />
        {incoming.length > 0 && !assignment.error && <>
          {incoming.length > assignment.records.length && <p>{count(incoming.length - assignment.records.length)} already in this project.</p>}
          {assignment.records.length > 0 && <p>{count(assignment.records.length)} to add to references.json{props.online ? ' and share with everyone who has access to this paper' : ''}.</p>}
          {assignment.renamed.length > 0 && <details><summary>{assignment.renamed.length} citation keys will be renamed</summary>
            <ul>{assignment.renamed.map(({from, to}) => <li key={to}>{from} → {to}</li>)}</ul></details>}
        </>}
      </>}
      {(migrating || assignment.records.length > 0) && <button className="primary-button" disabled={busy || Boolean(props.problem) || (migrating && !preview)} onClick={() => void save()}>
        {busy ? 'Saving…' : migrating ? 'Convert bibliography' : 'Import references'}
      </button>}
    </section>}
    {(problem || props.problem || assignment.error) && <p role="alert">{problem || props.problem || assignment.error}</p>}
    <section>
      <h3>Export bibliography</h3>
      <div className="library-download">
        <select aria-label="Bibliography format" value={format} onChange={e => setFormat(e.target.value as BibliographyExportFormat)}>
          {Object.entries(formats).map(([id, name]) => <option key={id} value={id}>{name} (.{extension(id)})</option>)}
        </select>
        <button onClick={download} disabled={!(preview?.records.length ?? records.length) || busy || (migrating && !preview)}><Icon name="download" size={15} /> Export</button>
      </div>
    </section>
  </dialog>
}
