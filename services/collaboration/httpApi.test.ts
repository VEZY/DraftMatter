import { describe, expect, it, vi } from 'vitest'
import { WorkspaceAccessError, type ProjectCapability, type ProjectReviewerInvitation } from '../../src/collaboration/workspaceService'
import { createCollaborationHttpApi, type CollaborationHttpApiOptions } from './httpApi'
import { CollaborationOperationsDashboard } from './operations'
import { IdentityAdmission } from './identityAdmission'

function fixture(options: { maxBodyBytes?: number; zenodo?: CollaborationHttpApiOptions['zenodo']; identityAdmission?: IdentityAdmission; registrationEnabled?: boolean; orcidLinkingEnabled?: boolean; identitySecurity?: { requiredAlphaRole: string | null; emailVerificationRequired: boolean } } = {}) {
  const workspaces = {
    accountIdentity: vi.fn(async () => ({userId:'pending', email:'pending@example.test', displayName:'Pending',subject:'pending',sessionId:'session-pending'})),
    getCurrentIdentity: vi.fn(async () => ({ userId: 'owner', displayName: 'Owner Researcher', email: 'owner@example.test' })),
    getOnboardingProgress: vi.fn(async () => ({ completedTaskIds: ['create-or-open' as const], dismissed: false })),
    updateOnboardingProgress: vi.fn(async (_token: string, progress: { completedTaskIds: Array<'create-or-open'>; dismissed: boolean }) => ({ ...progress, updatedAt: '2026-07-23T00:00:00.000Z' })),
    createWorkspace: vi.fn(async (_token: string, request: { id: string; name: string }) => ({ ...request, createdAt: '2026-07-15T00:00:00.000Z' })),
    listWorkspaces: vi.fn(async () => [{ id: 'forest', name: 'Forest study', createdAt: '2026-07-15T00:00:00.000Z', role: 'owner' as const }]),
    createProject: vi.fn(async (_token: string, workspaceId: string, request: { id: string; name: string }) => ({ ...request, workspaceId, createdAt: '2026-07-15T00:00:00.000Z', role: 'owner' as const })),
    getProject: vi.fn(async (_token: string, workspaceId: string, projectId: string) => ({ id: projectId, workspaceId, name: 'Canopy response', createdAt: '2026-07-15T00:00:00.000Z', role: 'owner' as const })),
    listProjects: vi.fn(async () => []),
    createInvitation: vi.fn(async (_token: string, workspaceId: string, request: { role: 'editor' | 'commenter' | 'viewer'; email?: string }) => ({
      invitation: { id: 'invite-01', workspaceId, role: request.role, createdAt: '2026-07-15T00:00:00.000Z', expiresAt: '2026-07-22T00:00:00.000Z', createdBy: 'owner' },
      token: 'secret-invitation',
    })),
    acceptInvitation: vi.fn(async () => ({ workspaceId: 'forest', userId: 'editor', role: 'editor' as const, joinedAt: '2026-07-15T00:00:00.000Z' })),
    revokeInvitation: vi.fn(async () => undefined),
    listReviewerInvitations: vi.fn(async (): Promise<ProjectReviewerInvitation[]> => []),
    createReviewerInvitation: vi.fn(async (_token: string, workspaceId: string, projectId: string, request: { email: string; accessDays: number; fileIds?: string[] }) => ({
      invitation: { id: 'guest-01', workspaceId, projectId, role: 'commenter' as const, ...request, createdAt: '2026-07-15T00:00:00.000Z', expiresAt: '2026-07-22T00:00:00.000Z', createdBy: 'owner' },
      token: 'secret-reviewer-token',
    })),
    revokeReviewerInvitation: vi.fn(async () => undefined),
    revokeMember: vi.fn(async () => undefined),
    listMembers: vi.fn(async () => []),
    setWorkspaceRole: vi.fn(async (_token: string, workspaceId: string, userId: string, role: 'editor' | 'commenter' | 'viewer') => ({
      workspaceId, userId, role, joinedAt: '2026-07-15T00:00:00.000Z',
    })),
    listInvitations: vi.fn(async () => []),
    listAuditEvents: vi.fn(async () => []),
    listProjectAccess: vi.fn(async () => [{ userId: 'editor', workspaceRole: 'editor' as const, projectRole: 'viewer' as const, effectiveRole: 'viewer' as const }]),
    setProjectRole: vi.fn(async (_token: string, _workspaceId: string, _projectId: string, userId: string, role: 'editor' | 'commenter' | 'viewer') => ({ userId, workspaceRole: 'editor' as const, projectRole: role, effectiveRole: role })),
    clearProjectRole: vi.fn(async (_token: string, _workspaceId: string, _projectId: string, userId: string) => ({ userId, workspaceRole: 'editor' as const, effectiveRole: 'editor' as const })),
    listReviewParticipants: vi.fn(async () => [{ userId: 'reviewer', role: 'commenter' as const, displayName: 'Review Researcher' }]),
    listReviewRequests: vi.fn(async () => []),
    createReviewRequest: vi.fn(async (_token: string, workspaceId: string, projectId: string, request: { reviewerId: string; message: string }) => ({ id: 'review-01', workspaceId, projectId, requestedBy: 'owner', reviewerId: request.reviewerId, message: request.message, status: 'open' as const, createdAt: '2026-07-15T00:00:00.000Z' })),
    decideReviewRequest: vi.fn(async (_token: string, workspaceId: string, projectId: string, reviewRequestId: string, request: { decision: 'approved' | 'changes-requested'; note?: string }) => ({ id: reviewRequestId, workspaceId, projectId, requestedBy: 'owner', reviewerId: 'reviewer', message: 'Please review', status: request.decision, createdAt: '2026-07-15T00:00:00.000Z', decidedAt: '2026-07-15T01:00:00.000Z', decidedBy: 'reviewer', decisionNote: request.note })),
    cancelReviewRequest: vi.fn(async (_token: string, workspaceId: string, projectId: string, reviewRequestId: string) => ({ id: reviewRequestId, workspaceId, projectId, requestedBy: 'owner', reviewerId: 'reviewer', message: 'Please review', status: 'cancelled' as const, createdAt: '2026-07-15T00:00:00.000Z', cancelledAt: '2026-07-15T01:00:00.000Z' })),
    listProjectNotifications: vi.fn(async () => []),
    markProjectNotificationRead: vi.fn(async (_token: string, workspaceId: string, projectId: string, notificationId: string) => ({ id: notificationId, workspaceId, projectId, userId: 'owner', actorId: 'reviewer', reviewRequestId: 'review-01', kind: 'review-approved' as const, createdAt: '2026-07-15T01:00:00.000Z', readAt: '2026-07-15T01:01:00.000Z' })),
    scheduleWorkspaceDeletion: vi.fn(async (_token: string, workspaceId: string) => ({ id: 'delete-01', workspaceId, requestedBy: 'owner', requestedAt: '2026-07-15T00:00:00.000Z', executeAfter: '2026-07-22T00:00:00.000Z', status: 'scheduled' as const })),
    getWorkspaceDeletion: vi.fn(async () => undefined),
    cancelWorkspaceDeletion: vi.fn(async () => ({ id: 'delete-01', status: 'cancelled' as const })),
    authorizeProject: vi.fn(async (_token: string, _workspaceId: string, _projectId: string, capability: ProjectCapability) => ({ userId: 'owner', sessionId: 'session-owner', role: 'owner' as const, capability })),
  }
  const dashboard = new CollaborationOperationsDashboard()
  dashboard.recordUpdate('private-tenant:private-project', 42, '2026-07-15T00:00:00.000Z')
  const webhooks = { process: vi.fn(async (_raw: Uint8Array | string, _signature: string) => ({ duplicate: false, workspaceId: 'forest' })) }
  const readiness = vi.fn(async () => undefined)
  const backups = {
    createBackup: vi.fn(async () => ({ id: 'backup-01', createdAt: '2026-07-15T00:00:00.000Z', bytes: 42, sha256: 'a'.repeat(64), stateSha256: 'b'.repeat(64) })),
    listBackups: vi.fn(async () => []),
    verifyBackup: vi.fn(async () => ({ id: 'backup-01', createdAt: '2026-07-15T00:00:00.000Z', bytes: 42, sha256: 'a'.repeat(64), stateSha256: 'b'.repeat(64), verifiedAt: '2026-07-15T00:00:00.000Z' })),
    restoreBackup: vi.fn(async () => ({ id: 'restore-backup-01', createdAt: '2026-07-15T00:00:00.000Z', bytes: 42, sha256: 'a'.repeat(64) })),
    createRecoveryCheckpoint: vi.fn(async (_scope, request: { name: string; createdBy: string }) => ({ id: 'recovery-01', snapshotId: 'snapshot-01', ...request, createdAt: '2026-07-15T00:00:00.000Z' })),
    listRecoveryCheckpoints: vi.fn(async () => []),
  }
  const onProjectRestored = vi.fn()
  const api = createCollaborationHttpApi({
    workspaces,
    zenodo: options.zenodo,
    entitlements: { get: vi.fn(async () => ({
      workspaceId: 'forest',
      plan: 'research-team',
      status: 'active' as const,
      seatLimit: 5,
      storageLimitBytes: 4096,
      source: 'fixture',
      updatedAt: '2026-07-15T00:00:00.000Z',
    })) },
    webhooks,
    readiness,
    dashboard,
    connections: () => 3,
    allowedOrigins: ['https://app.example.test'],
    publicConfig: { oidcIssuer: 'https://identity.example.test', oidcClientId: 'draftmatter-browser', registrationEnabled: options.registrationEnabled, orcidLinkingEnabled: options.orcidLinkingEnabled },
    identityAdmission: options.identityAdmission,
    identitySecurity: options.identitySecurity,
    maintenanceMetrics: () => ({
      runs: 4,
      backupSuccesses: 3,
      backupFailures: 0,
      verificationFailures: 0,
      deletionSuccesses: 1,
      deletionFailures: 0,
      lifecycleFailures: 0,
      notificationDeliverySuccesses: 8,
      notificationDeliveryFailures: 1,
      lastSuccessfulBackupAt: '2026-07-15T00:00:00.000Z',
      lastSuccessfulNotificationAt: '2026-07-15T01:00:00.000Z',
    }),
    maxBodyBytes: options.maxBodyBytes ?? 1024,
    backups,
    onProjectRestored,
  })
  return { api, workspaces, webhooks, readiness, backups, onProjectRestored }
}

function request(path: string, options: RequestInit = {}) {
  return new Request(`https://collaboration.example.test${path}`, options)
}

describe('collaboration HTTP API', () => {
  it('scopes temporary ZIP uploads to the admitted identity and requires binary parts with checksums', async () => {
    const id = 'a'.repeat(64)
    const zenodo = {
      status: vi.fn(), connect: vi.fn(), complete: vi.fn(), disconnect: vi.fn(), previous: vi.fn(), publish: vi.fn(),
      beginUpload: vi.fn(async () => ({ id })), authorizePart: vi.fn(), putPart: vi.fn(), cancelUpload: vi.fn(),
    }
    const { api, workspaces } = fixture({zenodo})
    const path = '/api/account/zenodo/uploads'
    const headers = {authorization:'Bearer test-token'}
    const upload = await api(request(path, {method: 'POST', headers, body: JSON.stringify({size: 4})}))
    expect(upload.status).toBe(201)
    expect(await upload.json()).toEqual({id})
    expect(zenodo.beginUpload).toHaveBeenCalledWith('owner', {size:4})
    const part = path + '/' + id + '/parts/1'
    const hash = 'b'.repeat(64)
    const bytes = new Uint8Array([80,75,3,4])
    const write = (extra: Record<string,string>) => request(part, {method:'PUT', headers: {...headers,...extra}, body: bytes})
    expect((await api(write({}))).status).toBe(400)
    expect((await api(write({'x-draftmatter-sha256':hash}))).status).toBe(415)
    const binary = {'x-draftmatter-sha256':hash, 'content-type':'application/octet-stream'}
    expect((await api(write({...binary, 'content-length':'8388609'}))).status).toBe(413)
    expect(zenodo.putPart).not.toHaveBeenCalled()
    await expect(api.authorizeBinaryRequest(write(binary))).resolves.toEqual({userId:'owner'})
    expect(zenodo.authorizePart).toHaveBeenCalledWith('owner', id, 1, hash, undefined)
    expect((await api(write(binary))).status).toBe(204)
    expect(zenodo.putPart).toHaveBeenCalledWith('owner', id, 1, hash, bytes)
    expect((await api(request(path + '/' + id, {method:'DELETE', headers}))).status).toBe(204)
    expect(zenodo.cancelUpload).toHaveBeenCalledWith('owner', id)
    expect(workspaces.accountIdentity).not.toHaveBeenCalled()
  })

  it('allows pending accounts to connect Zenodo and reserves publication for admitted accounts', async () => {
    const zenodo = {
      status: vi.fn(), connect: vi.fn(async () => ({url:'https://zenodo.org/oauth/authorize'})),
      complete: vi.fn(), disconnect: vi.fn(), previous: vi.fn(), publish: vi.fn(),
      beginUpload: vi.fn(), authorizePart: vi.fn(), putPart: vi.fn(), cancelUpload: vi.fn(),
    }
    const {api,workspaces}=fixture({zenodo})
    const path='/api/account/zenodo'
    expect((await api(request(path))).status).toBe(401)
    const options={method:'POST',headers:{authorization:'Bearer test-token'}}
    expect((await api(request(path+'/connect',options))).status).toBe(200)
    expect(zenodo.connect).toHaveBeenCalledWith('pending')
    workspaces.getCurrentIdentity.mockRejectedValue(new WorkspaceAccessError('alpha_access_pending','Awaiting an invitation'))
    expect((await api(request(path+'/publish',options))).status).toBe(403)
    expect((await api(request(path+'/previous', {headers: options.headers}))).status).toBe(403)
    expect(zenodo.previous).not.toHaveBeenCalled()
    expect((await api(request(path+'/uploads', options))).status).toBe(403)
    expect(zenodo.beginUpload).not.toHaveBeenCalled()
    await expect(api.authorizeBinaryRequest(request(path+'/publish',options))).rejects.toMatchObject({code:'alpha_access_pending'})
    expect(zenodo.publish).not.toHaveBeenCalled()
  })

  it('serves readiness and aggregate metrics without exposing tenant identifiers', async () => {
    const { api, readiness } = fixture()
    const ready = await api(request('/health/ready'))
    expect(ready.status).toBe(200)
    expect(ready.headers.get('cache-control')).toBe('no-store')
    expect(ready.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(readiness).toHaveBeenCalledOnce()

    const metricResponse = await api(request('/metrics'))
    const metricBody = await metricResponse.text()
    expect(metricBody).toContain('draftmatter_collaboration_connections 3')
    expect(metricBody).toContain('draftmatter_collaboration_update_bytes_total 42')
    expect(metricBody).toContain('draftmatter_notification_delivery_successes_total 8')
    expect(metricBody).toContain('draftmatter_notification_delivery_failures_total 1')
    expect(metricBody).not.toContain('private-tenant')
    expect(metricBody).not.toContain('private-project')
  })

  it('publishes only the browser-safe identity configuration without authentication', async () => {
    const { api } = fixture()
    const response = await api(request('/config', { headers: { origin: 'https://app.example.test' } }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ oidc: { issuer: 'https://identity.example.test', clientId: 'draftmatter-browser', registrationEnabled: false } })
  })

  it('advertises ORCID linking independently of signup or alpha admission', async () => {
    const { api } = fixture({ orcidLinkingEnabled: true })
    const response = await api(request('/config'))
    expect(await response.json()).toEqual({ oidc: {
      issuer: 'https://identity.example.test', clientId: 'draftmatter-browser', registrationEnabled: false, orcidLinkingEnabled: true,
    } })
  })

  it('publishes registration readiness without exposing the approval role or private admission secret', async () => {
    const token = '4'.repeat(64)
    const { api } = fixture({ registrationEnabled: true, identityAdmission: new IdentityAdmission({ token, registrationEnabled: true }) })
    const response = await api(request('/config'))
    expect(await response.json()).toEqual({ oidc: { issuer: 'https://identity.example.test', clientId: 'draftmatter-browser', registrationEnabled: true } })
  })

  it('keeps identity admission private, header-only and independent of app authorization/CORS', async () => {
    const token = '4'.repeat(64)
    const { api, workspaces } = fixture({ identityAdmission: new IdentityAdmission({ token, registrationEnabled: true, policies: { registration: { perAddressHour: 1, globalDay: 100 } } }) })
    const path = '/internal/identity-admission?kind=registration'
    expect((await api(request(path))).status).toBe(404)
    const headers = { 'x-dm-identity-admission': token, 'x-dm-identity-ip': '192.0.2.1', origin: 'https://identity.example.test' }
    expect((await api(request(path, { headers }))).status).toBe(204)
    const limited = await api(request(path, { headers }))
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('3600')
    expect(await limited.json()).toMatchObject({ error: { code: 'identity_rate_limited' } })
    expect(workspaces.getCurrentIdentity).not.toHaveBeenCalled()
    expect((await api(request('/internal/anything', { headers }))).status).toBe(404)
    expect((await fixture().api(request(path, { headers }))).status).toBe(404)
  })

  it('reports the active alpha policy privately without using admission budgets or trusting an older backend', async () => {
    const token = '4'.repeat(64)
    const identityAdmission = new IdentityAdmission({ token, registrationEnabled: true, policies: { registration: { perAddressHour: 1, globalDay: 1 } } })
    const { api, workspaces } = fixture({ identityAdmission, identitySecurity: { requiredAlphaRole: 'draftmatter-alpha', emailVerificationRequired: true } })
    const path = '/internal/identity-security'
    expect((await api(request(path))).status).toBe(404)
    expect((await api(request(path, { headers: { 'x-dm-identity-admission': '5'.repeat(64) } }))).status).toBe(404)
    const headers = { 'x-dm-identity-admission': token }
    for (let index = 0; index < 3; index++) {
      const response = await api(request(path, { headers }))
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ gateVersion: 1, registrationEnabled: true, requiredAlphaRole: 'draftmatter-alpha', emailVerificationRequired: true })
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    expect(identityAdmission.check(new Request('http://collaboration:1234/internal/identity-admission?kind=registration', { headers: { ...headers, 'x-dm-identity-ip': '192.0.2.1' } }))).toEqual({ allowed: true })
    expect((await fixture().api(request(path, { headers }))).status).toBe(404)
    expect((await fixture({ identityAdmission }).api(request(path, { headers }))).status).toBe(404)
    expect((await api(request(path, { method: 'POST', headers }))).status).toBe(405)
    expect(workspaces.getCurrentIdentity).not.toHaveBeenCalled()
  })

  it('routes bearer-authenticated workspace operations and returns strict CORS headers', async () => {
    const { api, workspaces } = fixture()
    const response = await api(request('/api/workspaces/forest/projects', {
      method: 'POST',
      headers: {
        authorization: 'Bearer oidc-token',
        'content-type': 'application/json',
        origin: 'https://app.example.test',
      },
      body: JSON.stringify({ id: 'paper', name: 'Canopy response' }),
    }))
    expect(response.status).toBe(201)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://app.example.test')
    expect(workspaces.createProject).toHaveBeenCalledWith('oidc-token', 'forest', { id: 'paper', name: 'Canopy response' })

    const blocked = await api(request('/api/workspaces', { headers: { authorization: 'Bearer oidc-token', origin: 'https://evil.example.test' } }))
    expect(blocked.status).toBe(403)
    expect(blocked.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('reads and updates per-user onboarding without manuscript storage', async () => {
    const { api, workspaces } = fixture()
    const headers = { authorization: 'Bearer oidc-token', 'content-type': 'application/json' }
    const read = await api(request('/api/onboarding', { headers }))
    expect(await read.json()).toEqual({ completedTaskIds: ['create-or-open'], dismissed: false })
    const updated = await api(request('/api/onboarding', {
      method: 'POST',
      headers,
      body: JSON.stringify({ completedTaskIds: ['create-or-open'], dismissed: true }),
    }))
    expect(updated.status).toBe(200)
    expect(workspaces.updateOnboardingProgress).toHaveBeenCalledWith('oidc-token', { completedTaskIds: ['create-or-open'], dismissed: true })
  })

  it('creates, lists and revokes single-paper invitations separately from workspace invitations', async () => {
    const { api, workspaces } = fixture()
    const headers = { authorization: 'Bearer oidc-token', 'content-type': 'application/json' }
    const path = '/api/workspaces/forest/projects/paper/reviewer-invitations'
    const email = 'guest@example.org'
    const fileIds = ['file-data-v3', 'file-script-v1']
    expect((await api(request(path))).status).toBe(401)
    const response = await api(request(path, { method: 'POST', headers, body: JSON.stringify({ email: ' ' + email + ' ', accessDays: 30, fileIds }) }))
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const created = await response.json() as { invitation: ProjectReviewerInvitation; token: string }
    expect(created).toMatchObject({ invitation: { workspaceId: 'forest', projectId: 'paper', role: 'commenter', email, accessDays: 30, fileIds }, token: 'secret-reviewer-token' })
    expect(workspaces.createReviewerInvitation).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', { email, accessDays: 30, fileIds })
    workspaces.listReviewerInvitations.mockResolvedValueOnce([created.invitation])
    const listed = await api(request(path, { headers }))
    expect(await listed.json()).toEqual({ invitations: [created.invitation] })
    expect(workspaces.listReviewerInvitations).toHaveBeenCalledWith('oidc-token', 'forest', 'paper')
    const revoked = await api(request(path + '/guest-01', { method: 'DELETE', headers }))
    expect(revoked.status).toBe(204)
    expect(workspaces.revokeReviewerInvitation).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', 'guest-01')
    expect(workspaces.createInvitation).not.toHaveBeenCalled()
    expect(workspaces.listInvitations).not.toHaveBeenCalled()
    expect(workspaces.revokeInvitation).not.toHaveBeenCalled()
    workspaces.listReviewerInvitations.mockRejectedValueOnce(new WorkspaceAccessError('forbidden', 'Only owners can manage invitations.'))
    expect((await api(request(path, { headers }))).status).toBe(403)
  })

  it('rejects unbound, role-bearing or out-of-range reviewer invitations before creating a link', async () => {
    const { api, workspaces } = fixture({ maxBodyBytes: 64 * 1024 })
    const headers = { authorization: 'Bearer oidc-token', 'content-type': 'application/json' }
    const path = '/api/workspaces/forest/projects/paper/reviewer-invitations'
    const post = (body: unknown) => api(request(path, { method: 'POST', headers, body: JSON.stringify(body) }))
    const email = 'guest@example.org'
    for (const body of [
      null, [], {}, { email }, { accessDays: 1 }, { email, accessDays: 30, role: 'editor' },
      { email, accessDays: 30, role: 'commenter' }, { email, accessDays: 30, projectId: 'other' },
      ...[null, '', 'not-an-email', [email], 'a'.repeat(320) + '@example.org'].map(email => ({ email, accessDays: 1 })),
      ...[null, '30', 0, 0.5, 1.5, 366].map(accessDays => ({ email, accessDays })),
      ...[null, 'file-1', ['one', 'one'], ['file-2', 42], [['file-3']], [''], ['../data.csv']].map(fileIds => ({ email, accessDays: 30, fileIds })),
      { email, accessDays: 30, fileIds: Array.from({ length: 1001 }, (_, index) => 'file-' + index) },
    ]) expect((await post(body)).status).toBe(400)
    expect(workspaces.createReviewerInvitation).not.toHaveBeenCalled()
    for (const accessDays of [1, 365]) expect((await post({ email, accessDays })).status).toBe(201)
    expect(workspaces.createReviewerInvitation).toHaveBeenLastCalledWith('oidc-token', 'forest', 'paper', { email, accessDays: 365 })
  })

  it('does not turn a paper-scoped request into workspace membership on the workspace endpoint', async () => {
    const { api, workspaces } = fixture()
    const invite = (extra: object) => api(request('/api/workspaces/forest/invitations', {
      method: 'POST', headers: { authorization: 'Bearer oidc-token', 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'commenter', email: 'alex@example.org', ...extra }),
    }))
    for (const extra of [{ accessDays: 30 }, { projectId: 'paper' }, { fileIds: [] }]) {
      expect((await invite(extra)).status).toBe(400)
    }
    expect(workspaces.createInvitation).not.toHaveBeenCalled()
    expect((await invite({ expiresInMs: 86400000 })).status).toBe(201)
    expect(workspaces.createInvitation).toHaveBeenCalledOnce()
  })

  it('routes project review requests, decisions, and user notification acknowledgements', async () => {
    const { api, workspaces } = fixture()
    const headers = { authorization: 'Bearer oidc-token', 'content-type': 'application/json' }
    const participants = await api(request('/api/workspaces/forest/projects/paper/review-participants', { headers }))
    expect(participants.status).toBe(200)
    expect(workspaces.listReviewParticipants).toHaveBeenCalledWith('oidc-token', 'forest', 'paper')
    const listed = await api(request('/api/workspaces/forest/projects/paper/review-requests', { headers }))
    expect(listed.status).toBe(200)
    expect(workspaces.listReviewRequests).toHaveBeenCalledWith('oidc-token', 'forest', 'paper')
    const notifications = await api(request('/api/workspaces/forest/projects/paper/notifications', { headers }))
    expect(notifications.status).toBe(200)
    expect(workspaces.listProjectNotifications).toHaveBeenCalledWith('oidc-token', 'forest', 'paper')
    const created = await api(request('/api/workspaces/forest/projects/paper/review-requests', {
      method: 'POST',
      headers,
      body: JSON.stringify({ reviewerId: 'reviewer', message: 'Please verify the interpretation.' }),
    }))
    expect(created.status).toBe(201)
    expect(workspaces.createReviewRequest).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', { reviewerId: 'reviewer', message: 'Please verify the interpretation.' })

    const decided = await api(request('/api/workspaces/forest/projects/paper/review-requests/review-01/decision', {
      method: 'POST',
      headers,
      body: JSON.stringify({ decision: 'approved', note: 'Checked.' }),
    }))
    expect(decided.status).toBe(200)
    expect(workspaces.decideReviewRequest).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', 'review-01', { decision: 'approved', note: 'Checked.' })

    const cancelled = await api(request('/api/workspaces/forest/projects/paper/review-requests/review-01', { method: 'DELETE', headers }))
    expect(cancelled.status).toBe(200)
    expect(workspaces.cancelReviewRequest).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', 'review-01')

    const read = await api(request('/api/workspaces/forest/projects/paper/notifications/notification-01/read', { method: 'POST', headers }))
    expect(read.status).toBe(200)
    expect(workspaces.markProjectNotificationRead).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', 'notification-01')
  })

  it('changes an existing workspace membership without granting ownership or accepting invalid roles', async () => {
    const { api, workspaces } = fixture()
    const headers = { authorization: 'Bearer oidc-token', 'content-type': 'application/json' }
    const change = (body: unknown) => api(request('/api/workspaces/forest/members/editor', {
      method: 'POST', headers, body: JSON.stringify(body),
    }))
    for (const body of [null, {}, { role: 'owner' }, { role: 'inherit' }, { role: ['viewer'] }]) {
      expect((await change(body)).status).toBe(400)
    }
    expect(workspaces.setWorkspaceRole).not.toHaveBeenCalled()
    const changed = await change({ role: 'commenter' })
    expect(changed.status).toBe(200)
    expect(await changed.json()).toMatchObject({ workspaceId: 'forest', userId: 'editor', role: 'commenter' })
    expect(workspaces.setWorkspaceRole).toHaveBeenCalledWith('oidc-token', 'forest', 'editor', 'commenter')
    workspaces.setWorkspaceRole.mockRejectedValueOnce(new WorkspaceAccessError('forbidden', 'Only owners can manage roles.'))
    expect((await change({ role: 'viewer' })).status).toBe(403)
  })

  it('routes owner-controlled project role overrides', async () => {
    const { api, workspaces } = fixture()
    const headers = { authorization: 'Bearer oidc-token', 'content-type': 'application/json' }
    const listed = await api(request('/api/workspaces/forest/projects/paper/access', { headers }))
    expect(listed.status).toBe(200)
    expect(workspaces.listProjectAccess).toHaveBeenCalledWith('oidc-token', 'forest', 'paper')

    const assigned = await api(request('/api/workspaces/forest/projects/paper/access/editor', {
      method: 'POST',
      headers,
      body: JSON.stringify({ role: 'viewer' }),
    }))
    expect(assigned.status).toBe(200)
    expect(workspaces.setProjectRole).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', 'editor', 'viewer')

    const cleared = await api(request('/api/workspaces/forest/projects/paper/access/editor', { method: 'DELETE', headers }))
    expect(cleared.status).toBe(200)
    expect(workspaces.clearProjectRole).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', 'editor')
  })

  it('returns the authenticated collaboration identity without exposing token claims', async () => {
    const { api, workspaces } = fixture()
    const response = await api(request('/api/session', { headers: { authorization: 'Bearer oidc-token' } }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ userId: 'owner', displayName: 'Owner Researcher', email: 'owner@example.test' })
    expect(workspaces.getCurrentIdentity).toHaveBeenCalledWith('oidc-token')
  })

  it('passes the exact signed webhook bytes and maps authentication/rate errors safely', async () => {
    const { api, webhooks, workspaces } = fixture()
    const payload = '{"provider":"billing-adapter"}'
    const webhook = await api(request('/api/entitlements/webhook', {
      method: 'POST',
      headers: { 'draftmatter-signature': 't=1,v1=signature' },
      body: payload,
    }))
    expect(webhook.status).toBe(202)
    const recordedBody = webhooks.process.mock.calls[0][0]
    expect(typeof recordedBody === 'string' ? recordedBody : new TextDecoder().decode(recordedBody)).toBe(payload)
    expect(webhooks.process.mock.calls[0][1]).toBe('t=1,v1=signature')

    workspaces.listWorkspaces.mockRejectedValueOnce(new WorkspaceAccessError('rate-limited', 'Slow down.', 1_500))
    const limited = await api(request('/api/workspaces', { headers: { authorization: 'Bearer oidc-token' } }))
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('2')
    expect(await limited.json()).toMatchObject({ error: { code: 'rate-limited' } })

    const missing = await api(request('/api/workspaces'))
    expect(missing.status).toBe(401)
    expect(await missing.text()).not.toContain('stack')
  })

  it('keeps backup creation and restoration behind the owner checkpoint capability', async () => {
    const { api, workspaces, backups, onProjectRestored } = fixture()
    const response = await api(request('/api/workspaces/forest/projects/paper/backups', {
      method: 'POST',
      headers: { authorization: 'Bearer oidc-token' },
    }))
    expect(response.status).toBe(201)
    expect(workspaces.authorizeProject).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', 'checkpoint')
    expect(backups.createBackup).toHaveBeenCalledWith({ workspaceId: 'forest', projectId: 'paper' }, expect.stringMatching(/^backup-/))

    const restore = await api(request('/api/workspaces/forest/projects/paper/backups/backup-01/restore', {
      method: 'POST',
      headers: { authorization: 'Bearer oidc-token', 'content-type': 'application/json' },
      body: JSON.stringify({ targetProjectId: 'restore-drill' }),
    }))
    expect(restore.status).toBe(200)
    expect(workspaces.authorizeProject).toHaveBeenCalledWith('oidc-token', 'forest', 'restore-drill', 'checkpoint')
    expect(backups.restoreBackup).toHaveBeenCalledWith(
      { workspaceId: 'forest', projectId: 'paper' },
      'backup-01',
      { workspaceId: 'forest', projectId: 'restore-drill' },
    )
    expect(onProjectRestored).toHaveBeenCalledWith({ workspaceId: 'forest', projectId: 'restore-drill' })
  })

  it('creates named immutable recovery history with verified owner attribution', async () => {
    const { api, workspaces, backups } = fixture()
    const response = await api(request('/api/workspaces/forest/projects/paper/recoveries', {
      method: 'POST',
      headers: { authorization: 'Bearer oidc-token', 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Before reviewer revisions', createdBy: 'spoofed-user' }),
    }))
    expect(response.status).toBe(201)
    expect(workspaces.authorizeProject).toHaveBeenCalledWith('oidc-token', 'forest', 'paper', 'checkpoint')
    expect(backups.createRecoveryCheckpoint).toHaveBeenCalledWith(
      { workspaceId: 'forest', projectId: 'paper' },
      { name: 'Before reviewer revisions', createdBy: 'owner' },
    )
  })

  it('schedules and cancels deletion through owner-authenticated routes', async () => {
    const { api, workspaces } = fixture()
    const scheduled = await api(request('/api/workspaces/forest?delayHours=24', { method: 'DELETE', headers: { authorization: 'Bearer oidc-token' } }))
    expect(scheduled.status).toBe(202)
    expect(workspaces.scheduleWorkspaceDeletion).toHaveBeenCalledWith('oidc-token', 'forest', 24 * 60 * 60_000)
    const cancelled = await api(request('/api/workspaces/forest/deletion/cancel', { method: 'POST', headers: { authorization: 'Bearer oidc-token' } }))
    expect(cancelled.status).toBe(200)
    expect(workspaces.cancelWorkspaceDeletion).toHaveBeenCalledWith('oidc-token', 'forest')
  })
})
