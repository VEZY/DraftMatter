import { normalizeAuthorProfile } from './authorBank'
import type { DirectoryAuthor } from './collaboration/serviceClient'
import type { PublicationAuthor } from './publicationMetadata'
import type { KeyValueStorage } from './storage'
import { USER_SETTINGS_KEY } from './userSettings'

export const PUBLICATION_PROFILE_KEY = 'draftmatter.publication-profile.v1'
export const PUBLICATION_PROFILE_CHANGED = 'draftmatter:publication-profile-changed'

interface SavedPublicationProfiles {
  schemaVersion: 1
  device?: PublicationAuthor
  deviceExplicit?: boolean
  accounts: Record<string, DirectoryAuthor | null>
}

export function publicationProfileAccountKey(serviceUrl: string, userId: string) {
  return JSON.stringify([serviceUrl.replace(/\/+$/, ''), userId])
}

/** Review identity is a useful fallback only when the user explicitly saved it. */
export function readLocalPublicationName(storage: KeyValueStorage): string {
  try {
    const saved = JSON.parse(storage.getItem(USER_SETTINGS_KEY) ?? 'null')
    if (saved?.schemaVersion !== 1 || typeof saved.author?.name !== 'string'
      || typeof saved.author.id !== 'string' || !/^dm-(?:local-author|author-[A-Za-z0-9-]{8,})$/.test(saved.author.id)
      || /[\u0000-\u001f\u007f]/.test(saved.author.name)) return ''
    const name = saved.author.name.trim().replace(/\s+/g, ' ')
    return name && new TextEncoder().encode(name).byteLength <= 240 ? name : ''
  } catch { return '' }
}

function normalizedRecord(value: unknown): DirectoryAuthor | null {
  if (value === null) return null
  const record = value as Partial<DirectoryAuthor>
  if (!record || typeof record.id !== 'string' || !record.id || record.id.length > 256 || !record.details) throw new Error('Invalid saved author profile.')
  return { id: record.id, details: normalizeAuthorProfile(record.details), published: record.published === true }
}

function readProfiles(storage: KeyValueStorage): SavedPublicationProfiles {
  const result: SavedPublicationProfiles = { schemaVersion: 1, accounts: {} }
  try {
    const stored = JSON.parse(storage.getItem(PUBLICATION_PROFILE_KEY) ?? 'null') as Partial<SavedPublicationProfiles> | null
    if (stored?.schemaVersion !== 1) return result
    if (stored.device) {
      try { result.device = normalizeAuthorProfile(stored.device) } catch { /* Ignore malformed device preferences. */ }
      // Older versions silently copied a connected profile into this field.
      // Keep ambiguous data quarantined until the user saves a local profile.
      result.deviceExplicit = stored.deviceExplicit ?? !Object.keys(stored.accounts ?? {}).length
    }
    if (stored.accounts && typeof stored.accounts === 'object' && !Array.isArray(stored.accounts)) {
      for (const [key, record] of Object.entries(stored.accounts).slice(-20)) {
        try {
          const parts = JSON.parse(key)
          if (!Array.isArray(parts) || parts.length !== 2 || parts.some(part => typeof part !== 'string' || !part)) continue
          result.accounts[key] = normalizedRecord(record)
        } catch { /* An invalid cache entry must not hide the remaining profiles. */ }
      }
    }
  } catch { /* A missing or malformed cache is an empty local preference. */ }
  return result
}

function writeProfiles(storage: KeyValueStorage, profiles: SavedPublicationProfiles) {
  storage.setItem(PUBLICATION_PROFILE_KEY, JSON.stringify(profiles))
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PUBLICATION_PROFILE_CHANGED))
}

/** Only an explicitly saved device profile is available while signed out. */
export function readSavedPublicationProfile(storage: KeyValueStorage): PublicationAuthor | undefined {
  const profiles = readProfiles(storage)
  return profiles.deviceExplicit === true ? profiles.device : undefined
}

export function saveSavedPublicationProfile(storage: KeyValueStorage, profile: PublicationAuthor): PublicationAuthor {
  const details = normalizeAuthorProfile(profile)
  const profiles = readProfiles(storage)
  profiles.device = details
  profiles.deviceExplicit = true
  writeProfiles(storage, profiles)
  return details
}

export function forgetSavedPublicationProfile(storage: KeyValueStorage) {
  const profiles = readProfiles(storage)
  delete profiles.device
  delete profiles.deviceExplicit
  writeProfiles(storage, profiles)
}

/** A signed-in account may read only the cache for its own service and user ID. */
export function readAccountPublicationProfile(storage: KeyValueStorage, key: string): DirectoryAuthor | null | undefined {
  return readProfiles(storage).accounts[key]
}

export function saveAccountPublicationProfile(storage: KeyValueStorage, key: string, value: DirectoryAuthor | null) {
  const record = normalizedRecord(value)
  const profiles = readProfiles(storage)
  delete profiles.accounts[key]
  profiles.accounts = Object.fromEntries([...Object.entries(profiles.accounts).slice(-19), [key, record]])
  writeProfiles(storage, profiles)
  return record
}
