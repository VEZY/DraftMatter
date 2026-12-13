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
    workspaces: [{ id: 'equipe-a', name: 'Équipe A', role: 'owner' }, { id: 'manuscript', name: '123', role: 'owner' }],
  }),
}))

afterEach(() => { vi.resetAllMocks() })

describe('private workspace creation', () => {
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
