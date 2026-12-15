import { restorePaper } from './restorePaper'
import { PaperLifecycle } from './paperLifecycle'
import { ZenodoService, zenodoConfig } from './zenodo'
import { ZenodoUploads } from './zenodoUploads'
import { accountExport } from './accountExport'
import { keycloakAccountAdmin, processAccountErasures } from './accountErasure'
import { Pool } from 'pg'
import { PostgresEntitlementService, SignedEntitlementWebhookProcessor } from './entitlements'
import type { CollaborationServiceConfig } from './config'
import { createDraftMatterHocuspocusServer, disconnectAffectedSessions } from './hocuspocusServer'
import { createCollaborationHttpApi, handleNodeHttpRequest } from './httpApi'
import { runCollaborationMigrations } from './migrations'
import { CollaborationMaintenanceCoordinator } from './maintenance'
import { WebhookNotificationEmailDelivery } from './notificationDelivery'
import { S3ObjectStorage } from './objectStorage'
import { OidcIdentityVerifier } from './oidcIdentity'
import { IdentityAdmission } from './identityAdmission'
import { PostgresCollaborationStore } from './postgresStore'
import { PostgresWorkspaceService } from './postgresWorkspaceService'
import { PostgresProjectFileService } from './projectFiles'
import { S3ProjectFileStorage } from './projectFileStorage'
import type { ProjectAuthorizationService } from '../../src/collaboration/workspaceService'

export function createCollaborationService(config: CollaborationServiceConfig) {
  const pool = new Pool(config.database)
  const objects = new S3ObjectStorage(config.objectStorage.bucket, config.objectStorage.client)
  const entitlements = new PostgresEntitlementService(pool)
  const persistence = new PostgresCollaborationStore({
    pool,
    objects,
    objectPrefix: config.objectStorage.prefix,
    storageQuota: entitlements,
    maxUpdateBytes: config.maxPayloadBytes,
  })
  const identity = new OidcIdentityVerifier(config.oidc)
  const accountAdmin = config.accountAdmin && keycloakAccountAdmin(config.accountAdmin.realm, config.accountAdmin.clientId, config.accountAdmin.secret)
  let server: ReturnType<typeof createDraftMatterHocuspocusServer>
  const workspaces = new PostgresWorkspaceService({
    pool,
    identity,
    entitlements,
    onMembershipRevoked: (workspaceId, userId, projectId) => {
      if (server) disconnectAffectedSessions(server, workspaceId ? { workspaceId, userId, projectId } : { userId })
    },
  })
  const webhooks = new SignedEntitlementWebhookProcessor({ pool, secret: config.webhookSecret })
  const fileAuthorization: ProjectAuthorizationService = { authorizeProject: (token, workspaceId, projectId, capability) => workspaces.authorizeProjectFileTransfer(token, workspaceId, projectId, capability) }
  const storage = new S3ProjectFileStorage(config.objectStorage.bucket, config.objectStorage.client)
  const files = new PostgresProjectFileService({
    pool,
    storage,
    authorization: fileAuthorization,
    objectPrefix: config.objectStorage.prefix,
    totalQuotaBytes: config.projectFilesTotalQuotaBytes,
  })
  const notificationDelivery = config.notificationDelivery ? new WebhookNotificationEmailDelivery({
    url: config.notificationDelivery.webhookUrl,
    secret: config.notificationDelivery.webhookSecret,
    allowInsecureHttp: config.environment !== 'production',
  }) : undefined
  const maintenance = new CollaborationMaintenanceCoordinator({
    pool,
    persistence,
    objects,
    objectPrefix: config.objectStorage.prefix,
    onWorkspaceDeleted: workspaceId => { if (server) disconnectAffectedSessions(server, { workspaceId }) },
    notificationDelivery,
    publicAppUrl: config.notificationDelivery?.appUrl,
    fileTransfers: files,
  })
  const readiness = async () => {
    await pool.query('SELECT 1')
    await objects.healthCheck()
  }
  const zenodo = zenodoConfig(process.env, config.allowedOrigins)
  const zenodoUploads = new ZenodoUploads(objects, config.objectStorage.prefix)
  const papers = new PaperLifecycle(pool,workspaces,
    (workspaceId,projectId) => server?.hocuspocus.closeConnections(workspaceId + ':' + projectId),
    (workspaceId,projectId) => storage.purge(config.objectStorage.prefix.replace(/^\/+|\/+$/g,'') + '/workspaces/' + workspaceId + '/projects/' + projectId + '/'))
  const api = createCollaborationHttpApi({
    papers, restorePaper: restorePaper(workspaces,files,persistence),
    zenodo: zenodo && new ZenodoService(pool, zenodo, zenodoUploads),
    workspaces,
    entitlements,
    webhooks,
    readiness,
    dashboard: persistence.dashboard,
    connections: () => server?.hocuspocus.getConnectionsCount() ?? 0,
    allowedOrigins: config.allowedOrigins,
    publicConfig: { oidcIssuer: config.oidc.issuer, oidcClientId: config.oidc.clientId, registrationEnabled: config.oidc.registrationEnabled, orcidLinkingEnabled: config.oidc.orcidLinkingEnabled },
    ...(config.identityAdmission ? { identityAdmission: new IdentityAdmission(config.identityAdmission) } : {}),
    identitySecurity: identity.alphaSecurityPolicy,
    maintenanceMetrics: () => maintenance.snapshot(),
    backups: persistence,
    files,
    fileAuthorization,
    accountArchive: accountExport(pool, workspaces, objects, files, accountAdmin),
    accountErasureEnabled: Boolean(accountAdmin),
    onProjectRestored: ({ workspaceId, projectId }) => server?.hocuspocus.closeConnections(`${workspaceId}:${projectId}`),
  })
  server = createDraftMatterHocuspocusServer({
    authorization: workspaces,
    persistence,
    port: config.port,
    address: config.address,
    maxPayloadBytes: config.maxPayloadBytes,
    tokenRefreshMs: config.tokenRefreshMs,
    allowedOrigins: config.allowedOrigins,
    httpHandler: (request, response) => handleNodeHttpRequest(request, response, api),
  })

  let started = false
  let accountTimer: NodeJS.Timeout | undefined
  let accountWork: Promise<void> | undefined
  const runAccountMaintenance = () => {
    if (!accountAdmin || accountWork) return
    accountWork = (async () => {
      await pool.query(`UPDATE draftmatter_deletion_requests d SET status='scheduled',failure=NULL
        FROM draftmatter_account_closures c, draftmatter_workspaces w
        WHERE d.requested_by=c.user_id AND d.workspace_id=w.id AND w.deleted_at IS NOT NULL AND d.status='failed'`)
      await maintenance.processDeletionRequests()
      await processAccountErasures(pool,accountAdmin)
    })().catch(() => {
      process.stderr.write('DraftMatter account maintenance failed. The worker will retry.\n')
    }).finally(() => { accountWork = undefined })
  }
  let maintenanceTimer: NodeJS.Timeout | undefined
  let uploadTimer: NodeJS.Timeout | undefined
  let uploadCleanup: Promise<void> | undefined
  const sweepUploads = () => {
    void papers.retry().catch(() => process.stderr.write('Paper cleanup retry failed.\n'))
    if (uploadCleanup) return
    uploadCleanup = zenodoUploads.cleanup(pool).catch(() => {
      process.stderr.write('Temporary Zenodo archive cleanup failed. The worker will retry.\n')
    }).finally(() => { uploadCleanup = undefined })
  }
  let notificationTimer: NodeJS.Timeout | undefined
  return {
    pool,
    objects,
    entitlements,
    persistence,
    workspaces,
    server,
    api,
    files,
    async start() {
      if (started) return server.address
      await runCollaborationMigrations(pool)
      await readiness()
      await server.listen()
      started = true
      // Resume authorized deletion work immediately after a crash, rather than
      // leaving its workspace blocked until the daily maintenance interval.
      void maintenance.processDeletionRequests().catch(() => {
        process.stderr.write(`${JSON.stringify({ level: 'error', event: 'collaboration.deletion_recovery_failed' })}\n`)
      })
      void files.cleanupExpiredUploads().catch(() => {
        process.stderr.write(`${JSON.stringify({ level: 'error', event: 'collaboration.file_cleanup_failed' })}\n`)
      })
      sweepUploads()
      uploadTimer = setInterval(sweepUploads, 5 * 60 * 1000)
      uploadTimer.unref()
      maintenanceTimer = setInterval(() => {
        void maintenance.runOnce().catch(() => {
          process.stderr.write(`${JSON.stringify({ level: 'error', event: 'collaboration.maintenance_failed' })}\n`)
        })
      }, config.maintenanceIntervalMs)
      maintenanceTimer.unref()
      if (accountAdmin) {
        runAccountMaintenance()
        accountTimer = setInterval(runAccountMaintenance, 60_000)
        accountTimer.unref()
      }
      if (notificationDelivery) {
        void maintenance.processNotificationDeliveries().catch(() => {
          process.stderr.write(`${JSON.stringify({ level: 'error', event: 'collaboration.notification_delivery_failed' })}\n`)
        })
        notificationTimer = setInterval(() => {
          void maintenance.processNotificationDeliveries().catch(() => {
            process.stderr.write(`${JSON.stringify({ level: 'error', event: 'collaboration.notification_delivery_failed' })}\n`)
          })
        }, config.notificationDeliveryIntervalMs)
        notificationTimer.unref()
      }
      return server.address
    },
    async stop() {
      if (!started) {
        await pool.end()
        return
      }
      let timeout: NodeJS.Timeout | undefined
      try {
        if (accountTimer) clearInterval(accountTimer)
        if (uploadTimer) clearInterval(uploadTimer)
        await uploadCleanup
        await accountWork
        if (maintenanceTimer) clearInterval(maintenanceTimer)
        maintenanceTimer = undefined
        if (notificationTimer) clearInterval(notificationTimer)
        notificationTimer = undefined
        await Promise.race([
          server.destroy(),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Collaboration service shutdown timed out.')), config.shutdownTimeoutMs)
            timeout.unref()
          }),
        ])
      } finally {
        if (timeout) clearTimeout(timeout)
        await pool.end()
        started = false
      }
    },
    maintenance,
  }
}
