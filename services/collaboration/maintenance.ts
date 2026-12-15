import { createHash, randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { CollaborationStoreError } from './fileStore'
import type { ObjectStorage } from './objectStorage'
import type { NotificationEmailDelivery } from './notificationDelivery'
import { PostgresCollaborationStore } from './postgresStore'

interface MaintenanceOptions {
  pool: Pick<Pool, 'query' | 'connect'>
  persistence: PostgresCollaborationStore
  objects: ObjectStorage
  objectPrefix?: string
  clock?: () => number
  idFactory?: () => string
  onWorkspaceDeleted?: (workspaceId: string) => void | Promise<void>
  notificationDelivery?: NotificationEmailDelivery
  publicAppUrl?: string
  fileTransfers?: {
    cleanupExpiredUploads(): Promise<void>
    deleteWorkspaceFiles(workspaceId: string): Promise<void>
  }
}

interface PolicyRow {
  workspace_id: string
  project_id: string
  retain_latest_snapshots: number | string
  snapshot_max_age_days: number | string
  retain_latest_backups: number | string
  backup_max_age_days: number | string
}

interface NotificationDeliveryRow {
  notification_id: string
  attempts: number | string
  workspace_id: string
  project_id: string
  kind: 'review-requested' | 'review-approved' | 'review-changes-requested' | 'review-cancelled'
  recipient_email: string | null
  active_member_id: string | null
  review_status: 'open' | 'approved' | 'changes-requested' | 'cancelled'
  actor_name: string | null
  actor_id: string
  workspace_name: string
  project_name: string
}

export interface MaintenanceMetrics {
  runs: number
  backupSuccesses: number
  backupFailures: number
  verificationFailures: number
  deletionSuccesses: number
  deletionFailures: number
  lifecycleFailures: number
  notificationDeliverySuccesses: number
  notificationDeliveryFailures: number
  lastRunAt?: string
  lastSuccessfulBackupAt?: string
  lastSuccessfulNotificationAt?: string
}

function iso(time: number) {
  return new Date(time).toISOString()
}

function backupId(time: number, suffix: string) {
  const timestamp = new Date(time).toISOString().replace(/[-:.TZ]/g, '')
  return `backup-${timestamp}-${suffix}`
}

export class CollaborationMaintenanceCoordinator {
  private readonly pool: Pick<Pool, 'query' | 'connect'>
  private readonly persistence: PostgresCollaborationStore
  private readonly objects: ObjectStorage
  private readonly objectPrefix: string
  private readonly clock: () => number
  private readonly idFactory: () => string
  private readonly onWorkspaceDeleted?: MaintenanceOptions['onWorkspaceDeleted']
  private readonly notificationDelivery?: NotificationEmailDelivery
  private readonly publicAppUrl?: string
  private readonly fileTransfers?: MaintenanceOptions['fileTransfers']
  private metrics: MaintenanceMetrics = {
    runs: 0,
    backupSuccesses: 0,
    backupFailures: 0,
    verificationFailures: 0,
    deletionSuccesses: 0,
    deletionFailures: 0,
    lifecycleFailures: 0,
    notificationDeliverySuccesses: 0,
    notificationDeliveryFailures: 0,
  }
  private running?: Promise<MaintenanceMetrics>

  constructor(options: MaintenanceOptions) {
    this.pool = options.pool
    this.persistence = options.persistence
    this.objects = options.objects
    this.objectPrefix = (options.objectPrefix ?? 'draftmatter').replace(/^\/+|\/+$/g, '')
    this.clock = options.clock ?? Date.now
    this.idFactory = options.idFactory ?? randomUUID
    this.onWorkspaceDeleted = options.onWorkspaceDeleted
    this.notificationDelivery = options.notificationDelivery
    this.publicAppUrl = options.publicAppUrl
    this.fileTransfers = options.fileTransfers
  }

  snapshot() {
    return { ...this.metrics }
  }

  private async policies() {
    const result = await this.pool.query<PolicyRow>(
      `SELECT cp.workspace_id, cp.project_id,
              p.retain_latest_snapshots, p.snapshot_max_age_days,
              p.retain_latest_backups, p.backup_max_age_days
       FROM draftmatter_collaboration_projects cp
       JOIN draftmatter_workspace_policies p ON p.workspace_id = cp.workspace_id
       JOIN draftmatter_workspaces w ON w.id = cp.workspace_id
       JOIN draftmatter_projects paper ON paper.workspace_id=cp.workspace_id AND paper.id=cp.project_id
       WHERE w.deleted_at IS NULL AND paper.deleted_at IS NULL
       ORDER BY cp.workspace_id, cp.project_id`,
    )
    return result.rows
  }

  async runBackupCycle() {
    const now = this.clock()
    for (const row of await this.policies()) {
      const scope = { workspaceId: row.workspace_id, projectId: row.project_id }
      const id = backupId(now, this.idFactory())
      try {
        const backup = await this.persistence.createBackup(scope, id)
        try {
          await this.persistence.verifyBackup(scope, backup.id)
          this.metrics.lastSuccessfulBackupAt = iso(now)
        } catch {
          this.metrics.verificationFailures += 1
          throw new Error('Managed backup verification failed.')
        }
        this.metrics.backupSuccesses += 1
      } catch {
        this.metrics.backupFailures += 1
      }
    }
  }

  async runLifecycleCycle() {
    const now = this.clock()
    const day = 24 * 60 * 60_000
    for (const row of await this.policies()) {
      const scope = { workspaceId: row.workspace_id, projectId: row.project_id }
      try {
        await this.persistence.applyLifecycle(scope, {
          retainLatest: Number(row.retain_latest_snapshots),
          maxAgeMs: Number(row.snapshot_max_age_days) * day,
          now,
        })
        await this.persistence.applyBackupLifecycle(scope, {
          retainLatest: Number(row.retain_latest_backups),
          maxAgeMs: Number(row.backup_max_age_days) * day,
          now,
        })
      } catch {
        this.metrics.lifecycleFailures += 1
      }
    }
  }

  async processDeletionRequests() {
    const due = await this.pool.query<{ id: string; workspace_id: string }>(
      `SELECT id, workspace_id FROM draftmatter_deletion_requests
       WHERE (status = 'scheduled' AND execute_after <= $1) OR status = 'running'
       ORDER BY execute_after, id`,
      [iso(this.clock())],
    )
    for (const request of due.rows) {
      // A session lock has no stale-time heuristic: a long purge retains its
      // lease, and a crashed process loses it as soon as PostgreSQL disconnects.
      // Keep this connection out of the pool until cleanup or failure is final.
      const lease = await this.pool.connect()
      const key = createHash('sha256').update(`draftmatter:workspace-deletion:${request.workspace_id}`).digest().readBigInt64BE(0).toString()
      let held = false, lost = false
      const disconnected = () => { lost = true }
      lease.on('error', disconnected)
      try {
        const lock = await lease.query<{ acquired: boolean }>('SELECT pg_try_advisory_lock($1::bigint) AS acquired', [key])
        if (!lock.rows[0]?.acquired) continue
        held = true
        const claimed = await lease.query(
          `UPDATE draftmatter_deletion_requests SET status = 'running', failure = NULL
           WHERE id = $1 AND ((status = 'scheduled' AND execute_after <= $2) OR status = 'running') RETURNING id`,
          [request.id, iso(this.clock())],
        )
        if (!claimed.rowCount) continue
        await this.onWorkspaceDeleted?.(request.workspace_id)
        if (lost) throw new Error('Workspace deletion lease was lost.')
        await this.fileTransfers?.deleteWorkspaceFiles(request.workspace_id)
        if (lost) throw new Error('Workspace deletion lease was lost.')
        const projects = await this.pool.query<{ id: string }>(
          'SELECT id FROM draftmatter_projects WHERE workspace_id = $1',
          [request.workspace_id],
        )
        for (const project of projects.rows) {
          if (lost) throw new Error('Workspace deletion lease was lost.')
          try {
            await this.persistence.deleteProjectState({ workspaceId: request.workspace_id, projectId: project.id })
          } catch (error) {
            if (!(error instanceof CollaborationStoreError && error.code === 'not-found')) throw error
          }
        }
        const remainingPrefix = `${this.objectPrefix}/workspaces/${request.workspace_id}/`
        for (const objectKey of await this.objects.list(remainingPrefix)) {
          if (lost) throw new Error('Workspace deletion lease was lost.')
          await this.objects.delete(objectKey)
        }
        // Check the same session before removing the final metadata. Never let a
        // worker whose lease was lost mark another worker's request failed.
        await lease.query('SELECT 1')
        await lease.query('DELETE FROM draftmatter_workspaces WHERE id = $1', [request.workspace_id])
        this.metrics.deletionSuccesses += 1
      } catch {
        if (held && !lost) await lease.query(
          `UPDATE draftmatter_deletion_requests SET status = 'failed', failure = $2
           WHERE id = $1 AND status = 'running'`,
          [request.id, 'Managed workspace deletion failed; an operator retry or owner cancellation is required.'],
        ).catch(() => { lost = true })
        this.metrics.deletionFailures += 1
      } finally {
        if (held && !lost) await lease.query('SELECT pg_advisory_unlock($1::bigint)', [key]).catch(() => { lost = true })
        lease.removeListener('error', disconnected)
        lease.release(lost)
      }
    }
  }

  async processNotificationDeliveries() {
    if (!this.notificationDelivery || !this.publicAppUrl) return
    const now = this.clock()
    const dueAt = iso(now)
    const staleLeaseAt = iso(now - 15 * 60_000)
    const due = await this.pool.query<NotificationDeliveryRow>(
      `SELECT d.notification_id, d.attempts, n.workspace_id, n.project_id, n.kind,
              recipient.email AS recipient_email, actor.display_name AS actor_name,
              actor.id AS actor_id, w.name AS workspace_name, p.name AS project_name,
              COALESCE(active_member.user_id, reviewer.accepted_by) AS active_member_id, review.status AS review_status
       FROM draftmatter_notification_deliveries d
       JOIN draftmatter_notifications n ON n.id = d.notification_id
       JOIN draftmatter_users recipient ON recipient.id = n.user_id
       JOIN draftmatter_users actor ON actor.id = n.actor_id
       JOIN draftmatter_review_requests review ON review.id = n.review_request_id
       LEFT JOIN draftmatter_memberships active_member
         ON active_member.workspace_id = n.workspace_id AND active_member.user_id = n.user_id
        AND active_member.revoked_at IS NULL
       LEFT JOIN draftmatter_project_reviewers reviewer
         ON reviewer.workspace_id = n.workspace_id AND reviewer.project_id = n.project_id
        AND reviewer.accepted_by = n.user_id AND reviewer.revoked_at IS NULL AND reviewer.access_expires_at > $1
       JOIN draftmatter_workspaces w ON w.id = n.workspace_id
       JOIN draftmatter_projects p ON p.workspace_id = n.workspace_id AND p.id = n.project_id
       WHERE d.delivered_at IS NULL AND d.discarded_at IS NULL
         AND d.next_attempt_at <= $1 AND (d.leased_at IS NULL OR d.leased_at <= $2)
         AND w.deleted_at IS NULL AND p.deleted_at IS NULL
       ORDER BY d.next_attempt_at, d.notification_id LIMIT 100`,
      [dueAt, staleLeaseAt],
    )
    for (const delivery of due.rows) {
      const statusMatches = (delivery.kind === 'review-requested' && delivery.review_status === 'open')
        || (delivery.kind === 'review-approved' && delivery.review_status === 'approved')
        || (delivery.kind === 'review-changes-requested' && delivery.review_status === 'changes-requested')
        || (delivery.kind === 'review-cancelled' && delivery.review_status === 'cancelled')
      if (!delivery.recipient_email || !delivery.active_member_id || !statusMatches) {
        await this.pool.query(
          `UPDATE draftmatter_notification_deliveries
           SET discarded_at = $2, leased_at = NULL,
               last_error = 'Notification is no longer deliverable because its recipient or review state changed.'
           WHERE notification_id = $1 AND delivered_at IS NULL AND discarded_at IS NULL`,
          [delivery.notification_id, dueAt],
        )
        continue
      }
      const claimed = await this.pool.query<{ attempts: number | string }>(
        `UPDATE draftmatter_notification_deliveries
         SET leased_at = $2, attempts = attempts + 1
         WHERE notification_id = $1 AND delivered_at IS NULL AND discarded_at IS NULL
           AND next_attempt_at <= $2 AND (leased_at IS NULL OR leased_at <= $3)
         RETURNING attempts`,
        [delivery.notification_id, dueAt, staleLeaseAt],
      )
      if (!claimed.rowCount) continue
      const attempts = Number(claimed.rows[0].attempts)
      try {
        await this.notificationDelivery.deliver({
          id: delivery.notification_id,
          to: delivery.recipient_email,
          kind: delivery.kind,
          actorName: delivery.actor_name || delivery.actor_id,
          workspaceName: delivery.workspace_name,
          projectName: delivery.project_name,
          actionUrl: this.publicAppUrl,
        })
        const deliveredAt = iso(this.clock())
        await this.pool.query(
          `UPDATE draftmatter_notification_deliveries
           SET delivered_at = $2, leased_at = NULL, last_error = NULL
           WHERE notification_id = $1 AND delivered_at IS NULL`,
          [delivery.notification_id, deliveredAt],
        )
        this.metrics.notificationDeliverySuccesses += 1
        this.metrics.lastSuccessfulNotificationAt = deliveredAt
      } catch {
        const discarded = attempts >= 8
        const delay = Math.min(24 * 60 * 60_000, 5 * 60_000 * (2 ** Math.max(0, attempts - 1)))
        await this.pool.query(
          `UPDATE draftmatter_notification_deliveries
           SET leased_at = NULL, next_attempt_at = $2, discarded_at = $3,
               last_error = 'Notification provider delivery failed; retry is bounded and contains no manuscript content.'
           WHERE notification_id = $1 AND delivered_at IS NULL`,
          [delivery.notification_id, iso(this.clock() + delay), discarded ? iso(this.clock()) : null],
        )
        this.metrics.notificationDeliveryFailures += 1
      }
    }
  }

  runOnce() {
    if (this.running) return this.running
    this.running = (async () => {
      this.metrics.runs += 1
      this.metrics.lastRunAt = iso(this.clock())
      await this.runBackupCycle()
      await this.runLifecycleCycle()
      try { await this.fileTransfers?.cleanupExpiredUploads() } catch { this.metrics.lifecycleFailures += 1 }
      await this.processNotificationDeliveries()
      await this.processDeletionRequests()
      return this.snapshot()
    })().finally(() => { this.running = undefined })
    return this.running
  }
}
