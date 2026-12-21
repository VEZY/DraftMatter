import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type CatalogueDraft, useCollaborationSession } from './collaboration/sessionContext'
import { desktopHost } from './desktopHost'
import { readPaperZip, zenodoId, type ArchiveEntry } from './paperArchive'
import { archiveBibliographyNotice } from './collaborationProjectSnapshot'
import { parsePublicationMetadata } from './publicationMetadata'
import { projectFilePartHash } from './collaboration/projectFileClient'
import './paperActions.css'

type Screen = 'actions' | 'archive' | 'archives' | 'delete' | 'import' | 'zenodo' | 'saved' | 'done'
type Preview = { doi: string; digest: string; name: string; paths: string[]; differences: string[]; bibliographyNotice: string }
function path(p: { workspaceId: string; id: string }) {
  return '/api/workspaces/' + encodeURIComponent(p.workspaceId) + '/projects/' + encodeURIComponent(p.id)
}

export function PaperActions({ paper }: { paper?: CatalogueDraft }) {
  const session = useCollaborationSession()
  const [start, setStart] = useState<Screen>()
  if (!session.client || (paper && (paper.workspaceRole !== 'owner' || paper.role !== 'owner'))) return null
  return (
    <>
      {paper ? (
        <button
          className="paper-more"
          aria-label="Manage paper"
          aria-description={paper.name}
          title={'Manage ' + paper.name}
          onClick={() => setStart('actions')}
        >
          •••
        </button>
      ) : (
        <>
          <button className="dm-browse-workspaces" onClick={() => setStart('archives')}>
            Archived
          </button>
          <button className="dm-browse-workspaces" onClick={() => setStart('import')}>
            Import from Zenodo
          </button>
        </>
      )}
      {start &&
        createPortal(<PaperDialog initial={start} paper={paper} close={() => setStart(undefined)} />, document.body)}
    </>
  )
}

function PaperDialog({ initial, paper, close }: { initial: Screen; paper?: CatalogueDraft; close: () => void }) {
  const session = useCollaborationSession()
  const client = session.client!
  const dialog = useRef<HTMLDialogElement>(null)
  const [screen, setScreen] = useState(initial)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [title, setTitle] = useState('')
  const [revision, setRevision] = useState('')
  const [doi, setDoi] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [archives, setArchives] = useState<ArchiveEntry[]>([])
  const [done, setDone] = useState('')
  const [ack, setAck] = useState(false)
  const pending = useRef(false)
  const go = (next: Screen) => {
    setError('')
    setTitle('')
    setAck(false)
    setScreen(next)
  }
  const run = async (label: string, task: () => Promise<void>) => {
    if (pending.current) return
    pending.current = true
    setBusy(label)
    setError('')
    try {
      await task()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.')
    } finally {
      pending.current = false
      setBusy('')
    }
  }
  useEffect(() => {
    const node = dialog.current!
    node.showModal?.()
    if (initial === 'archives')
      void run('Loading archives…', async () => {
        setArchives(await (await client.authenticatedFetch('/api/paper-archives')).json())
      })
    return () => node.close?.()
  }, [client, initial])

  const post = (url: string, body: object) =>
    client.authenticatedFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const change = (target: CatalogueDraft | ArchiveEntry, action: 'archive' | 'restore' | 'delete' | 'zenodo') =>
    run('Updating your papers…', async () => {
      await post(path(target) + '/lifecycle', { action, title, revision, doi: preview?.doi, digest: preview?.digest })
      setDone(
        {
          archive: 'Paper archived.',
          restore: 'Paper restored.',
          delete: 'Online paper deleted.',
          zenodo: 'Online copy removed. The version DOI is saved in Archived.',
        }[action],
      )
      go('done')
    })
  const load = async () => {
    const { workingPaper } = await import('./paperBackup')
    const result = await workingPaper(await (await client.authenticatedFetch(path(paper!) + '/archive')).text())
    setRevision(result.revision)
    return result
  }
  const download = () =>
    run('Preparing your private ZIP…', async () => {
      const bytes = (await load()).zip()
      const suggestedName = paper!.id + '-backup.zip'
      if (desktopHost.available) {
        if (!(await desktopHost.saveExportFile({ suggestedName, bytes: Array.from(bytes) }))) return
      } else {
        const { downloadBlob } = await import('./projections')
        downloadBlob(suggestedName, bytes, 'application/zip')
      }
      go('saved')
    })
  const check = (input: string, expected?: string | null) =>
    run('Checking the Zenodo archive…', async () => {
      const response = await client.authenticatedFetch(
        '/api/paper-import?doi=' + encodeURIComponent(zenodoId(input).doi),
      )
      const bytes = new Uint8Array(await response.arrayBuffer())
      const digest = await projectFilePartHash(bytes)
      const pinned = response.headers.get('x-paper-doi')
      if (!pinned || (expected && digest !== expected)) throw Error('This archive does not match the saved version.')
      const { files, source, main } = readPaperZip(bytes)
      const differences: string[] = []
      if (paper) {
        const local = await load()
        if (local.source !== source) differences.push('Manuscript differs from the publication.')
        for (const [name, data] of local.files) {
          const match = files.find((f) => f.path === name)
          if (!match) differences.push(name + ' (missing)')
          else if ((await projectFilePartHash(data)) !== (await projectFilePartHash(match.content)))
            differences.push(name + ' (changed)')
        }
      }
      setPreview({
        doi: pinned,
        digest,
        name: parsePublicationMetadata(source).title || 'Imported paper',
        paths: [main.path, ...files.map((f) => f.path)],
        bibliographyNotice: archiveBibliographyNotice(source, main.path, files),
        differences,
      })
      go(paper ? 'zenodo' : 'import')
    })
  const restore = () =>
    run('Restoring files to a new private workspace…', async () => {
      await post('/api/paper-import', { doi: preview!.doi, digest: preview!.digest, name: preview!.name })
      setDone('Restored to a new private workspace. You can now open the paper from Home.')
      go('done')
    })
  const finish = () => {
    close()
    if (screen === 'done') void session.refresh()
  }
  const permanent = screen === 'delete' || (screen === 'zenodo' && preview)
  const headings = {
    actions: 'Manage paper',
    archive: 'Archive this paper?',
    archives: 'Archived papers',
    delete: 'Delete permanently?',
    import: 'Import from Zenodo',
    zenodo: 'Keep a Zenodo link',
    saved: 'Check your download',
    done: 'Your papers',
  }
  return (
    <dialog
      className="paper-actions"
      ref={dialog}
      aria-labelledby="paper-action-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) finish()
      }}
    >
      <h2 id="paper-action-title">{headings[screen]}</h2>
      {paper && (
        <p>
          <strong>{paper.name}</strong> · {paper.workspaceName}
        </p>
      )}
      <fieldset disabled={!!busy}>
        {screen === 'actions' && (
          <>
            <button onClick={download}>
              Download private ZIP
              <small>Manuscript, synced files and available review history. Keeps your online copy.</small>
            </button>
            <button onClick={() => go('archive')}>
              Archive<small>Hide for everyone and retain the data online.</small>
            </button>
            <button onClick={() => go('zenodo')}>
              Archive with Zenodo<small>Verify an existing publication before removing the online project.</small>
            </button>
            <button
              className="danger"
              onClick={() =>
                run('Checking the current version…', async () => {
                  setRevision((await (await client.authenticatedFetch(path(paper!) + '/revision')).json()).revision)
                  go('delete')
                })
              }
            >
              Delete permanently…
            </button>
          </>
        )}
        {screen === 'saved' && (
          <>
            <p>
              Open the ZIP and check your files before removing anything online. Keep it private. It includes review
              history and excludes unsynced changes on other computers.
            </p>
            <button className="danger" onClick={() => go('delete')}>
              Delete online copy…
            </button>
          </>
        )}
        {screen === 'archive' && (
          <>
            <p>Everyone will lose access until you restore this paper from Archived. The project still uses storage.</p>
            <button className="primary" onClick={() => change(paper!, 'archive')}>
              Archive paper
            </button>
          </>
        )}
        {screen === 'archives' && (
          <>
            {!archives.length && !busy && !error && <p>No archived papers.</p>}
            {archives.map((entry) => (
              <button
                key={entry.workspaceId + '/' + entry.id}
                onClick={() => (entry.doi ? check(entry.doi, entry.digest) : change(entry, 'restore'))}
              >
                {entry.name}
                <small>{entry.doi ? 'Restore from ' + entry.doi : 'Restore in ' + entry.workspaceId}</small>
              </button>
            ))}
          </>
        )}
        {(screen === 'zenodo' || screen === 'import') && !preview && (
          <>
            <label>
              Published version DOI
              <input value={doi} placeholder="10.5281/zenodo.…" onChange={(event) => setDoi(event.target.value)} />
            </label>
            <small>
              Use a public DraftMatter deposit with project.zip up to 128 MiB. This will not publish anything.
            </small>
            <button className="primary" disabled={!doi.trim()} onClick={() => check(doi)}>
              Check archive
            </button>
          </>
        )}
        {preview && (screen === 'import' || screen === 'zenodo') && (
          <>
            <p>
              <strong>{preview.name}</strong>
              <br />
              {preview.doi}
            </p>
            {preview.doi.startsWith('10.5072/') && (
              <p className="danger">Sandbox test deposit. It may disappear. Keep a private backup.</p>
            )}
            <details>
              <summary>{preview.paths.length} published files</summary>
              {preview.paths.map((item) => (
                <small key={item}>{item}</small>
              ))}
            </details>
            {preview.bibliographyNotice && <p>{preview.bibliographyNotice}</p>}
            {preview.differences.length > 0 && (
              <div className="danger">
                Not preserved in this version
                {preview.differences.map((item) => (
                  <small key={item}>{item}</small>
                ))}
              </div>
            )}
            {screen === 'import' && (
              <>
                <p>
                  Only published files will be copied. Previous access permissions and review history will not be
                  restored. Code will not run.
                </p>
                <label>
                  Paper name
                  <input
                    maxLength={200}
                    value={preview.name}
                    onChange={(e) => setPreview({ ...preview, name: e.target.value })}
                  />
                </label>
                <button
                  className="primary"
                  disabled={!preview.name.trim() || preview.name.length > 200}
                  onClick={restore}
                >
                  Restore private copy
                </button>
              </>
            )}
          </>
        )}
        {permanent && paper && (
          <>
            <p className="danger">
              This permanently removes the online manuscript, files, comments, suggestions and version history for
              everyone. Local copies and Zenodo deposits are unaffected. Scheduled backups expire separately.
            </p>
            {preview && <p>Only the published files above can be recovered from Zenodo.</p>}
            <label>
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand that this
              cannot be undone.
            </label>
            <label>
              Type <strong>{paper.name}</strong> to confirm
              <input
                autoComplete="off"
                spellCheck={false}
                value={title}
                onPaste={(e) => e.preventDefault()}
                onDrop={(e) => e.preventDefault()}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <button
              className="remove"
              disabled={!ack || title !== paper.name || !revision}
              onClick={() => change(paper, preview ? 'zenodo' : 'delete')}
            >
              {preview ? 'Remove online copy and keep DOI' : 'Delete permanently'}
            </button>
          </>
        )}
        {screen === 'done' && <p role="status">{done}</p>}
      </fieldset>
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
      <button disabled={!!busy} onClick={finish}>
        {screen === 'saved' ? 'Keep online copy' : screen === 'done' ? 'Done' : 'Cancel'}
      </button>
    </dialog>
  )
}
