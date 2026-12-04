import * as Y from 'yjs'
import { CollaborationMaintenanceCoordinator } from './maintenance'
import { MemoryObjectStorage } from './objectStorage'
import { PostgresCollaborationStore } from './postgresStore'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { it, expect } from 'vitest'
import { PostgresWorkspaceService } from './postgresWorkspaceService'
import { runCollaborationMigrations } from './migrations'

it.skipIf(!process.env.DM_TEST_POSTGRES_URL)('keeps publication optional and requires ownership transfer before requesting closure', async () => {
  const url = new URL(process.env.DM_TEST_POSTGRES_URL!)
  if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/draftmatter_test_')) throw Error('Disposable localhost database required')
  const pool = new Pool({connectionString:url.href})
  const owner = 'owner-' + randomUUID(), member = 'member-' + randomUUID(), workspace = 'ws-' + randomUUID()
  const service = new PostgresWorkspaceService({pool, identity:{async verify(id) {
    return {userId:id,sessionId:'session-' + id,email:id+'@example.test'}
  }}})
  try {
    await runCollaborationMigrations(pool)
    await service.createWorkspace(owner,{id:workspace,name:'Shared paper'})
    await service.getCurrentIdentity(member)
    await pool.query("INSERT INTO draftmatter_memberships(workspace_id,user_id,role) VALUES($1,$2,'editor')",[workspace,member])
    const details = {name:owner,affiliations:['Institute']}
    const saved = await service.saveAuthorProfile(owner,{details,published:false})
    expect(await service.publicAuthor(saved.id)).toBeUndefined()
    await service.saveAuthorProfile(owner,{details,published:true})
    expect(await service.publicAuthor(saved.id)).toEqual(details)
    expect(await service.searchAuthors(member,owner)).toHaveLength(1)
    await expect(service.requestAccountClosure(owner,owner+'@example.test')).rejects.toThrow(/Transfer ownership/)
    await expect(service.transferOwnership(member,workspace,owner)).rejects.toThrow()
    const objects = new MemoryObjectStorage()
    const persistence = new PostgresCollaborationStore({pool, objects})
    const maintenance = new CollaborationMaintenanceCoordinator({pool, objects, persistence})
    const privateId = 'private-' + randomUUID()
    await service.createWorkspace(owner,{id:privateId,name:'Private'})
    const doc = new Y.Doc()
    doc.getText('manuscript').insert(0,'Retained paper content')
    for (const id of [privateId,workspace]) {
      await service.createProject(owner,id,{id:'paper',name:'Manuscript'})
      await persistence.appendUpdate({workspaceId:id,projectId:'paper'},Y.encodeStateAsUpdate(doc))
    }
    await service.transferOwnership(owner,workspace,member)
    expect((await service.listWorkspaces(member))[0].role).toBe('owner')
    expect((await service.exportAccount(owner)).profile).toMatchObject([{details}])
    await service.requestAccountClosure(owner,owner+'@example.test')
    expect(await service.publicAuthor(saved.id)).toBeUndefined()
    await maintenance.processDeletionRequests()
    expect((await pool.query('SELECT id FROM draftmatter_workspaces WHERE id=$1',[privateId])).rowCount).toBe(0)
    await service.authorizeProject(member,workspace,'paper','edit')
    const retained = await persistence.load({workspaceId:workspace,projectId:'paper'})
    const reopened = new Y.Doc()
    for (const bytes of [...(retained.snapshot ? [retained.snapshot] : []),...retained.updates]) Y.applyUpdate(reopened,bytes)
    expect(reopened.getText('manuscript').toString()).toBe('Retained paper content')
    reopened.destroy()
    doc.destroy()
  } finally { await pool.end() }
})
