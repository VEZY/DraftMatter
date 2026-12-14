// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceDestination } from './WorkspaceDestination'

const client = vi.hoisted(() => ({
  createWorkspace: vi.fn(), createProject: vi.fn(), listMembers: vi.fn(), listProjects: vi.fn(),
}))
vi.mock('./collaboration/sessionContext', () => ({
  useCollaborationSession: () => ({
    client, serviceUrl: 'https://test.invalid', profile: { userId: 'ada' },
    workspaces: [
      { id: 'equipe-a', name: 'Équipe A', role: 'owner' },
      { id: 'manuscript', name: '123', role: 'owner' },
      { id: 'shared', name: 'Shared lab', role: 'editor' },
    ],
  }),
}))

afterEach(() => { vi.resetAllMocks() })

describe('private workspace creation', () => {
  async function existingWorkspace(mode: 'new' | 'sync', workspaceId = 'equipe-a') {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    let destination: ReturnType<typeof useWorkspaceDestination>
    function Form() {
      destination = useWorkspaceDestination(true, 'Second manuscript', mode)
      return destination.fields(false)
    }
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<Form />))
    const select = container.querySelector('select')!
    await act(async () => { select.value = workspaceId; select.dispatchEvent(new Event('change', { bubbles: true })) })
    return { container, root, current: () => destination }
  }

  it.each(['new', 'sync'] as const)('does not ask the sole owner to share with themselves in %s mode', async mode => {
    client.listMembers.mockResolvedValue([{ userId: 'ada', role: 'owner' }])
    client.createProject.mockImplementation(async (workspaceId, request) => ({ ...request, workspaceId }))
    const { container, root, current } = await existingWorkspace(mode)
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Only you')
    expect(container.querySelector('.workspace-audience.shared, .workspace-consent')).toBeNull()
    expect(current().ready).toBe(true)
    await current().createProject('second')
    expect(client.listMembers).toHaveBeenCalledTimes(2)
    expect(client.createProject).toHaveBeenCalledWith('equipe-a', { id: 'second', name: 'Second manuscript' })
    expect(client.createWorkspace).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('stops creation and asks for consent when another member joins a private workspace', async () => {
    const owner = { userId: 'ada', role: 'owner' }
    client.listMembers.mockResolvedValueOnce([owner]).mockResolvedValue([owner, { userId: 'sam', role: 'viewer' }])
    const { container, root, current } = await existingWorkspace('new')
    expect(current().ready).toBe(true)
    await act(async () => { await expect(current().createProject()).rejects.toThrow('workspace members changed') })
    expect(current().ready).toBe(false)
    expect(client.createProject).not.toHaveBeenCalled()
    expect(container.textContent).toContain('You, sam')
    expect(container.querySelector<HTMLInputElement>('.workspace-consent input')?.checked).toBe(false)
    await act(async () => root.unmount())
  })

  it('does not infer private access from a single member who is not the signed-in owner', async () => {
    client.listMembers.mockResolvedValue([{ userId: 'sam', role: 'owner' }])
    const { container, root, current } = await existingWorkspace('new')
    expect(current().ready).toBe(false)
    expect(container.textContent).toContain('Could not verify access')
    expect(container.querySelector('.workspace-consent')).toBeNull()
    await act(async () => root.unmount())
  })

  it('still requires confirmation for an editor who cannot list members', async () => {
    const { container, root, current } = await existingWorkspace('new', 'shared')
    expect(client.listMembers).not.toHaveBeenCalled()
    expect(current().ready).toBe(false)
    expect(container.textContent).toContain('Share this project with Shared lab')
    await act(async () => container.querySelector<HTMLInputElement>('.workspace-consent input')!.click())
    expect(current().ready).toBe(true)
    await act(async () => root.unmount())
  })

  it('syncs privately without typing IDs, even with an existing workspace of the same name', async () => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    let destination: ReturnType<typeof useWorkspaceDestination>
    function Form() {
      destination = useWorkspaceDestination(true, 'Équipe A', 'sync')
      return destination.fields(false)
    }
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<Form />))
    expect(container.querySelector('select')?.selectedOptions[0].textContent).toBe('Only you')
    expect(container.querySelector('input, details')).toBeNull()
    expect(container.textContent).not.toContain('equipe-a')
    client.createWorkspace.mockImplementation(async request => request)
    client.createProject.mockImplementation(async (workspaceId, request) => ({ ...request, workspaceId, createdAt: '2026-01-01' }))
    const created = await destination!.createProject()
    expect(created.workspaceId).not.toBe('equipe-a')
    expect(client.createWorkspace).toHaveBeenCalledWith({ id: created.workspaceId, name: 'Équipe A' })
    expect(created).toMatchObject({ id: expect.stringMatching(/^draft-[a-f0-9-]{36}$/), name: 'Équipe A' })
    client.listMembers.mockResolvedValue([{ userId: 'ada', role: 'owner' }])
    client.listProjects.mockResolvedValue([created])
    expect(await destination!.createProject()).toEqual(created)
    expect(client.createWorkspace).toHaveBeenCalledTimes(1)
    expect(client.createProject).toHaveBeenCalledTimes(1)
    await act(async () => root.unmount())
  })

  it.each([['Equipe-A', 'equipe-a'], ['456', 'manuscript']])('creates a separate destination for %s and resumes only its confirmed creation', async (name, existingId) => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    let destination: ReturnType<typeof useWorkspaceDestination>
    function Form() {
      destination = useWorkspaceDestination(true, name)
      return destination.fields(false)
    }
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(<Form />))
    expect(container.querySelector('select')?.value).toBe('')
    expect(container.textContent).toContain('Only you')
    client.createWorkspace.mockImplementation(async request => request)
    client.createProject.mockImplementation(async (workspaceId, request) => ({ ...request, workspaceId, createdAt: '2026-01-01' }))
    const created = await destination!.createProject('paper')
    expect(created.workspaceId).not.toBe(existingId)
    expect(client.createWorkspace).toHaveBeenCalledWith({ id: created.workspaceId, name })
    expect(client.createProject).toHaveBeenCalledWith(created.workspaceId, { id: 'paper', name })
    client.listMembers.mockResolvedValue([{ userId: 'ada', role: 'owner' }])
    client.listProjects.mockResolvedValue([created])
    expect(await destination!.createProject('paper')).toEqual(created)
    client.listMembers.mockResolvedValue([{ userId: 'ada', role: 'owner' }, { userId: 'alex', role: 'editor' }])
    await expect(destination!.createProject('paper')).rejects.toThrow('no longer private')
    expect(client.createWorkspace).toHaveBeenCalledTimes(1)
    expect(client.createProject).toHaveBeenCalledTimes(1)
    await act(async () => root.unmount())
  })
})
