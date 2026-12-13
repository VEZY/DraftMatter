// @vitest-environment jsdom

import { act, useImperativeHandle } from 'react'
import type { EditorSaveGuard } from './App'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DraftMatterApplication } from './DraftMatterApplication'
import { webcrypto } from 'node:crypto'
import { prepareOidcAuthorization } from './collaboration/oidcBrowser'
import { useCollaborationSession } from './collaboration/sessionContext'

const saveGuard = vi.hoisted(() => vi.fn(async () => true))
const captureOnLock = vi.hoisted(() => vi.fn())
vi.mock('./App', () => ({
  default: ({ initialExperience, startExampleTour, active = true, onOpenLanguages, onOpenAccountSettings, saveBeforeLeaveRef }: { initialExperience?: string; startExampleTour?: boolean; active?: boolean; onOpenLanguages?: () => void; onOpenAccountSettings?: () => void; saveBeforeLeaveRef?: EditorSaveGuard }) => {
    useImperativeHandle(saveBeforeLeaveRef, () => saveGuard)
    useImperativeHandle(useCollaborationSession().captureOnLockRef, () => captureOnLock)
    return <>
      <div data-testid="editor" data-example-tour={startExampleTour ? 'open' : 'closed'} data-active={active}>{initialExperience ?? 'editor'}<input aria-label="Mock manuscript" defaultValue="Original draft" /></div>
      <button onClick={onOpenLanguages}>Mock language guide</button>
      <button onClick={onOpenAccountSettings}>Mock account settings</button>
    </>
  },
}))

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  saveGuard.mockReset()
  captureOnLock.mockReset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState({}, '', '/')
})

async function waitFor(check: () => boolean) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (check()) return
    await act(async () => new Promise((resolve) => window.setTimeout(resolve, 10)))
  }
  throw new Error('Timed out waiting for the application Home state.')
}

function jsonResponse(payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

async function prepareAccountCallback(serviceUrl: string) {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(jsonResponse({ oidc: { issuer: 'https://identity.example.test', clientId: 'draftmatter-public' } }))
    .mockResolvedValueOnce(jsonResponse({ issuer: 'https://identity.example.test', authorization_endpoint: 'https://identity.example.test/authorize', token_endpoint: 'https://identity.example.test/token' }))
  const authorization = await prepareOidcAuthorization(serviceUrl, window.location.href, sessionStorage, request, webcrypto as Crypto)
  const callback = new URL(window.location.href)
  callback.searchParams.set('code', 'mock-authorization-code')
  callback.searchParams.set('state', new URL(authorization.authorizationUrl).searchParams.get('state')!)
  window.history.replaceState({}, '', callback)
}

describe('DraftMatter application entry', () => {
  it.each(['voluntary', 'remote'])('handles a %s sign-out with dirty files under settings', async mode => {
    const service = 'https://sync.example.test'
    window.history.replaceState({}, '', '/workspace/lab/project/paper')
    await prepareAccountCallback(service)
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname
      if (path === '/token') return jsonResponse({ access_token: 'mock-access', expires_in: 300 })
      if (path === '/api/session') return jsonResponse({ userId: 'alice', displayName: 'Alice' })
      if (path === '/api/workspaces') return jsonResponse({ workspaces: [{ id: 'lab', name: 'Lab', role: 'owner' }] })
      if (path === '/api/workspaces/lab/projects') return jsonResponse({ projects: [{ id: 'paper', workspaceId: 'lab', name: 'Paper' }] })
      return new Response(null, { status: 404 })
    }))
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication collaboration={{ initialServiceUrl: service }} />))
    await waitFor(() => Boolean(container.querySelector('[data-testid="editor"]')))
    const editor = container.querySelector('[data-testid="editor"]')
    const openSettings = async () => {
      await act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === 'Mock account settings')!.click())
    }
    const signOut = async () => {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Account menu for Alice"]')!.click())
      await act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === 'Sign out')!.click())
    }
    saveGuard.mockResolvedValueOnce(false)
    await openSettings()
    if (mode === 'remote') {
      const key = 'draftmatter.web-session.v1:' + service
      localStorage.removeItem(key)
      await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key })) })
      expect(saveGuard).not.toHaveBeenCalled()
      expect(captureOnLock).toHaveBeenCalledOnce()
    } else {
      await signOut()
      expect(saveGuard).toHaveBeenCalledOnce()
      expect(window.location.pathname).toBe('/workspace/lab/project/paper')
      expect(container.querySelector('[data-testid="editor"]')).toBe(editor)
      expect(editor!.getAttribute('data-active')).toBe('true')
      await openSettings()
      await signOut()
      expect(saveGuard).toHaveBeenCalledTimes(2)
      expect(captureOnLock).not.toHaveBeenCalled()
    }
    expect(container.querySelector('[data-testid="editor"]')).toBeNull()
    expect(container.textContent).toContain('Welcome to DraftMatter')
    await act(async () => root.unmount())
  })
  it('welcomes hosted guests and sends enabled registration to the identity provider', async () => {
    vi.stubGlobal('crypto', webcrypto)
    const request = vi.fn<typeof fetch>(async (input) => String(input).endsWith('/config')
      ? jsonResponse({ oidc: { issuer: 'https://identity.example.test', clientId: 'draftmatter-public', registrationEnabled: true } })
      : jsonResponse({ issuer: 'https://identity.example.test', authorization_endpoint: 'https://identity.example.test/authorize', token_endpoint: 'https://identity.example.test/token' }))
    vi.stubGlobal('fetch', request)
    const navigate = vi.fn()
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication collaboration={{ initialServiceUrl: 'https://sync.example.test', navigateToIdentity: navigate }} />))
    expect(container.querySelector('h1')?.textContent).toBe('Welcome to DraftMatter')
    expect(container.querySelector('#home-setup')).toBeNull()
    expect(container.querySelector('input[type="password"]')).toBeNull()
    expect(container.textContent).not.toContain('Settings & account')
    expect(container.textContent).not.toMatch(/free alpha|alpha is free/i)
    const register = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Sign in')!
    expect(register.disabled).toBe(false)
    expect(container.textContent).toContain('we’ll email you when you’re invited')
    await act(async () => register.click())
    await waitFor(() => navigate.mock.calls.length > 0)
    expect(new URL(navigate.mock.calls[0][0]).searchParams.get('prompt')).toBeNull()
    expect(request.mock.calls.some(([input]) => String(input).includes('/api/'))).toBe(false)
    await act(async () => root.unmount())
    container.remove()
  })

  it('shows pending alpha approval rather than a project or catalogue and allows account switching', async () => {
    window.history.replaceState({}, '', '/workspace/lab/project/paper')
    await prepareAccountCallback('https://sync.example.test')
    const request = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/config')) return jsonResponse({ oidc: { registrationEnabled: false } })
      if (url.endsWith('/token')) return jsonResponse({ access_token: 'pending-token', expires_in: 300 })
      return new Response(JSON.stringify({ error: { code: 'alpha_access_pending', message: 'Approval required.' } }), { status: 403 })
    })
    vi.stubGlobal('fetch', request)
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication collaboration={{ initialServiceUrl: 'https://sync.example.test' }} />))
    expect(container.querySelector('h1')?.textContent).toBe('Awaiting an invitation')
    expect(container.textContent).toContain('Your account is on the alpha waiting list.')
    expect(container.textContent).not.toContain('We’ll email you when access is granted.')
    expect(container.querySelector('a[href^="mailto:"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="editor"]')).toBeNull()
    expect(container.textContent).not.toContain('New draft')
    expect(request.mock.calls.filter(([input]) => String(input).includes('/api/')).map(([input]) => input)).toEqual(['https://sync.example.test/api/session', 'https://sync.example.test/api/account/identity'])
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label^="Account menu"]')!.click())
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Sign out')!.click())
    expect(container.querySelector('h1')?.textContent).toBe('Welcome to DraftMatter')
    expect(sessionStorage.length).toBe(0)
    await act(async () => root.unmount())
    container.remove()
  })

  it('shows the signed-out application workspace without the public marketing story', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))

    expect(container.querySelector('[data-testid="editor"]')).toBeNull()
    expect(container.querySelector('h1')?.textContent).toBe('Your papers')
    expect(container.textContent).toContain('Browser workspace')
    expect(container.textContent).toContain('New browser draft')
    expect(container.textContent).toContain('Try it')
    expect(container.textContent).toContain('Set up DraftMatter')
    expect(container.textContent).toContain('AI connections')
    expect(container.textContent).toContain('Account & collaboration')
    expect(container.textContent).toContain('Before using the hosted alpha, read the terms of use and privacy policy.')
    expect(container.textContent).toContain('Pre-production: data loss is possible. Keep independent backups of your work outside DraftMatter.')
    expect(container.querySelector('footer a[href="/legal/mentions-legales"]')).not.toBeNull()
    expect(container.querySelector('footer a[href="/legal/confidentialite"]')).not.toBeNull()
    expect(container.querySelector('footer a[href="/legal/conditions-utilisation"]')).not.toBeNull()
    expect(container.querySelector('.home-showcase')).toBeNull()
    expect(container.textContent).not.toContain('Your paper should be as reproducible as your research.')
    await act(async () => container.querySelector<HTMLAnchorElement>('footer a[href="/legal/conditions-utilisation"]')!.click())
    expect(window.location.pathname).toBe('/legal/conditions-utilisation')
    expect(container.querySelector('h1')?.textContent).toBe('Terms of use')
    const terms = container.querySelector('article')?.textContent ?? ''
    expect(terms).toContain('Testing and data loss')
    expect(terms).toMatch(/independent backups/i)
    expect(terms).toMatch(/outside (?:DraftMatter|the service)/i)
    expect(terms).not.toMatch(/Docker|PostgreSQL|\bS3\b|Keycloak|\bVPS\b/i)
    await act(async () => container.querySelector<HTMLButtonElement>('button')!.click())
    expect(container.querySelector('h1')?.textContent).toBe('Your papers')
    await act(async () => root.unmount())
    container.remove()
  })

  it('opens the public privacy document without authentication and returns to Home', async () => {
    window.history.replaceState({}, '', '/legal/confidentialite')
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))

    expect(container.querySelector('h1')?.textContent).toBe('Privacy policy')
    expect(container.querySelector('main')?.lang).toBe('en')
    expect(container.querySelector('[data-testid="editor"]')).toBeNull()
    expect(container.querySelector('.home-app-home')).toBeNull()
    expect(request).not.toHaveBeenCalled()
    const back = container.querySelector<HTMLButtonElement>('button')!
    await act(async () => back.click())
    expect(window.location.pathname).toBe('/')
    expect(container.querySelector('h1')?.textContent).toBe('Your papers')
    await act(async () => root.unmount())
  })

  it('shows a legal document even when the current URL carries an invitation', async () => {
    window.history.replaceState({}, '', '/legal/conditions-utilisation#dm-invite=private-invitation&dm-service=https%3A%2F%2Fcollaboration.example.test')
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))

    expect(container.querySelector('h1')?.textContent).toBe('Terms of use')
    expect(container.textContent).not.toContain('private-invitation')
    expect(container.querySelector('a[href*="private-invitation"]')).toBeNull()
    expect(window.location.hash).toBe('')
    const back = container.querySelector<HTMLButtonElement>('button')!
    await act(async () => back.click())
    expect(container.querySelector('h1')?.textContent).toBe('You have been invited to collaborate')
    const legalLinks = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/legal/"]')]
    expect(legalLinks).toHaveLength(3)
    for (const link of legalLinks) {
      expect(link.href).not.toContain('private-invitation')
    }
    await act(async () => legalLinks.find((link) => link.pathname === '/legal/confidentialite')!.click())
    expect(window.location.pathname).toBe('/legal/confidentialite')
    expect(container.querySelector('h1')?.textContent).toBe('Privacy policy')
    await act(async () => container.querySelector<HTMLButtonElement>('button')!.click())
    expect(window.location.pathname).toBe('/invite')
    expect(container.querySelector('h1')?.textContent).toBe('You have been invited to collaborate')
    await act(async () => root.unmount())
  })

  it.each([
    { reducedMotion: false, behavior: 'smooth' },
    { reducedMotion: true, behavior: 'auto' },
  ] as const)('scrolls the clearly named setup action to application setup with $behavior behavior', async ({ reducedMotion, behavior }) => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reducedMotion })))
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))
    const action = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Set up DraftMatter'))!
    await act(async () => action.click())

    expect(container.querySelector('#home-setup')).not.toBeNull()
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior, block: 'start' })
    await act(async () => root.unmount())
    container.remove()
  })

  it('offers app setup with a direct guided-tour action', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))

    const setup = container.querySelector<HTMLElement>('.home-app-setup')!
    expect(setup.textContent).toContain('Learn the workflow')
    expect(setup.textContent).toContain('How to use DraftMatter')
    expect(setup.textContent).toContain('Account & collaboration')
    const tourAction = [...setup.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Start guided tour'))!
    expect(tourAction.textContent).toContain('Start guided tour')
    await act(async () => tourAction.click())

    expect(window.location.pathname).toBe('/tutorial')
    expect(container.querySelector('[data-testid="editor"]')?.getAttribute('data-example-tour')).toBe('open')

    await act(async () => root.unmount())
  })

  it('opens the programming-languages guide from Home', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))

    const languages = [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Languages')!
    await act(async () => languages.click())

    expect(window.location.pathname).toBe('/languages')
    expect(container.querySelector('h1')?.textContent).toBe('Code that belongs to the project.')
    expect(container.textContent).toContain('Existing installations come first.')

    await act(async () => root.unmount())
  })

  it.each(['/draft', '/?example=complete', '/tutorial'])('returns from language help to the same mounted manuscript at %s', async (path) => {
    window.history.replaceState({}, '', path)
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))
    await waitFor(() => Boolean(container.querySelector('[data-testid="editor"]')))
    const editor = container.querySelector<HTMLElement>('[data-testid="editor"]')!
    const manuscript = container.querySelector<HTMLInputElement>('[aria-label="Mock manuscript"]')!
    manuscript.value = 'Work still in progress'
    const open = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Mock language guide')!
    await act(async () => open.click())

    expect(window.location.pathname).toBe('/languages')
    expect(container.querySelector('h1')?.textContent).toBe('Code that belongs to the project.')
    expect(editor.closest('[hidden]')).not.toBeNull()
    expect(editor.dataset.active).toBe('false')
    const back = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Back to manuscript')!
    await act(async () => back.click())

    expect(window.location.pathname + window.location.search).toBe(path)
    expect(container.querySelector('[data-testid="editor"]')).toBe(editor)
    expect(manuscript.value).toBe('Work still in progress')
    expect(editor.closest('[hidden]')).toBeNull()
    expect(editor.dataset.active).toBe('true')

    // Browser Back and Forward through the help route must preserve the editor too.
    await act(async () => {
      window.history.replaceState({}, '', '/languages')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(editor.closest('[hidden]')).not.toBeNull()
    await act(async () => {
      window.history.replaceState({}, '', path)
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(container.querySelector('[data-testid="editor"]')).toBe(editor)
    expect(manuscript.value).toBe('Work still in progress')
    expect(editor.closest('[hidden]')).toBeNull()
    await act(async () => root.unmount())
  })

  it.each(['/draft', '/?example=complete', '/tutorial'])('keeps unsaved manuscript state while visiting local author settings from %s', async (path) => {
    window.history.replaceState({}, '', path)
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))
    await waitFor(() => Boolean(container.querySelector('[data-testid="editor"]')))
    const editor = container.querySelector<HTMLElement>('[data-testid="editor"]')!
    const manuscript = container.querySelector<HTMLInputElement>('[aria-label="Mock manuscript"]')!
    manuscript.value = 'Unsaved manuscript changes'
    const open = [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Mock account settings')!
    await act(async () => open.click())
    expect(window.location.pathname).toBe('/settings/profile')
    expect(container.querySelector('h2')?.textContent).toBe('Author profile')
    expect(editor.closest('[hidden]')).not.toBeNull()
    expect(editor.dataset.active).toBe('false')
    await act(async () => container.querySelector<HTMLAnchorElement>('a[href="/settings/security"]')!.click())
    expect(container.textContent).toContain('Signing in is optional for local writing.')
    const back = [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Back to manuscript'))!
    await act(async () => back.click())
    expect(window.location.pathname + window.location.search).toBe(path)
    expect(container.querySelector('[data-testid="editor"]')).toBe(editor)
    expect(manuscript.value).toBe('Unsaved manuscript changes')
    expect(editor.closest('[hidden]')).toBeNull()
    await act(async () => {
      window.history.replaceState({}, '', '/settings/profile')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(editor.closest('[hidden]')).not.toBeNull()
    await act(async () => {
      window.history.replaceState({}, '', '/settings/data')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(container.textContent).toContain('Sign in to download your hosted account data')
    await act(async () => {
      window.history.replaceState({}, '', path)
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(container.querySelector('[data-testid="editor"]')).toBe(editor)
    expect(manuscript.value).toBe('Unsaved manuscript changes')
    expect(editor.closest('[hidden]')).toBeNull()
    await act(async () => root.unmount())
  })

  it('opens local author settings from Home without signing in', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))
    const profile = [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Author profile')!
    await act(async () => profile.click())
    expect(window.location.pathname).toBe('/settings/profile')
    expect(container.querySelector('h2')?.textContent).toBe('Author profile')
    expect(container.querySelector('[aria-label^="Account menu"]')).toBeNull()
    expect(container.textContent).toContain('without an account')
    await act(async () => root.unmount())
  })

  it('opens a fresh browser draft from the application home', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))
    const start = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('New browser draft'))!
    await act(async () => start.click())

    expect(window.location.pathname).toBe('/draft')
    expect(container.querySelector('[data-testid="editor"]')?.textContent).toBe('browser-new')
    await act(async () => root.unmount())
  })

  it('opens the anonymous example with a full document navigation instead of overwriting the browser draft', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))
    const example = [...container.querySelectorAll<HTMLAnchorElement>('a')].find((link) => link.textContent === 'Try it')!
    expect(example.getAttribute('href')).toBe('/demo')
    expect(container.querySelector('[data-testid="editor"]')).toBeNull()
    await act(async () => root.unmount())
  })

  it('keeps the demo disconnected after a same-document history change to an account route', async () => {
    window.history.replaceState({}, '', '/demo')
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))
    expect(container.querySelector('[data-testid="editor"]')?.textContent).toBe('complete-example')
    await act(async () => {
      window.history.pushState({}, '', '/workspace/private/project/private')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(container.querySelector('[data-testid="editor"]')?.textContent).toBe('complete-example')
    expect(request).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('offers one guided-tour action that opens the complete example', async () => {
    window.history.replaceState({}, '', '/learn')
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication />))

    expect(container.textContent).toContain('Start guided tour')
    expect(container.textContent).not.toContain('Open complete example')
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Start guided tour'))!.click())

    expect(window.location.pathname).toBe('/tutorial')
    expect(container.querySelector('[data-testid="editor"]')?.textContent).toBe('complete-example')
    expect(container.querySelector('[data-testid="editor"]')?.getAttribute('data-example-tour')).toBe('open')

    await act(async () => root.unmount())
  })

  it('preserves the signed-in Home as a task-focused draft catalogue', async () => {
    await prepareAccountCallback('http://127.0.0.1:4319')
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/token')) return jsonResponse({ access_token: 'short-lived-test-token', expires_in: 300 })
      if (url.endsWith('/api/session')) return jsonResponse({ userId: 'researcher-1', displayName: 'Ari Morgan' })
      if (url.endsWith('/api/workspaces')) {
        return jsonResponse({
          workspaces: [{ id: 'lab', name: 'Ecology lab', role: 'owner', createdAt: '2026-01-02T00:00:00.000Z' }],
        })
      }
      if (url.endsWith('/api/workspaces/lab/projects')) {
        return jsonResponse({
          projects: [{ id: 'canopy', workspaceId: 'lab', name: 'Canopy recovery paper', createdAt: '2026-01-03T00:00:00.000Z' }],
        })
      }
      if (url.endsWith('/api/onboarding')) {
        return jsonResponse({ completedTaskIds: ['create-or-open'], dismissed: true, updatedAt: '2026-01-04T00:00:00.000Z' })
      }
      return new Response(null, { status: 404 })
    }))

    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    await act(async () => root.render(<DraftMatterApplication collaboration={{ initialServiceUrl: 'http://127.0.0.1:4319' }} />))

    await waitFor(() => container.querySelector('.home-catalogue h1')?.textContent === 'Drafts')

    expect(container.querySelector('.home-catalogue h1')?.textContent).toBe('Drafts')
    expect(container.textContent).toContain('Canopy recovery paper')
    expect(container.textContent).toContain('New draft')
    expect(container.querySelector('.home-showcase')).toBeNull()
    expect(container.textContent).not.toContain('Your paper should be as reproducible as your research.')

    expect(container.querySelector('footer a[href="/legal/confidentialite"]')).not.toBeNull()

    await act(async () => root.unmount())
    container.remove()
  })
})
