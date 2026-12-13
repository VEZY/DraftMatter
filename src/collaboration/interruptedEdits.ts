import type { CollaborationProjectLaunch } from './sessionContext'

export interface InterruptedEdit { path: string; content: string }

type Project = Pick<CollaborationProjectLaunch, 'serviceUrl' | 'profile' | 'workspaceId' | 'projectId'>
const projectKey = (project: Project) => JSON.stringify([project.serviceUrl, project.profile.userId, project.workspaceId, project.projectId])

// Outside the live document journal there is no account-bound key to protect
// plaintext on a shared device. Keep these edits only in this page's memory.
const copies = new Map<string, { serviceUrl: string; project: string; edit: InterruptedEdit }>()

export function keepInterruptedEdits(project: Project, edits: InterruptedEdit[]) {
  for (const edit of edits) copies.set(crypto.randomUUID(), { serviceUrl: project.serviceUrl, project: projectKey(project), edit })
}

export function hasInterruptedEdits(serviceUrl: string) {
  return [...copies.values()].some(copy => copy.serviceUrl === serviceUrl)
}

export function interruptedEditsFor(accessible: Project[]) {
  const allowed = new Set(accessible.map(projectKey))
  return [...copies].flatMap(([key, item]) => allowed.has(item.project) ? [{ key, ...item.edit }] : [])
}

export function discardInterruptedEdit(key: string) {
  copies.delete(key)
}
