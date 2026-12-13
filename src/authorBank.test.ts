// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest'
import { AUTHOR_BANK_KEY, EMPTY_AUTHOR_BANK, forgetAuthor, hasLegacyAuthorBank, importLegacyAuthorBank, readAuthorBank, rememberAuthors, saveAuthorBank } from './authorBank'
import { publicationProfileAccountKey } from './publicationProfile'

describe('remembered publication authors', () => {
  beforeEach(() => localStorage.clear())

  it('isolates each service, account and offline list and never assigns a legacy list on sign-in', () => {
    const alice = publicationProfileAccountKey('https://service.test/', 'alice')
    const bob = publicationProfileAccountKey('https://service.test', 'bob')
    const other = publicationProfileAccountKey('https://other.test', 'alice')
    const privateBank = rememberAuthors(EMPTY_AUTHOR_BANK, [{ id: 'secret', name: 'Private Collaborator' }])
    localStorage.setItem('draftmatter.author-bank.v1', JSON.stringify(rememberAuthors(EMPTY_AUTHOR_BANK, [{ name: 'Legacy Collaborator' }])))
    expect(hasLegacyAuthorBank(localStorage)).toBe(true)
    expect(readAuthorBank(localStorage, alice)).toEqual(EMPTY_AUTHOR_BANK)
    saveAuthorBank(localStorage, privateBank, alice)
    expect(readAuthorBank(localStorage, alice)).toEqual(privateBank)
    for (const scope of [bob, other, 'device', null]) expect(readAuthorBank(localStorage, scope)).toEqual(EMPTY_AUTHOR_BANK)
    importLegacyAuthorBank(localStorage)
    expect(hasLegacyAuthorBank(localStorage)).toBe(false)
    expect(readAuthorBank(localStorage).authors.map(author => author.name)).toEqual(['Legacy Collaborator'])
    expect(readAuthorBank(localStorage, bob)).toEqual(EMPTY_AUTHOR_BANK)
    saveAuthorBank(localStorage, forgetAuthor(privateBank, 'secret'), alice)
    expect(readAuthorBank(localStorage, alice)).toEqual(EMPTY_AUTHOR_BANK)
    expect(readAuthorBank(localStorage).authors).toHaveLength(1)
  })

  it('ignores malformed local data', () => {
    localStorage.setItem(AUTHOR_BANK_KEY, '{broken')
    expect(readAuthorBank(localStorage)).toEqual(EMPTY_AUTHOR_BANK)
  })

  it('persists authors and updates a matching ORCID instead of duplicating it', () => {
    const first = rememberAuthors(EMPTY_AUTHOR_BANK, [{
      id: 'alice',
      name: ' Alice Martin ',
      orcid: 'https://orcid.org/0000-0002-1825-0097',
      affiliations: ['Institute A', 'Institute A'],
    }])
    const updated = rememberAuthors(first, [{
      name: 'Alice M. Martin',
      orcid: '0000-0002-1825-0097',
      affiliations: ['Institute B'],
    }])
    saveAuthorBank(localStorage, updated)

    expect(readAuthorBank(localStorage).authors).toEqual([{
      id: 'alice',
      name: 'Alice M. Martin',
      orcid: '0000-0002-1825-0097',
      affiliations: ['Institute B'],
    }])
  })

  it('removes one saved author without affecting the others', () => {
    const bank = rememberAuthors(EMPTY_AUTHOR_BANK, [
      { id: 'alice', name: 'Alice Martin', affiliations: [] },
      { id: 'bob', name: 'Bob Chen', affiliations: [] },
    ])
    expect(forgetAuthor(bank, 'alice').authors.map((author) => author.name)).toEqual(['Bob Chen'])
  })
})
