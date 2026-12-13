// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceProjectAccess } from './collaboration/workspaceService'
import { Workspaces } from './Workspaces'

vi.mock('./collaboration/sessionContext', () => ({ useCollaborationSession: () => session }))
vi.mock('./DesktopUpdateNotice', () => ({ DesktopUpdateButton: () => null }))

const owner: WorkspaceProjectAccess = { userId: 'ana', workspaceRole: 'owner', effectiveRole: 'owner' }
const workspace = { id: 'lab', name: 'Lab', role: 'owner' }
const draft = { id: 'trees', workspaceId: 'lab', name: 'Trees', role: 'owner' }

function mockSession() {
  return {
    serviceUrl: 'https://service.test',
    state: 'ready',
    profile: { userId: 'ana', displayName: 'Ana' },
    client: {
      urls: { apiUrl: 'https://service.test' },
      listInvitations: vi.fn().mockResolvedValue([]),
      listReviewerInvitations: vi.fn().mockResolvedValue([]),
      revokeReviewerInvitation: vi.fn().mockResolvedValue(undefined),
      createInvitation: vi.fn(),
      revokeInvitation: vi.fn(),
      listMembers: vi.fn(async () => [{ userId: 'ana', role: 'owner' }]),
      listProjectAccess: vi.fn(async () => [owner]),
      setWorkspaceRole: vi.fn(),
      setProjectRole: vi.fn(),
      clearProjectRole: vi.fn(),
      listReviewParticipants: vi.fn(async () => [{ userId: 'ana', role: 'editor' }]),
    },
    workspaces: [workspace],
    drafts: [draft],
    workspaceFailures: [] as { workspaceId: string }[],
    refresh: vi.fn(),
    launchFor: vi.fn(() => ({ projectId: 'trees' })),
  }
}

let session: ReturnType<typeof mockSession>
let container: HTMLDivElement
let root: Root
const openDraft = vi.fn()
const render = (workspaceId?: string) => act(async () => root.render(
  <Workspaces workspaceId={workspaceId} onHome={vi.fn()} onSelect={vi.fn()} onOpenDraft={openDraft} onSettings={vi.fn()} />,
))

describe('Workspaces', () => {
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    Object.assign(HTMLDialogElement.prototype, { showModal() {}, close() {} })
    session = mockSession()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  const lin: WorkspaceProjectAccess = {
    userId: 'lin', displayName: 'Lin Green', workspaceRole: 'commenter', effectiveRole: 'commenter',
  }
  const dropdown = (scope: 'Workspace' | 'Paper', name = 'Lin Green') =>
    container.querySelector<HTMLSelectElement>(`[aria-label="${scope} role for ${name}"]`)!
  const select = (field: HTMLSelectElement, value: string) => act(async () => {
    field.value = value
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })

  const inviteButton = () => container.querySelector<HTMLButtonElement>('.dm-ws-invite')
  const invitation = { id: 'one', workspaceId: 'lab', email: 'alex@example.test', role: 'viewer',
    expiresAt: new Date(Date.now() + 86400000).toISOString() }

  it('confirms ending active review access and only revokes the selected paper', async () => {
    const { client } = session
    const reviewer = { ...invitation, projectId: 'trees', role: 'commenter', acceptedAt: new Date().toISOString(),
      expiresAt: '2020-01-01', accessExpiresAt: invitation.expiresAt }
    client.listReviewerInvitations.mockResolvedValue([
      reviewer, { ...reviewer, id: 'two', projectId: 'other', email: 'other@example.test' },
      { ...reviewer, id: 'three', accessExpiresAt: '2020-01-02', email: 'expired@example.test' },
    ])
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    await render()
    const buttons = container.querySelectorAll<HTMLButtonElement>('[aria-label^="Revoke review access"]')
    expect(buttons).toHaveLength(1)
    await act(async () => buttons[0].click())
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Trees'))
    expect(client.revokeReviewerInvitation).not.toHaveBeenCalled()
    await act(async () => buttons[0].click())
    expect(client.revokeReviewerInvitation).toHaveBeenCalledWith('lab', 'trees', 'one')
    expect(container.textContent).not.toContain('alex@example.test')
  })

  it('only lists open invitations for this workspace and keeps them visible when revocation fails', async () => {
    session.drafts = []
    const { client } = session
    client.listInvitations.mockResolvedValue([
      invitation, { ...invitation, id: 'two', acceptedAt: '2025-01-01' },
      { ...invitation, id: 'three', revokedAt: '2025-01-01' },
      { ...invitation, id: 'four', workspaceId: 'other' },
      { ...invitation, id: 'five', expiresAt: '2025-01-01' },
    ])
    await render()
    expect(client.listInvitations).not.toHaveBeenCalled()
    await act(async () => inviteButton()!.click())
    expect(client.listInvitations).toHaveBeenCalledWith('lab')
    expect(container.textContent).toContain('Open invitations · 1')
    const revoke = container.querySelector<HTMLButtonElement>('.collaboration-admin-item button')!
    client.revokeInvitation.mockRejectedValueOnce(Error('Connection lost'))
    await act(async () => revoke.click())
    expect(client.revokeInvitation).toHaveBeenCalledWith('lab', 'one')
    expect(container.querySelector('dialog [role="alert"]')?.textContent).toContain('Connection lost')
    expect(container.textContent).toContain(invitation.email)
    await act(async () => revoke.click())
    expect(container.textContent).not.toContain(invitation.email)
  })

  it('keeps a new invitation on a slow list response and clears it on a change of account', async () => {
    let finish!: () => void
    const { client } = session
    client.listInvitations.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]) }))
    client.createInvitation.mockResolvedValue({ invitation, token: 'test-secret' })
    await render()
    await act(async () => inviteButton()!.click())
    const email = container.querySelector<HTMLInputElement>('dialog input[type="email"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(email, invitation.email)
      email.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await select(container.querySelector('dialog select')!, 'viewer')
    await act(async () => container.querySelector<HTMLButtonElement>('dialog button[type="submit"]')!.click())
    await act(async () => finish())
    expect(client.createInvitation).toHaveBeenCalledWith('lab', { role: 'viewer', email: invitation.email, expiresInMs: 604800000 })
    expect(container.textContent).toContain('Open invitations · 1')
    expect(container.querySelector<HTMLInputElement>('dialog input[readonly]')?.value).toContain('test-secret')
    session = mockSession()
    session.profile = { userId: 'kim', displayName: 'Kim' }
    session.client.listProjectAccess.mockResolvedValue([{ ...owner, userId: 'kim' }])
    await render()
    expect(container.querySelector('dialog')).toBeNull()
    expect(container.textContent).not.toContain(invitation.email)
    expect(session.client.listInvitations).not.toHaveBeenCalled()
  })

  it('saves workspace and paper roles independently, including an override equal to the old default', async () => {
    const { client } = session
    client.listProjectAccess.mockResolvedValue([owner, lin])
    client.setProjectRole.mockResolvedValue({ ...lin, projectRole: 'commenter' })
    client.setWorkspaceRole.mockResolvedValue({ workspaceId: 'lab', userId: 'lin', role: 'editor' })
    client.clearProjectRole.mockResolvedValue({ ...lin, workspaceRole: 'editor', effectiveRole: 'editor' })
    await render()
    expect(container.querySelectorAll('table select')).toHaveLength(2)
    expect(dropdown('Workspace', 'Ana')).toBeNull()
    expect(dropdown('Paper').value).toBe('inherit')
    expect(dropdown('Workspace').querySelector('[value="owner"],[value="inherit"]')).toBeNull()
    await select(dropdown('Paper'), 'commenter')
    expect(client.setProjectRole).toHaveBeenCalledWith('lab', 'trees', 'lin', 'commenter')
    await select(dropdown('Workspace'), 'editor')
    expect(client.setWorkspaceRole).toHaveBeenCalledWith('lab', 'lin', 'editor')
    expect(dropdown('Workspace').value).toBe('editor')
    expect(dropdown('Paper').value).toBe('commenter')
    await select(dropdown('Paper'), 'inherit')
    expect(client.clearProjectRole).toHaveBeenCalledWith('lab', 'trees', 'lin')
    expect(dropdown('Paper').value).toBe('inherit')
    expect(dropdown('Paper').selectedOptions[0].textContent).toBe('Use workspace (Editor)')
  })

  it('can change member defaults in an empty workspace, with no paper selector', async () => {
    session.drafts = []
    session.client.listMembers.mockResolvedValue([{ userId: 'ana', role: 'owner' }, { userId: 'tay', role: 'editor' }])
    session.client.setWorkspaceRole.mockResolvedValue({ workspaceId: 'lab', userId: 'tay', role: 'commenter' })
    await render()
    expect(dropdown('Paper', 'tay')).toBeNull()
    await select(dropdown('Workspace', 'tay'), 'commenter')
    expect(dropdown('Workspace', 'tay').value).toBe('commenter')
    expect(session.client.setWorkspaceRole).toHaveBeenCalledWith('lab', 'tay', 'commenter')
  })

  it('warns before removing review rights, including a return to a viewer default', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    session.client.listProjectAccess.mockResolvedValue([owner, { ...lin, workspaceRole: 'viewer', projectRole: 'commenter' }])
    await render()
    await select(dropdown('Paper'), 'inherit')
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('this paper'))
    expect(session.client.clearProjectRole).not.toHaveBeenCalled()
    expect(dropdown('Paper').value).toBe('commenter')
    confirm.mockReturnValue(true)
    session.client.clearProjectRole.mockResolvedValue({ ...lin, workspaceRole: 'viewer', effectiveRole: 'viewer' })
    await select(dropdown('Paper'), 'inherit')
    expect(session.client.clearProjectRole).toHaveBeenCalledOnce()
    expect(dropdown('Paper').selectedOptions[0].textContent).toBe('Use workspace (Viewer)')
  })

  it('locks the controls while saving and reloads server roles when a write is unconfirmed', async () => {
    let fail!: (reason: Error) => void
    session.client.listProjectAccess.mockResolvedValue([owner, lin])
    session.client.setWorkspaceRole.mockImplementation(() => new Promise((_, reject) => { fail = reject }))
    await render()
    await select(dropdown('Workspace'), 'editor')
    expect(dropdown('Workspace').disabled).toBe(true)
    expect(dropdown('Paper').disabled).toBe(true)
    expect(container.querySelector('button[aria-pressed]')?.hasAttribute('disabled')).toBe(true)
    await act(async () => fail(Error('Offline')))
    expect(session.client.listProjectAccess).toHaveBeenCalledTimes(2)
    expect(dropdown('Workspace').value).toBe('commenter')
    expect(dropdown('Paper').disabled).toBe(false)
    expect(container.querySelector('[role=alert]')?.textContent).toContain('Could not confirm')
  })

  it('distinguishes loading, empty, missing and partially unavailable workspaces', async () => {
    session.state = 'loading'
    await render()
    expect(container.textContent).toContain('Loading workspaces')
    expect(container.textContent).not.toContain('Trees')
    session.state = 'ready'
    session.workspaces = []
    session.drafts = []
    await render()
    expect(container.textContent).toContain('No workspaces yet')
    session.workspaces = [workspace]
    await render('gone')
    expect(container.textContent).toContain('unavailable to your account')
    expect(session.client.listMembers).not.toHaveBeenCalled()
    session.workspaceFailures = [{ workspaceId: 'lab' }]
    await render('lab')
    expect(container.textContent).toContain('Could not load the papers')
    expect(container.textContent).not.toContain('No papers')
    expect(container.querySelector('table')?.textContent).toContain('Ana (you)')
    expect(session.client.listMembers).toHaveBeenCalledWith('lab')
    expect(session.client.listProjectAccess).not.toHaveBeenCalled()
    await act(async () => container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click())
    expect(session.refresh).toHaveBeenCalledOnce()
  })

  it('checks owner membership before showing names and retries with the selected paper', async () => {
    session.client.listProjectAccess.mockResolvedValueOnce([{ ...owner, userId: 'another-owner' }])
    await render()
    expect(container.textContent).toContain('Could not verify member access')
    expect(inviteButton()).toBeNull()
    expect(container.textContent).not.toContain('another-owner')
    await act(async () => container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click())
    expect(session.client.listProjectAccess).toHaveBeenLastCalledWith('lab', 'trees')
    expect(container.querySelector('table')?.textContent).toContain('Ana (you)')
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open Trees"]')!.click())
    expect(session.launchFor).toHaveBeenCalledWith('lab', 'trees', { canBootstrap: false })
    expect(openDraft).toHaveBeenCalledWith({ projectId: 'trees' })
  })

  it('never requests a privileged member list after a role change', async () => {
    await render()
    expect(container.textContent).toContain('Who has access')
    session.workspaces = [{ ...workspace, role: 'viewer' }]
    session.drafts = [{ ...draft, role: 'editor' }]
    await render()
    expect(session.client.listReviewParticipants).toHaveBeenCalledWith('lab', 'trees')
    expect(container.textContent).toContain('Viewer in this workspace')
    expect(inviteButton()).toBeNull()
    expect(container.querySelector('table select')).toBeNull()
    expect(container.textContent).toContain('Editor on this paper')
    expect(container.textContent).toContain('viewers, who can still read')
    session.drafts = []
    await render()
    expect(container.textContent).toContain('Only workspace owners')
    expect(container.textContent).not.toContain('Ana (you)')
    expect(session.client.listProjectAccess).toHaveBeenCalledOnce()
    expect(session.client.listMembers).not.toHaveBeenCalled()
  })

  it('discards late access responses on account switches even for the same workspace and paper', async () => {
    let finish!: (people: WorkspaceProjectAccess[]) => void
    session.client.listProjectAccess.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await render()
    expect(container.textContent).toContain('Checking access')
    session = mockSession()
    session.profile = { userId: 'kim', displayName: 'Kim' }
    session.client.listProjectAccess.mockResolvedValue([{ ...owner, userId: 'kim' }])
    await render()
    expect(container.querySelector('table')?.textContent).toContain('Kim (you)')
    await act(async () => finish([owner, { ...owner, userId: 'private-member' }]))
    expect(container.querySelector('table')?.textContent).toContain('Kim (you)')
    expect(container.textContent).not.toContain('private-member')
  })
})
