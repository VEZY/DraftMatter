// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { AppProps } from './App'
import { DraftMatterApplication } from './DraftMatterApplication'
import { desktopLaunchUrl } from './desktopLaunch'
import { desktopHost, type ProjectSnapshot } from './desktopHost'
import { rememberLocalProject } from './localProjectCatalogue'
import { signInDesktop } from './collaboration/oidcDesktop'

const link = (paper: string) => desktopLaunchUrl('https://web.example.test/workspace/forest/project/' + paper)!
const listen = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', async (original) => ({ ...await original<typeof import('@tauri-apps/api/core')>(), isTauri: () => true }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) }))
vi.mock('@tauri-apps/plugin-deep-link', () => ({ getCurrent: async () => [link('canopy')], onOpenUrl: listen }))
vi.mock('./collaboration/oidcDesktop', () => ({ usesDesktopIdentity: () => true, signInDesktop: vi.fn() }))
vi.mock('./App', () => ({
  default: ({ collaborationLaunch, desktopProjectLaunch, selectedManuscriptPath }: AppProps) =>
    <article>{desktopProjectLaunch ? desktopProjectLaunch.root + '/' + selectedManuscriptPath : collaborationLaunch?.projectId}</article>,
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  window.history.replaceState({}, '', '/')
})

it('keeps the paper through sign-in, reuses the running account and rechecks access before opening a saved copy', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const serviceUrl = 'https://sync.example.test'
  let open!: (urls: string[]) => Promise<void>
  listen.mockImplementation(async handler => { open = handler; return () => {} })
  let finish!: () => void
  vi.mocked(signInDesktop).mockImplementation(() => new Promise(resolve => {
    finish = () => resolve({ serviceUrl, accessToken: 'test', token: async () => 'test', cleanUrl: '/' })
  }))
  const ids = ['canopy']
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const path = new URL(input).pathname
    if (path === '/api/session') return Response.json({ userId: 'ada', displayName: 'Ada' })
    if (path === '/api/workspaces') return Response.json({ workspaces: [{ id: 'forest', name: 'Forest', role: 'owner' }] })
    if (path === '/api/workspaces/forest/projects') {
      return Response.json({ projects: ids.map(id => ({ id, workspaceId: 'forest', name: id })) })
    }
    return new Response(null, { status: 404 })
  }))
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<DraftMatterApplication collaboration={{ initialServiceUrl: serviceUrl }} />))
    await act(async () => { await vi.dynamicImportSettled() })
    expect(container.querySelector('h1')?.textContent).toBe('Sign in to open this paper')
    expect(container.textContent).toContain('keep your edits in sync')
    expect(signInDesktop).not.toHaveBeenCalled()
    await act(async () => container.querySelector<HTMLButtonElement>('.paper-sign-in-action')!.click())
    expect(signInDesktop).toHaveBeenCalledWith(serviceUrl)
    expect(container.textContent).toContain('Continue in your browser')
    await act(async () => finish())
    await act(async () => { await vi.dynamicImportSettled() })
    expect(container.querySelector('article')?.textContent).toBe('canopy')

    // A second paper was created on the web since the initial sign-in.
    ids.push('second')
    await act(async () => open([link('second')]))
    expect(container.querySelector('article')?.textContent).toBe('second')
    const project: ProjectSnapshot = {
      root: '/saved', bibliographies: [], documents: [{ path: 'mine.qmd', kind: 'manuscript', bytes: 42, modifiedMs: 1, hash: 'my-edit' }],
      config: { schemaVersion: 1, name: 'My edits', mainDocument: 'mine.qmd', citationLocale: 'en-US', citationStyle: 'draftmatter-author-date',
        collaboration: { schemaVersion: 1, serviceUrl, workspaceId: 'forest', projectId: 'second' } },
    }
    rememberLocalProject(localStorage, project)
    const openLocal = vi.spyOn(desktopHost, 'openProject').mockResolvedValue(project)
    await act(async () => open([link('second')]))
    expect(container.querySelector('article')?.textContent).toBe('/saved/mine.qmd')
    ids.pop()
    await act(async () => open([link('second')]))
    expect(container.textContent).toContain('Manuscript unavailable')
    expect(openLocal).toHaveBeenCalledTimes(1)
    expect(signInDesktop).toHaveBeenCalledOnce()
  } finally { await act(async () => root.unmount()) }
})
