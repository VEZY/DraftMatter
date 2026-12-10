import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { normalizeAuthorProfile } from './authorBank'
import { useOptionalCollaborationSession } from './collaboration/sessionContext'
import type { PublicationAuthor } from './publicationMetadata'
import {
  PUBLICATION_PROFILE_CHANGED,
  PUBLICATION_PROFILE_KEY,
  publicationProfileAccountKey,
  readAccountPublicationProfile,
  readSavedPublicationProfile,
  saveAccountPublicationProfile,
  saveSavedPublicationProfile,
} from './publicationProfile'

// Hooks can be mounted in the editor and settings at once. A slow read or
// earlier save from either consumer must not replace the newest saved profile.
const accountWrites = new Map<string, number>()

export function usePublicationProfile() {
  const session = useOptionalCollaborationSession()
  const client = session?.accountClient
  const identity = session?.accountIdentity ?? session?.profile
  const accountExpected = Boolean(client || identity || session && ['loading', 'signing-in', 'ready', 'pending-approval'].includes(session.state))
  const accountKey = client && identity?.userId && session?.serviceUrl
    ? publicationProfileAccountKey(session.serviceUrl, identity.userId) : undefined
  const identityKey = accountKey ?? (accountExpected ? 'waiting-for-account' : 'device')
  const current = useRef({ client, identityKey })
  current.current = { client, identityKey }
  const generation = useRef(0)
  const [request, setRequest] = useState<{ key: string; loading: boolean; error: string }>({ key: '', loading: false, error: '' })
  const [cacheRevision, setCacheRevision] = useState(0)

  useEffect(() => {
    const changed = () => setCacheRevision(value => value + 1)
    const storageChanged = (event: StorageEvent) => { if (!event.key || event.key === PUBLICATION_PROFILE_KEY) changed() }
    window.addEventListener(PUBLICATION_PROFILE_CHANGED, changed)
    window.addEventListener('storage', storageChanged)
    return () => {
      window.removeEventListener(PUBLICATION_PROFILE_CHANGED, changed)
      window.removeEventListener('storage', storageChanged)
    }
  }, [])

  const refresh = useCallback(async () => {
    const id = ++generation.current
    if (!client || !accountKey) return
    const writeEpoch = accountWrites.get(accountKey) ?? 0
    const cachedBeforeRead = JSON.stringify(readAccountPublicationProfile(localStorage, accountKey))
    setRequest({ key: accountKey, loading: true, error: '' })
    try {
      const record = await client.authorProfile()
      if (id !== generation.current || current.current.client !== client || current.current.identityKey !== accountKey) return
      // Another mounted consumer or window may have saved while this read ran.
      if ((accountWrites.get(accountKey) ?? 0) === writeEpoch
        && JSON.stringify(readAccountPublicationProfile(localStorage, accountKey)) === cachedBeforeRead) {
        saveAccountPublicationProfile(localStorage, accountKey, record)
      }
      setRequest({ key: accountKey, loading: false, error: '' })
    } catch {
      if (id !== generation.current || current.current.client !== client || current.current.identityKey !== accountKey) return
      setRequest({ key: accountKey, loading: false, error: readAccountPublicationProfile(localStorage, accountKey) === undefined
        ? 'Could not load your account author profile. Retry before saving to preserve your existing details and visibility.'
        : 'Could not refresh your author profile. Saved details remain available on this device.' })
    }
  }, [client, accountKey])

  useEffect(() => {
    void refresh()
    return () => { generation.current += 1 }
  }, [refresh])

  const save = useCallback(async (profile: PublicationAuthor, published?: boolean): Promise<PublicationAuthor> => {
    const details = normalizeAuthorProfile(profile)
    if (accountExpected && (!client || !accountKey)) throw new Error('Wait for your account to finish connecting, then save again.')
    if (!client || !accountKey) return saveSavedPublicationProfile(localStorage, details)
    const prior = readAccountPublicationProfile(localStorage, accountKey)
    if (prior === undefined) throw new Error('Load your account author profile before saving to preserve your existing details and visibility.')
    ++generation.current // A read started before this save must not restore the older profile.
    const writeEpoch = (accountWrites.get(accountKey) ?? 0) + 1
    accountWrites.set(accountKey, writeEpoch)
    setRequest({ key: accountKey, loading: false, error: '' })
    const record = await client.saveAuthorProfile(details, published ?? prior?.published ?? false)
    if (current.current.client !== client || current.current.identityKey !== accountKey) throw new Error('Your account changed while the profile was saving. Check the current account before continuing.')
    if (accountWrites.get(accountKey) !== writeEpoch) throw new Error('A newer profile save has already started. Use the latest saved details.')
    const saved = saveAccountPublicationProfile(localStorage, accountKey, record)
    setRequest({ key: accountKey, loading: false, error: '' })
    return saved!.details
  }, [accountExpected, client, accountKey])

  const record = useMemo(() => accountKey ? readAccountPublicationProfile(localStorage, accountKey) : undefined, [accountKey, cacheRevision])
  const profile = useMemo(() => accountExpected ? record?.details : readSavedPublicationProfile(localStorage), [accountExpected, record, cacheRevision])
  return {
    profile,
    identityKey,
    loading: accountExpected && (!accountKey || request.key !== accountKey || request.loading),
    origin: profile ? (accountExpected ? 'account' : 'device') as 'account' | 'device' : undefined,
    connected: Boolean(accountKey),
    canSave: !accountExpected || Boolean(accountKey && record !== undefined),
    error: request.key === identityKey ? request.error : '',
    published: record?.published === true,
    publicUrl: record?.published && session?.serviceUrl ? `${session.serviceUrl}/api/authors/${encodeURIComponent(record.id)}` : undefined,
    refresh,
    save,
  }
}
