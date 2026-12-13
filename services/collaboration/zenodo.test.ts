import { createHash, randomBytes } from 'node:crypto'
import { DataType, newDb } from 'pg-mem'
import { readFile } from 'node:fs/promises'
import { describe, it, expect } from 'vitest'
import { ZenodoService, zenodoConfig, type ZenodoConfig } from './zenodo'
import { MemoryObjectStorage } from './objectStorage'
import { MAX_ZENODO_ZIP_BYTES, ZenodoUploads } from './zenodoUploads'
import { PROJECT_FILE_CHUNK_BYTES } from '../../src/collaboration/projectFiles'
import { createStoredZip } from '../../src/zipArchive'

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const smallZip = createStoredZip([{ name: 'paper.md', bytes: 'Paper' }])

async function fixture() {
  const db = newDb()
  for (const name of ['pg_try_advisory_lock', 'pg_advisory_unlock']) {
    db.public.registerFunction({
      name,
      args: [DataType.integer, DataType.integer],
      returns: DataType.bool,
      implementation: () => true
    })
  }
  const pool = new (db.adapters.createPg().Pool)()
  db.public.registerFunction({ name: 'pg_advisory_xact_lock', args: [DataType.integer, DataType.integer], returns: DataType.integer, implementation: () => 1 })
  await pool.query(
    "CREATE TABLE draftmatter_users (id text primary key); INSERT INTO draftmatter_users VALUES ('alice'),('bob')"
  )
  await pool.query(await readFile(new URL('./migrations/015_zenodo.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('./migrations/016_zenodo_uploads.sql', import.meta.url), 'utf8'))
  const objects = new MemoryObjectStorage()
  const storage = new ZenodoUploads(objects)
  const config: ZenodoConfig = {
    environment: 'production',
    clientId: 'client',
    secret: 'secret',
    key: randomBytes(32),
    redirect: 'https://app.example/settings/zenodo/callback',
    readerOrigin: 'https://papers.example',
    renderer: 'http://renderer/render'
  }
  const doi = '10.5281/zenodo.42'
  const paper = { title: 'Paper', authors: ['Alice'], html: '<!doctype html><header></header><main>Text</main>' }
  let published = false,
    creates = 0,
    exchanges = 0,
    revoked = false,
    uploads = 0,
    readerOnline = true,
    canOpenDraft = true
  let metadata: Record<string, unknown> = {}
  let failUpload = true
  const transfers: Array<{ hash: string; length: string | null; chunks: number[] }> = []
  const req = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname
    if (url.origin === 'https://papers.example')
      return new Response('<meta name="draftmatter-paper-reader">', { status: readerOnline ? 200 : 503 })
    if (url.origin === 'http://renderer') {
      expect(init?.headers).not.toHaveProperty('Authorization')
      expect(init?.body).not.toContain('projectUploadId')
      expect(init?.body).not.toContain('projectArchive')
      return Response.json({ html: paper.html, pdf: Buffer.from('%PDF-1.6').toString('base64') })
    }
    expect(url.origin).toEqual('https://zenodo.org')
    if (path === '/oauth/token') {
      exchanges++
      const fields = init?.body as URLSearchParams
      if (fields.get('grant_type') === 'refresh_token') {
        expect(fields.get('refresh_token')).toBe('private-refresh')
        return Response.json({ access_token: 'private-refreshed-access' })
      }
      expect(fields.get('code')).toBe('test-code')
      return Response.json({ access_token: 'private-original-access', refresh_token: 'private-refresh', expires_in: 1 })
    }
    if (path === '/api/records/120' || path === '/api/records/121') {
      expect(init?.method ?? 'GET').toBe('GET')
      expect(init?.redirect).toBe('error')
      expect(new Headers(init?.headers).get('authorization')).toBeNull()
      return Response.json({
        is_published: true, pids: { doi: { identifier: '10.5281/zenodo.' + path.slice(-3) } },
        parent: { id: '10' }, versions: { index: 3, is_latest: path.endsWith('121') },
        metadata: {title: 'Previous paper', creators: [{person_or_org: {name: 'Alice'}}, {name:'Bob'}]}
      })
    }
    if (path === '/api/records/42')
      return Response.json({ doi, metadata, files: [{ key: 'paper.pdf' }, { key: 'paper.html' }, ...(transfers.length ? [{key: 'project.zip'}] : [])] })
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer private-refreshed-access')
    if (revoked) return new Response(null, { status: 401 })
    if (path === '/api/deposit/depositions') {
      creates++
      return Response.json({ id: 42, links: { bucket: 'https://zenodo.org/api/files/abcd' } })
    }
    if (path === '/api/deposit/depositions/42' && !canOpenDraft) return new Response(null, { status: 403 })
    if (path === '/api/records/42/draft') return Response.json({ pids: { doi: { identifier: doi } } })
    if (path.startsWith('/api/files/')) {
      uploads++
      if (failUpload) {
        failUpload = false
        return new Response(null, { status: 503 })
      }
      if (path.endsWith('/project.zip')) {
        const sha = createHash('sha256')
        const chunks = []
        if (Buffer.isBuffer(init?.body)) sha.update(init.body)
        else {
          expect(init).toMatchObject({ duplex: 'half', redirect: 'error' })
          for await (const bytes of init?.body as AsyncIterable<Uint8Array>) {
            sha.update(bytes)
            chunks.push(bytes.length)
          }
        }
        transfers.push({ hash: sha.digest('hex'), length: new Headers(init?.headers).get('content-length'), chunks })
      }
    }
    if (path.endsWith('/actions/publish')) published = true
    if (path === '/api/deposit/depositions/42' && init?.method === 'PUT')
      metadata = JSON.parse(String(init.body)).metadata
    return Response.json({ submitted: published })
  }
  const service = (environment = config.environment) => new ZenodoService(pool, { ...config, environment }, storage, req as typeof fetch)
  const connect = async () => new URL((await service().connect('alice')).url).searchParams.get('state')!
  return {
    pool,
    service,
    objects,
    storage,
    transfers,
    connect,
    paper,
    counts: () => ({ creates, exchanges, uploads }),
    revoke: () => {
      revoked = true
    },
    setReaderOnline: (value: boolean) => {
      readerOnline = value
    },
    setDraftAccess: (value: boolean) => {
      canOpenDraft = value
    }
  }
}

describe('hosted Zenodo archive uploads', () => {
  async function connected() {
    const f = await fixture()
    await f.service().complete('alice', { state: await f.connect(), code: 'test-code' })
    return f
  }

  it('streams a ZIP larger than 16 MiB in verified parts and resumes the same draft after a failure', async () => {
    const f = await connected()
    const zip = createStoredZip([{ name: 'data.bin', bytes: new Uint8Array(PROJECT_FILE_CHUNK_BYTES * 2) }])
    const { id } = await f.service().beginUpload('alice', { size: zip.length })
    expect(id).toMatch(/^[a-f0-9]{64}$/)
    const paper = { ...f.paper, projectUploadId: id }
    await expect(f.service().publish('alice', paper)).rejects.toMatchObject({code: 'zenodo-upload-incomplete'})
    await expect(f.service().publish('alice', {...paper, projectArchive: ''})).rejects.toMatchObject({status: 400})
    const parts = [zip.subarray(0, PROJECT_FILE_CHUNK_BYTES), zip.subarray(PROJECT_FILE_CHUNK_BYTES, 2 * PROJECT_FILE_CHUNK_BYTES), zip.subarray(2 * PROJECT_FILE_CHUNK_BYTES)]
    const put = (index: number) => f.service().putPart('alice', id, index + 1, hash(parts[index]), parts[index])
    await expect(put(1)).rejects.toMatchObject({code: 'zenodo-upload-order'})
    await expect(f.service().putPart('alice', id, 1, 'a'.repeat(64), parts[0])).rejects.toMatchObject({code: 'zenodo-upload-hash'})
    await expect(f.service().putPart('alice', id, 1, hash(parts[2]), parts[2])).rejects.toMatchObject({code: 'zenodo-upload-part'})
    await put(0)
    await put(0)
    await expect(f.service().putPart('alice', id, 1, hash(parts[1]), parts[1])).rejects.toMatchObject({code:'zenodo-upload-changed'})
    await put(1)
    await put(2)
    expect(f.counts().creates).toBe(0)
    await expect(f.service().publish('alice', paper)).rejects.toMatchObject({ code: 'zenodo-publish' })
    expect(await f.objects.list('draftmatter/zenodo-uploads/')).toHaveLength(3)
    await expect(f.service().publish('alice', paper)).resolves.toMatchObject({doi: '10.5281/zenodo.42'})
    expect(f.transfers).toEqual([{hash: hash(zip), length: String(zip.length), chunks: parts.map(part => part.length)}])
    expect(f.counts().creates).toBe(1)
    expect(await f.objects.list('draftmatter/zenodo-uploads/')).toHaveLength(0)
    expect((await f.pool.query('SELECT id FROM draftmatter_zenodo_uploads')).rows).toHaveLength(0)
  })

  it('uses the same idempotency key for a legacy ZIP and a new upload of the same bytes', async () => {
    const f = await connected()
    const legacy = {...f.paper, projectArchive: Buffer.from(smallZip).toString('base64')}
    await expect(f.service().publish('alice', legacy)).rejects.toMatchObject({ code: 'zenodo-publish' })
    const result = await f.service().publish('alice', legacy)
    const { id } = await f.service().beginUpload('alice', { size: smallZip.length })
    await f.service().putPart('alice', id, 1, hash(smallZip), smallZip)
    await expect(f.service().publish('alice', {...f.paper, projectUploadId: id})).resolves.toEqual(result)
    expect(f.transfers).toHaveLength(1)
    expect(f.counts().creates).toBe(1)
  })

  it('requires connected ownership, bounds reservations, and immediately revokes cancelled uploads', async () => {
    const f = await connected()
    const upload = { size: smallZip.length }
    await expect(f.service().beginUpload('bob', upload)).rejects.toMatchObject({code: 'zenodo-reconnect'})
    await expect(f.service().beginUpload('alice', {size: MAX_ZENODO_ZIP_BYTES + 1})).rejects.toMatchObject({status: 400})
    const full = await f.service().beginUpload('alice', {size: MAX_ZENODO_ZIP_BYTES})
    await expect(f.service().beginUpload('alice', upload)).rejects.toMatchObject({status: 429})
    await f.service().cancelUpload('alice', full.id)
    const { id } = await f.service().beginUpload('alice', upload)
    await f.pool.query("INSERT INTO draftmatter_zenodo_connections(user_id,environment,encrypted_tokens) VALUES ('bob','production','dummy'),('alice','sandbox','dummy')")
    await expect(f.service().authorizePart('bob', id, 1, hash(smallZip))).rejects.toMatchObject({status: 404})
    await expect(f.service('sandbox').authorizePart('alice', id, 1, hash(smallZip))).rejects.toMatchObject({status: 404})
    await f.service().cancelUpload('bob', id)
    await f.service().putPart('alice', id, 1, hash(smallZip), smallZip)
    await expect(f.service().publish('bob', {...f.paper, projectUploadId: id})).rejects.toMatchObject({status: 404})
    await f.service().cancelUpload('alice', id)
    await expect(f.service().authorizePart('alice', id, 1, hash(smallZip))).rejects.toMatchObject({status: 404})
    expect(await f.objects.list('draftmatter/zenodo-uploads/')).toHaveLength(0)
  })

  it('bounds total staging space and resumes a part persisted before a database checkpoint', async () => {
    const f = await connected()
    for (const user of ['u1','u2','u3','u4']) {
      await f.pool.query('INSERT INTO draftmatter_users (id) VALUES ($1)', [user])
      await f.pool.query("INSERT INTO draftmatter_zenodo_connections(user_id,environment,encrypted_tokens) VALUES ($1,'production','dummy')", [user])
      await f.service().beginUpload(user, {size: MAX_ZENODO_ZIP_BYTES})
    }
    await expect(f.service().beginUpload('alice', {size: smallZip.length})).rejects.toMatchObject({status:429})
    await f.service().disconnect('u4')
    const { id } = await f.service().beginUpload('alice', {size: smallZip.length})
    await f.objects.put('draftmatter/zenodo-uploads/' + id + '/1', smallZip, {immutable:true})
    const other = smallZip.slice()
    other[10] ^= 1
    await expect(f.service().putPart('alice', id, 1, hash(other), other)).rejects.toMatchObject({status:409})
    await f.service().putPart('alice', id, 1, hash(smallZip), smallZip)
    await f.service().authorizePart('alice', id, 1, hash(smallZip))
  })

  it('detects changed objects before creating a draft and sweeps only expired and orphaned data', async () => {
    const f = await connected()
    const stage = async () => {
      const { id } = await f.service().beginUpload('alice', {size: smallZip.length})
      await f.service().putPart('alice', id, 1, hash(smallZip), smallZip)
      return id
    }
    const id = await stage()
    const prefix = 'draftmatter/zenodo-uploads/'
    await f.objects.put(prefix + id + '/1', new Uint8Array(smallZip.length))
    await expect(f.service().publish('alice', { ...f.paper, projectUploadId: id })).rejects.toMatchObject({code:'zenodo-upload-changed'})
    expect(f.counts().creates).toBe(0)
    await f.pool.query('UPDATE draftmatter_zenodo_uploads SET expires_at=$1', [new Date(0)])
    await expect(f.service().authorizePart('alice', id, 1, hash(smallZip))).rejects.toMatchObject({status:404})
    const live = await stage()
    await f.storage.cleanup(f.pool)
    expect(await f.objects.list(prefix)).toEqual([prefix + live + '/1'])
    await f.service().disconnect('alice')
    expect(await f.objects.list(prefix)).toEqual([])
    await f.service().complete('alice', { state: await f.connect(), code: 'test-code' })
    await stage()
    await f.pool.query("DELETE FROM draftmatter_users WHERE id='alice'")
    await f.storage.cleanup(f.pool)
    expect(await f.objects.list(prefix)).toEqual([])
  })
})

describe('hosted account Zenodo authorization', () => {
  it('checks published version metadata without creating a draft or forwarding credentials', async () => {
    const f = await fixture()
    await expect(f.service().previous('10.5281/zenodo.121')).resolves.toEqual({
      doi: '10.5281/zenodo.121', title: 'Previous paper', authors: ['Alice','Bob'], version: 3
    })
    for (const invalid of ['10.5281/zenodo.120', '10.5072/zenodo.121', '10.5281/zenodo.121/draft'])
      await expect(f.service().previous(invalid)).rejects.toMatchObject({ status: 400 })
    expect(f.counts()).toEqual({ creates: 0, exchanges: 0, uploads: 0 })
  })
  it('is off until explicitly configured and rejects incomplete credentials', () => {
    expect(zenodoConfig({}, [])).toBeUndefined()
    expect(() => zenodoConfig({ DM_ZENODO_ENVIRONMENT: 'production' }, [])).toThrow('configuration')
    const config = { DM_ZENODO_ENVIRONMENT: 'production', DM_ZENODO_CLIENT_ID: 'id', DM_ZENODO_CLIENT_SECRET: 'secret',
      DM_ZENODO_ENCRYPTION_KEY: randomBytes(32).toString('base64'), DM_PAPERS_ORIGIN: 'https://reader.example' }
    const origins = ['https://app.draftmatter.eu']
    expect(zenodoConfig(config, origins)?.readerOrigin).toBe(config.DM_PAPERS_ORIGIN)
    for (const suffix of ['/', '/foo', '?a', '#b']) {
      expect(() => zenodoConfig({ ...config, DM_PAPERS_ORIGIN: config.DM_PAPERS_ORIGIN + suffix }, origins)).toThrow('configuration')
    }
  })
  it('creates an independent deposit for a linked paper and rejects cross-environment version links', async () => {
    const f = await fixture()
    await f.service().complete('alice', { state: await f.connect(), code: 'test-code' })
    await expect(f.service().publish('alice', { ...f.paper, previousVersionDoi: '10.5072/zenodo.655173' }))
      .rejects.toMatchObject({ status: 400 })
    const independent = { ...f.paper, independentFromDoi: '10.5281/zenodo.123' }
    await expect(f.service().publish('alice', independent)).rejects.toMatchObject({ code: 'zenodo-publish' })
    const record = await f.service().publish('alice', independent)
    await expect(f.service().publish('alice', independent)).resolves.toEqual(record)
    expect(f.counts().creates).toBe(1)
  })
  it('binds a one-time grant to one user, resumes a failed upload after restart and reuses the saved grant', async () => {
    const f = await fixture()
    const old = await f.connect()
    const state = await f.connect()
    const code = 'test-code'
    await expect(f.service().complete('bob', { state, code })).rejects.toMatchObject({ status: 403 })
    await expect(f.service().complete('alice', { state: old, code })).rejects.toMatchObject({ status: 403 })
    await f.service().complete('alice', { state, code })
    await expect(f.service().complete('alice', { state, code })).rejects.toMatchObject({ status: 403 })
    expect((await f.service().status('alice')).connected).toBe(true)
    const credentials = await f.pool.query('SELECT * FROM draftmatter_zenodo_connections')
    expect(JSON.stringify(credentials.rows)).not.toContain('private-')
    await expect(f.service().publish('bob', f.paper)).rejects.toMatchObject({ code: 'zenodo-reconnect' })
    await expect(f.service().publish('alice', { ...f.paper, authors: [{name:'Alice', orcid:'0000-0002-1825-0098'}] })).rejects.toMatchObject({ status:400, code:'zenodo-paper' })
    await expect(f.service().publish('alice', f.paper)).rejects.toMatchObject({ code: 'zenodo-publish' })
    f.setReaderOnline(false)
    await expect(f.service().publish('alice', f.paper)).rejects.toMatchObject({ code: 'zenodo-reader-unavailable' })
    f.setReaderOnline(true)
    f.setDraftAccess(false)
    await expect(f.service().publish('alice', f.paper)).rejects.toMatchObject({ code: 'zenodo-draft-access' })
    f.setDraftAccess(true)
    const result = await f.service().publish('alice', f.paper)
    expect(result.reader).toBe('https://papers.example/10.5281/zenodo.42')
    await expect(f.service().publish('alice', f.paper)).resolves.toEqual(result)
    expect(f.counts()).toEqual({ exchanges: 2, creates: 1, uploads: 3 })
    f.revoke()
    await expect(f.service().publish('alice', { ...f.paper, title: 'Another' })).rejects.toMatchObject({
      code: 'zenodo-reconnect'
    })
    expect((await f.service().status('alice')).connected).toBe(false)
    await f.service().disconnect('alice')
    expect((await f.pool.query('SELECT * FROM draftmatter_zenodo_connections')).rows).toHaveLength(0)
    await f.pool.query("DELETE FROM draftmatter_users WHERE id='alice'")
    expect((await f.pool.query('SELECT * FROM draftmatter_zenodo_deposits')).rows).toHaveLength(0)
  })
})
