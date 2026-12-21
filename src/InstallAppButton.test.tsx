// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { desktopHost } from './desktopHost'
import { InstallAppButton } from './InstallAppButton'
import { captureAppInstallPrompt, mobilePlatform } from './webAppInstall'

vi.mock('./desktopHost', () => ({ desktopHost: { available: false } }))

describe('installing DraftMatter on a phone', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let cleanup: () => void
  const ios = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1 Version/26.0 Mobile/15E148 Safari/604.1'
  const render = () => act(async () => root.render(<InstallAppButton />))
  const tap = () => act(async () => container.querySelector('button')!.click())
  const instructions = () => document.querySelector('dialog.dm-install[open]')

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('navigator', { userAgent: 'Android Chrome/128.0' })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    cleanup = captureAppInstallPrompt()
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    cleanup()
    vi.unstubAllGlobals()
    desktopHost.available = false
    history.replaceState(null, '', '/')
  })

  it('explains the manual share action on iPhone and iPadOS, including desktop-mode Safari', async () => {
    vi.stubGlobal('navigator', { userAgent: ios })
    await render()
    await tap()
    expect(instructions()?.textContent).toContain('Share')
    expect(instructions()?.textContent).toContain('Add to Home Screen')
    expect(instructions()?.textContent).toContain('Open as Web App')
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Close install instructions"]')!.click())
    expect(instructions()).toBeNull()
    vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: 'Macintosh Safari/604.1', maxTouchPoints: 5 })
    expect(mobilePlatform()).toBe('ios')
  })

  it('only copies the app origin when moving from an embedded browser to Safari', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    history.replaceState(null, '', '/invite?token=private#secret')
    vi.stubGlobal('navigator', { userAgent: ios + ' Instagram', clipboard: { writeText } })
    await render()
    await tap()
    await act(async () => document.querySelector<HTMLButtonElement>('.dm-install-switch button')!.click())
    expect(writeText).toHaveBeenCalledWith(location.origin + '/')
    expect(instructions()?.textContent).not.toContain('private')
  })

  it('uses the deferred Android prompt on tap only, even when it arrived before mounting', async () => {
    const prompt = vi.fn().mockResolvedValue({ outcome: 'dismissed' })
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt })
    window.dispatchEvent(event)
    await render()
    expect(event.defaultPrevented).toBe(true)
    expect(prompt).not.toHaveBeenCalled()
    await tap()
    expect(prompt).toHaveBeenCalledOnce()
    expect(instructions()).toBeNull()
    await tap()
    expect(prompt).toHaveBeenCalledOnce()
    expect(instructions()?.textContent).toContain('Add to Home screen')
    await act(async () => { window.dispatchEvent(new Event('appinstalled')) })
    expect(instructions()).toBeNull()
    expect(container.querySelector('button')).toBeNull()
  })

  it('offers the browser prompt if it becomes available while reading instructions', async () => {
    await render()
    await tap()
    const prompt = vi.fn().mockResolvedValue({ outcome: 'accepted' })
    await act(async () => { window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt })) })
    expect(prompt).not.toHaveBeenCalled()
    await act(async () => document.querySelector<HTMLButtonElement>('.dm-install-body > button')!.click())
    expect(prompt).toHaveBeenCalledOnce()
    expect(container.querySelector('button')).toBeNull()
  })

  it('calls navigator.install directly from a tap and respects cancellation', async () => {
    const install = vi.fn().mockRejectedValueOnce(new DOMException('Dismissed', 'AbortError')).mockResolvedValue({})
    vi.stubGlobal('navigator', { userAgent: 'Android', install })
    await render()
    await tap()
    expect(install).toHaveBeenCalledOnce()
    expect(instructions()).toBeNull()
    await tap()
    expect(container.querySelector('button')).toBeNull()
  })

  it('falls back to instructions if the browser blocks installation', async () => {
    const install = vi.fn().mockRejectedValue(new DOMException('Blocked', 'NotAllowedError'))
    vi.stubGlobal('navigator', { userAgent: 'Android', install })
    await render()
    await tap()
    expect(instructions()?.textContent).toContain('Add to Home screen')
    expect(instructions()?.textContent).not.toContain('Install now')
  })

  it('keeps installation out of standalone, Apple home screen and desktop app windows', async () => {
    desktopHost.available = true
    await render()
    expect(container.querySelector('button')).toBeNull()
    desktopHost.available = false
    vi.stubGlobal('navigator', { userAgent: ios, standalone: true })
    await render()
    expect(container.querySelector('button')).toBeNull()
    vi.stubGlobal('navigator', { userAgent: 'Android' })
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' }))
    await render()
    expect(container.querySelector('button')).toBeNull()
  })
})
