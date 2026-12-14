import { DesktopUpdateNotice } from './DesktopUpdateNotice'
import { isTauri } from '@tauri-apps/api/core'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import type { EditorSaveGuard } from './App'
import { desktopLaunchTarget } from './desktopLaunch'
import { PaperLoading, PaperSignIn } from './PaperOpening'
import { AccountSettings } from './AccountSettings'
import { Home } from './Home'
import { Workspaces } from './Workspaces'
import { InvitationEntry } from './InvitationEntry'
import { NewDraftWizard } from './NewDraftWizard'
import { ClonePaperDialog } from './ClonePaperDialog'
import { Learn } from './Learn'
import { AiLearn } from './AiLearn'
import { AssistantConnectionsDialog } from './AssistantConnectionsDialog'
import { ProgrammingLanguages } from './ProgrammingLanguages'
import { LegalPage } from './LegalDocuments'
import type { LegalDocumentId } from './legalConfig'
import { applicationRoutePath, parseApplicationRoute, type ApplicationRoute } from './applicationRoute'
import {
  CollaborationSessionProvider,
  useCollaborationSession,
  type CollaborationProjectLaunch,
  type CollaborationSessionProviderProps,
} from './collaboration/sessionContext'
import { desktopHost, normaliseHostFailure, type ProjectSnapshot } from './desktopHost'
import {
  forgetLocalProject,
  findLocalManuscript,
  readLocalProjectRecents,
  type LocalProjectRecent,
} from './localProjectCatalogue'
import './home.css'
import { isBrowserDemoLocation } from './browserDemo'

// The home/account routes do not need the editor, export engines or language modes.
const App = lazy(() => import('./App'))

const isEditorRoute = (route: ApplicationRoute) => ['collaborative-editor', 'local-editor', 'example', 'tutorial', 'browser-editor'].includes(route.destination)

function ApplicationRouter({ saveBeforeLeaveRef, demoMode = false }: { saveBeforeLeaveRef: EditorSaveGuard; demoMode?: boolean }) {
  const session = useCollaborationSession()
  const [route, setRoute] = useState<ApplicationRoute>(() => parseApplicationRoute(window.location))
  // A running desktop app may have loaded its catalogue before this paper
  // was created or shared. A new sign-in already fetches a fresh catalogue.
  const [checkingAccess, setCheckingAccess] = useState(() => desktopHost.available && route.destination === 'collaborative-editor' && session.state === 'ready')
  const accessCheck = useRef<Promise<void> | null>(null)
  const [unavailable, setUnavailable] = useState<ApplicationRoute>()
  const [launch, setLaunch] = useState<CollaborationProjectLaunch | null>(null)
  const [localLaunch, setLocalLaunch] = useState<{ project: ProjectSnapshot; selectedPath?: string } | null>(null)
  const [startCollaborationRoot, setStartCollaborationRoot] = useState('')
  const [newDraftOpen, setNewDraftOpen] = useState(false)
  const [clonePaperOpen, setClonePaperOpen] = useState(false)
  const [newDraftLocation, setNewDraftLocation] = useState<'collaborative' | 'local'>('collaborative')
  const [localProjects, setLocalProjects] = useState(() => readLocalProjectRecents(localStorage))
  const [localProblem, setLocalProblem] = useState('')
  const [browserDraftIsNew, setBrowserDraftIsNew] = useState(false)
  const [assistantConnectionsOpen, setAssistantConnectionsOpen] = useState(false)
  const legalReturnRouteRef = useRef<ApplicationRoute>({ destination: 'home' })
  const editorReturnRouteRef = useRef<ApplicationRoute | null>(null)

  useEffect(() => {
    let active = true
    let latestNavigation = 0
    const onPopState = async () => {
      const navigation = ++latestNavigation
      const destination = parseApplicationRoute(window.location)
      const returningToPaper = ['languages', 'settings'].includes(route.destination) && editorReturnRouteRef.current
        && applicationRoutePath(destination) === applicationRoutePath(editorReturnRouteRef.current)
      const openingEditorOverlay = ['languages', 'settings'].includes(destination.destination) && isEditorRoute(route)
      const changingSettingsSection = route.destination === 'settings' && destination.destination === 'settings' && editorReturnRouteRef.current
      const canLeave = returningToPaper || openingEditorOverlay || changingSettingsSection ? true : await saveBeforeLeaveRef.current?.()
      if (!active || navigation !== latestNavigation) return
      if (canLeave === false) {
        window.history.pushState({}, '', applicationRoutePath(route))
        return
      }
      if (openingEditorOverlay) editorReturnRouteRef.current = route
      if (!returningToPaper && !openingEditorOverlay && !changingSettingsSection) {
        setLaunch(null)
        setLocalLaunch(null)
        setStartCollaborationRoot('')
        editorReturnRouteRef.current = null
      }
      setRoute(destination)
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      active = false
      window.removeEventListener('popstate', onPopState)
    }
  }, [route, saveBeforeLeaveRef])

  const navigate = (next: ApplicationRoute, replace = false) => {
    const path = applicationRoutePath(next)
    window.history[replace ? 'replaceState' : 'pushState']({}, '', path)
    setRoute(next)
  }

  const openLegal = (documentId: LegalDocumentId) => {
    if (route.destination !== 'legal') legalReturnRouteRef.current = route
    navigate({ destination: 'legal', documentId })
  }

  const openLanguages = () => {
    editorReturnRouteRef.current = isEditorRoute(route) ? route : null
    navigate({ destination: 'languages' })
  }

  const openAccountSettings = () => {
    editorReturnRouteRef.current = isEditorRoute(route) ? route : null
    navigate({ destination: 'settings', section: 'profile' })
  }

  const languagesOverEditor = route.destination === 'languages' && editorReturnRouteRef.current !== null
  const settingsOverEditor = route.destination === 'settings' && editorReturnRouteRef.current !== null
  const editorOverlayOpen = languagesOverEditor || settingsOverEditor
  const editorRoute = editorOverlayOpen ? editorReturnRouteRef.current! : route
  const leaveSettings = async (destination: 'home' | 'workspaces' | 'sign-out') => {
    const signOut = destination === 'sign-out'
    const manuscript = editorReturnRouteRef.current
    const guard = saveBeforeLeaveRef.current
    if (settingsOverEditor && guard) {
      const saved = await guard()
      // Another tab may already have ended this session during the save.
      if (!saveBeforeLeaveRef.current || manuscript !== editorReturnRouteRef.current) return
      if (saved === false) {
        // A cancelled sign-out should expose the dirty file and its actions.
        // Ordinary Home navigation keeps Settings open until the user returns.
        if (signOut && manuscript) navigate(manuscript, true)
        return
      }
    }
    editorReturnRouteRef.current = null
    setLaunch(null)
    setLocalLaunch(null)
    setStartCollaborationRoot('')
    navigate({ destination: destination === 'workspaces' ? 'workspaces' : 'home' })
    if (signOut) session.signOut()
  }
  const settings = () => <AccountSettings
    section={route.destination === 'settings' ? route.section : 'profile'}
    navigate={section => navigate({ destination: 'settings', section })}
    onHome={() => void leaveSettings('home')}
    onSignOut={() => void leaveSettings('sign-out')}
    onWorkspaces={() => void leaveSettings('workspaces')}
    onBackToManuscript={settingsOverEditor ? () => navigate(editorReturnRouteRef.current!) : undefined}
  />
  const withEditorOverlay = (editor: ReactNode) => <>
    <div className="draftmatter-editor-route" hidden={editorOverlayOpen} inert={editorOverlayOpen}>{editor}</div>
    {languagesOverEditor && <ProgrammingLanguages backLabel="Back to manuscript" onBack={() => navigate(editorReturnRouteRef.current!)} />}
    {settingsOverEditor && settings()}
  </>

  const openDraft = (nextLaunch: CollaborationProjectLaunch) => {
    setLaunch(nextLaunch)
    navigate({ destination: 'collaborative-editor', workspaceId: nextLaunch.workspaceId, projectId: nextLaunch.projectId })
  }

  const openLocalDraft = (project: ProjectSnapshot, startCollaboration = false, selectedPath?: string) => {
    setLocalProblem('')
    setStartCollaborationRoot(startCollaboration ? project.root : '')
    setLocalLaunch({ project, selectedPath })
    setNewDraftOpen(false)
    setClonePaperOpen(false)
    navigate({ destination: 'local-editor', localProjectId: project.root, ...(startCollaboration ? { startCollaboration: true } : {}) })
  }

  const openLocalPaper = async () => {
    setLocalProblem('')
    try {
      const selected = await desktopHost.pickManuscript()
      if (selected) openLocalDraft(await desktopHost.openProject(selected.root), false, selected.path)
    } catch (error) {
      setLocalProblem(normaliseHostFailure(error).message)
    }
  }

  const openLocalProject = async (recent?: LocalProjectRecent) => {
    if (!desktopHost.available) return
    setLocalProblem('')
    try {
      const root = recent?.root ?? await desktopHost.pickProjectFolder()
      if (!root) return
      openLocalDraft(await desktopHost.openProject(root))
    } catch (error) {
      if (recent) setLocalProjects(forgetLocalProject(localStorage, recent.root))
      setLocalProblem(`${error instanceof Error ? error.message : String(error)}${recent ? ' The unavailable folder was removed from recent projects.' : ''}`)
    }
  }

  const home = (preferredWorkspaceId?: string) => (
    <>
      <Home
        onWorkspaces={workspaceId => navigate({ destination: 'workspaces', workspaceId })}
        onSettings={(section = 'profile') => { editorReturnRouteRef.current = null; navigate({ destination: 'settings', section }) }}
        preferredWorkspaceId={preferredWorkspaceId}
        onOpenDraft={openDraft}
        onNewDraft={() => { setNewDraftLocation('collaborative'); setNewDraftOpen(true) }}
        onNewLocalDraft={() => { setNewDraftLocation('local'); setNewDraftOpen(true) }}
        onClonePaper={() => setClonePaperOpen(true)}
        onOpenLocalPaper={() => void openLocalPaper()}
        onOpenLocalProject={() => void openLocalProject()}
        onOpenLocalRecent={(project) => void openLocalProject(project)}
        onForgetLocalRecent={(project) => setLocalProjects(forgetLocalProject(localStorage, project.root))}
        onStartLocalCollaboration={(project) => {
          if (!desktopHost.available) return
          setLocalProblem('')
          void desktopHost.openProject(project.root).then((snapshot) => openLocalDraft(snapshot, true)).catch((error) => {
            setLocalProjects(forgetLocalProject(localStorage, project.root))
            setLocalProblem(`${error instanceof Error ? error.message : String(error)} The unavailable folder was removed from recent projects.`)
          })
        }}
        localProjects={localProjects}
        localProblem={localProblem}
        onOpenExample={() => navigate({ destination: 'example' })}
        onOpenBrowserDraft={() => { setBrowserDraftIsNew(true); navigate({ destination: 'browser-editor' }) }}
        onOpenLearn={() => navigate({ destination: 'learn' })}
        onOpenAiLearn={() => navigate({ destination: 'learn-ai' })}
        onOpenLanguages={openLanguages}
        onOpenTutorial={() => navigate({ destination: 'tutorial' })}
        onRegister={session.registrationEnabled ? () => void session.register() : undefined}
        onOpenLegal={openLegal}
      />
      <NewDraftWizard
        open={newDraftOpen}
        initialLocation={newDraftLocation}
        onClose={() => setNewDraftOpen(false)}
        onCollaborativeCreated={(nextLaunch) => {
          setNewDraftOpen(false)
          openDraft(nextLaunch)
        }}
        onLocalCreated={openLocalDraft}
      />
      <ClonePaperDialog open={clonePaperOpen} onClose={() => setClonePaperOpen(false)} onCloned={openLocalDraft} />
    </>
  )

  useEffect(() => {
    if (launch && (launch.profile.userId !== session.profile?.userId || launch.serviceUrl !== session.serviceUrl)) {
      setLaunch(null)
      return
    }
    if (route.destination !== 'collaborative-editor' || launch || session.state !== 'ready') return
    if (checkingAccess) {
      accessCheck.current ??= session.refresh().finally(() => setCheckingAccess(false))
      return
    }
    const nextLaunch = session.launchFor(route.workspaceId, route.projectId, { canBootstrap: false })
    if (!nextLaunch) {
      setUnavailable(route)
      return
    }
    setUnavailable(undefined)
    if (!desktopHost.available) { setLaunch(nextLaunch); return }
    let cancelled = false
    void findLocalManuscript(localStorage, { schemaVersion: 1, serviceUrl: nextLaunch.serviceUrl,
      workspaceId: route.workspaceId, projectId: route.projectId }).then(found => {
      if (cancelled) return
      if (found) openLocalDraft(found.project, false, found.selectedPath)
      else setLaunch(nextLaunch)
    })
    return () => { cancelled = true }
  }, [checkingAccess, launch, route, session])

  useEffect(() => {
    if (route.destination !== 'local-editor' || localLaunch || !desktopHost.available || route.localProjectId === 'open') return
    let active = true
    void desktopHost.openProject(route.localProjectId).then((project) => {
      if (!active) return
      setStartCollaborationRoot(route.startCollaboration ? project.root : '')
      setLocalLaunch({ project })
    }).catch((error) => {
      if (!active) return
      setLocalProjects(forgetLocalProject(localStorage, route.localProjectId))
      setLocalProblem(error instanceof Error ? error.message : String(error))
      navigate({ destination: 'home' }, true)
    })
    return () => { active = false }
  // The URL provides the durable local project identity after a desktop reload.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localLaunch, route])

  // This document's isolation lasts until a full navigation, even after a
  // browser history change. Account routes must never mount inside the demo.
  if (demoMode) return <App demoMode startExampleTour={new URLSearchParams(window.location.search).get('tour') !== '0'} initialExperience="complete-example" onNavigateHome={() => window.location.assign('/')} />

  // Legal information remains public, including while an invitation is pending.
  if (route.destination === 'legal') return <LegalPage documentId={route.documentId} onNavigate={openLegal} onBack={() => navigate(session.pendingInvitation ? { destination: 'invitation' } : legalReturnRouteRef.current)} />

  if (route.destination === 'demo') return <main className="home-route-status"><a href="/demo">Open the interactive example</a></main>

  if (!desktopHost.available && session.serviceUrl && !session.profile
    && ['browser-editor', 'local-editor', 'tutorial', 'example'].includes(editorRoute.destination)) return home()

  if (route.destination === 'settings' && !settingsOverEditor) return settings()

  if (session.state === 'pending-approval' && !(desktopHost.available && ['local-editor', 'example', 'tutorial', 'browser-editor'].includes(editorRoute.destination))) return home()

  if (session.pendingInvitation || route.destination === 'invitation') {
    return <InvitationEntry onOpenDraft={openDraft} onBack={() => navigate({ destination: 'home' })} onOpenLegal={openLegal} />
  }

  if (route.destination === 'workspaces') {
    if (!session.profile || !session.client) return home()
    return <Workspaces
      key={JSON.stringify([session.serviceUrl, session.profile.userId])}
      workspaceId={route.workspaceId}
      onSelect={workspaceId => navigate({ destination: 'workspaces', workspaceId }, true)}
      onHome={() => navigate({ destination: 'home' })}
      onSettings={openAccountSettings}
      onOpenDraft={openDraft}
    />
  }

  if (editorRoute.destination === 'collaborative-editor') {
    if (launch && session.profile?.userId === launch.profile.userId && session.serviceUrl === launch.serviceUrl) {
      return withEditorOverlay(<App key={JSON.stringify([launch.serviceUrl, launch.profile.userId, launch.workspaceId, launch.projectId])} active={!editorOverlayOpen} saveBeforeLeaveRef={saveBeforeLeaveRef} collaborationLaunch={launch} onOpenLearn={() => navigate({ destination: 'learn' })} onOpenAiLearn={() => navigate({ destination: 'learn-ai' })} onOpenLanguages={openLanguages} onOpenAccountSettings={openAccountSettings} onNavigateHome={() => { setLaunch(null); navigate({ destination: 'home', workspaceId: launch.workspaceId }) }} />)
    }
    if (session.state === 'loading') return <PaperLoading message="Checking access…" />
    if (!session.profile) {
      if (desktopHost.available && session.serviceUrl) return <PaperSignIn onBack={() => navigate({ destination: 'home' }, true)} />
      return home()
    }
    if (unavailable !== editorRoute) return <PaperLoading />
    return <main className="home-route-status"><section><h1>Manuscript unavailable</h1><p>This draft is not available to your account, or its workspace could not be loaded.</p><button onClick={() => navigate({ destination: 'home' })}>Return to Home</button></section></main>
  }

  if (editorRoute.destination === 'local-editor') {
    if (!localLaunch && desktopHost.available && editorRoute.localProjectId !== 'open') return <PaperLoading />
    if (!localLaunch) return <main className="home-route-status"><section><h1>Open the local project from Home</h1><p>DraftMatter needs permission to read a project folder on this computer.</p><button onClick={() => navigate({ destination: 'home' })}>Return to Home</button></section></main>
    return withEditorOverlay(<App active={!editorOverlayOpen} key={localLaunch.project.root} saveBeforeLeaveRef={saveBeforeLeaveRef} desktopProjectLaunch={localLaunch.project} selectedManuscriptPath={localLaunch.selectedPath} startCollaborationOnMount={startCollaborationRoot === localLaunch.project.root} onOpenLearn={() => navigate({ destination: 'learn' })} onOpenAiLearn={() => navigate({ destination: 'learn-ai' })} onOpenLanguages={openLanguages} onOpenAccountSettings={openAccountSettings} onNavigateHome={() => { setLocalProjects(readLocalProjectRecents(localStorage)); setStartCollaborationRoot(''); setLocalLaunch(null); navigate({ destination: 'home' }) }} />)
  }

  if (editorRoute.destination === 'example' || editorRoute.destination === 'tutorial') return withEditorOverlay(<App active={!editorOverlayOpen} saveBeforeLeaveRef={saveBeforeLeaveRef} initialExperience="complete-example" startExampleTour onOpenLearn={() => navigate({ destination: 'learn' })} onOpenLanguages={openLanguages} onOpenAccountSettings={openAccountSettings} onNavigateHome={() => navigate({ destination: 'home' })} />)
  if (route.destination === 'learn') return <Learn onBack={() => navigate({ destination: 'home' })} onStartTour={() => !desktopHost.available && session.serviceUrl ? window.location.assign('/demo?tour=1') : navigate({ destination: 'tutorial' })} />
  if (route.destination === 'learn-ai') return (
    <>
      <AiLearn onBack={() => navigate({ destination: 'home' })} onConnectAssistants={() => setAssistantConnectionsOpen(true)} />
      <AssistantConnectionsDialog open={assistantConnectionsOpen} onClose={() => setAssistantConnectionsOpen(false)} />
    </>
  )
  if (route.destination === 'languages' && !languagesOverEditor) return <ProgrammingLanguages onBack={() => navigate({ destination: 'home' })} />
  if (editorRoute.destination === 'browser-editor') return withEditorOverlay(<App active={!editorOverlayOpen} saveBeforeLeaveRef={saveBeforeLeaveRef} initialExperience={browserDraftIsNew ? 'browser-new' : undefined} onOpenLearn={() => navigate({ destination: 'learn' })} onOpenLanguages={openLanguages} onOpenAccountSettings={openAccountSettings} onNavigateHome={() => { setBrowserDraftIsNew(false); navigate({ destination: 'home' }) }} />)

  return home(route.destination === 'home' ? route.workspaceId : undefined)
}

export interface DraftMatterApplicationProps {
  collaboration?: Omit<CollaborationSessionProviderProps, 'children'>
}

export function DraftMatterApplication({ collaboration }: DraftMatterApplicationProps) {
  const [demoMode] = useState(() => isBrowserDemoLocation(window.location))
  const desktop = isTauri()
  const [desktopLaunchReady, setDesktopLaunchReady] = useState(!desktop)
  const [sessionGeneration, setSessionGeneration] = useState(0)
  const [routeGeneration, setRouteGeneration] = useState(0)
  const lastDesktopTargetRef = useRef('')
  const saveBeforeLeaveRef = useRef<(() => Promise<boolean>) | null>(null)

  useEffect(() => {
    if (!desktop) return
    let disposed = false
    let unlisten: (() => void) | undefined
    void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      if (disposed) return
      const stop = await getCurrentWindow().onCloseRequested(async (event) => {
        if (await saveBeforeLeaveRef.current?.() === false) event.preventDefault()
      })
      if (disposed) stop()
      else unlisten = stop
    }).catch((error) => console.error('Could not register the manuscript close handler.', error))
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [desktop])

  useEffect(() => {
    if (!desktop) return
    let active = true
    let unlisten: (() => void) | undefined
    const open = async (urls: string[] | null, startup = false) => {
      const target = urls?.map(desktopLaunchTarget).find((candidate): candidate is string => Boolean(candidate))
      if (!target || (startup && target === lastDesktopTargetRef.current)) return
      if (await saveBeforeLeaveRef.current?.() === false || !active) return
      lastDesktopTargetRef.current = target
      window.history.replaceState({}, '', target)
      // Re-read the destination without dropping the running desktop account.
      // Invitation fragments still need a fresh provider to consume them.
      if (parseApplicationRoute(window.location).destination === 'collaborative-editor' && !window.location.hash) {
        setRouteGeneration((current) => current + 1)
      } else {
        setSessionGeneration((current) => current + 1)
      }
    }
    void import('@tauri-apps/plugin-deep-link').then(async ({ getCurrent, onOpenUrl }) => {
      if (!active) return
      await open(await getCurrent(), true)
      if (!active) return
      unlisten = await onOpenUrl(open)
    }).finally(() => {
      if (active) setDesktopLaunchReady(true)
    })
    return () => {
      active = false
      unlisten?.()
    }
  }, [desktop])

  if (!desktopLaunchReady) return <div className="home-route-status" role="status">Opening DraftMatter…</div>
  const routes = <Suspense key={routeGeneration} fallback={<PaperLoading />}><ApplicationRouter saveBeforeLeaveRef={saveBeforeLeaveRef} demoMode={demoMode} /></Suspense>
  return <CollaborationSessionProvider key={sessionGeneration} {...collaboration} disabledNetwork={demoMode || collaboration?.disabledNetwork}>
    {desktop && !demoMode ? <DesktopUpdateNotice save={async () => (await saveBeforeLeaveRef.current?.()) !== false}>{routes}</DesktopUpdateNotice> : routes}
  </CollaborationSessionProvider>
}
