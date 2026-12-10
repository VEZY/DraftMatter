// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { saveSavedPublicationProfile } from './publicationProfile'
import { updatePublicationAuthorDetails } from './publicationMetadata'

describe('focused authoring workspace', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let originalScrollIntoView: PropertyDescriptor | undefined

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  })

  it('shows margin comments by default while computation details stay closed', async () => {
    await act(async () => root.render(<App />))

    expect(container.querySelector<HTMLElement>('.review-margin')?.hidden).toBe(false)
    expect(container.querySelector('.portable-comment-bubble')).not.toBeNull()
    expect(container.querySelector('.review-panel-header')).toBeNull()
    expect(container.querySelector('.review-display-options-popover')).toBeNull()
    expect(container.querySelector<HTMLElement>('.code-workspace-drawer')).toBeNull()
    expect(container.querySelector('article.manuscript [aria-label="Code and computation"]')).toBeNull()
    expect(container.querySelector('.topbar-actions [aria-label="Open browser view-only code and desktop instructions"]')).not.toBeNull()
    expect(container.querySelector('.format-toolbar [aria-label="Open Code and computation"]')).toBeNull()
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open browser view-only code and desktop instructions"]')!.click())
    expect(container.querySelector<HTMLElement>('.code-workspace-drawer')).not.toBeNull()
  })

  it('can hide comments and reopen them from their text without a review pane', async () => {
    await act(async () => root.render(<App />))
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Hide comments"]')!.click())
    expect(container.querySelector<HTMLElement>('.review-margin')?.hidden).toBe(true)
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open comment at this text"]')!.click())
    expect(container.querySelector<HTMLElement>('.review-margin')?.hidden).toBe(false)
    expect(container.querySelector('.portable-comment-bubble')).not.toBeNull()
  })

  it('leaves the margin empty for a paper without feedback and groups review options beside tracking in the header', async () => {
    localStorage.setItem('draftmatter.structured-source.v1', '# A quiet manuscript\n\nA paragraph without feedback.\n')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    await act(async () => root.render(<App />))
    expect(container.querySelector<HTMLElement>('.review-margin')?.hidden).toBe(true)
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Review options"]')!.click())
    expect(container.querySelector('.topbar .review-controls [role="dialog"][aria-label="Review options"] [role="switch"]')).not.toBeNull()
    expect(container.querySelector('.format-toolbar [aria-label="Review options"]')).toBeNull()
    expect(container.querySelector('.review-display-options-popover label')?.textContent).toContain('Filter changes and comments by author')
  })

  it('enters a manuscript-only focus mode and leaves it with Escape', async () => {
    await act(async () => root.render(<App />))
    await act(async () => container.querySelector<HTMLButtonElement>('.project-switcher')!.click())
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Enter focus mode"]')!.click())

    expect(container.querySelector('.app-shell')?.classList.contains('focus-mode')).toBe(true)
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Leave focus mode"]')).not.toBeNull()
    await act(async () => globalThis.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(container.querySelector('.app-shell')?.classList.contains('focus-mode')).toBe(false)
  })

  it('groups secondary insertions under one toolbar control', async () => {
    await act(async () => root.render(<App />))
    expect([...container.querySelectorAll('.format-toolbar button[aria-label^="Insert "]')].map((button) => button.getAttribute('aria-label'))).toEqual(['Insert citation'])
    await act(async () => container.querySelector<HTMLButtonElement>('.toolbar-insert-button')!.click())
    const labels = [...container.querySelectorAll('.toolbar-insert-menu strong')].map((item) => item.textContent)
    expect(labels).toEqual(['Figure', 'Table', 'Equation', 'Cross-reference', 'Computed value', 'Reproducible figure', 'Reproducible table'])
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open browser view-only code and desktop instructions"]')!.click())
    expect(container.querySelector('.code-workspace-drawer')?.textContent).toContain('Open this portable manuscript as a DraftMatter desktop project')
    expect(container.querySelector('.code-workspace-drawer')?.textContent).toContain('Open project folder…')
  })

  it('opens an in-app dialog from the link toolbar button', async () => {
    await act(async () => root.render(<App />))
    const button = container.querySelector<HTMLButtonElement>('.format-toolbar [aria-label="Add link"]')!

    expect(button.getAttribute('aria-expanded')).toBe('false')
    await act(async () => button.click())

    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('[role="dialog"][aria-labelledby="add-link-title"]')).not.toBeNull()
    expect(document.activeElement).toBe(container.querySelector('[aria-labelledby="add-link-title"] input'))
  })

  it('fills a new browser paper with the saved publication profile', async () => {
    saveSavedPublicationProfile(localStorage, { name: 'Camille Demo', affiliations: ['Research institute', 'University laboratory'] })
    await act(async () => root.render(<App initialExperience="browser-new" />))
    const byline = container.querySelector('[aria-label="Publication authors and affiliations"]')!
    expect(byline.textContent).toContain('Camille Demo')
    expect(byline.textContent).toContain('Research institute')
    expect(byline.textContent).toContain('University laboratory')
  })

  it('keeps existing paper affiliations until the author explicitly applies their saved profile', async () => {
    const source = updatePublicationAuthorDetails('# A manuscript\n\nSome text.\n', [{ name: 'Camille Demo', affiliations: ['Previous institute'] }])
    localStorage.setItem('draftmatter.structured-source.v1', source)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    saveSavedPublicationProfile(localStorage, { name: 'Camille Demo', affiliations: ['Current institute'] })
    await act(async () => root.render(<App />))
    expect(container.querySelector('[aria-label="Publication authors and affiliations"]')?.textContent).toContain('Previous institute')
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label^="Manage manuscript authors"]')!.click())
    const useProfile = [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Use my profile')!
    await act(async () => useProfile.click())
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Author 1 affiliations"]')?.value).toBe('Current institute')
    expect(container.querySelector('[aria-label="Publication authors and affiliations"]')?.textContent).toContain('Previous institute')
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Save authors')!.click())
    expect(container.querySelector('[aria-label="Publication authors and affiliations"]')?.textContent).toContain('Current institute')
    expect(container.querySelector('[aria-label="Publication authors and affiliations"]')?.textContent).not.toContain('Previous institute')
  })

  it('does not autofill a later imported manuscript when a profile arrives', async () => {
    await act(async () => root.render(<App initialExperience="browser-new" />))
    const file = new File(['# Imported paper\n\nImported body.\n'], 'imported.md', { type: 'text/markdown' })
    Object.defineProperty(file, 'text', { value: async () => '# Imported paper\n\nImported body.\n' })
    const input = container.querySelector<HTMLInputElement>('[aria-label="Open portable manuscript"]')!
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await vi.waitFor(() => expect(localStorage.getItem('draftmatter.structured-source.v1')).toContain('Imported body.'))
    })
    await act(async () => { saveSavedPublicationProfile(localStorage, { name: 'Camille Demo', affiliations: ['Research institute'] }) })
    expect(container.querySelector('.ProseMirror')?.textContent).toContain('Imported body.')
    expect(container.querySelector('[aria-label="Publication authors and affiliations"]')?.textContent ?? '').not.toContain('Camille Demo')
  })

  it.each(['metaKey', 'ctrlKey'])('opens the link dialog with %s + K from the manuscript', async (modifier) => {
    await act(async () => root.render(<App />))
    const editor = container.querySelector<HTMLElement>('.structured-manuscript-editor .ProseMirror')!
    const shortcut = new KeyboardEvent('keydown', { key: 'k', [modifier]: true, bubbles: true, cancelable: true })
    await act(async () => editor.dispatchEvent(shortcut))

    expect(shortcut.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(container.querySelector('[aria-labelledby="add-link-title"] input'))
  })

  it('leaves link shortcuts in embedded text fields alone', async () => {
    await act(async () => root.render(<App />))
    const editor = container.querySelector<HTMLElement>('.structured-manuscript-editor .ProseMirror')!
    const input = document.createElement('input')
    editor.append(input)
    const shortcut = new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true })
    await act(async () => input.dispatchEvent(shortcut))
    expect(shortcut.defaultPrevented).toBe(false)
    expect(container.querySelector('[aria-labelledby="add-link-title"]')).toBeNull()
    input.remove()
  })
})
