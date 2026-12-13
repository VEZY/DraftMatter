import type { LegalDocumentId } from './legalConfig'

export type SettingsSection = 'profile' | 'security' | 'data'

export type ApplicationRoute =
  | { destination: 'home'; workspaceId?: string }
  | { destination: 'workspaces'; workspaceId?: string }
  | { destination: 'collaborative-editor'; workspaceId: string; projectId: string }
  | { destination: 'local-editor'; localProjectId: string; startCollaboration?: boolean }
  | { destination: 'settings'; section: SettingsSection }
  | { destination: 'invitation' }
  | { destination: 'example' }
  | { destination: 'demo' }
  | { destination: 'learn' }
  | { destination: 'learn-ai' }
  | { destination: 'languages' }
  | { destination: 'tutorial' }
  | { destination: 'browser-editor' }
  | { destination: 'legal'; documentId: LegalDocumentId }

function decoded(value: string | undefined) {
  if (!value) return ''
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}

export function parseApplicationRoute(location: Pick<Location, 'pathname' | 'search'>): ApplicationRoute {
  const parts = location.pathname.split('/').filter(Boolean)
  if (location.pathname === '/demo' || location.pathname === '/demo/') return { destination: 'demo' }
  if (parts[0] === 'settings') return { destination: 'settings', section: parts[1] === 'security' || parts[1] === 'data' ? parts[1] : 'profile' }
  if (parts[0] === 'legal') {
    const documentId = parts[1]
    return parts.length === 2 && (documentId === 'mentions-legales' || documentId === 'confidentialite' || documentId === 'conditions-utilisation')
      ? { destination: 'legal', documentId }
      : { destination: 'home' }
  }
  if (parts[0] === 'workspace' && parts[1] && parts[2] === 'project' && parts[3]) {
    return { destination: 'collaborative-editor', workspaceId: decoded(parts[1]), projectId: decoded(parts[3]) }
  }
  if (parts[0] === 'workspace' && parts[1]) return { destination: 'home', workspaceId: decoded(parts[1]) }
  if (parts[0] === 'workspaces' && parts.length <= 2) {
    const workspaceId = decoded(parts[1])
    return workspaceId ? { destination: 'workspaces', workspaceId } : { destination: 'workspaces' }
  }
  if (parts[0] === 'local' && parts[1]) return {
    destination: 'local-editor',
    localProjectId: decoded(parts.slice(1).join('/')),
    ...(new URLSearchParams(location.search).get('start') === 'collaboration' ? { startCollaboration: true } : {}),
  }
  if (parts[0] === 'invite') return { destination: 'invitation' }
  if (parts[0] === 'learn' && parts[1] === 'ai') return { destination: 'learn-ai' }
  if (parts[0] === 'learn') return { destination: 'learn' }
  if (parts[0] === 'languages') return { destination: 'languages' }
  if (parts[0] === 'tutorial') return { destination: 'tutorial' }
  if (parts[0] === 'draft') return { destination: 'browser-editor' }
  if (new URLSearchParams(location.search).get('example') === 'complete') return { destination: 'example' }
  return { destination: 'home' }
}

export function applicationRoutePath(route: ApplicationRoute) {
  if (route.destination === 'workspaces') return route.workspaceId ? `/workspaces/${encodeURIComponent(route.workspaceId)}` : '/workspaces'
  if (route.destination === 'settings') return `/settings/${route.section}`
  if (route.destination === 'legal') return `/legal/${route.documentId}`
  if (route.destination === 'collaborative-editor') return `/workspace/${encodeURIComponent(route.workspaceId)}/project/${encodeURIComponent(route.projectId)}`
  if (route.destination === 'local-editor') return `/local/${encodeURIComponent(route.localProjectId)}${route.startCollaboration ? '?start=collaboration' : ''}`
  if (route.destination === 'invitation') return '/invite'
  if (route.destination === 'example') return '/?example=complete'
  if (route.destination === 'demo') return '/demo'
  if (route.destination === 'learn') return '/learn'
  if (route.destination === 'learn-ai') return '/learn/ai'
  if (route.destination === 'languages') return '/languages'
  if (route.destination === 'tutorial') return '/tutorial'
  if (route.destination === 'browser-editor') return '/draft'
  return route.workspaceId ? `/workspace/${encodeURIComponent(route.workspaceId)}` : '/'
}
