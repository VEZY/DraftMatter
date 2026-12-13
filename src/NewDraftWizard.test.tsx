// @vitest-environment jsdom

import { act, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NewDraftWizard } from './NewDraftWizard'
import { CollaborationSessionProvider, useCollaborationSession, type CollaborationProjectLaunch } from './collaboration/sessionContext'
import { desktopHost, type ProjectSnapshot } from './desktopHost'
import { parsePublicationMetadata, type PublicationAuthor } from './publicationMetadata'

let savedProfile: PublicationAuthor | undefined
vi.mock('./usePublicationProfile', () => ({ usePublicationProfile: () => ({ profile: savedProfile, loading: false }) }))

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function change(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!
  setter.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

function textarea(container: HTMLElement, label: string) {
  const match = [...container.querySelectorAll('label')].find((candidate) => candidate.querySelector(':scope > span')?.textContent?.includes(label))
    ?.querySelector<HTMLTextAreaElement>('textarea')
  if (!match) throw new Error(`Textarea ${label} was not found.`)
  return match
}

const previousDesktop = desktopHost.available
beforeEach(() => { savedProfile = undefined })

function button(container: HTMLElement, text: string) {
  const match = [...container.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent?.includes(text))
  if (!match) throw new Error(`Button ${text} was not found.`)
  return match
}

function input(container: HTMLElement, label: string) {
  const match = [...container.querySelectorAll('label')].find((candidate) => candidate.querySelector(':scope > span')?.textContent?.includes(label))
    ?.querySelector<HTMLInputElement>('input')
  if (!match) throw new Error(`Input ${label} was not found.`)
  return match
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
  desktopHost.available = previousDesktop
})

describe('New draft wizard', () => {
  it('disables hosted creation for a pending account while allowing the local draft flow', async () => {
    desktopHost.available = true
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async input => String(input).endsWith('/api/session')
      ? new Response(JSON.stringify({ error: { code: 'alpha_access_pending', message: 'Approval required.' } }), { status: 403 })
      : new Response(JSON.stringify({ userId: 'ada', displayName: 'Ada Researcher' }), { status: 200 })))
    function PendingWizard() {
      const session = useCollaborationSession()
      const started = useRef(false)
      useEffect(() => {
        if (started.current) return
        started.current = true
        void session.useAccessToken('https://collab.example.test', 'pending-token')
      }, [session])
      return <NewDraftWizard open={session.state === 'pending-approval'} initialLocation="local" onClose={vi.fn()} onCollaborativeCreated={vi.fn()} onLocalCreated={vi.fn()} />
    }
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<CollaborationSessionProvider><PendingWizard /></CollaborationSessionProvider>))
    expect(button(container, 'Collaborative draft').disabled).toBe(true)
    expect(container.textContent).toContain('You can create a local draft now.')
    expect(button(container, 'On this computer').disabled).toBe(false)
    await act(async () => button(container, 'Continue').click())
    expect(container.textContent).toContain('Choose a starting point')
    await act(async () => root.unmount())
  })

  it('creates one remote record and launches it with the selected portable template', async () => {
    savedProfile = { name: 'Ada Published', orcid: '0000-0002-1825-0097', affiliations: ['Forest Institute', 'Plant Research Lab'] }
    const created = {
      id: 'canopy-recovery',
      workspaceId: 'forest',
      name: 'Canopy recovery',
      role: 'owner',
      createdAt: '2026-07-23T00:00:00.000Z',
    }
    let remoteProjects: typeof created[] = []
    const request = vi.fn<typeof fetch>((input, init) => {
      const url = String(input)
      if (url.endsWith('/api/session')) return Promise.resolve(new Response(JSON.stringify({ userId: 'ada', displayName: 'Ada Researcher' }), { status: 200 }))
      if (url.endsWith('/api/workspaces')) return Promise.resolve(new Response(JSON.stringify({ workspaces: [{ id: 'forest', name: 'Forest Lab', role: 'owner', createdAt: '2026-07-01T00:00:00.000Z' }] }), { status: 200 }))
      if (url.endsWith('/api/workspaces/forest/members')) return Promise.resolve(Response.json({ members: [{ workspaceId: 'forest', userId: 'ada', role: 'owner' }, { workspaceId: 'forest', userId: 'sam', role: 'editor' }] }))
      if (url.endsWith('/api/workspaces/forest/projects') && init?.method === 'POST') {
        remoteProjects = [created]
        return Promise.resolve(new Response(JSON.stringify(created), { status: 201 }))
      }
      if (url.endsWith('/api/workspaces/forest/projects')) return Promise.resolve(new Response(JSON.stringify({ projects: remoteProjects }), { status: 200 }))
      return Promise.resolve(new Response(JSON.stringify({ error: { message: 'Unexpected request' } }), { status: 404 }))
    })
    vi.stubGlobal('fetch', request)
    const onCreated = vi.fn<(launch: CollaborationProjectLaunch) => void>()

    function AuthenticatedWizard() {
      const session = useCollaborationSession()
      const started = useRef(false)
      useEffect(() => {
        if (started.current) return
        started.current = true
        void session.useAccessToken('https://collab.example.test', 'short-lived-token')
      }, [session])
      return <NewDraftWizard open={Boolean(session.profile)} onClose={vi.fn()} onCollaborativeCreated={onCreated} onLocalCreated={vi.fn()} />
    }

    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(<CollaborationSessionProvider><AuthenticatedWizard /></CollaborationSessionProvider>)
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    await act(async () => button(container, 'Continue').click())
    expect(container.textContent).toContain('Standard research article')
    await act(async () => button(container, 'Continue').click())
    expect(input(container, 'Lead author').value).toBe('Ada Published')
    expect(input(container, 'ORCID').value).toBe(savedProfile.orcid)
    expect(textarea(container, 'Affiliations').value).toBe('Forest Institute\nPlant Research Lab')
    const workspace = container.querySelector<HTMLSelectElement>('.workspace-destination select')!
    expect(workspace.value).toBe('')
    expect(container.textContent).toContain('Only you')
    await act(async () => change(input(container, 'Workspace name'), 'Forêt'))
    expect(input(container, 'Workspace ID').value).toMatch(/^foret-/)
    await act(async () => change(input(container, 'Workspace ID'), 'forest'))
    expect(button(container, 'Create draft').disabled).toBe(true)
    await act(async () => { workspace.value = 'forest'; workspace.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(button(container, 'Create draft').disabled).toBe(true)
    expect(container.textContent).toContain('You, sam')
    await act(async () => input(container, 'Share this project with').click())
    await act(async () => change(input(container, 'Working title'), 'Canopy recovery'))
    await act(async () => button(container, 'Create draft').click())

    const projectPosts = request.mock.calls.filter(([input, init]) => String(input).endsWith('/api/workspaces/forest/projects') && init?.method === 'POST')
    expect(projectPosts).toHaveLength(1)
    expect(projectPosts[0][1]?.body).toBe(JSON.stringify({ id: 'canopy-recovery', name: 'Canopy recovery' }))
    expect(onCreated).toHaveBeenCalledTimes(1)
    expect(onCreated.mock.calls[0][0]).toMatchObject({
      workspaceId: 'forest',
      projectId: 'canopy-recovery',
      canBootstrap: true,
      requireEmptyForBootstrap: true,
    })
    expect(onCreated.mock.calls[0][0].bootstrapSource).toContain('## Introduction {#sec-introduction}')
    expect(parsePublicationMetadata(onCreated.mock.calls[0][0].bootstrapSource!).authorDetails).toEqual([savedProfile])

    await act(async () => root.unmount())
    container.remove()
  })

  async function localWizard() {
    desktopHost.available = true
    const project: ProjectSnapshot = {
      root: '/projects/new-paper',
      config: { schemaVersion: 1, name: 'New paper', mainDocument: 'paper.qmd', citationStyle: 'draftmatter-author-date', citationLocale: 'en-US' },
      documents: [{ path: 'paper.qmd', kind: 'manuscript', bytes: 1, modifiedMs: 1, hash: 'original' }], bibliographies: [],
    }
    vi.spyOn(desktopHost, 'pickProjectFolder').mockResolvedValue('/projects')
    const create = vi.spyOn(desktopHost, 'createProject').mockResolvedValue(project)
    const save = vi.spyOn(desktopHost, 'saveDocument').mockResolvedValue({ path: 'paper.qmd', bytes: 1, hash: 'new', recoveryPath: null })
    vi.spyOn(desktopHost, 'setCitationPreferences').mockResolvedValue(project)
    vi.spyOn(desktopHost, 'openProject').mockResolvedValue(project)
    const onCreated = vi.fn()
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const render = () => root.render(<CollaborationSessionProvider disabledNetwork><NewDraftWizard open initialLocation="local" onClose={vi.fn()} onCollaborativeCreated={vi.fn()} onLocalCreated={onCreated} /></CollaborationSessionProvider>)
    await act(async () => render())
    return { container, root, render, create, save, onCreated }
  }

  it('fills a local draft from the device profile and carries editable affiliations into project metadata', async () => {
    savedProfile = { name: 'Rémi Vezy', orcid: '0000-0002-1825-0097', affiliations: ['CIRAD', 'AMAP'] }
    const { container, root, create, save, onCreated } = await localWizard()
    await act(async () => button(container, 'Continue').click())
    await act(async () => button(container, 'Continue').click())
    expect(input(container, 'Lead author').value).toBe('Rémi Vezy')
    expect(textarea(container, 'Affiliations').value).toBe('CIRAD\nAMAP')
    await act(async () => change(input(container, 'Working title'), 'New paper'))
    await act(async () => change(textarea(container, 'Affiliations'), 'CIRAD\nUniversity partner'))
    await act(async () => button(container, 'Choose…').click())
    await act(async () => button(container, 'Create draft').click())
    const expected = { ...savedProfile, affiliations: ['CIRAD', 'University partner'] }
    expect(create).toHaveBeenCalledWith('/projects', 'New paper', expected, false)
    expect(parsePublicationMetadata(save.mock.calls[0][0].content).authorDetails).toEqual([expected])
    expect(onCreated).toHaveBeenCalledOnce()
    await act(async () => root.unmount())
    container.remove()
  })

  it('keeps entered author fields when a profile arrives later, including a deliberately blank affiliation', async () => {
    const { container, root, render } = await localWizard()
    await act(async () => button(container, 'Continue').click())
    await act(async () => button(container, 'Continue').click())
    await act(async () => change(input(container, 'Lead author'), 'Chosen publication name'))
    await act(async () => change(input(container, 'ORCID'), '0000-0002-1825-0097'))
    await act(async () => change(textarea(container, 'Affiliations'), 'An affiliation'))
    await act(async () => change(textarea(container, 'Affiliations'), ''))
    savedProfile = { name: 'Account name', affiliations: ['Account institute'] }
    await act(async () => render())
    expect(input(container, 'Lead author').value).toBe('Chosen publication name')
    expect(input(container, 'ORCID').value).toBe('0000-0002-1825-0097')
    expect(textarea(container, 'Affiliations').value).toBe('')
    await act(async () => root.unmount())
    container.remove()
  })

  it('retains the imported author list instead of replacing it with the saved profile', async () => {
    savedProfile = { name: 'Device author', affiliations: ['Device institute'] }
    const { container, root, create, save } = await localWizard()
    await act(async () => button(container, 'Continue').click())
    await act(async () => container.querySelector<HTMLInputElement>('input[value="import"]')!.click())
    const source = '---\ntitle: "Imported study"\nauthor:\n  - name: "Original Author"\n    affiliation: "Original institute"\n---\n\nManuscript text.\n'
    const file = new File([source], 'Imported study.qmd', { type: 'text/markdown' })
    Object.defineProperty(file, 'text', { value: async () => source })
    const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(picker, 'files', { value: [file], configurable: true })
    await act(async () => picker.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => button(container, 'Continue').click())
    expect(container.textContent).toContain('keeps its existing author list and affiliations')
    expect(container.querySelector('input[value="Device author"]')).toBeNull()
    await act(async () => button(container, 'Choose…').click())
    await act(async () => button(container, 'Create draft').click())
    expect(save.mock.calls[0][0].content).toBe(source)
    expect(create.mock.calls[0][2]).toEqual({ name: 'Original Author', affiliations: ['Original institute'] })
    await act(async () => root.unmount())
    container.remove()
  })
})
