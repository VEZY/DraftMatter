import { createHash } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { WorkspaceAccessError } from '../../src/collaboration/workspaceService'
import { readPaperZip, zenodoId } from '../../src/paperArchive'
import type { PostgresWorkspaceService } from './postgresWorkspaceService'

function invalid(message: string): never {
  throw new WorkspaceAccessError('invalid-request', message)
}

export async function publishedPaper(input: string) {
  try {
    const { origin, id, doi } = zenodoId(input)
    const endpoint = origin + '/api/records/' + id
    const signal = AbortSignal.timeout(90000)
    const response = await fetch(endpoint, { redirect: 'error', signal })
    if (!response.ok) throw Error()
    const record = (await response.json()) as {
      doi: string
      id: number
      conceptdoi: string
      files: { key: string; size: number; checksum: string }[]
    }
    const version = zenodoId(record.doi)
    if (![record.doi, record.conceptdoi].includes(doi) || version.origin !== origin || version.id !== String(record.id))
      throw Error()
    const file = record.files.find((item) => item.key === 'project.zip')
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 128 * 1024 * 1024) throw Error()
    const download = await fetch(origin + '/api/records/' + version.id + '/files/project.zip/content', {
      redirect: 'error',
      signal,
    })
    if (!download.ok || !download.body) throw Error()
    const bytes = new Uint8Array(file.size)
    let offset = 0
    const reader = download.body.getReader()
    while (true) {
      const part = await reader.read()
      if (part.done) break
      if (part.value.length > bytes.length - offset) {
        await reader.cancel()
        throw Error()
      }
      bytes.set(part.value, offset)
      offset += part.value.length
    }
    if (offset !== file.size || 'md5:' + createHash('md5').update(bytes).digest('hex') !== file.checksum) throw Error()
    readPaperZip(bytes)
    return { bytes, doi: version.doi, digest: createHash('sha256').update(bytes).digest('hex') }
  } catch {
    return invalid(
      'Cannot verify this public Zenodo version. Use a version DOI with a DraftMatter project.zip up to 128 MiB.',
    )
  }
}

export async function paperRevision(db: Pool | PoolClient, ids: string[]) {
  const state = await db.query(
    'SELECT next_sequence,last_activity_at FROM draftmatter_collaboration_projects WHERE workspace_id=$1 AND project_id=$2',
    ids,
  )
  const files = await db.query(
    'SELECT path,version_id,deleted FROM draftmatter_project_file_heads WHERE workspace_id=$1 AND project_id=$2 ORDER BY path',
    ids,
  )
  return createHash('sha256')
    .update(JSON.stringify([state.rows, files.rows]))
    .digest('hex')
}

export class PaperLifecycle {
  constructor(
    private pool: Pool,
    private accounts: PostgresWorkspaceService,
    private disconnect: (workspace: string, project: string) => void,
    private purge: (workspace: string, project: string) => Promise<void>,
  ) {}

  async revision(token: string, w: string, p: string) {
    await this.accounts.listProjectAccess(token, w, p)
    return { revision: await paperRevision(this.pool, [w, p]) }
  }

  async archives(token: string) {
    const { userId } = await this.accounts.getCurrentIdentity(token)
    return (
      await this.pool.query(
        `SELECT a.workspace_id AS "workspaceId", a.project_id AS id, a.name,a.doi,a.digest
      FROM draftmatter_paper_archives a JOIN draftmatter_memberships m ON m.workspace_id=a.workspace_id
      JOIN draftmatter_workspaces w ON w.id=a.workspace_id WHERE m.user_id=$1 AND m.role='owner'
      AND m.revoked_at IS NULL AND w.deleted_at IS NULL AND a.name IS NOT NULL ORDER BY a.name`,
        [userId],
      )
    ).rows
  }

  async change(
    token: string,
    workspace: string,
    project: string,
    request: {
      action: string
      title?: string
      revision?: string
      doi?: string
      digest?: string
    },
  ) {
    const { userId } = await this.accounts.getCurrentIdentity(token, 'write')
    const ids = [workspace, project]
    const { action } = request
    if (!['archive', 'restore', 'delete', 'zenodo'].includes(action)) invalid('Unknown action.')
    const destructive = action === 'delete' || action === 'zenodo'
    if (action === 'zenodo') await this.accounts.listProjectAccess(token, workspace, project)
    const published = action === 'zenodo' ? await publishedPaper(request.doi ?? '') : undefined
    if (published && published.digest !== request.digest) invalid('Check the published files again.')
    const db = await this.pool.connect()
    try {
      await db.query('BEGIN')
      const owner = await db.query(
        `SELECT m.user_id FROM draftmatter_memberships m JOIN draftmatter_workspaces w ON w.id=m.workspace_id
        WHERE m.workspace_id=$1 AND m.user_id=$2 AND m.role='owner' AND m.revoked_at IS NULL AND w.deleted_at IS NULL FOR UPDATE`,
        [workspace, userId],
      )
      if (!owner.rowCount)
        throw new WorkspaceAccessError('forbidden', 'Only the workspace owner can manage this paper.')
      const paper = (
        await db.query(
          'SELECT name,deleted_at FROM draftmatter_projects WHERE workspace_id=$1 AND id=$2 FOR UPDATE',
          ids,
        )
      ).rows[0]
      if (!paper || Boolean(paper.deleted_at) !== (action === 'restore'))
        invalid('This paper is no longer available. Refresh your papers.')
      if (action === 'restore') {
        const restored = await db.query(
          'DELETE FROM draftmatter_paper_archives WHERE workspace_id=$1 AND project_id=$2 AND doi IS NULL',
          ids,
        )
        if (restored.rowCount !== 1) invalid('This paper has no restorable online archive.')
        await db.query('UPDATE draftmatter_projects SET deleted_at=NULL WHERE workspace_id=$1 AND id=$2', ids)
      } else {
        if (destructive) {
          if (request.title !== paper.name) invalid('Type the exact paper title to confirm.')
          await db.query(
            'SELECT next_sequence FROM draftmatter_collaboration_projects WHERE workspace_id=$1 AND project_id=$2 FOR UPDATE',
            ids,
          )
          if (request.revision !== (await paperRevision(db, ids)))
            invalid('The paper changed. Download or review the latest version first.')
          const uploads = await db.query(
            "SELECT id FROM draftmatter_project_files WHERE workspace_id=$1 AND project_id=$2 AND state='uploading'",
            ids,
          )
          if (uploads.rowCount) invalid('Finish or cancel uploads before deleting this paper.')
        }
        await db.query(
          'INSERT INTO draftmatter_paper_archives(workspace_id,project_id,name,doi,digest,purge_pending) VALUES($1,$2,$3,$4,$5,$6)',
          [
            ...ids,
            action === 'delete' ? null : paper.name,
            published?.doi ?? null,
            published?.digest ?? null,
            destructive,
          ],
        )
        await db.query(
          destructive
            ? 'DELETE FROM draftmatter_projects WHERE workspace_id=$1 AND id=$2'
            : 'UPDATE draftmatter_projects SET deleted_at=CURRENT_TIMESTAMP WHERE workspace_id=$1 AND id=$2',
          ids,
        )
      }
      await db.query('COMMIT')
    } catch (error) {
      await db.query('ROLLBACK')
      throw error
    } finally {
      db.release()
    }
    this.disconnect(workspace, project)
    if (destructive) await this.clean(workspace, project)
  }

  private async clean(workspace: string, project: string) {
    try {
      await this.purge(workspace, project)
      await this.pool.query(
        'UPDATE draftmatter_paper_archives SET purge_pending=false WHERE workspace_id=$1 AND project_id=$2',
        [workspace, project],
      )
    } catch {
      process.stderr.write('Paper storage cleanup pending. Will retry.\n')
    }
  }

  async retry() {
    const pending = await this.pool.query(
      'SELECT workspace_id,project_id FROM draftmatter_paper_archives WHERE purge_pending=true',
    )
    for (const row of pending.rows) await this.clean(row.workspace_id, row.project_id)
  }
}
