import { desktopHost, type ProjectCollaborationLink, type ProjectSnapshot } from './desktopHost'

const LOCAL_PROJECTS_KEY = 'draftmatter.local-project-catalogue.v1'
const MAX_LOCAL_PROJECTS = 24

export interface LocalProjectRecent {
  root: string
  name: string
  mainDocument: string
  lastOpenedAt: string
  collaboration?: ProjectCollaborationLink
}

type LocalProjectStorage = Pick<Storage, 'getItem' | 'setItem'>

function validRecent(value: unknown): value is LocalProjectRecent {
  if (!value || typeof value !== 'object') return false
  const recent = value as Partial<LocalProjectRecent>
  return typeof recent.root === 'string'
    && Boolean(recent.root.trim())
    && typeof recent.name === 'string'
    && Boolean(recent.name.trim())
    && typeof recent.mainDocument === 'string'
    && Boolean(recent.mainDocument.trim())
    && typeof recent.lastOpenedAt === 'string'
    && Number.isFinite(new Date(recent.lastOpenedAt).getTime())
    && (recent.collaboration === undefined || (
      recent.collaboration.schemaVersion === 1
      && typeof recent.collaboration.serviceUrl === 'string'
      && typeof recent.collaboration.workspaceId === 'string'
      && typeof recent.collaboration.projectId === 'string'
    ))
}

export function readLocalProjectRecents(storage: Pick<LocalProjectStorage, 'getItem'>): LocalProjectRecent[] {
  try {
    const parsed = JSON.parse(storage.getItem(LOCAL_PROJECTS_KEY) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    const unique = new Map<string, LocalProjectRecent>()
    parsed.filter(validRecent).sort((left, right) => right.lastOpenedAt.localeCompare(left.lastOpenedAt)).forEach((recent) => {
      if (!unique.has(recent.root)) unique.set(recent.root, recent)
    })
    return [...unique.values()].slice(0, MAX_LOCAL_PROJECTS)
  } catch {
    return []
  }
}

const linkKey = (link: Pick<ProjectCollaborationLink, 'serviceUrl' | 'workspaceId' | 'projectId'>) =>
  'draftmatter.desktop-copy.v1:' + JSON.stringify([link.serviceUrl.replace(/\/$/, ''), link.workspaceId, link.projectId])

function manuscriptLinks(project: ProjectSnapshot): Array<[string, ProjectCollaborationLink]> {
  const links = Object.entries(project.config.otherManuscriptLinks ?? {})
  if (project.config.collaboration) links.unshift([project.config.mainDocument, project.config.collaboration])
  return links
}

export async function findLocalManuscript(storage: LocalProjectStorage, link: ProjectCollaborationLink) {
  const key = linkKey(link)
  const roots = [storage.getItem(key), ...readLocalProjectRecents(storage)
    .filter(recent => recent.collaboration && linkKey(recent.collaboration) === key).map(recent => recent.root)]
  for (const root of new Set(roots)) {
    if (!root) continue
    try {
      const project = await desktopHost.openProject(root)
      const match = manuscriptLinks(project).find(([, candidate]) => linkKey(candidate) === key)
      if (match && project.documents.some(doc => doc.path === match[0])) return { project, selectedPath: match[0] }
    } catch { /* The folder may have been moved or removed. */ }
  }
  return null
}

export function rememberLocalProject(
  storage: LocalProjectStorage,
  project: ProjectSnapshot,
  openedAt = new Date().toISOString(),
) {
  for (const [, link] of manuscriptLinks(project)) storage.setItem(linkKey(link), project.root)
  const recent: LocalProjectRecent = {
    root: project.root,
    name: project.config.name,
    mainDocument: project.config.mainDocument,
    lastOpenedAt: openedAt,
    collaboration: project.config.collaboration,
  }
  const next = [recent, ...readLocalProjectRecents(storage).filter((candidate) => candidate.root !== project.root)].slice(0, MAX_LOCAL_PROJECTS)
  storage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(next))
  return next
}

export function forgetLocalProject(storage: LocalProjectStorage, root: string) {
  const next = readLocalProjectRecents(storage).filter((candidate) => candidate.root !== root)
  storage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(next))
  return next
}
