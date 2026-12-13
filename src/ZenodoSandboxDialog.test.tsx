// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CollaborationServiceClient } from './collaboration/serviceClient'
import { createReviewChange } from './reviewOperations'
import { publicationFiles, type PublicationFile } from './zenodoProjectFiles'
import { ZenodoSandboxDialog } from './ZenodoSandboxDialog'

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

it('blocks oversize selections before downloads and recovers when enough files are removed', async () => {
  const read = vi.fn(async () => '')
  const publish = await display([17, 9, 9].map((size, i) => ({ path: 'input' + i + '.md', hint: '', size: size * 1024 * 1024, read })))
  expect(publish.disabled).toBe(true)
  expect(container.textContent).toContain('input0.md exceeds 16 MiB')
  await act(async () => checkbox('input0.md').click())
  expect(container.textContent).toContain('18 MiB / 16 MiB')
  expect(container.textContent).toContain('16 MiB in total')
  expect(publish.disabled).toBe(true)
  expect(read).not.toHaveBeenCalled()
  await act(async () => checkbox('input1.md').click())
  expect(read).toHaveBeenCalledOnce()
  expect(container.querySelector('[role=alert]')).toBeNull()
  expect(publish.disabled).toBe(false)
})

it('flags the encoded upload limit before reading a large data file even when the file quota fits', async () => {
  const read = vi.fn(async () => '')
  const mib = 1024 * 1024
  const publish = await display([{ path: 'input.csv', hint: '', size: 16 * mib, read }], 'x'.repeat(3 * mib))
  expect(container.textContent).toContain('exceeds 24 MiB')
  expect(publish.disabled).toBe(true)
  expect(read).not.toHaveBeenCalled()
  await act(async () => checkbox('input.csv').click())
  expect(container.querySelector('[role=alert]')).toBeNull()
  expect(publish.disabled).toBe(false)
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
