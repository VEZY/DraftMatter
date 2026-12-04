import { useEffect, useState } from 'react'
import { useCollaborationSession } from './collaboration/sessionContext'
import type { DirectoryAuthor } from './collaboration/serviceClient'

export function AuthorProfileSettings() {
  const {accountClient: client, accountIdentity: profile, serviceUrl} = useCollaborationSession()
  const [record, setRecord] = useState<DirectoryAuthor | null>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  useEffect(() => {
    let active = true
    if (client) void client.authorProfile().then(value => { if (active) setRecord(value) }).catch(() => { if (active) setError('Could not load your profile.') })
    return () => { active = false }
  }, [client])
  if (!client) return <p>Your author profile is unavailable for this connection.</p>
  return <div className="settings-fields">
    {record === undefined && !error && <p role="status">Loading your author profile…</p>}
    {record !== undefined && <form onSubmit={async event => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      setBusy(true)
      try {
        setRecord(await client.saveAuthorProfile({name: String(fields.get('name')), orcid: String(fields.get('orcid')), affiliations: String(fields.get('affiliations')).split('\n')}, fields.has('published')))
        setError('Profile saved.')
      } catch { setError('Could not save your profile. Check the name, ORCID and affiliations.') }
      finally { setBusy(false) }
    }}>
      <label>Publication name<input required name="name" defaultValue={record?.details.name ?? profile?.displayName}/></label>
      <label>ORCID (optional)<input name="orcid" defaultValue={record?.details.orcid}/></label>
      <label>Affiliations (one per line)<textarea name="affiliations" defaultValue={record?.details.affiliations.join('\n')}/></label>
      <label><input type="checkbox" name="published" defaultChecked={record?.published}/> Publish my author profile</label>
      <p>Anyone can view your publication name, ORCID and affiliations. Co-authors can add them to a paper’s author list. Unpublishing preserves details already copied into papers.</p>
      <button disabled={busy}>Save profile</button>
      {record?.published && <a href={serviceUrl + '/api/authors/' + record.id} target="_blank" rel="noreferrer">View public author page</a>}
    </form>}{error && <p role="status">{error}</p>}</div>
}

export function AuthorDirectorySearch({onAdd}: {onAdd: (author: DirectoryAuthor) => void}) {
  const session = useCollaborationSession()
  const [query,setQuery] = useState('')
  const [authors,setAuthors] = useState<DirectoryAuthor[]>([])
  const [error,setError] = useState('')
  const client = session.client
  useEffect(() => {
    let active = true
    setAuthors([])
    setError('')
    if (!client || query.trim().length < 2) return
    const timer = setTimeout(() => {
      void client.searchAuthors(query).then(items => { if (active) setAuthors(items) }).catch(() => { if (active) setError('Directory unavailable.') })
    },250)
    return () => { active = false; clearTimeout(timer) }
  },[client,query])
  return <section><label>Search public authors<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or ORCID"/></label>
    {authors.map(author => <button key={author.id} type="button" onClick={() => onAdd(author)}>{author.details.name} · {author.details.affiliations.join(', ')} {author.details.orcid}</button>)}
    {error && <p role="status">{error}</p>}</section>
}
