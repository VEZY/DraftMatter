import { expect, it, vi } from 'vitest'
import { projectFilePartHash } from './collaboration/projectFileClient'
import { PROJECT_FILE_CHUNK_BYTES as chunk } from './collaboration/projectFiles'
import { CollaborationServiceClient } from './collaboration/serviceClient'
import { desktopHost } from './desktopHost'
import { preparePublicationFiles, publicationFiles } from './zenodoProjectFiles'
import { publishWithProject, type DepositProgress } from './zenodoUpload'
import { createStoredZip, crc32 } from './zipArchive'

const paper = { title: 'Paper', html: '<p>Draft</p>', authors: [] }
const id = 'a'.repeat(64)
const path = 'data/étude.csv'
const start = '/api/account/zenodo/uploads'
const upload = start + '/' + id
const bytes = (size: number) => new Uint8Array(size).fill(97)

it('verifies and stages a large desktop dataset, retries one part and publishes exactly the selected ZIP', async ({ onTestFinished }) => {
  const input = bytes(2 * chunk + 1024 * 1024)
  input[chunk] = 98
  const parts = [input.slice(0, chunk), input.slice(chunk, chunk * 2), input.slice(2 * chunk)]
  const info = { path, bytes: input.length, modifiedMs: 42 }
  onTestFinished(() => { vi.restoreAllMocks() })
  vi.spyOn(desktopHost, 'listProjectFiles').mockResolvedValue({ files: [info], truncated: false })
  vi.spyOn(desktopHost, 'inspectProjectSyncFiles').mockResolvedValue([{
    ...info, hash: await projectFilePartHash(input), partHashes: await Promise.all(parts.map(projectFilePartHash)), exists: true, tooLarge: false,
  }])
  const partReads = vi.spyOn(desktopHost, 'readProjectSyncPart').mockImplementation(async (_, __, ___, ____, index) => parts[index - 1])
  const files = await publicationFiles({ manuscript: 'paper.qmd', source: 'Paper', root: '/example', resources: new Map([['exclude.csv', 'hidden']]) })
  const selected = await preparePublicationFiles(files.filter(file => file.path !== 'exclude.csv'))
  const expected = createStoredZip([{ name: 'paper.qmd', bytes: 'Paper' }, { name: path, bytes: input }])
  const received = new Uint8Array(expected.length)
  const requests: string[] = []
  const progress: DepositProgress[] = []
  const client = new CollaborationServiceClient('https://example.test', 'fixture', async (url, init) => {
    const route = new URL(String(url)).pathname
    const headers = new Headers(init?.headers)
    expect(headers.get('authorization')).toBe('Bearer fixture')
    requests.push(route)
    if (route === start) {
      expect(JSON.parse(String(init?.body))).toEqual({ size: expected.length })
      return Response.json({ id })
    }
    if (init?.method === 'PUT') {
      const part = init.body as Uint8Array
      const index = Number(route.split('/').pop()) - 1
      expect(part.length).toBe(Math.min(chunk, expected.length - index * chunk))
      expect(headers.get('x-draftmatter-sha256')).toBe(await projectFilePartHash(part))
      if (requests.length === 3) return new Response(null, { status: 503 })
      received.set(part, index * chunk)
      return new Response(null, { status: 204 })
    }
    expect(JSON.parse(String(init?.body))).toEqual({ ...paper, projectUploadId: id })
    return Response.json({ doi: 'test' })
  })
  const result = await publishWithProject(client, paper, selected, false, new AbortController().signal, event => progress.push(event))
  expect(result.doi).toBe('test')
  expect(requests).toEqual([start, ...[1, 2, 2, 3].map(n => upload + '/parts/' + n), '/api/account/zenodo/publish'])
  expect(partReads.mock.calls.map(call => call[4])).toEqual([1, 2, 3, 1, 2, 3])
  expect(await projectFilePartHash(received)).toBe(await projectFilePartHash(expected))
  expect(progress.filter(p => p.phase === 'uploading').map(p => p.completed)).toEqual([0, chunk, 2 * chunk, expected.length])
  expect(progress.at(-1)?.phase).toBe('publishing')
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
}, 15000)

it('blocks a credential spanning two reads before any network call', async () => {
  const input = bytes(chunk + 64)
  input.set(new TextEncoder().encode('-----BEGIN PRIVATE KEY-----'), chunk - 12)
  const request = vi.fn<typeof fetch>()
  const client = new CollaborationServiceClient('https://example.test', 'fixture', request)
  const files = [{ path, pending: 0, hint: '', size: input.length, read: async () => input }]
  await expect(publishWithProject(client, paper, files, false, new AbortController().signal, () => {})).rejects.toThrow('credential')
  expect(request).not.toHaveBeenCalled()
})

it.each(['cancel', 'edit'])('discards an unfinished upload after %s and never submits a deposit', async action => {
  const controller = new AbortController()
  const input = bytes(chunk + 64)
  const files = [{ path, pending: 0, hint: '', size: input.length, read: async () => input }]
  const methods: string[] = []
  const client = new CollaborationServiceClient('https://example.test', 'fixture', async (url, init) => {
    methods.push(init!.method!)
    if (init?.method === 'DELETE') {
      expect(new URL(String(url)).pathname).toBe(upload)
      expect(init.signal?.aborted).toBe(false)
    }
    return Response.json({ id })
  })
  const result = publishWithProject(client, paper, files, false, controller.signal, p => {
    if (p.phase === 'uploading' && p.completed === chunk) {
      if (action === 'cancel') controller.abort()
      else input[chunk] = 99
    }
  })
  await expect(result).rejects.toThrow(action === 'cancel' ? /abort/i : /File changed/)
  expect(methods).toEqual(['POST', 'PUT', 'DELETE'])
})

it('reads only the selected current online version by part and refuses a damaged part before staging', async () => {
  const first = bytes(chunk)
  const last = bytes(4)
  const parts = await Promise.all([first, last].map(async (part, i) => ({
    size: part.length, partNumber: i + 1, sha256: await projectFilePartHash(part),
  })))
  const online = { id: 'current', path, size: chunk + 4, chunkSize: chunk, parts, mediaType: 'text/csv', createdBy: 'alice', createdAt: '2025' }
  const reads: string[] = []
  const client = new CollaborationServiceClient('https://example.test', 'fixture', async url => {
    const route = new URL(String(url)).pathname
    if (route.endsWith('/files')) return Response.json({
      files: [online, { ...online, id: 'older', createdAt: '2024' }, { ...online, id: 'removed', path: 'removed.csv' }],
      heads: [{ path, versionId: 'current', deleted: false }, { path: 'removed.csv', versionId: 'removed', deleted: true }],
      uploads: [], quota: { usedBytes: online.size, reservedBytes: 0, limitBytes: 1_000_000_000 },
    })
    reads.push(route.split('/files/').pop()!)
    const index = Number(route.split('/').pop()) - 1
    return new Response(index ? new Uint8Array(4) : first, { headers: { 'x-draftmatter-sha256': parts[index].sha256 } })
  })
  const files = await publicationFiles({
    manuscript: 'paper.qmd', source: 'Paper', resources: new Map(),
    remote: { client, workspace: { id: 'w', role: 'owner', name: 'Lab', createdAt: '' }, projectId: 'p', currentUserId: 'alice' },
  })
  expect(files.map(file => file.path)).toEqual(['paper.qmd', path])
  const selected = await preparePublicationFiles(files)
  expect(reads).toEqual([])
  await expect(publishWithProject(client, paper, selected, false, new AbortController().signal, () => {})).rejects.toThrow('integrity check')
  expect(reads).toEqual(['current/parts/1', 'current/parts/2'])
})
