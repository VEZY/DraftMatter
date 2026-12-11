// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExampleTour } from './ExampleTour'

describe('complete example guided tour', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    container.innerHTML = '<article class="structured-manuscript"></article><button class="command-button"></button><button class="toolbar-cite-button"></button><button aria-label="Insert"></button><div class="toolbar-insert-menu"></div><button aria-label="Files"></button><button class="topbar-code-workspace"></button>'
    document.body.append(container)
    root = createRoot(container.appendChild(document.createElement('div')))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('walks through real controls and remains skippable', async () => {
    const close = vi.fn()
    await act(async () => root.render(<ExampleTour onClose={close} />))

    expect(container.textContent).toContain('Explore this paper')
    expect(container.querySelector('.structured-manuscript')?.classList).toContain('example-tour-target')

    const next = () => [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Next'))!
    await act(async () => next().click())
    expect(container.textContent).toContain('Find any tool in seconds')
    expect(container.textContent).toContain('Press ⌘P (Ctrl+P on Windows and Linux)')
    expect(container.querySelector('.command-button')?.classList).toContain('example-tour-target')
    for (const title of ['Write a section', 'Add an author', 'Add a citation']) {
      await act(async () => next().click())
      expect(container.querySelector('h2')?.textContent).toBe(title)
    }
    expect(container.textContent).toContain('Ctrl+Shift+C')
    expect(container.querySelector('.toolbar-cite-button')?.classList).toContain('example-tour-target')
    await act(async () => next().click())
    expect(container.querySelector('h2')?.textContent).toBe('Find Insert in the writing tools')
    await act(async () => next().click())
    expect(container.querySelector('h2')?.textContent).toBe('Add figures, tables, and equations')
    expect(container.querySelector('.toolbar-insert-menu')?.classList).toContain('example-tour-target')

    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Skip guided tour"]')!.click())
    expect(close).toHaveBeenCalledOnce()
  })
})
