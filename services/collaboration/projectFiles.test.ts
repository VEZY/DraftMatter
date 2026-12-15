import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Pool } from 'pg'
import { DataType, newDb } from 'pg-mem'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROJECT_FILE_CHUNK_BYTES, PROJECT_FILE_PREVIEW_MAX_BYTES, PROJECT_FILE_QUOTA_BYTES } from '../../src/collaboration/projectFiles'
import { runCollaborationMigrations } from './migrations'
import { accountExport } from './accountExport'
import { MemoryObjectStorage } from './objectStorage'
import { PostgresWorkspaceService } from './postgresWorkspaceService'
import { PostgresProjectFileService, validateProjectFilePath } from './projectFiles'
import { MemoryProjectFileStorage } from './projectFileStorage'

const scope = { workspaceId: 'forest', projectId: 'paper' }
const otherScope = { workspaceId: 'other', projectId: 'paper' }
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

async function fixture(storage = new MemoryProjectFileStorage(), totalQuotaBytes?: number, migrationsThrough?: string) {
  const memory = newDb({ autoCreateForeignKeyIndices: true, noAstCoverageCheck: true })
  memory.public.registerOperator({ operator: '~', left: DataType.text, right: DataType.text, returns: DataType.bool, implementation: (value, pattern) => new RegExp(pattern).test(value) })
  memory.public.registerFunction({ name: 'pg_advisory_xact_lock', args: [DataType.integer, DataType.integer], returns: DataType.integer, implementation: () => 1 })
  memory.public.registerFunction({ name: 'char_length', args: [DataType.text], returns: DataType.integer, implementation: (value) => value.length })
  const adapter = memory.adapters.createPg(), pool = new adapter.Pool()
  cleanups.push(() => pool.end())
  let migrations: string | undefined
  if (migrationsThrough) {
    migrations = await mkdtemp(join(tmpdir(), 'draftmatter-sync-migration-'))
    cleanups.push(() => rm(migrations!, { recursive: true, force: true }))
    const original = new URL('./migrations/', import.meta.url)
    for (const name of await readdir(original)) {
      if (/^\d+_[a-z0-9_]+\.sql$/.test(name) && name.slice(0, name.indexOf('_')) <= migrationsThrough) await writeFile(join(migrations, name), await readFile(new URL(name, original)))
    }
  }
  await runCollaborationMigrations(pool, migrations)
  let now = Date.parse('2026-11-11T12:00:00Z'), nextId = 0
  const workspaces = new PostgresWorkspaceService({ pool, identity: { async verify(token) { return { userId: token, sessionId: `session-${token}`, email: `${token}@example.test` } } } })
  if (migrationsThrough) {
    await pool.query("INSERT INTO draftmatter_users(id) VALUES ('owner'),('editor'),('reader')")
    await pool.query('INSERT INTO draftmatter_workspaces(id,name) VALUES ($1,$1),($2,$2)', [scope.workspaceId, otherScope.workspaceId])
    await pool.query('INSERT INTO draftmatter_entitlements(workspace_id) VALUES ($1),($2)', [scope.workspaceId, otherScope.workspaceId])
    await pool.query("INSERT INTO draftmatter_projects(workspace_id,id,name) VALUES ($1,'paper','Canopy response'),($2,'paper','Canopy response')", [scope.workspaceId, otherScope.workspaceId])
    await pool.query("INSERT INTO draftmatter_memberships(workspace_id,user_id,role) VALUES ($1,'owner','owner'),($2,'owner','owner'),($1,'editor','editor'),($1,'reader','viewer')", [scope.workspaceId, otherScope.workspaceId])
  } else {
    for (const workspaceId of [scope.workspaceId, otherScope.workspaceId]) {
      await workspaces.createWorkspace('owner', { id: workspaceId, name: workspaceId })
      await workspaces.createProject('owner', workspaceId, { id: 'paper', name: 'Canopy response' })
    }
    for (const [user, role] of [['editor', 'editor'], ['reader', 'viewer']] as const) {
      const invitation = await workspaces.createInvitation('owner', scope.workspaceId, { role })
      await workspaces.acceptInvitation(user, invitation.token)
    }
  }
  const authorization = { authorizeProject: (...args: Parameters<typeof workspaces.authorizeProjectFileTransfer>) => workspaces.authorizeProjectFileTransfer(...args) }
  const makeService = (database: Pick<Pool, 'connect' | 'query'> = pool) => new PostgresProjectFileService({ pool: database, storage, authorization, clock: () => now, idFactory: () => String(++nextId), totalQuotaBytes })
  const files = makeService()
  const upload = async (bytes: Uint8Array, path = 'data/observations.csv', token = 'owner') => {
    const created = await files.begin(token, scope, { path, size: bytes.length, mediaType: 'text/csv' })
    for (let offset = 0, number = 1; offset < bytes.length; offset += PROJECT_FILE_CHUNK_BYTES, number++) {
      const part = bytes.subarray(offset, offset + PROJECT_FILE_CHUNK_BYTES)
      await files.putPart(token, scope, created.id, number, part, sha(part))
    }
    return files.complete(token, scope, created.id)
  }
  return { pool, storage, workspaces, files, makeService, upload, advance: (ms: number) => { now += ms } }
}

describe('durable shared project files', () => {
  it('pins only the invited versions, without exposing other files, uploads, updated heads or project history', async () => {
    const { pool, workspaces, files, upload } = await fixture()
    const pinned = await upload(Uint8Array.of(1, 2, 3))
    const hidden = await upload(Uint8Array.of(4, 5), 'unshared.csv')
    const grant = await workspaces.createReviewerInvitation('owner', scope.workspaceId, scope.projectId,
      { email: 'guest@example.test', accessDays: 14, fileIds: [pinned.id] })
    const newer = await upload(Uint8Array.of(6))
    await files.begin('owner', scope, { path: 'preparing.csv', size: 99, mediaType: 'text/csv' })
    await workspaces.acceptInvitation('guest', grant.token)
    expect(await files.list('guest', scope)).toEqual({
      files: [pinned], heads: [{ path: pinned.path, versionId: pinned.id, deleted: false }], uploads: [],
      quota: { limitBytes: PROJECT_FILE_QUOTA_BYTES, usedBytes: pinned.size, reservedBytes: 0 },
    })
    expect((await files.readPreview('guest', scope, pinned.id, 2)).bytes).toEqual(Uint8Array.of(1, 2))
    expect((await files.readPart('guest', scope, pinned.id, 1)).bytes).toEqual(Uint8Array.of(1, 2, 3))
    for (const id of [hidden.id, newer.id]) {
      await expect(files.readPreview('guest', scope, id, 100)).rejects.toMatchObject({ status: 404 })
      await expect(files.readPart('guest', scope, id, 1)).rejects.toMatchObject({ status: 404 })
    }
    await expect(files.deleteVersion('guest', scope, pinned.id)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(files.list('guest', otherScope)).rejects.toMatchObject({ code: 'not-found' })
    // The account archive reads the complete project history via direct SQL.
    // Only the account records themselves are stubbed (pg-mem has no REPEATABLE READ).
    vi.spyOn(workspaces, 'exportAccount').mockResolvedValue({})
    const archive = await accountExport(pool, workspaces, new MemoryObjectStorage(), files)('guest')
    expect((await new Response(archive).text()).trim().split('\n').map(line => JSON.parse(line).type)).toEqual(['account', 'complete'])
    await files.deleteVersion('owner', scope, pinned.id)
    expect(await files.list('guest', scope)).toMatchObject({ files: [], heads: [], uploads: [], quota: { usedBytes: 0 } })
    await workspaces.revokeReviewerInvitation('owner', scope.workspaceId, scope.projectId, grant.invitation.id)
    await expect(files.list('guest', scope)).rejects.toMatchObject({ code: 'not-found' })
  })

  it('shares no project files when a reviewer was invited without an attachment', async () => {
    const { files, workspaces, upload } = await fixture()
    const file = await upload(Uint8Array.of(1))
    const grant = await workspaces.createReviewerInvitation('owner', scope.workspaceId, scope.projectId,
      { email: 'guest@example.test', accessDays: 14 })
    await workspaces.acceptInvitation('guest', grant.token)
    expect(await files.list('guest', scope)).toMatchObject({ files: [], heads: [], uploads: [], quota: { usedBytes: 0, reservedBytes: 0 } })
    await expect(files.readPreview('guest', scope, file.id, 1)).rejects.toMatchObject({ status: 404 })
    await expect(files.readPart('guest', scope, file.id, 1)).rejects.toMatchObject({ status: 404 })
  })

  it('bounds larger previews to 32 MiB and verifies each 8 MiB storage part before returning bytes', async () => {
    const { files, storage, upload } = await fixture()
    const bytes = new Uint8Array(PROJECT_FILE_PREVIEW_MAX_BYTES + 17).fill(9)
    const file = await upload(bytes, 'references/large.pdf')
    const reads = vi.spyOn(storage, 'readPart')
    const preview = await files.readPreview('reader', scope, file.id, PROJECT_FILE_PREVIEW_MAX_BYTES)
    expect(preview.bytes.length).toBe(PROJECT_FILE_PREVIEW_MAX_BYTES)
    expect(preview.sha256).toBe(sha(bytes.subarray(0, PROJECT_FILE_PREVIEW_MAX_BYTES)))
    expect(preview.size).toBe(bytes.length)
    expect(reads.mock.calls.map(([, start, size]) => [start, size])).toEqual([0, 1, 2, 3].map((index) => [index * PROJECT_FILE_CHUNK_BYTES, PROJECT_FILE_CHUNK_BYTES]))
    reads.mockClear()
    expect((await files.readPreview('reader', scope, file.id, PROJECT_FILE_CHUNK_BYTES + 5)).bytes.length).toBe(PROJECT_FILE_CHUNK_BYTES + 5)
    expect(reads).toHaveBeenCalledTimes(2)
    reads.mockResolvedValueOnce(bytes.subarray(0, PROJECT_FILE_CHUNK_BYTES)).mockResolvedValueOnce(new Uint8Array(PROJECT_FILE_CHUNK_BYTES).fill(99))
    await expect(files.readPreview('reader', scope, file.id, PROJECT_FILE_CHUNK_BYTES + 5)).rejects.toMatchObject({ code: 'integrity-error' })
    await expect(files.readPreview('reader', scope, file.id, PROJECT_FILE_PREVIEW_MAX_BYTES + 1)).rejects.toMatchObject({ code: 'invalid-preview-limit' })
  })

  it('resumes out-of-order parts after service restart, retries idempotently and retains every immutable version', async () => {
    const { files, makeService, storage } = await fixture()
    const first = new Uint8Array(PROJECT_FILE_CHUNK_BYTES).fill(17), last = new Uint8Array([3, 4, 5])
    const created = await files.begin('editor', scope, { path: 'data/measurements.csv', size: first.length + last.length, mediaType: 'text/csv' })
    expect(await files.begin('editor', scope, { path: created.path, size: created.size, mediaType: created.mediaType })).toMatchObject({ id: created.id })
    await files.putPart('editor', scope, created.id, 2, last, sha(last))
    const restarted = makeService()
    expect((await restarted.getUpload('editor', scope, created.id)).parts).toEqual([{ partNumber: 2, size: 3, sha256: sha(last) }])
    await restarted.putPart('editor', scope, created.id, 1, first, sha(first))
    const sends = vi.spyOn(storage, 'putPart')
    await restarted.putPart('editor', scope, created.id, 1, first, sha(first))
    expect(sends).not.toHaveBeenCalled()
    const version = await restarted.complete('editor', scope, created.id)
    expect(version.id).toBe(created.id)
    expect(version.parts.map((part) => part.partNumber)).toEqual([1, 2])
    expect(await restarted.complete('editor', scope, created.id)).toEqual(version)
    expect((await restarted.getUpload('editor', scope, created.id)).status).toBe('completed')
    expect((await restarted.readPart('reader', scope, created.id, 1)).sha256).toBe(sha(first))
    expect((await restarted.readPart('reader', scope, created.id, 2)).bytes).toEqual(last)
    const next = await restarted.begin('editor', scope, { path: created.path, size: 0, mediaType: 'text/csv' })
    expect(next.id).not.toBe(created.id)
    await restarted.complete('editor', scope, next.id)
    const catalogue = await restarted.list('reader', scope)
    expect(catalogue.files).toHaveLength(2)
    expect(catalogue.quota).toEqual({ limitBytes: PROJECT_FILE_QUOTA_BYTES, usedBytes: version.size, reservedBytes: 0 })
  })

  it('reserves quota atomically across service instances, globally across uploaders and separately per project', async () => {
    const { files, makeService } = await fixture()
    const concurrent = await Promise.allSettled([
      files.begin('owner', scope, { path: 'data/first.bin', size: 600_000_000, mediaType: 'application/octet-stream' }),
      makeService().begin('editor', scope, { path: 'data/second.bin', size: 600_000_000, mediaType: 'application/octet-stream' }),
    ])
    expect(concurrent.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = concurrent.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toMatchObject({ code: 'quota-exceeded', status: 413 })
    expect((await files.list('reader', scope)).quota.reservedBytes).toBe(600_000_000)
    await files.begin('editor', scope, { path: 'data/rest.bin', size: 400_000_000, mediaType: 'application/octet-stream' })
    await expect(files.begin('owner', scope, { path: 'data/extra.bin', size: 1, mediaType: 'application/octet-stream' })).rejects.toMatchObject({ code: 'quota-exceeded' })
    await files.begin('owner', otherScope, { path: 'data/independent.bin', size: PROJECT_FILE_QUOTA_BYTES, mediaType: 'application/octet-stream' })
    expect((await files.list('owner', otherScope)).quota.reservedBytes).toBe(PROJECT_FILE_QUOTA_BYTES)
  })

  it('caps aggregate reservations across projects and uploaders while preserving retries at the exact limit', async () => {
    const { files, makeService, pool } = await fixture(undefined, 100)
    const requests = [
      { token: 'editor', target: scope, path: 'data/global-first.csv' },
      { token: 'owner', target: otherScope, path: 'data/global-second.csv' },
    ]
    const results = await Promise.allSettled(requests.map((request) => makeService().begin(request.token, request.target, { path: request.path, size: 60, mediaType: 'text/csv' })))
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect((results.find((result) => result.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'total-quota-exceeded', status: 413 })
    const winnerIndex = results.findIndex((result) => result.status === 'fulfilled')
    const winner = (results[winnerIndex] as PromiseFulfilledResult<Awaited<ReturnType<typeof files.begin>>>).value
    const retry = requests[winnerIndex]
    const other = requests[1 - winnerIndex]
    await files.begin(other.token, other.target, { path: other.path, size: 40, mediaType: 'text/csv' })
    await expect(makeService().begin(retry.token, retry.target, { path: retry.path, size: 60, mediaType: 'text/csv' })).resolves.toMatchObject({ id: winner.id })
    await expect(files.begin('owner', scope, { path: 'data/no-global-room.csv', size: 1, mediaType: 'text/csv' })).rejects.toMatchObject({ code: 'total-quota-exceeded' })
    const aggregate = await pool.query("SELECT SUM(size) AS total FROM draftmatter_project_files WHERE state NOT IN ('cancelled', 'deleted')")
    expect(Number(aggregate.rows[0].total)).toBe(100)
  })

  it('counts ready, cancelling and deleting files until storage cleanup succeeds', async () => {
    const { files, upload, storage } = await fixture(undefined, 6)
    const version = await upload(new Uint8Array([1, 2, 3]))
    const pending = await files.begin('owner', otherScope, { path: 'data/other.csv', size: 3, mediaType: 'text/csv' })
    const extra = () => files.begin('owner', scope, { path: 'data/extra.csv', size: 1, mediaType: 'text/csv' })
    await expect(extra()).rejects.toMatchObject({ code: 'total-quota-exceeded' })
    vi.spyOn(storage, 'abort').mockRejectedValueOnce(new Error('Temporary provider outage'))
    await expect(files.cancel('owner', otherScope, pending.id)).rejects.toMatchObject({ code: 'storage-unavailable' })
    await expect(extra()).rejects.toMatchObject({ code: 'total-quota-exceeded' })
    await files.cancel('owner', otherScope, pending.id)
    await files.begin('owner', otherScope, { path: 'data/replacement.csv', size: 3, mediaType: 'text/csv' })
    vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('Temporary provider outage'))
    await expect(files.deleteVersion('owner', scope, version.id)).rejects.toMatchObject({ code: 'storage-unavailable' })
    await expect(extra()).rejects.toMatchObject({ code: 'total-quota-exceeded' })
    await files.deleteVersion('owner', scope, version.id)
    await expect(files.begin('owner', scope, { path: 'data/now-available.csv', size: 3, mediaType: 'text/csv' })).resolves.toMatchObject({ size: 3 })
  })

  it('retains failed initialization reservations globally and does not double count a resumed session', async () => {
    const { files, storage, makeService } = await fixture(undefined, 100)
    vi.spyOn(storage, 'begin').mockRejectedValueOnce(new Error('Storage initialization failed'))
    await expect(files.begin('editor', scope, { path: 'data/failed.csv', size: 100, mediaType: 'text/csv' })).rejects.toMatchObject({ code: 'storage-unavailable' })
    await expect(files.begin('owner', otherScope, { path: 'data/blocked.csv', size: 1, mediaType: 'text/csv' })).rejects.toMatchObject({ code: 'total-quota-exceeded' })
    const previous = (await files.list('editor', scope)).uploads[0]
    await expect(makeService().begin('editor', scope, { path: previous.path, size: previous.size, mediaType: previous.mediaType })).resolves.toMatchObject({ id: previous.id })
    await files.cancel('editor', scope, previous.id)
    await expect(files.begin('owner', otherScope, { path: 'data/available.csv', size: 100, mediaType: 'text/csv' })).resolves.toMatchObject({ size: 100 })
  })

  it('releases the global reservation lock before a slow storage initialization in another project', async () => {
    const { files, storage } = await fixture(undefined, 100)
    const original = storage.begin.bind(storage)
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const starting = vi.spyOn(storage, 'begin').mockImplementationOnce(async (...args) => { await held; return original(...args) })
    const slow = files.begin('owner', scope, { path: 'data/slow.csv', size: 60, mediaType: 'text/csv' })
    try {
      await vi.waitFor(() => expect(starting).toHaveBeenCalledOnce())
      await expect(files.begin('owner', otherScope, { path: 'data/parallel.csv', size: 40, mediaType: 'text/csv' })).resolves.toMatchObject({ size: 40 })
    } finally { release(); await slow }
  })

  it('still enforces the unchanged 1 GB per-project limit below a larger aggregate cap', async () => {
    const { files } = await fixture(undefined, 25_000_000_000)
    await files.begin('owner', scope, { path: 'data/exact-project.bin', size: PROJECT_FILE_QUOTA_BYTES, mediaType: 'application/octet-stream' })
    await expect(files.begin('owner', scope, { path: 'data/project-overflow.csv', size: 1, mediaType: 'text/csv' })).rejects.toMatchObject({ code: 'quota-exceeded' })
    await expect(files.begin('owner', otherScope, { path: 'data/other-project.bin', size: PROJECT_FILE_QUOTA_BYTES, mediaType: 'application/octet-stream' })).resolves.toMatchObject({ size: PROJECT_FILE_QUOTA_BYTES })
  })

  it('commits hash claims before storage writes so retries cannot replace bytes after an outage', async () => {
    const { files, storage, makeService } = await fixture()
    const bytes = new Uint8Array([1, 2, 3]), changed = new Uint8Array([4, 5, 6])
    const upload = await files.begin('editor', scope, { path: 'data/resume.bin', size: bytes.length, mediaType: 'application/octet-stream' })
    vi.spyOn(storage, 'putPart').mockRejectedValueOnce(new Error('secret provider outage'))
    await expect(files.putPart('editor', scope, upload.id, 1, bytes, sha(bytes))).rejects.toMatchObject({ code: 'storage-unavailable', status: 503 })
    expect((await files.getUpload('editor', scope, upload.id)).parts).toEqual([])
    await expect(makeService().putPart('editor', scope, upload.id, 1, changed, sha(changed))).rejects.toMatchObject({ status: 409 })
    expect((await makeService().putPart('editor', scope, upload.id, 1, bytes, sha(bytes))).parts).toHaveLength(1)
    await files.complete('editor', scope, upload.id)
    await expect(files.putPart('editor', scope, upload.id, 1, changed, sha(changed))).rejects.toMatchObject({ status: 409 })
    expect((await files.readPart('reader', scope, upload.id, 1)).bytes).toEqual(bytes)
  })

  it('keeps failed initialization reserved and resumable without leaking another uploader’s session', async () => {
    const { files, storage, makeService } = await fixture()
    vi.spyOn(storage, 'begin').mockRejectedValueOnce(new Error('secret storage credentials'))
    await expect(files.begin('editor', scope, { path: 'data/start.csv', size: 20, mediaType: 'text/csv' })).rejects.toMatchObject({ status: 503, code: 'storage-unavailable' })
    const own = await files.list('editor', scope)
    expect(own.uploads).toHaveLength(1)
    const other = await files.list('owner', scope)
    expect(other.uploads).toEqual([])
    expect(other.quota.reservedBytes).toBe(20)
    await expect(files.getUpload('owner', scope, own.uploads[0].id)).rejects.toMatchObject({ status: 403 })
    expect((await makeService().getUpload('editor', scope, own.uploads[0].id)).id).toBe(own.uploads[0].id)
    await files.cancel('editor', scope, own.uploads[0].id)
    expect((await files.list('reader', scope)).quota.reservedBytes).toBe(0)
  })

  it('bounds catalogue entry count even when all files reserve zero bytes', async () => {
    const { files, pool } = await fixture()
    const values = Array.from({ length: 1000 }, (_, index) => `('forest', 'paper', 'file-existing-${index}', 'data/empty-${index}', 0, 'text/csv', 'owner', '2026-11-11T12:00:00Z', '2026-11-11T12:00:00Z', 'ready', 'draftmatter/workspaces/forest/projects/paper/files/file-existing-${index}')`).join(',')
    await pool.query(`INSERT INTO draftmatter_project_files(workspace_id, project_id, id, path, size, media_type, created_by, created_at, updated_at, state, object_key) VALUES ${values}`)
    await expect(files.begin('owner', scope, { path: 'data/overflow.csv', size: 0, mediaType: 'text/csv' })).rejects.toMatchObject({ code: 'catalogue-full', status: 409 })
    expect((await files.list('reader', scope)).files).toHaveLength(1000)
    await files.deleteVersion('editor', scope, 'file-existing-0')
    await expect(files.begin('owner', scope, { path: 'data/available.csv', size: 0, mediaType: 'text/csv' })).resolves.toMatchObject({ path: 'data/available.csv' })
  })

  it('recovers completion after a lost S3 response and after SQL persistence fails following S3 success', async () => {
    const { pool, files, makeService, storage } = await fixture()
    const bytes = new Uint8Array([13, 14])
    const first = await files.begin('owner', scope, { path: 'data/lost-response.bin', size: 2, mediaType: 'application/octet-stream' })
    await files.putPart('owner', scope, first.id, 1, bytes, sha(bytes))
    const originalComplete = storage.complete.bind(storage)
    vi.spyOn(storage, 'complete').mockImplementationOnce(async (...args) => { await originalComplete(...args); throw new Error('response lost') })
    expect((await files.complete('owner', scope, first.id)).id).toBe(first.id)

    const second = await files.begin('owner', scope, { path: 'data/lost-sql.bin', size: 2, mediaType: 'application/octet-stream' })
    await files.putPart('owner', scope, second.id, 1, bytes, sha(bytes))
    let failReady = true
    const unreliablePool = { query: pool.query.bind(pool), connect: async () => {
      const client = await pool.connect()
      return new Proxy(client, { get(target, key) {
        if (key === 'query') return async (...args: unknown[]) => {
          if (failReady && String(args[0]).includes("SET state = 'ready'")) { failReady = false; throw new Error('SQL connection lost') }
          return (target.query as (...values: unknown[]) => unknown)(...args)
        }
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      } })
    } } as Pick<Pool, 'connect' | 'query'>
    await expect(makeService(unreliablePool).complete('owner', scope, second.id)).rejects.toMatchObject({ code: 'storage-unavailable' })
    expect((await files.list('owner', scope)).quota).toMatchObject({ usedBytes: 2, reservedBytes: 2 })
    const completes = vi.spyOn(storage, 'complete')
    completes.mockClear()
    expect((await makeService().complete('owner', scope, second.id)).id).toBe(second.id)
    expect(completes).not.toHaveBeenCalled()
    expect((await files.list('owner', scope)).quota).toMatchObject({ usedBytes: 4, reservedBytes: 0 })
  })

  it('retains reservations and versions while cancellation or deletion cleanup fails, then releases quota on retry', async () => {
    const { files, storage, upload } = await fixture()
    const pending = await files.begin('editor', scope, { path: 'data/unfinished.csv', size: 42, mediaType: 'text/csv' })
    vi.spyOn(storage, 'abort').mockRejectedValueOnce(new Error('cannot abort'))
    await expect(files.cancel('editor', scope, pending.id)).rejects.toMatchObject({ status: 503 })
    expect((await files.list('reader', scope)).quota.reservedBytes).toBe(42)
    await expect(files.getUpload('editor', scope, pending.id)).rejects.toMatchObject({ status: 409 })
    await files.cancel('editor', scope, pending.id)
    await files.cancel('editor', scope, pending.id)
    expect((await files.list('reader', scope)).quota.reservedBytes).toBe(0)
    const version = await upload(new Uint8Array([1, 2, 3]))
    vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('cannot delete'))
    await expect(files.deleteVersion('editor', scope, version.id)).rejects.toMatchObject({ status: 503 })
    expect((await files.list('reader', scope)).quota.usedBytes).toBe(3)
    await expect(files.readPart('reader', scope, version.id, 1)).rejects.toMatchObject({ status: 404 })
    await files.deleteVersion('editor', scope, version.id)
    expect((await files.list('reader', scope)).quota.usedBytes).toBe(0)
  })

  it('cleans revoked and abandoned sessions after inactivity, preserves resumed sessions, and purges only the selected workspace', async () => {
    const { files, advance, workspaces, storage } = await fixture()
    const old = await files.begin('editor', scope, { path: 'data/abandoned.csv', size: 30, mediaType: 'text/csv' })
    const active = await files.begin('owner', scope, { path: 'data/active.csv', size: 40, mediaType: 'text/csv' })
    const other = await files.begin('owner', otherScope, { path: 'data/other.csv', size: 50, mediaType: 'text/csv' })
    await workspaces.revokeMember('owner', scope.workspaceId, 'editor')
    await expect(files.getUpload('editor', scope, old.id)).rejects.toMatchObject({ code: 'not-found' })
    advance(6 * 24 * 60 * 60_000)
    await files.getUpload('owner', scope, active.id)
    await files.getUpload('owner', otherScope, other.id)
    advance(2 * 24 * 60 * 60_000)
    await files.cleanupExpiredUploads()
    expect((await files.list('owner', scope)).quota.reservedBytes).toBe(40)
    const purge = vi.spyOn(storage, 'purge').mockRejectedValueOnce(new Error('S3 unavailable'))
    await expect(files.deleteWorkspaceFiles(scope.workspaceId)).rejects.toMatchObject({ status: 503 })
    expect((await files.list('owner', scope)).quota.reservedBytes).toBe(40)
    await files.deleteWorkspaceFiles(scope.workspaceId)
    expect(purge).toHaveBeenCalledWith('draftmatter/workspaces/forest/projects/paper/files/')
    expect((await files.list('owner', scope)).quota.reservedBytes).toBe(0)
    expect((await files.list('owner', otherScope)).quota.reservedBytes).toBe(50)
  })

  it('rejects incorrect boundaries and hashes, incomplete completion and tampered downloads; supports empty files', async () => {
    const { files, storage, upload } = await fixture()
    const pending = await files.begin('owner', scope, { path: 'data/multipart.bin', size: PROJECT_FILE_CHUNK_BYTES + 1, mediaType: 'application/octet-stream' })
    const tiny = new Uint8Array([8])
    await expect(files.putPart('owner', scope, pending.id, 1, tiny, sha(tiny))).rejects.toMatchObject({ code: 'invalid-part-size' })
    await expect(files.putPart('owner', scope, pending.id, 2, tiny, '0'.repeat(64))).rejects.toMatchObject({ code: 'checksum-mismatch' })
    await expect(files.putPart('owner', scope, pending.id, 0, tiny, sha(tiny))).rejects.toMatchObject({ code: 'invalid-part' })
    await expect(files.putPart('owner', scope, pending.id, 3, tiny, sha(tiny))).rejects.toMatchObject({ code: 'invalid-part-size' })
    await files.putPart('owner', scope, pending.id, 2, tiny, sha(tiny))
    await expect(files.complete('owner', scope, pending.id)).rejects.toMatchObject({ status: 409 })
    const empty = await upload(new Uint8Array(), 'data/empty.csv')
    expect(empty.parts).toEqual([])
    const version = await upload(tiny)
    vi.spyOn(storage, 'readPart').mockResolvedValueOnce(new Uint8Array([9]))
    await expect(files.readPart('reader', scope, version.id, 1)).rejects.toMatchObject({ code: 'integrity-error' })
  })

  it('persists cleanup intent when expiration abort succeeds but object deletion fails', async () => {
    const { files, storage, advance, makeService } = await fixture()
    const pending = await files.begin('owner', scope, { path: 'data/expired.csv', size: 15, mediaType: 'text/csv' })
    advance(8 * 24 * 60 * 60_000)
    vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('deletion unavailable'))
    await expect(files.cleanupExpiredUploads()).rejects.toMatchObject({ status: 503 })
    expect((await files.list('owner', scope)).quota.reservedBytes).toBe(15)
    await expect(makeService().getUpload('owner', scope, pending.id)).rejects.toMatchObject({ status: 409 })
    await makeService().cleanupExpiredUploads()
    expect((await files.list('owner', scope)).quota.reservedBytes).toBe(0)
  })

  it('accepts selected ordinary project paths while excluding private metadata and dependency folders', () => {
    for (const path of ['.env', '.env.production', '/data/x.csv', 'data//x.csv', 'data/../x.csv', 'data/./x.csv', 'data/.git/config', 'data/.DraftMatter/private', 'data/x\u0000.csv', 'data\\x.csv', 'data/CON.txt', 'data/trailing.', 'data/trailing ', 'C:/data/x.csv', '.ssh/id_rsa', '.aws/credentials', '.codex/config.toml', '.agents/private.json', '.venv/bin/python', 'node_modules/pkg/index.js', 'renv/library/package/file', 'renv/cache/file', 'renv/staging/file']) {
      expect(() => validateProjectFilePath(path), path).toThrow()
    }
    for (const path of ['paper.qmd', 'references.bib', 'figures/result.svg', 'src/analysis.py', 'data/terrain/été.csv', 'uv.lock']) expect(validateProjectFilePath(path)).toBe(path)
  })

  it('publishes one of two concurrent edits from the same base and retains the losing upload and old bytes', async () => {
    const { files, makeService, storage } = await fixture()
    const path = 'paper.qmd'
    const baseBytes = new Uint8Array([1, 2])
    const base = await files.begin('owner', scope, { path, size: 2, mediaType: 'text/markdown', expectedVersionId: null })
    await files.putPart('owner', scope, base.id, 1, baseBytes, sha(baseBytes))
    await files.complete('owner', scope, base.id)
    const contenders = await Promise.all(['owner', 'editor'].map(async (token, index) => {
      const bytes = new Uint8Array([index + 3, index + 4])
      const upload = await files.begin(token, scope, { path, size: 2, mediaType: 'text/markdown', expectedVersionId: base.id })
      await files.putPart(token, scope, upload.id, 1, bytes, sha(bytes))
      return { token, upload, bytes }
    }))
    const completes = vi.spyOn(storage, 'complete')
    const results = await Promise.allSettled(contenders.map(({ token, upload }, index) => (index ? makeService() : files).complete(token, scope, upload.id)))
    const winningIndex = results.findIndex((result) => result.status === 'fulfilled')
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect((results[1 - winningIndex] as PromiseRejectedResult).reason).toMatchObject({ code: 'file-version-conflict', status: 409 })
    expect(completes).toHaveBeenCalledTimes(1)
    const winner = contenders[winningIndex], loser = contenders[1 - winningIndex]
    expect((await files.list('reader', scope)).heads).toEqual([{ path, versionId: winner.upload.id, deleted: false }])
    expect((await files.list(loser.token, scope)).uploads).toEqual([expect.objectContaining({ id: loser.upload.id, expectedVersionId: base.id })])
    expect((await files.readPart('reader', scope, base.id, 1)).bytes).toEqual(baseBytes)
    expect((await files.readPart('reader', scope, winner.upload.id, 1)).bytes).toEqual(winner.bytes)
    await files.cancel(loser.token, scope, loser.upload.id)
    const newest = await files.begin('owner', scope, { path, size: 0, mediaType: 'text/markdown', expectedVersionId: winner.upload.id })
    await files.complete('owner', scope, newest.id)
    // Retrying an acknowledged old completion never moves the head backwards.
    await files.complete(winner.token, scope, winner.upload.id)
    expect((await files.list('reader', scope)).heads).toEqual([{ path, versionId: newest.id, deleted: false }])
  })

  it('changes the head token on deletion and refuses stale recreation even after storage cleanup', async () => {
    const { files } = await fixture()
    const path = 'figures/plot.svg'
    const first = await files.begin('owner', scope, { path, size: 0, mediaType: 'image/svg+xml', expectedVersionId: null })
    await files.complete('owner', scope, first.id)
    const stale = await files.begin('editor', scope, { path, size: 0, mediaType: 'image/svg+xml', expectedVersionId: first.id })
    await files.deleteVersion('owner', scope, first.id)
    const [tombstone] = (await files.list('reader', scope)).heads!
    expect(tombstone).toMatchObject({ path, deleted: true })
    expect(tombstone.versionId).not.toBe(first.id)
    await expect(files.complete('editor', scope, stale.id)).rejects.toMatchObject({ code: 'file-version-conflict' })
    await expect(files.begin('owner', scope, { path, size: 0, mediaType: 'image/svg+xml', expectedVersionId: null })).rejects.toMatchObject({ code: 'file-version-conflict' })
    const restored = await files.begin('owner', scope, { path, size: 0, mediaType: 'image/svg+xml', expectedVersionId: tombstone.versionId })
    await files.complete('owner', scope, restored.id)
    await files.deleteVersion('owner', scope, first.id)
    expect((await files.list('reader', scope)).heads).toEqual([{ path, versionId: restored.id, deleted: false }])
  })

  it('guards legacy uploads against a newer synchronization publication and rejects inconsistent resume bases', async () => {
    const { files } = await fixture()
    const legacy = await files.begin('owner', scope, { path: 'data/observations.csv', size: 0, mediaType: 'text/csv' })
    expect(legacy.expectedVersionId).toBeNull()
    const newer = await files.begin('editor', scope, { path: legacy.path, size: 0, mediaType: 'text/csv', expectedVersionId: null })
    await files.complete('editor', scope, newer.id)
    await expect(files.complete('owner', scope, legacy.id)).rejects.toMatchObject({ code: 'file-version-conflict', status: 409 })
    await expect(files.begin('owner', scope, { path: legacy.path, size: 0, mediaType: 'text/csv', expectedVersionId: newer.id })).rejects.toMatchObject({ status: 409 })
    expect((await files.list('reader', scope)).heads).toEqual([{ path: legacy.path, versionId: newer.id, deleted: false }])
    await files.cancel('owner', scope, legacy.id)
    const retry = await files.begin('owner', scope, { path: legacy.path, size: 0, mediaType: 'text/csv', expectedVersionId: newer.id })
    await files.complete('owner', scope, retry.id)
    expect((await files.list('reader', scope)).files).toHaveLength(2)
  })

  it('migrates existing version history to current heads without reviving an older deleted path', async () => {
    const { pool, files } = await fixture(undefined, undefined, '011')
    await pool.query(`INSERT INTO draftmatter_project_files(workspace_id, project_id, id, path, size, media_type, created_by, created_at, updated_at, state, object_key) VALUES
      ('forest','paper','file-old','data/old.csv',0,'text/csv','owner','2026-11-10T12:00:00Z','2026-11-10T12:00:00Z','ready','old'),
      ('forest','paper','file-deleted','data/old.csv',0,'text/csv','owner','2026-11-11T12:00:00Z','2026-11-11T12:00:00Z','deleted','deleted'),
      ('forest','paper','file-current','data/current.csv',0,'text/csv','owner','2026-11-11T12:00:00Z','2026-11-11T12:00:00Z','ready','current')`)
    expect((await runCollaborationMigrations(pool)).applied).toEqual(['012', '013', '014', '015', '016', '017', '018'])
    expect((await files.list('reader', scope)).heads).toEqual([
      { path: 'data/current.csv', versionId: 'file-current', deleted: false },
      { path: 'data/old.csv', versionId: 'deleted-file-deleted', deleted: true },
    ])
    await expect(files.begin('owner', scope, { path: 'data/old.csv', size: 0, mediaType: 'text/csv', expectedVersionId: null })).rejects.toMatchObject({ code: 'file-version-conflict' })
  })
})
