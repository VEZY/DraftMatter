// @vitest-environment jsdom

import { act, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { desktopHost, type ProjectSnapshot } from './desktopHost'
import { StartCollaborationDialog, type StartCollaborationResult } from './StartCollaborationDialog'
import { CollaborationSessionProvider, useCollaborationSession } from './collaboration/sessionContext'

const localProject: ProjectSnapshot = {
  root: '/research/canopy',
  config: {
    schemaVersion: 1,
    name: 'Canopy paper',
    mainDocument: 'paper.qmd',
    citationStyle: 'draftmatter-author-date',
    citationLocale: 'en-US',
  },
  documents: [{ path: 'paper.qmd', kind: 'manuscript', bytes: 20, modifiedMs: 1, hash: 'source-hash' }],
  bibliographies: [],
}

function response(payload: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(payload), { status }))
}

function button(container: HTMLElement, label: string) {
  const match = [...container.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent?.includes(label))
  if (!match) throw new Error(`Button ${label} was not found.`)
  return match
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
})

describe('Start collaboration', () => {
  it('creates and links one remote project, then launches a strict portable bootstrap', async () => {
    const remote = { id: 'canopy-paper', workspaceId: 'forest', name: 'Canopy paper', role: 'owner', createdAt: '2026-07-23T00:00:00.000Z' }
    const source = '---\nbibliography: references.json\n---\n# Local manuscript\n\n![Plot](figures/plot.svg)\n'
    let projects: typeof remote[] = []
    const members = [{ userId: 'owner', role: 'owner' }, { userId: 'alex', role: 'viewer' }]
    const request = vi.fn<typeof fetch>((input, init) => {
      const url = String(input)
      if (url.endsWith('/api/session')) return response({ userId: 'owner', displayName: 'Project Owner' })
      if (url.endsWith('/api/workspaces')) return response({ workspaces: [{ id: 'forest', name: 'Forest Lab', role: 'owner', createdAt: '2026-07-01T00:00:00.000Z' }] })
      if (url.endsWith('/api/workspaces/forest/members')) return response({ members })
      if (url.endsWith('/api/workspaces/forest/projects') && init?.method === 'POST') {
        const payload = JSON.parse(String(init.body))
        expect(payload).toEqual({ name: localProject.config.name, id: expect.stringMatching(/^draft-[a-f0-9-]{36}$/) })
        remote.id = payload.id
        linkedProject.config.collaboration.projectId = payload.id
        projects = [remote]
        return response(remote, 201)
      }
      if (url.endsWith('/api/workspaces/forest/projects')) return response({ projects })
      return response({ error: { message: 'Unexpected request' } }, 404)
    })
    vi.stubGlobal('fetch', request)
    const linkedProject = {
      ...localProject,
      config: {
        ...localProject.config,
        collaboration: {
          schemaVersion: 1 as const,
          serviceUrl: 'https://collab.example.test',
          workspaceId: 'forest',
          projectId: 'canopy-paper',
        },
      },
    }
    vi.spyOn(desktopHost, 'listProjectFiles').mockResolvedValue({
      files: ['paper.qmd', 'figures/plot.svg', 'figures/draft.pdf', 'references.json', 'archive/refs.bib', 'data/raw.csv'].map((path, i) => ({ path, bytes: 1000 * (i + 1), modifiedMs: 1 })),
      truncated: false,
    })
    vi.spyOn(desktopHost, 'readProjectSyncState').mockImplementation(async (_, scope) => ({
      revision: null, state: { schemaVersion: 1, scope, trackedPaths: [], excludedPaths: [], baselines: {}, paused: false },
    }))
    const selection = vi.spyOn(desktopHost, 'saveProjectSyncState').mockImplementation(async ({ state }) => ({ state, revision: 'saved' }))
    const persist = vi.spyOn(desktopHost, 'setCollaborationLink').mockResolvedValue(linkedProject)
    const onLinked = vi.fn<(result: StartCollaborationResult) => void>()

    function AuthenticatedDialog() {
      const session = useCollaborationSession()
      const started = useRef(false)
      useEffect(() => {
        if (started.current) return
        started.current = true
        void session.useAccessToken('https://collab.example.test', 'short-lived-token')
      }, [session])
      if (!session.profile) return <span>Signing in</span>
      return <StartCollaborationDialog open project={localProject} source={source} onClose={vi.fn()} onLinked={onLinked} onUnlinked={vi.fn()} />
    }

    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(<CollaborationSessionProvider><AuthenticatedDialog /></CollaborationSessionProvider>)
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    expect(container.textContent).toContain('Canopy paper')
    expect(container.textContent).not.toMatch(/Draft name and ID|New workspace details|review history|retained results/)
    expect(container.querySelector('input:not([type="checkbox"])')).toBeNull()
    expect(container.querySelector('select')?.value).toBe('')
    expect(container.textContent).toContain('Only you')
    expect(container.textContent).toContain('Manuscript + 2 files')
    const checkbox = (path: string) => container.querySelector<HTMLInputElement>(`[aria-label="Sync ${path}"]`)!
    expect(checkbox('paper.qmd').disabled).toBe(true)
    expect(checkbox('figures/plot.svg').checked).toBe(true)
    expect(checkbox('figures/draft.pdf').checked).toBe(false)
    expect(checkbox('archive/refs.bib').checked).toBe(false)
    const meter = container.querySelector('meter')!
    const before = meter.value
    await act(async () => checkbox('figures/plot.svg').click())
    await act(async () => checkbox('data/raw.csv').click())
    expect(meter.value).toBe(before + 4000)
    const workspace = container.querySelector('select')!
    await act(async () => { workspace.value = 'forest'; workspace.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(container.textContent).toContain('You, alex')
    expect(button(container, 'Sync with Forest Lab').disabled).toBe(true)
    expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
    const confirm = container.querySelector<HTMLInputElement>('.workspace-consent input')!
    await act(async () => confirm.click())
    members.push({ userId: 'sam', role: 'editor' })
    await act(async () => button(container, 'Sync with Forest Lab').click())
    expect(confirm.checked).toBe(false)
    expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
    expect(container.textContent).toContain('You, alex, sam')
    await act(async () => confirm.click())
    await act(async () => button(container, 'Sync with Forest Lab').click())

    expect(selection.mock.calls[0][0].state).toMatchObject({
      trackedPaths: ['data/raw.csv', 'paper.qmd', 'references.json'],
      excludedPaths: ['figures/plot.svg'],
    })
    expect(selection.mock.invocationCallOrder[0]).toBeLessThan(persist.mock.invocationCallOrder[0])

    expect(request.mock.calls.filter(([input, init]) => String(input).endsWith('/api/workspaces/forest/projects') && init?.method === 'POST')).toHaveLength(1)
    expect(persist).toHaveBeenCalledWith('/research/canopy', {
      schemaVersion: 1,
      serviceUrl: 'https://collab.example.test',
      workspaceId: 'forest',
      projectId: remote.id,
    })
    expect(JSON.stringify(persist.mock.calls)).not.toContain('short-lived-token')
    expect(onLinked).toHaveBeenCalledWith(expect.objectContaining({
      project: linkedProject,
      launch: expect.objectContaining({
        bootstrapSource: source,
        canBootstrap: true,
        requireEmptyForBootstrap: true,
      }),
    }))
    expect(container.textContent).toContain('Linked · connecting…')

    await act(async () => root.unmount())
    container.remove()
  })
})
