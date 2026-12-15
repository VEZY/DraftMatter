/// <reference types="vite/client" />
import { createCollaborationHttpApi } from './httpApi'
import { readFileSync } from 'node:fs'
import { CollaborativeDocument } from '../../src/sharedEditor/collaboration'
import * as Y from 'yjs'
import { workingPaper } from '../../src/paperBackup'
import { Pool } from 'pg'
import { randomUUID } from 'node:crypto'
import { it, expect, vi } from 'vitest'
import { PaperLifecycle, paperRevision, publishedPaper } from './paperLifecycle'
import { restorePaper } from './restorePaper'
import { runCollaborationMigrations } from './migrations'
import { PostgresWorkspaceService } from './postgresWorkspaceService'
import { PostgresProjectFileService } from './projectFiles'
import { PostgresCollaborationStore } from './postgresStore'
import { MemoryObjectStorage } from './objectStorage'
import { MemoryProjectFileStorage } from './projectFileStorage'
import { accountExport } from './accountExport'
import { readPaperZip } from '../../src/paperArchive'

it.runIf(process.env.DM_PAPER_TEST_DB)(
  'restores a Sandbox publication, checks ownership and typed title, archives and restores',
  async () => {
    const target = new URL(process.env.DM_PAPER_TEST_DB!)
    if (!target.pathname.startsWith('/draftmatter_test_') || !['127.0.0.1', 'localhost'].includes(target.hostname))
      throw Error('Use an isolated local test database.')
    const pool = new Pool({ connectionString: target.href })
    const owner = 'author-' + randomUUID()
    const identity = {
      verify: async (userId: string) => ({
        userId,
        sessionId: 'session-' + userId,
        issuer: 'https://test.invalid',
        subject: userId,
        email: userId + '@example.org',
        displayName: userId,
      }),
    }
    try {
      await runCollaborationMigrations(pool)
      const accounts = new PostgresWorkspaceService({ pool, identity })
      const storage = new MemoryProjectFileStorage()
      const files = new PostgresProjectFileService({ pool, storage, authorization: accounts })
      const objects = new MemoryObjectStorage()
      const store = new PostgresCollaborationStore({ pool, objects })
      const purge = vi.fn((w: string, p: string) =>
        storage.purge('draftmatter/workspaces/' + w + '/projects/' + p + '/'),
      )
      const lifecycle = new PaperLifecycle(pool, accounts, vi.fn(), purge)
      const api = createCollaborationHttpApi({
        workspaces: accounts,
        entitlements: { get: vi.fn() },
        webhooks: { process: vi.fn() },
        readiness: async () => {},
        connections: () => 0,
        dashboard: store.dashboard,
        allowedOrigins: ['https://app.example.org'],
        publicConfig: { oidcIssuer: 'https://test.invalid', oidcClientId: 'test' },
        papers: lifecycle,
        accountArchive: accountExport(pool, accounts, objects, files),
        restorePaper: restorePaper(accounts, files, store),
      })
      const call = (path: string, body?: object) =>
        api(
          new Request('https://sync.example.org/api/' + path, {
            method: body ? 'POST' : 'GET',
            headers: {
              authorization: 'Bearer ' + owner,
              origin: 'https://app.example.org',
              'content-type': 'application/json',
            },
            body: body ? JSON.stringify(body) : undefined,
          }),
        )
      const { doi, digest, bytes } = await publishedPaper('10.5072/zenodo.659448')
      const preview = await call('paper-import?doi=' + encodeURIComponent(doi))
      expect(preview.headers.get('x-paper-digest')).toBe(digest)
      expect(preview.headers.get('access-control-expose-headers')).toContain('x-paper-doi')
      expect(new Uint8Array(await preview.arrayBuffer())).toEqual(bytes)
      const name = 'Sandbox round trip'
      const restore = restorePaper(accounts, files, store)
      const { workspaceId: w, projectId: p } = await restore(owner, { doi, digest, name })
      const ids = [w, p]
      const revision = await paperRevision(pool, ids)
      const backup = async (workspaceId: string, projectId: string) =>
        new Response(await accountExport(pool, accounts, objects, files)(owner, { workspaceId, projectId })).text()
      const text = await backup(w, p)
      expect(text).toContain('"type":"complete"')
      expect(text).toContain('data/outcomes.csv')
      const original = await workingPaper(text)
      expect(original.source).toContain('DraftMatter')
      expect(original.source).toContain('Hardwicke')
      expect(original.zip().length).toBeGreaterThan(bytes.length)
      const confirm = { action: 'delete', title: name, revision }
      const other = 'other-' + randomUUID()
      await accounts.acceptInvitation(other, (await accounts.createInvitation(owner, w, { role: 'editor' })).token)
      await expect(lifecycle.change(other, w, p, confirm)).rejects.toThrow(/owner/)
      await expect(lifecycle.change(owner, w, p, { ...confirm, title: 'wrong' })).rejects.toThrow(/exact/)
      await expect(lifecycle.change(owner, w, p, { ...confirm, revision: 'old' })).rejects.toThrow(/changed/)
      expect(purge).not.toHaveBeenCalled()
      await lifecycle.change(owner, w, p, { action: 'archive' })
      expect(await accounts.listProjects(owner, w)).toHaveLength(0)
      await expect(accounts.authorizeProject(other, w, p, 'read')).rejects.toThrow()
      await lifecycle.change(owner, w, p, { action: 'restore' })
      expect(await accounts.listProjects(owner, w)).toHaveLength(1)
      await lifecycle.change(owner, w, p, { ...confirm, action: 'zenodo', doi, digest })
      const [archived] = await lifecycle.archives(owner)
      expect(archived.doi).toBe(doi)
      expect(await accounts.listProjects(owner, w)).toHaveLength(0)
      const restored = await call('paper-import', archived)
      expect(restored.status).toBe(201)
      const copy = (await restored.json()) as { workspaceId: string; projectId: string }
      const recovered = await backup(copy.workspaceId, copy.projectId)
      expect((await workingPaper(recovered)).source).toBe(original.source)
      for (const entry of readPaperZip(bytes).files)
        expect(recovered).toContain(Buffer.from(entry.content).toString('base64'))
      const second = await accounts.createProject(owner, w, { id: 'sibling', name: 'Sibling' })
      const base = 'workspaces/' + w + '/projects/' + second.id
      const doc = CollaborativeDocument.fromPortableSource(
        readFileSync('examples/draftmatter-software-paper/paper.qmd', 'utf8'),
      )
      await store.appendUpdate({ workspaceId: w, projectId: second.id }, Y.encodeStateAsUpdate(doc.doc))
      doc.destroy()
      const download = await call(base + '/archive')
      const working = await workingPaper(await download.text())
      expect(working.source).toContain('Why is the denominator 35')
      expect(working.source).toContain('Each outcome classifies one article')
      expect(working.source).toContain('dm-change-assistance')
      const remove = { action: 'delete', title: second.name, revision: working.revision }
      expect((await call(base + '/lifecycle', { ...remove, title: 'sibling' })).ok).toBe(false)
      expect((await call(base + '/lifecycle', remove)).ok).toBe(true)
      expect(purge).toHaveBeenCalledTimes(2)
      expect(await accounts.listProjects(owner, w)).toHaveLength(0)
      await expect(accounts.createProject(owner, w, { id: p, name })).rejects.toThrow(/retired/)
    } finally {
      await pool.end()
    }
  },
  120000,
)
