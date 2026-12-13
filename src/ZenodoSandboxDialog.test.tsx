// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CollaborationServiceClient } from './collaboration/serviceClient'
import { createReviewChange } from './reviewOperations'
import { archiveLimit, publicationFiles, type PublicationFile } from './zenodoProjectFiles'
import { PublicationFileSelection, ZenodoSandboxDialog } from './ZenodoSandboxDialog'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(HTMLDialogElement.prototype, { showModal() {}, close() {} })
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function display(files: PublicationFile[], html = '') {
  const request = vi.fn(async () => Response.json({ available: true, connected: true, environment: 'production' }))
  const client = new CollaborationServiceClient('https://example.test', 'fixture', request)
  const paper = { title: 'Paper', authors: [], files, html, pending: [] }
  await act(async () => root.render(<ZenodoSandboxDialog client={client} paper={paper} onPublished={vi.fn()} review={vi.fn()} close={vi.fn()} />))
  return container.querySelector<HTMLButtonElement>('.zenodo-primary')!
}

function checkbox(path: string) {
  return [...container.querySelectorAll('label')].find(label => label.textContent?.includes(path))!.querySelector('input')!
}

it('keeps the archive meter concise in practice and shows public visibility only in the publishing dialog', async () => {
  const files = [{ path: 'input.csv', hint: 'Mentioned in the manuscript', size: 1024, read: async () => '' }]
  await act(async () => root.render(<PublicationFileSelection practice files={files} excluded={new Set()} setExcluded={vi.fn()} busy={false} />))
  expect(container.textContent).not.toMatch(/real deposit|public on Zenodo|bytes|32 MiB|online storage/i)
  expect(container.querySelector('.zenodo-size')?.textContent).toContain('1 KiB / 1 GB')
  expect(container.querySelector('meter')?.max).toBe(archiveLimit)
  expect(container.querySelector('meter')?.value).toBe(1024)
  expect(container.querySelector('summary')?.textContent).toBe('project.zip contents')
  await display(files)
  expect(container.textContent).toContain('Selected files will be public on Zenodo.')
  expect(container.textContent).not.toMatch(/bytes|32 MiB|online storage/i)
  expect(container.querySelector('.zenodo-metadata')?.textContent).toContain('PDF, HTML and project.zip')
  await act(async () => checkbox('input.csv').click())
  expect(container.querySelector('meter')?.value).toBe(0)
  expect(container.querySelector('.zenodo-contents')).toBeNull()
  expect(container.querySelector('.zenodo-metadata')?.textContent).toContain('PDF and HTML')
})

it('blocks oversize selections before downloads and recovers when enough files are removed', async () => {
  const read = vi.fn(async () => '')
  const publish = await display([archiveLimit + 1, 600_000_000, 500_000_000].map((size, i) => ({ path: 'input' + i + '.csv', hint: '', size, read })))
  expect(publish.disabled).toBe(true)
  expect(container.textContent).toContain('input0.csv exceeds 1 GB')
  await act(async () => checkbox('input0.csv').click())
  expect(container.textContent).toContain('1.1 GB / 1 GB')
  expect(container.textContent).toContain('1 GB in total')
  expect(publish.disabled).toBe(true)
  await act(async () => checkbox('input1.csv').click())
  expect(read).not.toHaveBeenCalled()
  expect(container.querySelector('[role=alert]')).toBeNull()
  expect(publish.disabled).toBe(false)
})

it('allows an archive above 16 MiB independently of the HTML budget', async () => {
  const read = vi.fn(async () => '')
  const mib = 1024 * 1024
  const publish = await display([{ path: 'input.csv', hint: '', size: 80 * mib, read }], 'x'.repeat(3 * mib))
  expect(publish.disabled).toBe(false)
  expect(container.textContent).toContain('80 MiB / 1 GB')
  expect(read).not.toHaveBeenCalled()
})

it('does not ask users to deselect files when the HTML alone is too large', async () => {
  const publish = await display([], 'x'.repeat(24 * 1024 * 1024))
  expect(container.textContent).toContain('exceed 24 MiB')
  expect(publish.disabled).toBe(true)
})

it('requires consent for open edits in an appendix and keeps sensitive files out of both bulk selections', async () => {
  const appendix = createReviewChange('An example.', { start: 3, end: 3, kind: 'insert', proposal: 'extra ', author: {id:'dm-author', name:'Ada'} })
  const files = await publicationFiles({ manuscript: 'paper.qmd', source: 'See appendix.md and participants.csv', resources: new Map([
    ['appendix.md', appendix.document.source], ['participants.csv', ''], ['notes.txt', ''],
  ]) })
  const publish = await display(files)
  expect(publish.disabled).toBe(true)
  expect(container.textContent).toContain('appendix.md (1)')
  expect(checkbox('participants.csv').checked).toBe(false)
  expect(checkbox('notes.txt').checked).toBe(true)
  await act(async () => checkbox('Include pending').click())
  expect(publish.disabled).toBe(false)
  await act(async () => checkbox('participants.csv').click())
  expect(container.textContent).toContain('1 potentially sensitive')
  expect(publish.disabled).toBe(true)
  for (const button of ['Select suggested only', 'Select all non-sensitive']) {
    await act(async () => [...container.querySelectorAll('button')].find(item => item.textContent === button)!.click())
    expect(checkbox('participants.csv').checked).toBe(false)
    expect(checkbox('notes.txt').checked).toBe(button === 'Select all non-sensitive')
  }
  await act(async () => checkbox('appendix.md').click())
  expect(container.querySelector('.zenodo-pending')).toBeNull()
  expect(publish.disabled).toBe(false)
})

it('lets the author cancel during verification without submitting a publication', async () => {
  const read = vi.fn((signal?: AbortSignal) => new Promise<Uint8Array>((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  const publish = await display([{ path: 'data.csv', hint: '', size: 40 * 1024 * 1024, read }])
  await act(async () => publish.click())
  expect(read).toHaveBeenCalledOnce()
  expect(container.textContent).toContain('Checking files')
  expect(container.querySelector('progress')?.max).toBe(40 * 1024 * 1024)
  expect(checkbox('data.csv').matches(':disabled')).toBe(true)
  await act(async () => container.querySelector<HTMLButtonElement>('.zenodo-actions button')!.click())
  expect(read.mock.calls[0][0]?.aborted).toBe(true)
  expect(container.textContent).toContain('Transfer cancelled')
  expect(checkbox('data.csv').matches(':disabled')).toBe(false)
  expect(container.querySelector('progress')).toBeNull()
})
