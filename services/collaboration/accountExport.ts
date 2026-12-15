import { paperRevision } from './paperLifecycle'
import { createHash } from 'node:crypto'
import type { AccountIdentityAdmin } from './accountErasure'
import type { Pool } from 'pg'
import type { PostgresWorkspaceService } from './postgresWorkspaceService'
import type { PostgresProjectFileService } from './projectFiles'
import type { ObjectStorage } from './objectStorage'
import { WorkspaceAccessError } from '../../src/collaboration/workspaceService'

export function accountExport(pool: Pool, workspaces: PostgresWorkspaceService, objects: ObjectStorage, files: PostgresProjectFileService, identity?: AccountIdentityAdmin) {
  return async (token: string, scope?: {workspaceId:string; projectId:string}) => {
    if (scope) {
      const {workspaceId,projectId} = scope
      const requireOwner = async () => {
        const access = await workspaces.authorizeProject(token,workspaceId,projectId,'read')
        if (access.role !== 'owner') throw new WorkspaceAccessError('forbidden','Only the owner can download a full backup.')
      }
      await requireOwner()
      const ids = [workspaceId,projectId]
      const revision = await paperRevision(pool,ids)
      const heads = (await pool.query('SELECT path, version_id AS id FROM draftmatter_project_file_heads WHERE workspace_id=$1 AND project_id=$2 AND deleted=false',ids)).rows
      async function* paper() {
        yield {type:'project',workspaceId,projectId,heads,revision}
        yield* history(workspaceId, projectId, requireOwner)
        await requireOwner()
        if (await paperRevision(pool,ids) !== revision) throw new Error('Paper changed during download.')
        yield {type:'complete'}
      }
      return stream(paper())
    }
    const records = await workspaces.exportAccount(token)
    const session = await workspaces.accountIdentity(token)
    const provider = session.subject && identity?.read ? await identity.read(session.subject) : undefined
    let catalogue: Awaited<ReturnType<typeof workspaces.listWorkspaces>> = []
    try { catalogue = await workspaces.listWorkspaces(token) }
    catch (error) {
      if (!(error instanceof WorkspaceAccessError && error.code === 'alpha_access_pending')) throw error
    }
    async function* lines() {
      yield {type:'account', records, provider}
      for (const workspace of catalogue) {
        // A reviewer can read the live paper, not the team's archived history.
        if ('reviewOnly' in workspace && workspace.reviewOnly) continue
        for (const project of await workspaces.listProjects(token,workspace.id)) {
          const scope = {workspaceId: workspace.id, projectId: project.id}
          const requireMember = async () => {
            const access = await workspaces.authorizeProject(token,scope.workspaceId,scope.projectId,'read')
            if (access.reviewOnly) throw new WorkspaceAccessError('forbidden', 'Workspace membership is required to export project history.')
          }
          await requireMember()
          yield {type:'project',...scope,name:project.name}
          yield* history(scope.workspaceId,scope.projectId,requireMember)
        }
      }
      yield {type:'complete'}
    }
    return stream(lines())
    async function* history(workspaceId:string, projectId:string, requireMember:()=>Promise<void>) {
      const checkpoints = await pool.query<{id:string; snapshot_id:string; name:string; created_at:Date}>(
        'SELECT id,snapshot_id,name,created_at FROM draftmatter_recovery_checkpoints WHERE workspace_id=$1 AND project_id=$2 ORDER BY created_at,id',
        [workspaceId,projectId],
      )
      for (const checkpoint of checkpoints.rows) yield {type:'checkpoint',workspaceId,projectId,...checkpoint}
      const snapshots = await pool.query<{id:string; object_key:string; sha256:string; through_sequence:string; created_at:Date}>(
        "SELECT id,object_key,sha256,through_sequence,created_at FROM draftmatter_collaboration_snapshots WHERE workspace_id=$1 AND project_id=$2 AND state='ready' ORDER BY through_sequence,id",
        [workspaceId,projectId],
      )
      for (const snapshot of snapshots.rows) {
        await requireMember()
        const {bytes} = await objects.get(snapshot.object_key)
        if (createHash('sha256').update(bytes).digest('hex') !== snapshot.sha256) throw new Error('Snapshot integrity check failed.')
        yield {type:'snapshot', workspaceId,projectId, id:snapshot.id, sequence:snapshot.through_sequence, createdAt:snapshot.created_at, base64:Buffer.from(bytes).toString('base64')}
      }
      let sequence = '0'
      while (true) {
        await requireMember()
        const result = await pool.query<{sequence:string; received_at:Date; payload:Buffer}>(
          'SELECT sequence,received_at,payload FROM draftmatter_collaboration_updates WHERE workspace_id=$1 AND project_id=$2 AND sequence>$3 ORDER BY sequence LIMIT 1',
          [workspaceId,projectId,sequence],
        )
        const update = result.rows[0]
        if (!update) break
        sequence = update.sequence
        yield {type:'update',workspaceId,projectId,sequence,receivedAt:update.received_at,base64:update.payload.toString('base64')}
      }
      const versions = await pool.query<{id:string;path:string;size:string;mediaType:string}>(
        `SELECT id,path,size,media_type AS "mediaType" FROM draftmatter_project_files
          WHERE workspace_id=$1 AND project_id=$2 AND state='ready' ORDER BY created_at,id`,
        [workspaceId,projectId],
      )
      for (const {id,path,size,mediaType} of versions.rows) {
        await requireMember()
        const {rows:parts} = await pool.query<{partNumber:number;size:number;sha256:string}>(
          `SELECT part_number AS "partNumber",size,sha256 FROM draftmatter_project_file_parts
            WHERE workspace_id=$1 AND project_id=$2 AND file_id=$3 ORDER BY part_number`,
          [workspaceId,projectId,id],
        )
        yield {type:'file',workspaceId,projectId,id,path,size:Number(size),mediaType,parts}
        for (const {partNumber} of parts) {
          const {bytes} = await files.readPart(token,{workspaceId,projectId},id,partNumber)
          yield {type:'file-part',workspaceId,projectId,id,partNumber,base64:Buffer.from(bytes).toString('base64')}
        }
      }
    }
  }
  function stream(iterator: AsyncGenerator<unknown,void>) {
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await iterator.next()
        if (next.done) controller.close()
        else controller.enqueue(new TextEncoder().encode(JSON.stringify(next.value) + '\n'))
      },
      async cancel() { await iterator.return(undefined) },
    })
  }
}
