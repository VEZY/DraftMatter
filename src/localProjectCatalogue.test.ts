import { describe, expect, it, vi } from 'vitest'
import {
  findLocalManuscript,
  forgetLocalProject,
  readLocalProjectRecents,
  rememberLocalProject,
} from './localProjectCatalogue'
import { desktopHost, type ProjectSnapshot } from './desktopHost'

function project(root: string, name: string): ProjectSnapshot {
  return {
    root,
    config: {
      schemaVersion: 1,
      name,
      mainDocument: 'paper.qmd',
      citationStyle: 'draftmatter-author-date',
      citationLocale: 'en-US',
    },
    documents: [],
    bibliographies: [],
  }
}

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

describe('desktop Home project catalogue', () => {
  it('deduplicates portable local projects and orders them by real open time', () => {
    const storage = memoryStorage()
    rememberLocalProject(storage, project('/projects/one', 'One'), '2026-07-20T10:00:00.000Z')
    rememberLocalProject(storage, project('/projects/two', 'Two'), '2026-07-21T10:00:00.000Z')
    rememberLocalProject(storage, project('/projects/one', 'One renamed'), '2026-07-22T10:00:00.000Z')

    expect(readLocalProjectRecents(storage)).toEqual([
      {
        root: '/projects/one',
        name: 'One renamed',
        mainDocument: 'paper.qmd',
        lastOpenedAt: '2026-07-22T10:00:00.000Z',
      },
      expect.objectContaining({ root: '/projects/two', name: 'Two' }),
    ])
  })

  it('forgets only the unavailable folder and ignores malformed persisted entries', () => {
    const storage = memoryStorage()
    rememberLocalProject(storage, project('/projects/one', 'One'))
    rememberLocalProject(storage, project('/projects/two', 'Two'))
    expect(forgetLocalProject(storage, '/projects/one')).toEqual([expect.objectContaining({ root: '/projects/two' })])

    storage.setItem('draftmatter.local-project-catalogue.v1', '{"not":"a list"}')
    expect(readLocalProjectRecents(storage)).toEqual([])
  })
})

it('reopens the linked manuscript and ignores a different project at the remembered path', async () => {
  const storage = memoryStorage()
  const local = project('/projects/article', 'Article')
  const link = { schemaVersion: 1 as const, serviceUrl: 'https://app.example.org', workspaceId: 'team', projectId: 'paper-id' }
  const path = 'second.qmd'
  local.config.otherManuscriptLinks = { [path]: link }
  local.documents = [{ path, kind: 'manuscript', bytes: 42, modifiedMs: 1, hash: 'changed-on-desktop' }]
  rememberLocalProject(storage, local)
  const open = vi.spyOn(desktopHost, 'openProject').mockResolvedValue(local)
  try {
    expect(await findLocalManuscript(storage, link)).toEqual({ project: local, selectedPath: path })
    expect(await findLocalManuscript(storage, { ...link, workspaceId: 'another-team' })).toBeNull()
    open.mockResolvedValue(project(local.root, local.config.name))
    expect(await findLocalManuscript(storage, link)).toBeNull()
  } finally {
    open.mockRestore()
  }
})
