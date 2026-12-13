import { createHmac } from 'node:crypto'
import { DataType, newDb } from 'pg-mem'
import { describe, expect, it, vi } from 'vitest'
import type { CollaborationIdentityVerifier } from '../../src/collaboration/workspaceService'
import { PostgresEntitlementService, SignedEntitlementWebhookProcessor } from './entitlements'
import { runCollaborationMigrations } from './migrations'
import { PostgresWorkspaceService } from './postgresWorkspaceService'

function memoryPool() {
  const memory = newDb({ autoCreateForeignKeyIndices: true, noAstCoverageCheck: true })
  memory.public.registerOperator({
    operator: '~',
    left: DataType.text,
    right: DataType.text,
    returns: DataType.bool,
    implementation: (value, pattern) => new RegExp(String(pattern)).test(String(value)),
  })
  memory.public.registerFunction({
    name: 'char_length',
    args: [DataType.text],
    returns: DataType.integer,
    implementation: (value) => String(value).length,
  })
  const adapter = memory.adapters.createPg()
  return new adapter.Pool()
}

class FixtureIdentity implements CollaborationIdentityVerifier {
  constructor(private readonly sessionPrefix = 'session') {}

  async verify(token: string) {
    if (!/^[a-z][a-z0-9-]*$/.test(token)) throw new Error('Invalid fixture identity.')
    return {
      userId: token,
      sessionId: `${this.sessionPrefix}-${token}`,
      issuer: 'https://identity.example.test',
      subject: `subject-${token}`,
      email: `${token}@example.org`,
      displayName: token[0].toUpperCase() + token.slice(1),
    }
  }
}

async function database(onMembershipRevoked?: (workspaceId: string, userId: string, projectId?: string) => void) {
  const pool = memoryPool()
  await runCollaborationMigrations(pool)
  let id = 0
  const service = new PostgresWorkspaceService({ pool, identity: new FixtureIdentity(), idFactory: () => `id-${++id}`, onMembershipRevoked })
  return { pool, service }
}

describe('PostgreSQL workspace authorization', () => {
  it('retries a first-login secondary-index race only for the exact same provider-bound account', async () => {
    const { pool, service } = await database()
    await service.getCurrentIdentity('owner')
    vi.spyOn(pool, 'query').mockResolvedValueOnce({rows:[],rowCount:0} as never).mockRejectedValueOnce(Object.assign(new Error('Concurrent identity insert'), { code: '23505', constraint: 'draftmatter_identity_subject' }))
    await expect(service.getCurrentIdentity('owner')).resolves.toMatchObject({ userId: 'owner', email: 'owner@example.org' })
    const conflicting = new PostgresWorkspaceService({ pool, identity: { async verify() {
      return { userId: 'different-id', sessionId: 'different-session', issuer: 'https://identity.example.test', subject: 'subject-owner', email: 'another@example.org' }
    } } })
    // Inject the same real PostgreSQL conflict to exercise the non-merging path.
    vi.spyOn(pool, 'query').mockResolvedValueOnce({rows:[],rowCount:0} as never).mockRejectedValueOnce(Object.assign(new Error('Conflicting provider identity'), { code: '23505', constraint: 'draftmatter_identity_subject' }))
    await expect(conflicting.getCurrentIdentity('fixture')).rejects.toMatchObject({ code: 'unauthenticated' })
    expect((await pool.query('SELECT id, email FROM draftmatter_users')).rows).toEqual([expect.objectContaining({ id: 'owner', email: 'owner@example.org' })])
    await pool.end()
  })

  it('gives file parts a separate bounded budget and still rechecks project roles and revocation', async () => {
    const { pool, service } = await database()
    await service.createWorkspace('owner', { id: 'forest', name: 'Forest study' })
    await service.createProject('owner', 'forest', { id: 'paper', name: 'Canopy response' })
    const invitation = await service.createInvitation('owner', 'forest', { role: 'editor' })
    await service.acceptInvitation('editor', invitation.token)
    await pool.query('DELETE FROM draftmatter_rate_limit_events WHERE principal_key = $1', ['editor'])
    const limited = new PostgresWorkspaceService({ pool, identity: new FixtureIdentity('files'), rateLimits: {
      write: { limit: 1, windowMs: 60_000 }, files: { limit: 2, windowMs: 60_000 },
    } })
    await limited.authorizeProject('editor', 'forest', 'paper', 'edit')
    await expect(limited.authorizeProject('editor', 'forest', 'paper', 'edit')).rejects.toMatchObject({ code: 'rate-limited' })
    await expect(limited.authorizeProjectFileTransfer('editor', 'forest', 'paper', 'edit')).resolves.toMatchObject({ role: 'editor' })
    await expect(limited.authorizeProjectFileTransfer('editor', 'forest', 'paper', 'edit')).resolves.toMatchObject({ role: 'editor' })
    await expect(limited.authorizeProjectFileTransfer('editor', 'forest', 'paper', 'edit')).rejects.toMatchObject({ code: 'rate-limited' })
    await service.revokeMember('owner', 'forest', 'editor')
    await expect(service.authorizeProjectFileTransfer('editor', 'forest', 'paper', 'read')).rejects.toMatchObject({ code: 'not-found' })
    await pool.end()
  })

  it('persists onboarding progress per authenticated user', async () => {
    const { pool, service } = await database()
    await expect(service.getOnboardingProgress('owner')).resolves.toEqual({ completedTaskIds: [], dismissed: false })
    await expect(service.updateOnboardingProgress('owner', {
      completedTaskIds: ['create-or-open', 'author-profile'],
      dismissed: true,
    })).resolves.toMatchObject({
      completedTaskIds: ['create-or-open', 'author-profile'],
      dismissed: true,
    })
    await expect(service.getOnboardingProgress('owner')).resolves.toMatchObject({
      completedTaskIds: ['create-or-open', 'author-profile'],
      dismissed: true,
    })
    await expect(service.getOnboardingProgress('other')).resolves.toEqual({ completedTaskIds: [], dismissed: false })
    await pool.end()
  })

  it('persists tenant-scoped roles, invitations, revocation, and owner audit events', async () => {
    const revocations: string[] = []
    const { pool, service } = await database((workspaceId, userId) => revocations.push(`${workspaceId}:${userId}`))
    await service.createWorkspace('owner', { id: 'forest', name: 'Forest study' })
    await service.createProject('owner', 'forest', { id: 'paper', name: 'Canopy response' })
    await service.createWorkspace('other-owner', { id: 'other', name: 'Other tenant' })
    await service.createProject('other-owner', 'other', { id: 'private', name: 'Private paper' })

    await expect(service.getProject('owner', 'other', 'private')).rejects.toMatchObject({ code: 'not-found' })
    await expect(service.listProjects('unknown', 'forest')).rejects.toMatchObject({ code: 'not-found' })

    const editorInvite = await service.createInvitation('owner', 'forest', { role: 'editor', email: 'editor@example.org' })
    const editor = await service.acceptInvitation('editor', editorInvite.token)
    expect(editor).toMatchObject({ workspaceId: 'forest', userId: 'editor', role: 'editor' })
    await expect(service.authorizeProject('editor', 'forest', 'paper', 'edit')).resolves.toMatchObject({ role: 'editor' })

    const commenterInvite = await service.createInvitation('owner', 'forest', { role: 'commenter' })
    await expect(service.acceptInvitation('owner', commenterInvite.token)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(service.authorizeProject('owner', 'forest', 'paper', 'checkpoint')).resolves.toMatchObject({ role: 'owner' })
    await service.acceptInvitation('commenter', commenterInvite.token)
    await expect(service.authorizeProject('commenter', 'forest', 'paper', 'comment')).resolves.toMatchObject({ role: 'commenter' })
    await expect(service.authorizeProject('commenter', 'forest', 'paper', 'edit')).rejects.toMatchObject({ code: 'forbidden' })

    await service.revokeMember('owner', 'forest', 'editor')
    expect(revocations).toEqual(['forest:editor'])
    await expect(service.authorizeProject('editor', 'forest', 'paper', 'read')).rejects.toMatchObject({ code: 'not-found' })
    await expect(service.reauthorizeProject({ userId: 'editor', sessionId: 'session-editor' }, 'forest', 'paper', 'edit')).rejects.toMatchObject({ code: 'not-found' })
    expect(await service.listMembers('owner', 'forest')).toHaveLength(2)
    const audit = await service.listAuditEvents('owner', 'forest')
    expect(audit.map((event) => event.action)).toEqual(expect.arrayContaining([
      'workspace.created',
      'project.created',
      'invitation.created',
      'invitation.accepted',
      'member.revoked',
    ]))
    expect(JSON.stringify(audit)).not.toContain(editorInvite.token)
    await pool.end()
  })

  it('enforces durable rate limits and entitlement write suspension while preserving read access', async () => {
    const { pool, service } = await database()
    await service.createWorkspace('owner', { id: 'forest', name: 'Forest study' })
    await service.createProject('owner', 'forest', { id: 'paper', name: 'Canopy response' })
    await pool.query(`UPDATE draftmatter_entitlements SET status = 'suspended' WHERE workspace_id = 'forest'`)
    await expect(service.getProject('owner', 'forest', 'paper')).resolves.toMatchObject({ id: 'paper' })
    await expect(service.authorizeProject('owner', 'forest', 'paper', 'edit')).rejects.toMatchObject({ code: 'forbidden' })

    const limited = new PostgresWorkspaceService({
      pool,
      identity: new FixtureIdentity('limited'),
      rateLimits: { read: { limit: 1, windowMs: 60_000 } },
    })
    await pool.query('DELETE FROM draftmatter_rate_limit_events WHERE principal_key = $1', ['owner'])
    await expect(limited.getProject('owner', 'forest', 'paper')).resolves.toMatchObject({ id: 'paper' })
    await expect(limited.getProject('owner', 'forest', 'paper')).rejects.toMatchObject({ code: 'rate-limited', retryAfterMs: expect.any(Number) })
    await pool.end()
  })

  it('shares durable request budgets between sessions of the same account', async () => {
    const { pool, service } = await database()
    await service.createWorkspace('owner', { id: 'forest', name: 'Forest study' })
    await pool.query('DELETE FROM draftmatter_rate_limit_events WHERE principal_key = $1', ['owner'])
    const first = new PostgresWorkspaceService({ pool, identity: new FixtureIdentity('first-login'), rateLimits: { read: { limit: 1, windowMs: 60_000 } } })
    const second = new PostgresWorkspaceService({ pool, identity: new FixtureIdentity('second-login'), rateLimits: { read: { limit: 1, windowMs: 60_000 } } })
    await expect(first.listWorkspaces('owner')).resolves.toHaveLength(1)
    await expect(second.listWorkspaces('owner')).rejects.toMatchObject({ code: 'rate-limited' })
    await expect(second.listWorkspaces('other')).resolves.toEqual([])
    await pool.end()
  })

  it('reauthorizes normal realtime traffic without consuming the HTTP write budget', async () => {
    const { pool, service } = await database()
    await service.createWorkspace('owner', { id: 'forest', name: 'Forest study' })
    await service.createProject('owner', 'forest', { id: 'paper', name: 'Canopy response' })
    const identity = { userId: 'owner', sessionId: 'session-owner' }
    const before = await pool.query('SELECT COUNT(*) AS count FROM draftmatter_rate_limit_events')
    for (let index = 0; index < 150; index += 1) {
      await expect(service.reauthorizeProject(identity, 'forest', 'paper', 'edit')).resolves.toMatchObject({ role: 'owner' })
    }
    const after = await pool.query('SELECT COUNT(*) AS count FROM draftmatter_rate_limit_events')
    expect(Number(after.rows[0].count)).toBe(Number(before.rows[0].count))
    // The membership/entitlement query still runs on every frame, not a stale cache.
    await pool.query(`UPDATE draftmatter_entitlements SET status = 'suspended' WHERE workspace_id = 'forest'`)
    await expect(service.reauthorizeProject(identity, 'forest', 'paper', 'edit')).rejects.toMatchObject({ code: 'forbidden' })
    await pool.end()
  })

  it('persists tenant-scoped project roles and cancels reviews that a downgrade would strand', async () => {
    const policyChanges: string[] = []
    const { pool, service } = await database((workspaceId, userId, projectId) => policyChanges.push(`${workspaceId}:${userId}:${projectId}`))
    await service.createWorkspace('owner', { id: 'forest', name: 'Forest study' })
    await service.createProject('owner', 'forest', { id: 'paper', name: 'Canopy response' })
    await service.createProject('owner', 'forest', { id: 'appendix', name: 'Appendix' })
    await service.createWorkspace('other-owner', { id: 'other', name: 'Other lab' })
    await service.createProject('other-owner', 'other', { id: 'private', name: 'Private paper' })
    await service.acceptInvitation('editor', (await service.createInvitation('owner', 'forest', { role: 'editor' })).token)

    await expect(service.listProjectAccess('editor', 'forest', 'paper')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(service.setProjectRole('other-owner', 'forest', 'paper', 'editor', 'viewer')).rejects.toMatchObject({ code: 'not-found' })
    const review = await service.createReviewRequest('owner', 'forest', 'paper', { reviewerId: 'editor', message: 'Please review before submission.' })
    await expect(service.setProjectRole('owner', 'forest', 'paper', 'editor', 'viewer')).resolves.toMatchObject({
      userId: 'editor',
      workspaceRole: 'editor',
      projectRole: 'viewer',
      effectiveRole: 'viewer',
      displayName: 'Editor',
    })
    expect(policyChanges).toEqual(['forest:editor:paper'])
    await expect(service.authorizeProject('editor', 'forest', 'paper', 'edit')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(service.authorizeProject('editor', 'forest', 'appendix', 'edit')).resolves.toMatchObject({ role: 'editor' })
    expect(await service.listProjects('editor', 'forest')).toEqual([
      expect.objectContaining({ id: 'appendix', role: 'editor', participantCount: 2, reviewRequested: false }),
      expect.objectContaining({ id: 'paper', role: 'viewer', participantCount: 2, reviewRequested: false, lastActivityAt: expect.any(String) }),
    ])
    expect(await service.listReviewRequests('owner', 'forest', 'paper')).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: review.id, status: 'cancelled' }),
    ]))
    expect(await service.listProjectNotifications('owner', 'forest', 'paper')).toEqual(expect.arrayContaining([
      expect.objectContaining({ reviewRequestId: review.id, kind: 'review-cancelled', actorId: 'owner' }),
    ]))

    const restarted = new PostgresWorkspaceService({ pool, identity: new FixtureIdentity() })
    expect(await restarted.getProject('editor', 'forest', 'paper')).toMatchObject({ role: 'viewer' })
    expect(await restarted.listProjectAccess('owner', 'forest', 'paper')).toEqual(expect.arrayContaining([
      expect.objectContaining({ userId: 'editor', workspaceRole: 'editor', projectRole: 'viewer', effectiveRole: 'viewer' }),
    ]))
    await expect(restarted.clearProjectRole('owner', 'forest', 'paper', 'editor')).resolves.toMatchObject({ workspaceRole: 'editor', effectiveRole: 'editor' })
    await expect(restarted.authorizeProject('editor', 'forest', 'paper', 'edit')).resolves.toMatchObject({ role: 'editor' })
    const audit = await restarted.listAuditEvents('owner', 'forest')
    expect(audit.map((event) => event.action)).toEqual(expect.arrayContaining(['project.role.set', 'project.role.cleared', 'review.cancelled']))
    await pool.end()
  })

  it('persists tenant-scoped review approvals and user-scoped notifications atomically', async () => {
    const { pool, service } = await database()
    await service.createWorkspace('owner', { id: 'forest', name: 'Forest study' })
    await service.createProject('owner', 'forest', { id: 'paper', name: 'Canopy response' })
    await service.createWorkspace('other-owner', { id: 'other', name: 'Other lab' })
    await service.createProject('other-owner', 'other', { id: 'private', name: 'Private paper' })

    const reviewerInvite = await service.createInvitation('owner', 'forest', { role: 'commenter' })
    await service.acceptInvitation('reviewer', reviewerInvite.token)
    const viewerInvite = await service.createInvitation('owner', 'forest', { role: 'viewer' })
    await service.acceptInvitation('viewer', viewerInvite.token)

    expect(await service.listReviewParticipants('owner', 'forest', 'paper')).toEqual([
      expect.objectContaining({ userId: 'owner', role: 'owner' }),
      expect.objectContaining({ userId: 'reviewer', role: 'commenter' }),
    ])
    await expect(service.createReviewRequest('owner', 'forest', 'paper', { reviewerId: 'viewer', message: 'Please approve.' })).rejects.toMatchObject({ code: 'invalid-request' })

    const created = await service.createReviewRequest('owner', 'forest', 'paper', {
      reviewerId: 'reviewer',
      message: 'Please verify the statistical interpretation.',
    })
    expect(created).toMatchObject({ requestedBy: 'owner', reviewerId: 'reviewer', status: 'open' })
    await expect(service.createReviewRequest('owner', 'forest', 'paper', { reviewerId: 'reviewer', message: 'Duplicate' })).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(service.listReviewRequests('other-owner', 'forest', 'paper')).rejects.toMatchObject({ code: 'not-found' })
    expect(await service.listReviewRequests('viewer', 'forest', 'paper')).toEqual([])

    const reviewerNotifications = await service.listProjectNotifications('reviewer', 'forest', 'paper')
    expect(reviewerNotifications).toEqual([expect.objectContaining({ kind: 'review-requested', actorId: 'owner' })])
    expect(reviewerNotifications[0]).not.toHaveProperty('readAt')
    await expect(service.markProjectNotificationRead('owner', 'forest', 'paper', reviewerNotifications[0].id)).rejects.toMatchObject({ code: 'not-found' })
    const read = await service.markProjectNotificationRead('reviewer', 'forest', 'paper', reviewerNotifications[0].id)
    const readAgain = await service.markProjectNotificationRead('reviewer', 'forest', 'paper', reviewerNotifications[0].id)
    expect(readAgain.readAt).toBe(read.readAt)

    await expect(service.decideReviewRequest('owner', 'forest', 'paper', created.id, { decision: 'approved' })).rejects.toMatchObject({ code: 'forbidden' })
    const approved = await service.decideReviewRequest('reviewer', 'forest', 'paper', created.id, {
      decision: 'approved',
      note: 'The interpretation matches the reported interval.',
    })
    expect(approved).toMatchObject({ status: 'approved', decidedBy: 'reviewer', decisionNote: 'The interpretation matches the reported interval.' })
    await expect(service.decideReviewRequest('reviewer', 'forest', 'paper', created.id, { decision: 'changes-requested' })).rejects.toMatchObject({ code: 'invalid-request' })

    const cancellable = await service.createReviewRequest('owner', 'forest', 'paper', { reviewerId: 'reviewer', message: 'A second review pass.' })
    await expect(service.cancelReviewRequest('viewer', 'forest', 'paper', cancellable.id)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(service.cancelReviewRequest('owner', 'forest', 'paper', cancellable.id)).resolves.toMatchObject({ status: 'cancelled', cancelledAt: expect.any(String) })

    const restarted = new PostgresWorkspaceService({ pool, identity: new FixtureIdentity() })
    expect(await restarted.listReviewRequests('owner', 'forest', 'paper')).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: created.id, status: 'approved' }),
      expect.objectContaining({ id: cancellable.id, status: 'cancelled' }),
    ]))
    const ownerNotifications = await restarted.listProjectNotifications('owner', 'forest', 'paper')
    expect(ownerNotifications).toEqual([expect.objectContaining({ reviewRequestId: created.id, kind: 'review-approved', actorId: 'reviewer' })])
    expect(await restarted.listProjectNotifications('reviewer', 'forest', 'paper')).toEqual(expect.arrayContaining([
      expect.objectContaining({ reviewRequestId: cancellable.id, kind: 'review-cancelled', actorId: 'owner' }),
    ]))
    const revokedReview = await restarted.createReviewRequest('owner', 'forest', 'paper', { reviewerId: 'reviewer', message: 'Review before revocation.' })
    await restarted.revokeMember('owner', 'forest', 'reviewer')
    expect(await restarted.listReviewRequests('owner', 'forest', 'paper')).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: revokedReview.id, status: 'cancelled' }),
    ]))
    expect(await restarted.listProjectNotifications('owner', 'forest', 'paper')).toEqual(expect.arrayContaining([
      expect.objectContaining({ reviewRequestId: revokedReview.id, kind: 'review-cancelled', actorId: 'owner' }),
    ]))
    await expect(restarted.listProjectNotifications('reviewer', 'forest', 'paper')).rejects.toMatchObject({ code: 'not-found' })
    const audit = await restarted.listAuditEvents('owner', 'forest')
    expect(audit.map((event) => event.action)).toEqual(expect.arrayContaining(['review.requested', 'review.approved', 'review.cancelled']))
    await pool.end()
  })
})

describe('signed entitlement webhook boundary', () => {
  it('verifies signatures, applies limits atomically, and deduplicates provider events', async () => {
    const { pool, service } = await database()
    await service.createWorkspace('owner', { id: 'forest', name: 'Forest study' })
    const now = Date.parse('2026-07-15T12:00:00.000Z')
    const secret = Buffer.alloc(32, 7)
    const processor = new SignedEntitlementWebhookProcessor({ pool, secret, clock: () => now })
    const payload = JSON.stringify({
      provider: 'billing-adapter',
      eventId: 'event-01',
      workspaceId: 'forest',
      plan: 'research-team',
      status: 'active',
      seatLimit: 1,
      storageLimitBytes: 4096,
      externalCustomerId: 'customer-01',
    })
    const timestamp = Math.floor(now / 1_000)
    const signature = `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')}`

    await expect(processor.process(payload, signature)).resolves.toEqual({ duplicate: false, workspaceId: 'forest' })
    await expect(processor.process(payload, signature)).resolves.toEqual({ duplicate: true, workspaceId: 'forest' })
    const entitlement = await new PostgresEntitlementService(pool).get('forest')
    expect(entitlement).toMatchObject({
      plan: 'research-team',
      status: 'active',
      seatLimit: 1,
      storageLimitBytes: 4096,
      source: 'billing-adapter',
      externalCustomerId: 'customer-01',
    })
    await expect(new PostgresEntitlementService(pool).assertSeatAvailable('forest')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(processor.process(payload, `t=${timestamp},v1=${'0'.repeat(64)}`)).rejects.toMatchObject({ code: 'invalid-signature' })

    const reused = payload.replace('"active"', '"suspended"')
    const reusedSignature = `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${reused}`).digest('hex')}`
    await expect(processor.process(reused, reusedSignature)).rejects.toMatchObject({ code: 'invalid-payload' })
    await pool.end()
  })
})
