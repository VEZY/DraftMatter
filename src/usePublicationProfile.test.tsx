// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DirectoryAuthor } from './collaboration/serviceClient'
import { useOptionalCollaborationSession } from './collaboration/sessionContext'
import { AuthorProfileSettings } from './AuthorDirectory'
import { usePublicationProfile } from './usePublicationProfile'
import { publicationProfileAccountKey, readAccountPublicationProfile, readLocalPublicationName, readSavedPublicationProfile, saveSavedPublicationProfile } from './publicationProfile'
import { USER_SETTINGS_KEY } from './userSettings'

const mocked = vi.hoisted(() => ({ session: null as unknown }))
vi.mock('./collaboration/sessionContext', () => ({
  useOptionalCollaborationSession: () => mocked.session,
  useCollaborationSession: () => mocked.session,
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const alice: DirectoryAuthor = { id: 'alice-profile', published: true, details: { name: 'Alice Author', affiliations: ['Institute A', 'University B'], orcid: '0000-0002-1825-0097' } }
const bob: DirectoryAuthor = { id: 'bob-profile', published: false, details: { name: 'Bob Author', affiliations: ['Institute C'] } }

function account(userId: string, client: unknown, state = 'ready', serviceUrl = 'https://draftmatter.test') {
  const identity = { userId, displayName: `${userId} login name` }
  mocked.session = { state, serviceUrl, accountClient: client, accountIdentity: identity, profile: state === 'pending-approval' ? null : identity } as unknown as ReturnType<typeof useOptionalCollaborationSession>
}

describe('publication profile on this device and account', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const values = new Map<string, ReturnType<typeof usePublicationProfile>>()
  function Probe({ id = 'main' }: { id?: string }) { values.set(id, usePublicationProfile()); return null }
  const latest = (id = 'main') => values.get(id)!

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    mocked.session = null
    localStorage.clear()
    values.clear()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })
  afterEach(async () => { await act(async () => root.unmount()); container.remove() })

  it('keeps an explicit local profile usable offline with a stable reference', async () => {
    saveSavedPublicationProfile(localStorage, { name: ' Local Author ', affiliations: ['Lab A', 'Lab A'] })
    await act(async () => root.render(<Probe />))
    expect(latest().profile).toEqual({ name: 'Local Author', affiliations: ['Lab A'] })
    expect(latest().origin).toBe('device')
    expect(latest().loading).toBe(false)
    const profile = latest().profile
    await act(async () => root.render(<Probe />))
    expect(latest().profile).toBe(profile)
  })

  it('quarantines automatic legacy offline copies without losing a saved local-only profile', () => {
    const key = 'draftmatter.publication-profile.v1'
    const account = publicationProfileAccountKey('https://draftmatter.test', 'alice')
    localStorage.setItem(key, JSON.stringify({ schemaVersion: 1, device: alice.details, accounts: { [account]: alice } }))
    expect(readSavedPublicationProfile(localStorage)).toBeUndefined()
    expect(readAccountPublicationProfile(localStorage, account)).toEqual(alice)
    localStorage.setItem(key, JSON.stringify({ schemaVersion: 1, device: bob.details, accounts: {} }))
    expect(readSavedPublicationProfile(localStorage)).toEqual(bob.details)
  })

  it('uses only an explicitly saved valid review name as the publication-name fallback', () => {
    expect(readLocalPublicationName(localStorage)).toBe('')
    localStorage.setItem(USER_SETTINGS_KEY, JSON.stringify({ schemaVersion: 1, author: { id: 'dm-author-12345678', name: '  Ada  Researcher ' } }))
    expect(readLocalPublicationName(localStorage)).toBe('Ada Researcher')
    localStorage.setItem(USER_SETTINGS_KEY, JSON.stringify({ schemaVersion: 1, author: { id: 'invalid', name: 'Someone Else' } }))
    expect(readLocalPublicationName(localStorage)).toBe('')
  })

  it('keeps the account profile out of local offline papers by default', async () => {
    const client = { authorProfile: vi.fn().mockResolvedValue(alice), saveAuthorProfile: vi.fn() }
    account('alice', client)
    await act(async () => root.render(<Probe />))
    expect(latest().profile).toEqual(alice.details)
    expect(latest().origin).toBe('account')
    expect(latest().published).toBe(true)
    expect(client.saveAuthorProfile).not.toHaveBeenCalled()
    mocked.session = null
    await act(async () => root.render(<Probe />))
    expect(latest().profile).toBeUndefined()
    expect(latest().origin).toBeUndefined()
    expect(latest().published).toBe(false)
  })

  it('loads profiles for accounts awaiting alpha approval', async () => {
    const client = { authorProfile: vi.fn().mockResolvedValue(alice) }
    account('alice', client, 'pending-approval')
    await act(async () => root.render(<Probe />))
    expect(client.authorProfile).toHaveBeenCalledOnce()
    expect(latest().profile).toEqual(alice.details)
    expect(latest().connected).toBe(true)
  })

  it('does not expose another account cache or apply its late response', async () => {
    saveSavedPublicationProfile(localStorage, alice.details)
    const first = deferred<DirectoryAuthor>()
    const second = deferred<DirectoryAuthor>()
    account('alice', { authorProfile: () => first.promise })
    await act(async () => root.render(<Probe />))
    expect(latest().profile).toBeUndefined()
    account('bob', { authorProfile: () => second.promise })
    await act(async () => root.render(<Probe />))
    expect(latest().profile).toBeUndefined()
    await act(async () => second.resolve(bob))
    await act(async () => first.resolve(alice))
    expect(latest().profile).toEqual(bob.details)
    expect(readSavedPublicationProfile(localStorage)).toEqual(alice.details)
    expect(readAccountPublicationProfile(localStorage, publicationProfileAccountKey('https://draftmatter.test', 'alice'))).toBeUndefined()
  })

  it('scopes a cached account profile to its service and falls back on a same-account network error', async () => {
    account('alice', { authorProfile: vi.fn().mockResolvedValue(alice) })
    await act(async () => root.render(<Probe />))
    account('alice', { authorProfile: vi.fn().mockRejectedValue(new Error('offline')) })
    await act(async () => root.render(<Probe />))
    expect(latest().profile).toEqual(alice.details)
    expect(latest().error).toContain('Could not refresh')
    account('alice', { authorProfile: vi.fn().mockResolvedValue(null) }, 'ready', 'https://other.test')
    await act(async () => root.render(<Probe />))
    expect(latest().profile).toBeUndefined()
    expect(latest().error).toBe('')
  })

  it('preserves public visibility when saving without an explicit visibility change', async () => {
    const next = { ...alice, details: { ...alice.details, affiliations: ['New institute'] } }
    const client = { authorProfile: vi.fn().mockResolvedValue(alice), saveAuthorProfile: vi.fn().mockResolvedValue(next) }
    account('alice', client)
    await act(async () => root.render(<Probe />))
    await act(async () => { await latest().save(next.details) })
    expect(client.saveAuthorProfile).toHaveBeenCalledWith(next.details, true)
    expect(latest().profile).toEqual(next.details)
    expect(readSavedPublicationProfile(localStorage)).toBeUndefined()
  })

  it('requires a successful account read before saving unknown profile details or visibility', async () => {
    const client = { authorProfile: vi.fn().mockRejectedValue(new Error('offline')), saveAuthorProfile: vi.fn() }
    account('alice', client)
    await act(async () => root.render(<><Probe /><AuthorProfileSettings /></>))
    expect(latest().canSave).toBe(false)
    expect(container.querySelector<HTMLButtonElement>('form button')!.disabled).toBe(true)
    expect(container.querySelector<HTMLInputElement>('[name="name"]')!.disabled).toBe(true)
    expect(container.querySelector<HTMLInputElement>('[name="published"]')!.disabled).toBe(true)
    await expect(latest().save({ name: 'Alice Author', affiliations: [] }, false)).rejects.toThrow('before saving')
    expect(client.saveAuthorProfile).not.toHaveBeenCalled()
    client.authorProfile.mockResolvedValue(alice)
    await act(async () => { await latest().refresh() })
    expect(latest().canSave).toBe(true)
    expect(container.querySelector<HTMLButtonElement>('form button')!.disabled).toBe(false)
    expect(container.querySelector<HTMLInputElement>('[name="published"]')!.checked).toBe(true)
  })

  it('allows a cached account profile to save after refresh fails without changing its visibility', async () => {
    const client = { authorProfile: vi.fn().mockResolvedValueOnce(alice).mockRejectedValue(new Error('offline')), saveAuthorProfile: vi.fn().mockResolvedValue(alice) }
    account('alice', client)
    await act(async () => root.render(<Probe />))
    await act(async () => { await latest().refresh() })
    expect(latest().canSave).toBe(true)
    expect(latest().error).toContain('Could not refresh')
    await act(async () => { await latest().save(alice.details) })
    expect(client.saveAuthorProfile).toHaveBeenCalledWith(alice.details, true)
  })

  it('allows a new account with a confirmed empty profile to save privately', async () => {
    const client = { authorProfile: vi.fn().mockResolvedValue(null), saveAuthorProfile: vi.fn().mockResolvedValue(bob) }
    account('bob', client)
    await act(async () => root.render(<Probe />))
    expect(latest().canSave).toBe(true)
    await act(async () => { await latest().save(bob.details) })
    expect(client.saveAuthorProfile).toHaveBeenCalledWith(bob.details, false)
  })

  it('does not let a second mounted consumer restore a stale profile after a save', async () => {
    const lateRead = deferred<DirectoryAuthor>()
    const next = { ...alice, details: { ...alice.details, affiliations: ['Latest institute'] } }
    const client = { authorProfile: vi.fn().mockResolvedValueOnce(alice).mockImplementationOnce(() => lateRead.promise), saveAuthorProfile: vi.fn().mockResolvedValue(next) }
    account('alice', client)
    await act(async () => root.render(<Probe />))
    await act(async () => root.render(<><Probe /><Probe id="second" /></>))
    await act(async () => { await latest().save(next.details) })
    await act(async () => lateRead.resolve(alice))
    expect(latest().profile).toEqual(next.details)
    expect(latest('second').profile).toEqual(next.details)
    expect(latest('second').loading).toBe(false)
  })

  it('ignores a save response after switching accounts', async () => {
    const saving = deferred<DirectoryAuthor>()
    const client = { authorProfile: vi.fn().mockResolvedValue(alice), saveAuthorProfile: () => saving.promise }
    account('alice', client)
    await act(async () => root.render(<Probe />))
    let result!: Promise<unknown>
    await act(async () => { result = latest().save(alice.details).catch(error => error) })
    account('bob', { authorProfile: vi.fn().mockResolvedValue(bob) })
    await act(async () => root.render(<Probe />))
    await act(async () => saving.resolve(alice))
    expect((await result as Error).message).toContain('account changed')
    expect(readSavedPublicationProfile(localStorage)).toBeUndefined()
  })

  it('offers editable publication details locally without requiring sign-in or publishing a profile', async () => {
    await act(async () => root.render(<AuthorProfileSettings />))
    expect(container.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('')
    expect(container.textContent).toContain('write locally without an account')
    expect(container.querySelector('[name="published"]')).toBeNull()
    for (const [field, value] of [['name', 'Local Researcher'], ['affiliations', 'Institute A\nDepartment B']]) {
      const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${field}"]`)!
      await act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    await act(async () => container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(readSavedPublicationProfile(localStorage)).toEqual({ name: 'Local Researcher', affiliations: ['Institute A', 'Department B'] })
    expect(container.textContent).toContain('Profile saved on this device.')
  })

  it('hydrates account settings and preserves public visibility when saving several affiliations', async () => {
    const updated = { ...alice, details: { ...alice.details, affiliations: [
      'Institute A, Biology Department, Paris, France',
      'University B, Ecology Department, Berlin, Germany',
    ] } }
    const client = { authorProfile: vi.fn().mockResolvedValue(alice), saveAuthorProfile: vi.fn().mockResolvedValue(updated) }
    account('alice', client)
    await act(async () => root.render(<AuthorProfileSettings />))
    expect(container.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe(alice.details.name)
    expect(container.querySelector<HTMLInputElement>('[name="orcid"]')!.value).toBe(alice.details.orcid)
    const published = container.querySelector<HTMLInputElement>('[name="published"]')!
    expect(published.checked).toBe(true)
    expect(client.saveAuthorProfile).not.toHaveBeenCalled()
    const affiliations = container.querySelector<HTMLTextAreaElement>('[name="affiliations"]')!
    expect(affiliations.value).toBe(alice.details.affiliations.join('\n'))
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(affiliations, updated.details.affiliations.join('\n'))
      affiliations.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(client.saveAuthorProfile).toHaveBeenCalledWith(updated.details, true)
    expect(readSavedPublicationProfile(localStorage)).toBeUndefined()
    expect(container.textContent).toContain('Profile saved to your account.')
    await act(async () => container.querySelector<HTMLButtonElement>('details button')!.click())
    expect(readSavedPublicationProfile(localStorage)).toEqual(updated.details)
    expect(published.checked).toBe(true)
  })
})
