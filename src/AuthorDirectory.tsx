import { useEffect, useRef, useState } from 'react'
import { useCollaborationSession, useOptionalCollaborationSession } from './collaboration/sessionContext'
import type { DirectoryAuthor } from './collaboration/serviceClient'
import { usePublicationProfile } from './usePublicationProfile'
import { forgetSavedPublicationProfile, readLocalPublicationName, saveSavedPublicationProfile } from './publicationProfile'
import { hasLegacyAuthorBank, importLegacyAuthorBank } from './authorBank'

export function AuthorProfileSettings() {
  const session = useOptionalCollaborationSession()
  const author = usePublicationProfile()
  const [name, setName] = useState('')
  const [orcid, setOrcid] = useState('')
  const [affiliations, setAffiliations] = useState('')
  const [published, setPublished] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const edited = useRef(false)
  const formIdentity = useRef(author.identityKey)
  useEffect(() => {
    if (formIdentity.current !== author.identityKey) {
      formIdentity.current = author.identityKey
      edited.current = false
      setNotice('')
    }
    if (edited.current) return
    setName(author.profile?.name ?? session?.accountIdentity?.displayName ?? session?.profile?.displayName ?? (author.connected || author.loading ? '' : readLocalPublicationName(localStorage)))
    setOrcid(author.profile?.orcid ?? '')
    setAffiliations(author.profile?.affiliations.join('\n') ?? '')
    setPublished(author.published)
  }, [author.identityKey, author.profile?.name, author.profile?.orcid, author.profile?.affiliations.join('\n'), author.published, author.connected, author.loading, session?.accountIdentity?.displayName, session?.profile?.displayName])
  return <div className="settings-fields">
    <p>Your publication name, ORCID and affiliations are used to fill the author details in new papers. You can adjust them for each paper; existing manuscripts keep their current author information.</p>
    <p>{author.connected
      ? 'This profile is saved to your account. Your offline profile stays separate unless you choose to replace it.'
      : 'This profile is stored on this device. You can write locally without an account.'}</p>
    {author.loading && <p role="status">Loading your author profile…</p>}
    <form onSubmit={async event => {
      event.preventDefault()
      setBusy(true)
      setNotice('')
      try {
        const saved = await author.save({ name, orcid, affiliations: affiliations.split('\n') }, published)
        edited.current = false
        setName(saved.name)
        setOrcid(saved.orcid ?? '')
        setAffiliations(saved.affiliations.join('\n'))
        setNotice(author.connected ? 'Profile saved to your account.' : 'Profile saved on this device.')
      } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not save your profile.') }
      finally { setBusy(false) }
    }}>
      <label>Publication name<input required name="name" value={name} onChange={event => { edited.current = true; setName(event.target.value) }} disabled={busy || author.loading || !author.canSave} autoComplete="name" maxLength={240}/></label>
      <label>ORCID (optional)<input name="orcid" value={orcid} onChange={event => { edited.current = true; setOrcid(event.target.value) }} disabled={busy || author.loading || !author.canSave} placeholder="0000-0000-0000-0000" autoComplete="off"/></label>
      <label>Affiliations (optional, one per line)<textarea name="affiliations" value={affiliations} onChange={event => { edited.current = true; setAffiliations(event.target.value) }} disabled={busy || author.loading || !author.canSave} rows={3} placeholder={'Institute A, Department of Biology, Paris, France\nUniversity B, Department of Ecology, Berlin, Germany'}/></label>
      <p>Include the department, city and country in each affiliation.</p>
      {author.connected && <>
        <label><input type="checkbox" name="published" checked={published} onChange={event => { edited.current = true; setPublished(event.target.checked) }} disabled={busy || author.loading || !author.canSave}/> Publish my author profile</label>
        <p>Anyone can view your publication name, ORCID and affiliations. Co-authors can add them to a paper’s author list. Unpublishing preserves details already copied into papers.</p>
      </>}
      <button disabled={busy || author.loading || !author.canSave || !name.trim()}>{busy ? 'Saving…' : 'Save profile'}</button>
      {author.publicUrl && <a href={author.publicUrl} target="_blank" rel="noreferrer">View public author page</a>}
    </form>
    {author.connected && author.profile && <details>
      <summary>Use my saved profile when signed out</summary>
      <p>This replaces the offline profile. Anyone using DraftMatter on this device while signed out can see your name, ORCID and affiliations.</p>
      <button type="button" disabled={busy || author.loading} onClick={() => {
        if (!author.profile) return
        try {
          saveSavedPublicationProfile(localStorage, author.profile)
          setNotice('Saved a copy for offline writing.')
        } catch { setNotice('Could not save an offline copy.') }
      }}>Copy saved profile for offline writing</button>
    </details>}
    {author.identityKey === 'device' && author.profile && <button type="button" onClick={() => {
      edited.current = false
      forgetSavedPublicationProfile(localStorage)
      setNotice('Offline profile removed. Existing manuscripts are unchanged.')
    }}>Forget offline profile</button>}
    {author.identityKey === 'device' && hasLegacyAuthorBank(localStorage) && <details>
      <summary>Import an older author list</summary>
      <p>Earlier versions used one list for all accounts. Only import it if it belongs to you. Anyone writing locally on this device will be able to see it.</p>
      <button type="button" onClick={() => {
        try {
          importLegacyAuthorBank(localStorage)
          setNotice('Imported the older list for local writing only.')
        } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not import the older list.') }
      }}>Import into local authors</button>
    </details>}
    {author.error && <p role="status">{author.error} <button type="button" onClick={() => void author.refresh()}>Retry</button></p>}
    {notice && <p role="status">{notice}</p>}
  </div>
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
