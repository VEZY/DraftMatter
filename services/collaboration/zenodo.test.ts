import { randomBytes } from 'node:crypto'
import { DataType, newDb } from 'pg-mem'
import { readFile } from 'node:fs/promises'
import { describe, it, expect } from 'vitest'
import { ZenodoService, zenodoConfig, type ZenodoConfig } from './zenodo'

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
  await pool.query(
    "CREATE TABLE draftmatter_users (id text primary key); INSERT INTO draftmatter_users VALUES ('alice'),('bob')"
  )
  await pool.query(await readFile(new URL('./migrations/015_zenodo.sql', import.meta.url), 'utf8'))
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
  const req = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname
    if (url.origin === 'https://papers.example')
      return new Response('<meta name="draftmatter-paper-reader">', { status: readerOnline ? 200 : 503 })
    if (url.origin === 'http://renderer') {
      expect(init?.headers).not.toHaveProperty('Authorization')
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
      return Response.json({ doi, metadata, files: [{ key: 'paper.pdf' }, { key: 'paper.html' }] })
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
    }
    if (path.endsWith('/actions/publish')) published = true
    if (path === '/api/deposit/depositions/42' && init?.method === 'PUT')
      metadata = JSON.parse(String(init.body)).metadata
    return Response.json({ submitted: published })
  }
  const service = () => new ZenodoService(pool, config, req as typeof fetch)
  const connect = async () => new URL((await service().connect('alice')).url).searchParams.get('state')!
  return {
    pool,
    service,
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
