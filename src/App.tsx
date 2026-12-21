import { createMemoryStorage } from './browserDemo'
import { citationLabelRuns } from './citation'
import { DesktopUpdateButton } from './DesktopUpdateNotice'
import { DesktopHandoff, PaperLoading } from './PaperOpening'
import { AuthorDirectorySearch } from './AuthorDirectory'
import { BibliographyDialog } from './BibliographyDialog'
import { exportBibliography } from './bibliographyExport'
import { canonicalCitationSource, combineBibliographies, desktopBibliography, referenceJson, type MigrationPreview } from './projectBibliography'
import { prepareCollaborationCheckpointSource, referencedBibliographyPaths, rewriteBibliographyReference } from './collaborationProjectSnapshot'
import { ReviewMargin } from './ReviewMargin'
import { BrowserDemoNotice } from './BrowserDemoNotice'
import { createStoredZip } from './zipArchive'
import * as Y from 'yjs'
import { createPortableProjectBundle } from './portableProjectBundle'
import { prepareFigureFiles } from './figureImport'
import { BROWSER_ASSET_SCOPE_KEY, readBrowserProjectImages, saveBrowserProjectImages } from './browserProjectAssets'
import { readBrowserPublicationAssets } from './browserPublicationAssets'
import { preparePublicationCitations } from './publicationCitations'
import { publicationAssetPaths, preparePublicationAssetsForDocx, type PublicationAsset } from './publicationAssets'
import { base64ToBytes, sharedImage, publishProjectResources, readProjectResources, PROJECT_RESOURCES_ROOT, MAX_SHARED_IMAGE_BYTES, type ProjectResources, type SharedProjectImage } from './sharedEditor/projectResources'
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { fallbackYearSuffixes, formatCitationCluster, loadProjectBibliographies, mergeCitationRecords, parseBibliographyFile, pickerAuthorLabel, searchCitations } from './bibliography'
import { desktopHost, projectAssetHash, normaliseHostFailure, resolveMainDocument, type AgentIntegrationStatus, type CodeFormatterStatus, type DocumentRecoverySnapshot, type JuliaEnvironment, type ProjectExecutionPreferences, type ProjectSnapshot, type RecoveryVersionOptions, type SavedDocumentVersionMetadata, type ZoteroAttachment } from './desktopHost'
import type { AssistantConnectionsStatus } from './desktopHost'
import { AssistantConnectionsDialog } from './AssistantConnectionsDialog'
import { parsePortableDocument, parseReviewMarkup, workingReviewSource, type ReviewMarkupDocument } from './sharedEditor'
import { sourceHash } from './document'
import { useDraftHistory } from './draftHistory'
import { Icon } from './Icon'
import { RunCellsControl, RUN_ALL_CELLS_DESCRIPTION } from './RunCellsControl'
import { ManuscriptOutlineTree, type ManuscriptOutlineItem } from './ManuscriptOutlineTree'
import './writingWorkspace.css'
import { FloatingWritingToolbar } from './FloatingWritingToolbar'
import { PhoneTextSize, PhoneTools, usePhoneLayout } from './MobileManuscript'
import { ComputationSetupPanel } from './ComputationSetupPanel'
import { LanguageEnvironmentOptions } from './LanguageEnvironmentOptions'
import { ManuscriptFind } from './ManuscriptFind'
import { RecoveryHistory, type RecoveryHistoryVersion } from './RecoveryHistory'
import { selectAutomaticRecoveryIds } from './recoveryRetention'
import { useRecoveryAutosave } from './useRecoveryAutosave'
import { DEFAULT_MANUSCRIPT_SEARCH_SETTINGS, type ManuscriptSearchSettings, type ManuscriptSearchState } from './manuscriptSearch'
import { ExampleTour, type TourPanel } from './ExampleTour'
import { ManuscriptTextEditor } from './ManuscriptTextEditor'
import { ReviewableManuscriptEditor } from './ReviewableManuscriptEditor'
import { type StructuredManuscriptEditorHandle, type StructuredOutlineItem, type StructuredReviewSelection } from './StructuredManuscriptEditor'
import { parseStructuredManuscript, structuredCitationClusters } from './structuredManuscript'
import { semanticManuscriptObjects } from './semanticObjects'
import { referenceIntegrityDiagnostics } from './referenceIntegrity'
import { applyDraftCitationTransaction, applyDraftCodeTransaction, applyDraftTextTransaction, type ManuscriptTextField } from './manuscriptModel'
import { downloadText, projectCurrentManuscriptSource, reviewedProjection } from './projections'
import { sampleCitations } from './sampleCitations'
import { initialDraft } from './sampleDraft'
import { SAMPLE_INTRODUCTION_CONTINUATION, seedSampleIntroduction, upgradeSampleIntroduction } from './sampleWorkspace'
import { LOCAL_DRAFT_KEY, assertRecoverySnapshotDocument, readLocalDraft, readRecoveryPinnedSnapshotIds, readRecoverySnapshots, recoveryDocumentStorageKey, recoverySnapshotMatchesDocument, saveRecoverySnapshot, type RecoveryDocumentIdentity, type RecoverySnapshot, type RecoverySnapshotOptions } from './storage'
import type { CitationItem, CitationRecord, DocumentDiagnostic, DraftState, MarkupView, SuggestionStatus } from './types'
import { queryZoteroLibrary, type ZoteroVersionStamp } from './zotero'
import { citationItemsForDraft, normalizeCitationItems, serializeCitationCluster } from './citation'
import { buildCitationLock, diagnoseCitationLock, parseCitationLock, serializeCitationLock, type CitationLock } from './citationLock'
import { createCitationCache, hydrateCitationsFromCache, parseCitationCache, readCitationCache, serializeCitationCache, writeCitationCache, type CitationCache } from './citationCache'
import {
  citationLocaleOptions,
  citationStyleOptions,
  type CitationLocale,
  type CitationStyleId,
} from './cslRenderer'
import { useCslDocument } from './useCslDocument'
import { assignCollisionSafeCitekeys, CITATION_INTAKE_MAX_BYTES, previewCitationIntake, type CitationIntakePreview } from './citationIntake'
import { CrossrefSearchSession, crossrefCandidateToCitationRecord, crossrefDuplicateCitekeys, type CrossrefCandidate } from './crossref'
import { DEFAULT_ACQUISITION_BIBLIOGRAPHY, canonicalizeAcquisitionRecord, citationRecordToAcquisitionCsl, canonicalBibliographyPath, persistedAcquisitionRecord } from './citationAcquisition'
import { canonicalizeSyncPreview, serializeSyncReferences } from './projectSyncReferences'
import { projectSyncLiveTextVersion } from './projectSyncRemote'
import { createDesktopKernelExecutionTransport } from './kernelExecutionTransport'
import { extractExecutableCells, isPanelManagedCell, isSetupCell, type ExecutableCell, type ExecutionLanguage } from './executionCells'
import { ExecutionFreshnessTracker, parseExecutionManifest, serializeExecutionManifest, type CleanRunCertification, type ExecutionCellFreshness, type ExecutionManifest } from './executionFreshness'
import { createKernelExecutionManager, executionEnvironmentFingerprint, executionInputsFingerprint, sha256, type NormalizedExecutionResult } from './kernelExecution'
import { cleanExecutePortableDocument, runAllSummaryText, type RunAllSummary } from './cleanExecution'
import { EXECUTION_TRUST_ACKNOWLEDGEMENT, SharedCodeTrust, executableContentChanged, createTrustedKernelExecution, type ExecutionTrustStatus } from './executionTrust'
import { ExecutionOutputView } from './ExecutionOutputView'
import { materializeExecutionOutput } from './outputMaterializer'
import { buildExecutionAvailability, parseRetainedOutputs } from './retainedOutputs'
import { RuntimeProvenance } from './RuntimeProvenance'
import { discoverRuntimeInventory, healthyKernelsFor, runtimeExecutableForKernelSetup, type JupyterKernelProbe, type RuntimeInventory, type RuntimeLanguage } from './runtimeDiscovery'
import { PortableReviewItems } from './PortableReviewItems'
import { AlignedReviewRail } from './AlignedReviewRail'
import { SelectionCommentButton } from './SelectionCommentButton'
import { ProjectChecksDialog, ProjectDiagnostics, prioritizeProjectDiagnostics, type ProjectCheckAction } from './ProjectDiagnostics'
import { buildReviewQueue, isPendingReviewChange, nextChangeAfterDecision } from './reviewQueue'
import { decidePortableSuggestion } from './sharedEditor/collaborativeReview'
import { projectPortableReviewSource } from './reviewProjector'
import { renderReviewReport } from './reviewExport'
import { printNativeHtml, renderNativeHtmlExport } from './nativeHtmlExport'
import { renderDocxExport } from './docxExport'
import { projectComputationsForPublication } from './publicationComputation'
import { projectPublicationSource, publicationFiles } from './zenodoProjectFiles'
import { ZenodoSandboxDialog, type SandboxPaper } from './ZenodoSandboxDialog'
import { ExternalExportDialog } from './ExternalExportDialog'
import { ExportFileDialog } from './ExportFileDialog'
import { SubmissionPackageDialog } from './SubmissionPackageDialog'
import { saveGeneratedFileInBrowser, type GeneratedFileExport } from './fileExport'
import { InsertBlockDialog, type InsertBlockKind, type InsertBlockRequest } from './InsertBlockDialog'
import { LinkDialog } from './LinkDialog'
import { CollaborationDialog, type CollaborationFileService } from './CollaborationDialog'
import { ProjectFilesWorkspace } from './ProjectFilesWorkspace'
import { GitHistoryPanel } from './GitHistoryPanel'
import { GitInitializationDialog } from './GitInitializationDialog'
import type { GitInitializationPlan } from './desktopHost'
import type { GitRemoteRequest, GitRemoteResult, GitRepositoryStatus } from './desktopHost'
import { ProjectDocumentWorkspace, type ProjectDocumentWorkspaceHandle } from './ProjectDocumentWorkspace'
import { useProjectSynchronization } from './useProjectSynchronization'
import { retireBibliographySyncPaths, selectedSyncResources, syncReferences } from './initialSyncFiles'
import { useProjectImageUrls } from './useProjectImageUrls'
import { SelectiveSyncPanel } from './SelectiveSyncPanel'
import type { CollaborationCheckpoint, CollaborationClientStatus, CollaborativeEditorBinding } from './sharedEditor'
import { motionAwareScrollBehavior } from './accessibility'
import { normalizeProjectRelativePath, projectFilePath } from './projectPaths'
import { projectFigureType } from './projectFigureTypes'
import { authorInitials, readUserSettings, renameLocalAuthor, saveUserSettings } from './userSettings'
import { buildPublicationByline, parsePublicationMetadata, publishedPdfUrl, storePreprintDoi, updatePublicationAuthorDetails, type PublicationAuthor, type PublicationByline } from './publicationMetadata'
import { forgetAuthor, normalizeAuthorProfile, readAuthorBank, rememberAuthors, saveAuthorBank, type RememberedAuthor } from './authorBank'
import { usePublicationProfile } from './usePublicationProfile'
import { publicationProfileAccountKey, readLocalPublicationName } from './publicationProfile'
import { keepInterruptedEdits } from './collaboration/interruptedEdits'
import { copyPlainText } from './clipboard'
import { parseRetainedPublishedValues } from './publishedValues'
import { computedValueSource } from './publishedValueHints'
import { publicationFreshnessSnapshotProblem, publicationAssetFreshnessProblem } from './publicationFreshness'
import { countWords, measurePortableManuscript } from './manuscriptMetrics'
import { activeOutlineIdAtViewport, keepActiveOutlineItemVisible } from './outlineViewport'
import { ReviewTimestamp } from './ReviewTimestamp'
import { citationLinkUrl, type CitationLinkRequest } from './citationLinks'
import { workspaceRoleCapabilities, type WorkspaceRole } from './collaboration/workspaceService'
import { useOptionalCollaborationSession, type CollaborationProjectLaunch } from './collaboration/sessionContext'
import { rememberLocalProject } from './localProjectCatalogue'
import { desktopLaunchUrl, exampleDesktopUrl } from './desktopLaunch'
import { StartCollaborationDialog, type StartCollaborationResult } from './StartCollaborationDialog'
import { KernelConsole, type KernelCellFailure, type KernelConsoleRestartEpochs, type KernelConsoleStatus, type KernelConsoleStatuses } from './KernelConsole'
import { DESKTOP_RESULT_NOTE } from './retainedOutputPresentation'
import { ManagedCodeCellEditor } from './ManagedCodeCellEditor'
import sampleFigure from './fixtures/canopy-response.svg?raw'
import { builtInExamples, exampleRuns, inspectableExample, savedExampleId, type BuiltInExampleId } from './builtInExamples'

const STRUCTURED_SOURCE_KEY = 'draftmatter.structured-source.v1'
const STRUCTURED_MODE_KEY = 'draftmatter.structured-mode.v1'
const PROJECT_META_KEY = 'draftmatter.project-meta.v1'
const CITATIONS_KEY = 'draftmatter.citations.v1'
const BUILT_IN_PROJECT_KEY = 'draftmatter.built-in-project.v1'
const LAST_PROJECT_ROOT_KEY = 'draftmatter.last-project-root.v1'
const TRUSTED_PROJECT_ROOTS_KEY = 'draftmatter.trusted-project-roots.v1'
const ZOTERO_VERSION_KEY = 'draftmatter.zotero-version.v1'
const PRIMARY_EXECUTION_CELL = 'fig-canopy'
const LEGACY_SAMPLE_CODE = 'weeks = [0, 2, 4, 6, 8, 10, 12]\ncontrol = [0, 8, 21, 39, 58, 76, 91]\ndrought = [0, 7, 19, 33, 47, 60, 72]\nplot_response(weeks, control, drought)'
const COMPLETE_EXAMPLE_FILENAME = 'complete-example.qmd'
const COMPLETE_EXAMPLE_PROJECT_NAME = 'Complete example paper'
const MANUSCRIPT_VIEWS = [
  { mode: 'simple', label: 'Margin notes', icon: 'message', title: 'Show suggestions in the margin' },
  { mode: 'all', label: 'In text', icon: 'document', title: 'Show additions and deletions in the text' },
  { mode: 'original', label: 'Original text', icon: 'history', title: 'Preview the manuscript before pending changes' },
  { mode: 'final', label: 'Final preview', icon: 'eye', title: 'Preview the manuscript with pending changes accepted' },
] as const
interface PortableFileOpenOptions {
  projectName?: string
  citations?: CitationRecord[]
  bibliographyDiagnostics?: DocumentDiagnostic[]
  citationStyle?: CitationStyleId
  citationLocale?: CitationLocale
  builtInProject?: BuiltInExampleId
  successMessage?: string
}

function executionObjectPresentation(cell: ExecutableCell) {
  const reference = typeof cell.attributes.reference === 'string' ? cell.attributes.reference : undefined
  if (typeof cell.attributes.caption === 'string') return {
    label: reference,
    caption: cell.attributes.caption,
    alt: typeof cell.attributes.alt === 'string' ? cell.attributes.alt : undefined,
  }
  if (cell.id === PRIMARY_EXECUTION_CELL) return {
    label: reference ?? 'fig-canopy-result',
    alt: 'Canopy response over twelve weeks',
    caption: 'Normalized canopy area across twelve weeks.',
  }
  if (cell.attributes.output === 'table') return {
    label: reference,
    alt: 'Generated table',
    caption: 'Generated table.',
  }
  return {
    label: reference,
    alt: 'Generated figure',
    caption: cell.attributes.output === 'figure' ? 'Generated figure.' : undefined,
  }
}

type SetupActivityStatus = 'running' | 'succeeded' | 'failed'
type SetupOrigin = 'user' | 'project-setup'

interface SetupActivity {
  id: string
  title: string
  status: SetupActivityStatus
  output: string
  language?: ExecutionLanguage
}

interface TaskProgressEvent {
  taskId: string
  stream: 'stdout' | 'stderr' | 'status'
  message: string
}

function trustedProjectRoots(storage: Storage) {
  try {
    const value = JSON.parse(storage.getItem(TRUSTED_PROJECT_ROOTS_KEY) ?? '[]')
    return new Set(Array.isArray(value) ? value.filter((root): root is string => typeof root === 'string') : [])
  } catch {
    return new Set<string>()
  }
}

function rememberProjectTrust(storage: Storage, root: string) {
  const roots = trustedProjectRoots(storage)
  roots.add(root)
  storage.setItem(TRUSTED_PROJECT_ROOTS_KEY, JSON.stringify([...roots].slice(-256)))
}

function forgetProjectTrust(storage: Storage, root: string) {
  const roots = trustedProjectRoots(storage)
  roots.delete(root)
  storage.setItem(TRUSTED_PROJECT_ROOTS_KEY, JSON.stringify([...roots]))
}

function cleanTaskOutput(value: string) {
  return value
    .replaceAll(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replaceAll(/^DRAFTMATTER_PACKAGE\t.*(?:\r?\n|$)/gm, '')
}

interface CommandPaletteEntry {
  id: string
  label: string
  description: string
  keywords?: string
  icon: ReactNode
  shortcut?: string
  disabled?: boolean
  action: () => void
}

interface PublicationAuthorDraft {
  id: string
  name: string
  orcid: string
  affiliations: string[]
  sourceIndex?: number
}

function publicationAuthorDraft(author: Partial<PublicationAuthor> = {}, sourceIndex?: number): PublicationAuthorDraft {
  return {
    id: globalThis.crypto?.randomUUID?.() ?? `publication-author-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: author.name ?? '',
    orcid: author.orcid ?? '',
    affiliations: author.affiliations ?? [],
    sourceIndex,
  }
}

const kernelSelections: Partial<Record<ExecutionLanguage, JupyterKernelProbe>> = {}
const kernelExecutionManager = createKernelExecutionManager(createDesktopKernelExecutionTransport(desktopHost, (language) => kernelSelections[language]))
const executionTrust = new SharedCodeTrust(desktopHost)
const kernelExecution = createTrustedKernelExecution(executionTrust, kernelExecutionManager)

const kernelConsoleLanguages: ExecutionLanguage[] = ['python', 'r', 'julia']

function initialKernelConsoleStatuses(): KernelConsoleStatuses {
  return { python: 'not-started', r: 'not-started', julia: 'not-started' }
}

function initialKernelConsoleRestartEpochs(): KernelConsoleRestartEpochs {
  return { python: 0, r: 0, julia: 0 }
}

function kernelConsoleStatusLabel(status: KernelConsoleStatus) {
  if (status === 'not-started') return 'Not started'
  if (status === 'starting') return 'Starting…'
  if (status === 'busy') return 'Working…'
  if (status === 'interrupted') return 'Interrupted'
  if (status === 'failed') return 'Needs attention'
  return 'Ready'
}

function cellStatusLabel(status: DraftState['cellStatus'] | ExecutionCellFreshness['status']) {
  if (status === 'environment-changed') return 'Environment changed'
  if (status === 'output-missing') return 'Output missing'
  if (status === 'never-run') return 'Not run'
  return status[0].toUpperCase() + status.slice(1).replaceAll('-', ' ')
}

function projectArtifactUrl(root: string, relative: string) {
  const portable = normalizeProjectRelativePath(relative)
  const absolute = projectFilePath(root, relative)
  if (!portable || !absolute) return undefined
  return isTauri() ? convertFileSrc(absolute) : portable
}

function RetainedArtifactImage({ root, path, loading }: { root: string; path: string; loading: boolean }) {
  const source = projectArtifactUrl(root, path)
  if (!source) return <div className="execution-artifact blocked" role="alert"><span>Retained artifact unavailable</span><small>Its path does not stay inside this project.</small></div>
  return <div className={`chart-wrap retained-artifact ${loading ? 'loading' : ''}`}><img src={source} alt="Retained canopy response output" /></div>
}

function runtimeName(language: RuntimeLanguage) {
  return language === 'r' ? 'R' : language[0].toUpperCase() + language.slice(1)
}

function runtimeInstallationGuidance(language: RuntimeLanguage) {
  const name = runtimeName(language)
  if (language === 'python') return 'Python was not found. Choose Set up Python and DraftMatter will acquire uv only for Python work, create this project’s .venv, and download a managed Python only if no compatible installation is available.'
  const platform = globalThis.navigator?.platform?.toLowerCase() ?? ''
  if (platform.includes('win')) return `Install ${name} from its official Windows installer, reopen DraftMatter, then choose Detect again.`
  if (platform.includes('mac')) return `Install ${name} from its official macOS installer or your package manager, reopen DraftMatter, then choose Detect again.`
  return `Install ${name} with your Linux distribution’s package manager or its official installer, reopen DraftMatter, then choose Detect again.`
}

function executionKernelNamesFromProject(preferences?: ProjectExecutionPreferences): Partial<Record<ExecutionLanguage, string>> {
  return Object.fromEntries((['python', 'r', 'julia'] as const).flatMap((language) => {
    const name = preferences?.[language]?.kernel
    return name ? [[language, name]] : []
  }))
}

function projectExecutionPreferences(
  kernels: Partial<Record<ExecutionLanguage, string>>,
  environments: Partial<Record<ExecutionLanguage, string>> = {},
): ProjectExecutionPreferences {
  return {
    python: { ...(kernels.python ? { kernel: kernels.python } : {}), ...(environments.python ? { environment: environments.python } : {}) },
    r: { ...(kernels.r ? { kernel: kernels.r } : {}), ...(environments.r ? { environment: environments.r } : {}) },
    julia: { ...(kernels.julia ? { kernel: kernels.julia } : {}), ...(environments.julia ? { environment: environments.julia } : {}) },
  }
}

function executionEnvironmentDetails(
  language: ExecutionLanguage,
  projectRoot?: string,
  kernel?: string,
) {
  return {
    mode: 'jupyter-kernel',
    ...(kernel ? { kernel } : {}),
    ...(language === 'julia' && projectRoot ? { project: projectRoot } : {}),
  }
}

interface DesktopSession {
  root: string
  path: string
  hash: string
  savedRevision: number
}

type ExecutionCommand =
  | { kind: 'cell'; cellId: string; expectedSource?: string }
  | { kind: 'above'; cellId: string }
  | { kind: 'language'; language: ExecutionLanguage }
  | { kind: 'clean-all' }

type PendingExecution = { command: ExecutionCommand; cells: ExecutableCell[] }

function executionTargets(command: ExecutionCommand, cells: ExecutableCell[]) {
  if (command.kind === 'cell') return cells.filter((cell) => cell.id === command.cellId && (command.expectedSource === undefined || command.expectedSource === cell.source))
  if (command.kind === 'above') {
    const index = cells.findIndex((cell) => cell.id === command.cellId)
    return index < 0 ? [] : cells.slice(0, index)
  }
  if (command.kind === 'language') return cells.filter((cell) => cell.language === command.language)
  return cells
}

function cleanExecutionProjection(source: string | ReviewMarkupDocument) {
  const final = projectPortableReviewSource(source, { view: 'final' })
  if (final.ok) return final
  return projectPortableReviewSource(source, { view: 'original' })
}

function declaredInputPaths(cell: ExecutableCell) {
  const declared = cell.attributes.inputs
  if (declared === undefined) return []
  if (typeof declared !== 'string') {
    throw new Error(`${cell.id} must declare inputs as a comma-separated path list.`)
  }
  return declared.split(',').map((path) => path.trim()).filter(Boolean)
}

async function executionRequestForCell(cell: ExecutableCell, root: string) {
  const paths = declaredInputPaths(cell)
  return {
    cellId: cell.id,
    language: cell.language,
    code: cell.source,
    workingDirectory: root,
    attributes: cell.attributes,
    inputs: paths.length ? await desktopHost.fingerprintExecutionInputs(root, paths) : [],
  }
}

function getInitialProjectMeta() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROJECT_META_KEY) ?? '{}')
    return {
      filename: typeof saved.filename === 'string' ? saved.filename : 'canopy-drought.qmd',
      projectName: typeof saved.projectName === 'string' ? saved.projectName : 'Canopy drought study',
      citationStyle: citationStyleOptions.some((option) => option.id === saved.citationStyle)
        ? saved.citationStyle as CitationStyleId
        : 'draftmatter-author-date' as CitationStyleId,
      citationLocale: citationLocaleOptions.some((option) => option.id === saved.citationLocale)
        ? saved.citationLocale as CitationLocale
        : 'en-US' as CitationLocale,
    }
  } catch {
    return {
      filename: 'canopy-drought.qmd',
      projectName: 'Canopy drought study',
      citationStyle: 'draftmatter-author-date' as CitationStyleId,
      citationLocale: 'en-US' as CitationLocale,
    }
  }
}

function getInitialCitations(): CitationRecord[] {
  const example = savedExampleId(localStorage.getItem(BUILT_IN_PROJECT_KEY))
  if (example) return builtInExamples[example].citations
  try {
    const raw = localStorage.getItem(CITATIONS_KEY) ?? '[]'
    const saved = JSON.parse(raw)
    // Older browser drafts kept CitationRecord objects instead of CSL data.
    if (Array.isArray(saved) && saved.length && saved.every(entry => entry?.id != null)) {
      return parseBibliographyFile(DEFAULT_ACQUISITION_BIBLIOGRAPHY, raw, 'project-file').records
    }
    return Array.isArray(saved) && saved.length ? mergeCitationRecords(sampleCitations, saved) : sampleCitations
  } catch {
    return sampleCitations
  }
}

function getInitialDraft(): DraftState {
  try {
    const saved = readLocalDraft(localStorage)
    if (!saved) return initialDraft
    const parsed = JSON.parse(saved)
    if (parsed.code === LEGACY_SAMPLE_CODE) parsed.code = initialDraft.code
    const merged = { ...initialDraft, ...parsed }
    return { ...merged, citationItems: normalizeCitationItems(parsed.citationItems, merged.citationKeys) }
  } catch {
    return initialDraft
  }
}

function getInitialDraftState(source: string | null): DraftState {
  const draft = getInitialDraft()
  const structuredMode = localStorage.getItem(STRUCTURED_MODE_KEY) === 'true'
  return structuredMode && source ? parsePortableDocument(source, draft).draft : seedSampleIntroduction(draft)
}

function getInitialZoteroVersion(): ZoteroVersionStamp {
  try {
    return JSON.parse(localStorage.getItem(ZOTERO_VERSION_KEY) ?? '{}')
  } catch {
    return {}
  }
}

function readableError(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null) {
    try {
      return JSON.stringify(error)
    } catch {
      return 'The formatter returned an unreadable error.'
    }
  }
  return String(error)
}

function Avatar({ initials, tone = 'sage', small = false, label }: { initials: string; tone?: 'sage' | 'blue' | 'clay'; small?: boolean; label?: string }) {
  return <span className={`avatar avatar-${tone} ${small ? 'avatar-small' : ''}`} role={label ? 'img' : undefined} aria-label={label} title={label}>{initials}</span>
}

function CitationLabel({ label }: { label: string }) {
  return <>{citationLabelRuns(label).map(({ tag: Tag, text }, index) => Tag ? <Tag key={index}>{text}</Tag> : text)}</>
}

function formatCitationInput(event: React.KeyboardEvent<HTMLInputElement>) {
  const input = event.currentTarget
  const key = event.key.toLowerCase()
  if (input.readOnly || !(event.metaKey || event.ctrlKey) || event.altKey || !['i', 'b'].includes(key)) return
  event.preventDefault()
  event.stopPropagation()
  const marker = key === 'i' ? '*' : '**'
  const start = input.selectionStart ?? 0
  const end = input.selectionEnd ?? start
  const unwrap = input.value.slice(0, start).endsWith(marker) && input.value.slice(end).startsWith(marker)
  const left = unwrap ? start - marker.length : start
  const right = unwrap ? end + marker.length : end
  const selected = input.value.slice(start, end)
  input.setRangeText(unwrap ? selected : marker + selected + marker, left, right, 'end')
  const caret = unwrap ? left : left + marker.length
  input.setSelectionRange(caret, caret + selected.length)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function CitationChip({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button className="citation-chip" onClick={onClick} aria-label="Open citation details">
      <CitationLabel label={label} />
    </button>
  )
}

function citationSourceLabel(record: CitationRecord) {
  if (record.source === 'zotero') return 'Zotero local library'
  if (record.source === 'crossref') return 'Crossref scholarly metadata'
  if (record.source === 'bibtex') return 'Project BibTeX'
  if (record.source === 'csl-json') return 'Project CSL JSON'
  if (record.source === 'ris') return 'Project RIS / RefMan'
  if (record.source === 'endnote') return 'Project EndNote'
  return 'DraftMatter sample record'
}

function CitationRecordInspector({
  record,
  citekey,
  attachments,
  attachmentState,
  onOpenLink,
}: {
  record?: CitationRecord
  citekey: string
  attachments: ZoteroAttachment[]
  attachmentState: 'idle' | 'loading' | 'available' | 'unavailable' | 'desktop-only'
  onOpenLink: (request: CitationLinkRequest) => void
}) {
  if (!record) return <div className="citation-record-missing" role="status">Metadata for @{citekey} is unavailable. The portable citekey remains unchanged.</div>
  return (
    <div className="citation-record-inspector" aria-label={`Citation metadata for ${record.title}`}>
      <dl>
        <div><dt>Authors</dt><dd>{record.authors.length ? record.authors.join(', ') : 'No creators recorded'}</dd></div>
        <div><dt>Published</dt><dd>{[record.year, record.container].filter(Boolean).join(' · ') || 'Publication details unavailable'}</dd></div>
        {record.doi && <div><dt>DOI</dt><dd><code>{record.doi}</code></dd></div>}
        <div><dt>Source</dt><dd>{citationSourceLabel(record)}{record.availability === 'cached' ? ' · cached for offline use' : ''}{record.provenance?.locator ? ` · ${record.provenance.locator}` : ''}</dd></div>
        {record.sourceIdentity?.provider === 'zotero' && <div><dt>Zotero</dt><dd>Item {record.sourceIdentity.itemKey} · version {record.sourceIdentity.itemVersion}</dd></div>}
      </dl>
      {(record.doi || record.url || record.sourceIdentity?.provider === 'zotero') && (
        <div className="citation-record-links">
          {record.doi && <button onClick={() => onOpenLink({ kind: 'doi', value: record.doi! })}><Icon name="link" size={13} /> Open DOI</button>}
          {record.url && <button onClick={() => onOpenLink({ kind: 'record-url', value: record.url! })}><Icon name="arrowRight" size={13} /> {record.type.startsWith('article') ? 'Read article online' : 'View online'}</button>}
          {record.sourceIdentity?.provider === 'zotero' && <button onClick={() => onOpenLink({ kind: 'zotero-item', value: record.sourceIdentity!.itemKey })}><Icon name="book" size={13} /> Show in Zotero</button>}
        </div>
      )}
      {record.sourceIdentity?.provider === 'zotero' && (
        <div className="citation-attachments" aria-label={`Attachments for ${record.title}`}>
          <span>Attachments</span>
          {attachmentState === 'loading' && <small>Checking the local Zotero item…</small>}
          {attachmentState === 'desktop-only' && <small>Open the Zotero item to inspect its local attachments.</small>}
          {attachmentState === 'unavailable' && <small>Zotero attachments are unavailable; the cached citation remains readable.</small>}
          {attachmentState === 'available' && attachments.length === 0 && <small>No child file attachments were found.</small>}
          {attachments.map((attachment) => (
            <button key={attachment.itemKey} onClick={() => onOpenLink({ kind: attachment.contentType === 'application/pdf' ? 'zotero-attachment' : 'zotero-item', value: attachment.itemKey })}>
              <Icon name={attachment.contentType === 'application/pdf' ? 'document' : 'link'} size={13} />
              <span><strong>{attachment.title}</strong><small>{attachment.filename ?? attachment.contentType ?? 'Zotero attachment'}</small></span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function citationSourceBadge(record?: CitationRecord) {
  if (!record) return { className: '', label: 'C' }
  if (record.source === 'zotero') return { className: 'zotero', label: 'Z' }
  if (record.source === 'crossref') return { className: 'crossref', label: 'X' }
  if (record.source === 'bibtex') return { className: 'bib', label: 'B' }
  if (record.source === 'ris') return { className: 'bib', label: 'R' }
  if (record.source === 'endnote') return { className: 'bib', label: 'E' }
  if (record.source === 'csl-json') return { className: '', label: 'C' }
  return { className: '', label: 'L' }
}

function StatusPill({ status }: { status: SuggestionStatus }) {
  const label = status === 'needs-rebase' ? 'Needs rebase' : status[0].toUpperCase() + status.slice(1)
  return <span className={`status-pill status-${status}`}>{label}</span>
}

function CitationFormSelect({ narrative, legacy, disabled, onChange }: {
  narrative: boolean
  legacy?: boolean
  disabled: boolean
  onChange: (narrative: boolean) => void
}) {
  return (
    <label className="citation-form-choice">Citation form{' '}
      <select value={legacy ? 'legacy' : narrative ? 'narrative' : 'parenthetical'} disabled={disabled}
        onChange={(event) => onChange(event.target.value === 'narrative')}>
        {legacy && <option value="legacy" disabled>Custom · author omitted</option>}
        <option value="parenthetical">Parenthetical · (Author, year)</option>
        <option value="narrative">Narrative · Author (year)</option>
      </select>
    </label>
  )
}

function CitationFormattingControls({
  style,
  locale,
  onStyleChange,
  onLocaleChange,
  compact = false,
  disabled = false,
}: {
  style: CitationStyleId
  locale: CitationLocale
  onStyleChange: (style: CitationStyleId) => void
  onLocaleChange: (locale: CitationLocale) => void
  compact?: boolean
  disabled?: boolean
}) {
  return (
    <div className={`citation-format-controls ${compact ? 'compact' : ''}`}>
      <label><span>Style</span><select aria-label="Citation style" value={style} onChange={(event) => onStyleChange(event.target.value as CitationStyleId)} disabled={disabled}>{citationStyleOptions.map((option) => <option value={option.id} key={option.id}>{option.label}</option>)}</select></label>
      <label><span>Locale</span><select aria-label="Citation locale" value={locale} onChange={(event) => onLocaleChange(event.target.value as CitationLocale)} disabled={disabled}>{citationLocaleOptions.map((option) => <option value={option.id} key={option.id}>{option.label}</option>)}</select></label>
    </div>
  )
}

function PublicationBylineView({ byline }: { byline: PublicationByline }) {
  if (!byline.authors.length) return null
  return (
    <div className="structured-publication-byline" aria-label="Publication authors and affiliations">
      <div className="structured-publication-author-list">
        {byline.authors.map((author, index) => (
          <span key={`${author.name}-${index}`}>
            <strong>{author.name}</strong>
            {author.affiliationNumbers.length > 0 && <sup aria-label={`Affiliation${author.affiliationNumbers.length === 1 ? '' : 's'} ${author.affiliationNumbers.join(', ')}`}>{author.affiliationNumbers.join(',')}</sup>}
            {author.orcid && <small className="structured-author-orcid" title={`ORCID ${author.orcid}`}>ORCID</small>}
          </span>
        ))}
      </div>
      {byline.affiliations.length > 0 && (
        <ol className="structured-publication-affiliations" aria-label="Author affiliations">
          {byline.affiliations.map((affiliation, index) => <li key={`${affiliation}-${index}`}><sup>{index + 1}</sup><span>{affiliation}</span></li>)}
        </ol>
      )}
    </div>
  )
}

export type EditorSaveGuard = RefObject<(() => Promise<boolean>) | null>
type HistoryVersion = RecoveryHistoryVersion & { archiveId?: string }
type LoadedHistoryVersion = RecoverySnapshot & { archiveId?: string }

export interface AppProps {
  demoMode?: boolean
  active?: boolean
  saveBeforeLeaveRef?: EditorSaveGuard
  collaborationLaunch?: CollaborationProjectLaunch
  desktopProjectLaunch?: ProjectSnapshot
  selectedManuscriptPath?: string
  onNavigateHome?: () => void
  initialExperience?: 'complete-example' | 'browser-new'
  startExampleTour?: boolean
  startCollaborationOnMount?: boolean
  browserDocumentLaunch?: { source: string; filename: string; projectName: string }
  onOpenLearn?: () => void
  onOpenAiLearn?: () => void
  onOpenLanguages?: () => void
  onOpenAccountSettings?: () => void
}

function emptyCollaborativeSource(name: string) {
  return `---\ntitle: "${name.replaceAll('"', '\\"')}"\n---\n\n`
}

const EMPTY_BROWSER_DRAFT_SOURCE = `---
title: "Untitled paper"
format:
  html:
    number-sections: true
---

# Untitled paper

Start writing here.
`

function App({ active = true, demoMode = false, saveBeforeLeaveRef, collaborationLaunch, desktopProjectLaunch, selectedManuscriptPath, onNavigateHome, initialExperience, startExampleTour = true, startCollaborationOnMount = false, browserDocumentLaunch, onOpenLearn, onOpenAiLearn, onOpenLanguages, onOpenAccountSettings }: AppProps = {}) {
  const collaborationSession = useOptionalCollaborationSession()
  const publicationProfile = usePublicationProfile()
  const publicationProfileRef = useRef(publicationProfile.profile)
  publicationProfileRef.current = publicationProfile.profile
  const initialBrowserAuthorApplied = useRef(false)
  const collaborativeProject = collaborationLaunch?.projects.find((project) => project.id === collaborationLaunch.projectId)
  const collaborativeInitialSource = collaborationLaunch
    ? collaborationLaunch.bootstrapSource ?? emptyCollaborativeSource(collaborativeProject?.name ?? 'Untitled draft')
    : null
  const browserInitialSource = useMemo(() => browserDocumentLaunch && workingReviewSource(browserDocumentLaunch.source), [browserDocumentLaunch])
  const routeInitialSource = collaborativeInitialSource
    ?? browserInitialSource
    ?? (initialExperience === 'browser-new' ? EMPTY_BROWSER_DRAFT_SOURCE : null)
  const initialProjectMeta = useMemo(() => collaborationLaunch ? {
    filename: `${collaborationLaunch.projectId}.qmd`,
    projectName: collaborativeProject?.name ?? collaborationLaunch.projectId,
    citationStyle: 'draftmatter-author-date' as CitationStyleId,
    citationLocale: 'en-US' as CitationLocale,
  } : browserDocumentLaunch ? {
    filename: browserDocumentLaunch.filename,
    projectName: browserDocumentLaunch.projectName,
    citationStyle: 'draftmatter-author-date' as CitationStyleId,
    citationLocale: 'en-US' as CitationLocale,
  } : initialExperience === 'browser-new' ? {
    filename: 'untitled-paper.qmd',
    projectName: 'Untitled paper',
    citationStyle: 'draftmatter-author-date' as CitationStyleId,
    citationLocale: 'en-US' as CitationLocale,
  } : getInitialProjectMeta(), [browserDocumentLaunch, collaborationLaunch, collaborativeProject?.name, initialExperience])
  const savedInitialSource = useMemo(() => {
    if (routeInitialSource !== null) return null
    const saved = localStorage.getItem(STRUCTURED_SOURCE_KEY)
    return saved && workingReviewSource(upgradeSampleIntroduction(saved))
  }, [routeInitialSource])
  const initialDraftState = useMemo(() => routeInitialSource
    ? parsePortableDocument(routeInitialSource, initialDraft).draft
    : getInitialDraftState(savedInitialSource), [routeInitialSource, savedInitialSource])
  const [userSettings, setUserSettings] = useState(() => readUserSettings(localStorage))
  const {
    draft,
    update: updateDraftHistory,
    commit: commitDraftHistory,
    reset: resetDraftHistory,
    undo: undoDraftHistory,
    redo: redoDraftHistory,
    canUndo,
    canRedo,
  } = useDraftHistory(initialDraftState)
  const [markupView, setMarkupView] = useState<MarkupView>('simple')
  const [suggestionMode, setSuggestionMode] = useState(false)
  const [selectedReviewAuthor, setSelectedReviewAuthor] = useState<{ id: string; name: string }>()
  const reviewAuthorFilter = selectedReviewAuthor?.id ?? 'all'
  const [focusedThreadId, setFocusedThreadId] = useState<string>()
  useEffect(() => {
    if (!focusedThreadId) return
    const clearOutsideThread = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('.dm-review-margin-marker')) return
      if (target.closest('[data-review-balloon]')?.getAttribute('data-review-balloon') !== focusedThreadId) {
        setFocusedThreadId(undefined)
      }
    }
    window.addEventListener('pointerdown', clearOutsideThread, true)
    return () => window.removeEventListener('pointerdown', clearOutsideThread, true)
  }, [focusedThreadId])
  const [railNavigation, setRailNavigation] = useState<{ id: string }>()
  const [activeReviewId, setActiveReviewId] = useState<string>()
  const [rightPanelOpen, setRightPanelOpen] = useState(() => !window.matchMedia?.('(max-width: 980px)').matches)
  useEffect(() => {
    const overlay = window.matchMedia?.('(max-width: 980px)')
    const updateLayout = (event: MediaQueryListEvent) => setRightPanelOpen(!event.matches)
    overlay?.addEventListener?.('change', updateLayout)
    return () => overlay?.removeEventListener?.('change', updateLayout)
  }, [])
  const [reviewOptionsOpen, setReviewOptionsOpen] = useState(false)
  const reviewOptionsId = useId()
  const reviewTrackingStatusId = useId()
  const reviewOptionsTriggerRef = useRef<HTMLButtonElement>(null)
  const reviewOptionsRef = useRef<HTMLDivElement>(null)
  const [commentComposerOpen, setCommentComposerOpen] = useState(false)
  const [composerAnchorTop, setComposerAnchorTop] = useState<number>()
  const [leftPanelOpen, setLeftPanelOpen] = useState(() => typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 1121px)').matches)
  const [focusMode, setFocusMode] = useState(false)
  const focusModeEntry = useRef<HTMLButtonElement>(null)
  const focusModeExit = useRef<HTMLButtonElement>(null)
  const wasInFocusMode = useRef(false)
  const [insertMenuOpen, setInsertMenuOpen] = useState(false)
  const [executionWorkspaceOpen, setExecutionWorkspaceOpen] = useState(false)
  const [valueSelection, setValueSelection] = useState<{ name: string; anchor: HTMLElement; cellId?: string }>()
  const [drawerSourceId, setDrawerSourceId] = useState<string>()
  const valuePanelRef = useRef<HTMLDivElement>(null)
  const [outlineOptionsOpen, setOutlineOptionsOpen] = useState(false)
  const [outlineQuery, setOutlineQuery] = useState('')
  const [outlineMaxDepth, setOutlineMaxDepth] = useState(6)
  const [citationOpen, setCitationOpen] = useState(false)
  const [citationSearchOpen, setCitationSearchOpen] = useState(false)
  const [citationPickerItems, setCitationPickerItems] = useState<CitationItem[]>([])
  const [narrativeCitation, setNarrativeCitation] = useState(false)
  const [citationPickerTarget, setCitationPickerTarget] = useState<'legacy-cluster' | 'structured-selection' | 'structured-citation'>('legacy-cluster')
  const [structuredCitationSelection, setStructuredCitationSelection] = useState<{ id: string; items: CitationItem[]; anchor: HTMLElement } | null>(null)
  const [citationActiveIndex, setCitationActiveIndex] = useState(0)
  const [citationEditKey, setCitationEditKey] = useState('')
  const [citationAttachments, setCitationAttachments] = useState<ZoteroAttachment[]>([])
  const [citationAttachmentState, setCitationAttachmentState] = useState<'idle' | 'loading' | 'available' | 'unavailable' | 'desktop-only'>('idle')
  const [citationIntakeText, setCitationIntakeText] = useState('')
  const [citationIntakePreview, setCitationIntakePreview] = useState<CitationIntakePreview | null>(null)
  const [citationIntakeSelected, setCitationIntakeSelected] = useState<string[]>([])
  const [citationDropActive, setCitationDropActive] = useState(false)
  const [sandboxPaper, setSandboxPaper] = useState<SandboxPaper>()
  const [exportOpen, setExportOpen] = useState(false)
  const [requireFreshPublication, setRequireFreshPublication] = useState(true)
  const [pendingFileExport, setPendingFileExport] = useState<GeneratedFileExport>()
  const [fileExportBusy, setFileExportBusy] = useState(false)
  const [fileExportProblem, setFileExportProblem] = useState('')
  const [sourceOpen, setSourceOpen] = useState(false)
  const [sourceTab, setSourceTab] = useState<'reviewed' | 'final' | 'original'>('reviewed')
  const [sourceEditing, setSourceEditing] = useState(false)
  const [sourceBuffer, setSourceBuffer] = useState('')
  const [commandOpen, setCommandOpen] = useState(false)
  const [commandQuery, setCommandQuery] = useState('')
  const [commandActiveIndex, setCommandActiveIndex] = useState(0)
  const [insertBlockKind, setInsertBlockKind] = useState<InsertBlockKind>()
  const [linkDialogOpen, setLinkDialogOpen] = useState(false)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'conflict' | 'error'>('saved')
  const [saveProblem, setSaveProblem] = useState('')
  const [toast, setToast] = useState('')
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const projectWindowDialog = useRef<HTMLDialogElement>(null)
  const [projectWindowError, setProjectWindowError] = useState('')
  const [projectFilesOpen, setProjectFilesOpen] = useState(false)
  const [gitPanelOpen, setGitPanelOpen] = useState(false)
  const [gitInitializationReview, setGitInitializationReview] = useState<{ root: string; manuscriptPath: string; plan: GitInitializationPlan; suggestedPaths: string[]; discoveryNotice?: string }>()
  const [gitInitializationRevision, setGitInitializationRevision] = useState(0)
  const [gitRepository, setGitRepository] = useState<{ root: string; status?: GitRepositoryStatus; problem?: string }>()
  const gitDetectionRequestRef = useRef(0)
  const gitOperationRunningRef = useRef(false)
  const fileWorkspaceRef = useRef<ProjectDocumentWorkspaceHandle>(null)
  const [manuscriptFileActive, setManuscriptFileActive] = useState(true)
  const [collaborationFileService, setCollaborationFileService] = useState<CollaborationFileService | null>(null)
  const [localSyncSource, setLocalSyncSource] = useState<string>()
  const [browserAssetScope, setBrowserAssetScope] = useState(() => initialExperience === 'browser-new' || browserDocumentLaunch
    ? crypto.randomUUID() : localStorage.getItem(BROWSER_ASSET_SCOPE_KEY) ?? crypto.randomUUID())
  const [browserProjectImages, setBrowserProjectImages] = useState<SharedProjectImage[]>([])
  const [browserAssetsLoading, setBrowserAssetsLoading] = useState(true)
  const [browserAssetsProblem, setBrowserAssetsProblem] = useState('')
  const figureImportQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  const manuscriptEditAllowedRef = useRef(false)
  const browserProjectImagesRef = useRef<SharedProjectImage[]>([])
  const browserAssetScopeRef = useRef(browserAssetScope)
  browserAssetScopeRef.current = browserAssetScope
  const tourFilePanel = useRef<{ open: boolean; files: boolean; git: boolean } | null>(null)
  const [exampleTourOpen, setExampleTourOpen] = useState(false)
  const [builtInProject, setBuiltInProject] = useState<BuiltInExampleId | null>(() =>
    initialExperience === 'browser-new' ? null : savedExampleId(localStorage.getItem(BUILT_IN_PROJECT_KEY))
  )
  const { files: completeExampleProjectFiles, urls: completeExampleAssetUrls, references: completeExampleReferences } =
    builtInExamples[builtInProject ?? 'inspectable-paper']
  const [projectChecksOpen, setProjectChecksOpen] = useState(false)
  const [agentIntegrationOpen, setAgentIntegrationOpen] = useState(false)
  const [agentIntegrationStatus, setAgentIntegrationStatus] = useState<AgentIntegrationStatus>()
  const [agentIntegrationTrust, setAgentIntegrationTrust] = useState<ExecutionTrustStatus>()
  const [agentIntegrationBusy, setAgentIntegrationBusy] = useState(false)
  const [agentIntegrationProblem, setAgentIntegrationProblem] = useState('')
  const [assistantConnectionsOpen, setAssistantConnectionsOpen] = useState(false)
  const [assistantConnectionsStatus, setAssistantConnectionsStatus] = useState<AssistantConnectionsStatus>()
  const [dismissedAiPromptRoot, setDismissedAiPromptRoot] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsName, setSettingsName] = useState(userSettings.author.name)
  const [settingsProblem, setSettingsProblem] = useState('')
  const [publicationAuthorsOpen, setPublicationAuthorsOpen] = useState(false)
  const [publicationAuthorNames, setPublicationAuthorNames] = useState<PublicationAuthorDraft[]>(() => [publicationAuthorDraft()])
  const [publicationAuthorsProblem, setPublicationAuthorsProblem] = useState('')
  const [tourHistory, setTourHistory] = useState<TourPanel>()
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [findFocusRequest, setFindFocusRequest] = useState(0)
  const [findQuery, setFindQuery] = useState('')
  const [findSettings, setFindSettings] = useState<ManuscriptSearchSettings>({ ...DEFAULT_MANUSCRIPT_SEARCH_SETTINGS })
  const [findReplacement, setFindReplacement] = useState('')
  const [findReplacementMessage, setFindReplacementMessage] = useState('')
  const [findResult, setFindResult] = useState<ManuscriptSearchState>({ query: '', total: 0, current: 0 })
  const [collaborationOpen, setCollaborationOpen] = useState(Boolean(collaborationLaunch))
  const [migratingLibrary, setMigratingLibrary] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [startCollaborationOpen, setStartCollaborationOpen] = useState(false)
  const [desktopProject, setDesktopProject] = useState<ProjectSnapshot | null>(null)
  const [dismissedInitialCollaboration, setDismissedInitialCollaboration] = useState(false)
  const [linkedCollaborationLaunch, setLinkedCollaborationLaunch] = useState<CollaborationProjectLaunch | null>(null)
  const initialExperienceOpenedRef = useRef(false)
  const desktopProjectOpenedRef = useRef('')
  const [collaborationStatus, setCollaborationStatus] = useState<CollaborationClientStatus>('disconnected')
  const [collaborationSessionActive, setCollaborationSessionActive] = useState(false)
  const [collaborationRole, setCollaborationRole] = useState<WorkspaceRole | null>(null)
  const [collaborativeEditorBinding, setCollaborativeEditorBinding] = useState<CollaborativeEditorBinding | null>(null)
  const figureCollaborationBindingRef = useRef(collaborativeEditorBinding)
  figureCollaborationBindingRef.current = collaborativeEditorBinding
  const [collaborationUncheckpointed, setCollaborationUncheckpointed] = useState(false)
  const activeCollaborationLaunch = linkedCollaborationLaunch ?? (!dismissedInitialCollaboration ? collaborationLaunch : undefined)
  const authorIdentity = activeCollaborationLaunch
    ? publicationProfileAccountKey(activeCollaborationLaunch.serviceUrl, activeCollaborationLaunch.profile.userId)
    : publicationProfile.identityKey
  const authorScope = demoMode || authorIdentity === 'waiting-for-account' || (collaborationSessionActive && authorIdentity === 'device')
    ? null : authorIdentity
  const [authorBankRevision, refreshAuthorBank] = useState(0)
  const authorBank = useMemo(() => readAuthorBank(localStorage, authorScope), [authorScope, authorBankRevision])
  const defaultPublicationName = () => authorScope === 'device' ? readLocalPublicationName(localStorage)
    : collaborationSession?.accountIdentity?.displayName ?? ''
  // The collaborative journal already provides durable, per-user recovery.
  // Editor snapshots must never populate the anonymous browser draft.
  const privateEditorStorage = useMemo(createMemoryStorage, [
    activeCollaborationLaunch?.profile.userId, activeCollaborationLaunch?.workspaceId,
    activeCollaborationLaunch?.projectId, activeCollaborationLaunch?.serviceUrl,
  ])
  const manuscriptStorage = activeCollaborationLaunch || collaborationSessionActive ? privateEditorStorage : localStorage
  const [filename, setFilename] = useState(initialProjectMeta.filename)
  const [projectName, setProjectName] = useState(initialProjectMeta.projectName)
  const [citationStyle, setCitationStyle] = useState<CitationStyleId>(initialProjectMeta.citationStyle)
  const [citationLocale, setCitationLocale] = useState<CitationLocale>(initialProjectMeta.citationLocale)
  const [citationPreferenceDiagnostics, setCitationPreferenceDiagnostics] = useState<DocumentDiagnostic[]>([])
  const [diagnostics, setDiagnostics] = useState<DocumentDiagnostic[]>([])
  const [bibliographyDiagnostics, setBibliographyDiagnostics] = useState<DocumentDiagnostic[]>([])
  const [citationLockDiagnostics, setCitationLockDiagnostics] = useState<DocumentDiagnostic[]>([])
  const [citationLockHostDiagnostics, setCitationLockHostDiagnostics] = useState<DocumentDiagnostic[]>([])
  const [citationCacheDiagnostics, setCitationCacheDiagnostics] = useState<DocumentDiagnostic[]>([])
  const [zoteroDiagnostics, setZoteroDiagnostics] = useState<DocumentDiagnostic[]>([])
  const [zoteroResultQuery, setZoteroResultQuery] = useState<string | null>(null)
  const [crossrefResultQuery, setCrossrefResultQuery] = useState<string | null>(null)
  const [zoteroState, setZoteroState] = useState<'idle' | 'searching' | 'available' | 'unavailable' | 'desktop-only'>('idle')
  const [zoteroRefreshRevision, setZoteroRefreshRevision] = useState(0)
  const [zoteroRecords, setZoteroRecords] = useState<CitationRecord[]>([])
  const [crossrefDiagnostics, setCrossrefDiagnostics] = useState<DocumentDiagnostic[]>([])
  const [crossrefState, setCrossrefState] = useState<'idle' | 'searching' | 'available' | 'unavailable' | 'desktop-only'>('idle')
  const [crossrefCandidates, setCrossrefCandidates] = useState<CrossrefCandidate[]>([])
  const [doiLookupState, setDoiLookupState] = useState<'idle' | 'resolving'>('idle')
  const [scholarHelpOpen, setScholarHelpOpen] = useState(false)
  const [recoverySnapshots, setRecoveries] = useState<RecoverySnapshot[]>([])
  const [diskRecoverySnapshots, setDiskRecoverySnapshots] = useState<RecoverySnapshot[]>([])
  const [archivedRecoveryVersions, setArchivedRecoveryVersions] = useState<HistoryVersion[]>([])
  const [diskRecoveryLoading, setDiskRecoveryLoading] = useState(false)
  const [diskRecoveryProblem, setDiskRecoveryProblem] = useState('')
  const [hasUnassignedRecoveryVersions, setHasUnassignedRecoveryVersions] = useState(false)
  const collaborationBaselineRef = useRef<Promise<{ root: string; assets: Record<string, string | null>; bibliographyHash: string | null }> | null>(null)
  const collaborationSaveGuardRef = useRef<(() => Promise<boolean>) | null>(null)
  const [sharedResources, setSharedResources] = useState<ProjectResources>({ images: [], citations: [] })
  useEffect(() => { setSharedResources({ images: [], citations: [] }) }, [collaborationLaunch?.serviceUrl, collaborationLaunch?.workspaceId, collaborationLaunch?.projectId])
  const [citations, setCitations] = useState<CitationRecord[]>(() => collaborationLaunch || browserDocumentLaunch || initialExperience === 'browser-new' ? [] : getInitialCitations())
  const [stagedCitationRecords, setStagedCitationRecords] = useState<CitationRecord[]>([])
  const [citationQuery, setCitationQuery] = useState('')
  const [citationAcquisitionState, setCitationAcquisitionState] = useState<'idle' | 'saving'>('idle')
  const [desktopSession, setDesktopSession] = useState<DesktopSession | null>(null)
  const currentGit = gitRepository?.root === desktopSession?.root ? gitRepository?.status : undefined
  useEffect(() => {
    let disposed = false
    setGitRepository(undefined)
    setGitPanelOpen(false)
    const root = desktopSession?.root
    if (!root || !desktopHost.available) return
    const detect = async () => {
      const id = ++gitDetectionRequestRef.current
      try {
        const status = await desktopHost.gitStatus(root)
        if (!disposed && gitDetectionRequestRef.current === id) setGitRepository({ root, status })
      } catch (error) {
        if (!disposed && gitDetectionRequestRef.current === id) setGitRepository({ root, problem: normaliseHostFailure(error).message })
      }
    }
    void detect()
    window.addEventListener('focus', detect)
    return () => { disposed = true; window.removeEventListener('focus', detect) }
  }, [desktopSession?.root])
  const [localImageRefreshRevision, setLocalImageRefreshRevision] = useState(0)
  useEffect(() => {
    let cancelled = false
    if (collaborationSessionActive && !activeCollaborationLaunch && !desktopSession) { setBrowserAssetsLoading(false); return }
    browserProjectImagesRef.current = []
    setBrowserProjectImages([])
    if (desktopSession || activeCollaborationLaunch) { setBrowserAssetsLoading(false); return }
    setBrowserAssetsLoading(true)
    setBrowserAssetsProblem('')
    void readBrowserProjectImages(browserAssetScope).then((images) => {
      if (cancelled) return
      browserProjectImagesRef.current = images
      setBrowserProjectImages(images)
    }).catch((error) => { if (!cancelled) { setBrowserAssetsProblem(readableError(error)); setToast(`Project figures could not be restored: ${readableError(error)}. Reload before adding figures.`) } })
      .finally(() => { if (!cancelled) setBrowserAssetsLoading(false) })
    return () => { cancelled = true }
  }, [browserAssetScope, desktopSession?.root, activeCollaborationLaunch, collaborationSessionActive])
  const [draftRevision, setDraftRevision] = useState(0)
  const [projectBusy, setProjectBusy] = useState(false)
  const [openProblem, setOpenProblem] = useState('')
  const [awaitingDesktopLaunch, setAwaitingDesktopLaunch] = useState(Boolean(desktopProjectLaunch))
  const [createProjectOpen, setCreateProjectOpen] = useState(false)
  const [newProjectParent, setNewProjectParent] = useState('')
  const [newProjectName, setNewProjectName] = useState('')
  const [newProjectAuthorSelection, setNewProjectAuthorSelection] = useState('new')
  const [newProjectAuthor, setNewProjectAuthor] = useState<PublicationAuthorDraft>(() => publicationAuthorDraft({ name: defaultPublicationName() }))
  const [newProjectAiEnabled, setNewProjectAiEnabled] = useState(false)
  const [newProjectProblem, setNewProjectProblem] = useState('')
  const [localExecutionCopyOpen, setLocalExecutionCopyOpen] = useState(false)
  const [localExecutionCopyName, setLocalExecutionCopyName] = useState('')
  const [localExecutionCopyProblem, setLocalExecutionCopyProblem] = useState('')
  const [pendingProject, setPendingProject] = useState<{ project: ProjectSnapshot; announce: boolean } | null>(null)
  const [runtimeInventory, setRuntimeInventory] = useState<RuntimeInventory>()
  const [checkedEnvironmentLanguages, setCheckedEnvironmentLanguages] = useState<ExecutionLanguage[]>([])
  const [checkingEnvironmentLanguage, setCheckingEnvironmentLanguage] = useState<ExecutionLanguage>()
  const [runtimeDiscoveryState, setRuntimeDiscoveryState] = useState<'idle' | 'discovering' | 'ready'>('idle')
  const [expandedEnvironmentLanguage, setExpandedEnvironmentLanguage] = useState<ExecutionLanguage>()
  const [projectExecutionTrust, setProjectExecutionTrust] = useState<ExecutionTrustStatus>()
  const [selectedEnvironmentLanguage, setSelectedEnvironmentLanguage] = useState<ExecutionLanguage>('python')
  const [selectedKernelNames, setSelectedKernelNames] = useState<Partial<Record<ExecutionLanguage, string>>>({})
  const [selectedEnvironmentPaths, setSelectedEnvironmentPaths] = useState<Partial<Record<ExecutionLanguage, string>>>({})
  const [manuscriptSource, setManuscriptSource] = useState(() => routeInitialSource ?? savedInitialSource ?? reviewedProjection(initialDraftState))
  const [structuredMode, setStructuredMode] = useState(true)
  const [structuredOutline, setStructuredOutline] = useState<StructuredOutlineItem[]>([])
  const [activeOutlineId, setActiveOutlineId] = useState<string>()
  const [structuredReviewSelection, setStructuredReviewSelection] = useState<StructuredReviewSelection | null>(null)
  const phoneLayout = usePhoneLayout()
  const isPhone = phoneLayout && structuredMode && !desktopSession && !isTauri() && !exampleTourOpen
  const [phoneEditing, setPhoneEditing] = useState(false)
  const [phoneCaretAnchor, setPhoneCaretAnchor] = useState<string>()
  const [phoneReviewId, setPhoneReviewId] = useState<string>()
  const phoneCommentTarget = useRef<StructuredReviewSelection | null>(null)
  const [reviewContextMenu, setReviewContextMenu] = useState<({ selection: StructuredReviewSelection | null; hasSelection: boolean; blockId?: string } | { citation: { id: string; item: CitationItem } }) & { x: number; y: number }>()
  const [openCommentRequest, setOpenCommentRequest] = useState(0)
  const [externalExportSource, setExternalExportSource] = useState<string>()
  const [submissionExportSource, setSubmissionExportSource] = useState<string>()
  const [submissionReferences, setSubmissionReferences] = useState<{ records: CitationRecord[]; citationLabels: Record<string, string>; bibliography: Array<{ id: string; value: string }>; assets: PublicationAsset[] }>()
  const [executionResult, setExecutionResult] = useState<NormalizedExecutionResult>()
  const [executionResults, setExecutionResults] = useState<Record<string, NormalizedExecutionResult>>({})
  const [executionCellStates, setExecutionCellStates] = useState<ExecutionCellFreshness[]>([])
  const [cleanRunCertification, setCleanRunCertification] = useState<CleanRunCertification>()
  const [lastRunAll, setLastRunAll] = useState<RunAllSummary>()
  const [verifiedRun, setVerifiedRun] = useState<{ source: string; id: string; problem?: string }>()
  const [executionPlanBusy, setExecutionPlanBusy] = useState(false)
  const [executionActiveCell, setExecutionActiveCell] = useState<string>()
  const [executionDiagnostics, setExecutionDiagnostics] = useState<DocumentDiagnostic[]>([])
  const [executionProblem, setExecutionProblem] = useState('')
  const [kernelConsoleOpen, setKernelConsoleOpen] = useState(false)
  const [kernelConsoleStatuses, setKernelConsoleStatuses] = useState<KernelConsoleStatuses>(initialKernelConsoleStatuses)
  const [kernelConsoleRestartEpochs, setKernelConsoleRestartEpochs] = useState<KernelConsoleRestartEpochs>(initialKernelConsoleRestartEpochs)
  const [kernelConsoleDirty, setKernelConsoleDirty] = useState(false)
  const [kernelCellFailure, setKernelCellFailure] = useState<KernelCellFailure>()
  const [kernelConsolePreferredLanguage, setKernelConsolePreferredLanguage] = useState<ExecutionLanguage>()
  const [kernelConsolePreferredLanguageEpoch, setKernelConsolePreferredLanguageEpoch] = useState(0)
  const [executionTrustOpen, setExecutionTrustOpen] = useState(false)
  const [executionTrustWarning, setExecutionTrustWarning] = useState('')
  const [executionTrustBusy, setExecutionTrustBusy] = useState(false)
  const [executionTrustPurpose, setExecutionTrustPurpose] = useState<'trust' | 'run' | 'packages' | 'format' | 'formatter-setup' | 'console' | 'kernel-setup' | 'project-setup'>('run')
  const [kernelSetupExecutable, setKernelSetupExecutable] = useState<string>()
  const [kernelSetupLanguage, setKernelSetupLanguage] = useState<ExecutionLanguage>()
  const [kernelSetupBusy, setKernelSetupBusy] = useState(false)
  const [formatterSetupLanguage, setFormatterSetupLanguage] = useState<Exclude<ExecutionLanguage, 'julia'>>()
  const [formatterSetupBusy, setFormatterSetupBusy] = useState(false)
  const [formatterStatuses, setFormatterStatuses] = useState<Partial<Record<Exclude<ExecutionLanguage, 'julia'>, CodeFormatterStatus>>>({})
  const [juliaPackagesOpen, setJuliaPackagesOpen] = useState(false)
  const [juliaEnvironment, setJuliaEnvironment] = useState<JuliaEnvironment>()
  const [juliaPackageName, setJuliaPackageName] = useState('')
  const [juliaPackageBusy, setJuliaPackageBusy] = useState(false)
  const [juliaPackageProblem, setJuliaPackageProblem] = useState('')
  const [setupActivity, setSetupActivity] = useState<SetupActivity>()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const bibliographyInputRef = useRef<HTMLInputElement>(null)
  const projectChecksTriggerRef = useRef<HTMLButtonElement>(null)
  const structuredEditorRef = useRef<StructuredManuscriptEditorHandle>(null)
  const structuredCitationDetailRef = useRef<HTMLDivElement>(null)
  const editorAreaRef = useRef<HTMLElement>(null)
  const commentRangeRef = useRef<Range | null>(null)
  const outlineTreeRef = useRef<HTMLDivElement>(null)
  const draftRef = useRef(draft)
  const tourVersion = useMemo(() => {
    if (!tourHistory) return undefined
    const source = manuscriptSource.replace('Reproducing a published result can be difficult, even for its own authors,', 'Reproducing a result can be difficult')
    return { id: 'guided-tour-example', source, draft, title: draft.title, filename, label: 'Example · earlier abstract',
      sourceHash: sourceHash(source), savedAt: '2026-12-01T10:00:00Z' }
  }, [tourHistory, manuscriptSource, draft, filename])
  const manuscriptSourceRef = useRef(manuscriptSource)
  const desktopSessionRef = useRef<DesktopSession | null>(null)
  const draftRevisionRef = useRef(0)
  const desktopSaveBlockedRef = useRef(false)
  const desktopSaveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const collaborationSessionActiveRef = useRef(false)
  const externalCheckRunningRef = useRef(false)
  const reopenAttemptedRef = useRef(false)
  const zoteroVersionRef = useRef<ZoteroVersionStamp>(getInitialZoteroVersion())
  const citationLockRef = useRef<CitationLock>(buildCitationLock([]))
  const citationLockHashRef = useRef<string | null>(null)
  const citationLockSavedContentRef = useRef<string | null>(null)
  const citationLockLoadDiagnosticsRef = useRef<DocumentDiagnostic[]>([])
  const citationLockSaveBlockedRef = useRef(false)
  const citationLockSaveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const citationCacheRef = useRef<CitationCache>({ schemaVersion: 1, records: [] })
  const bibliographyHashesRef = useRef(new Map<string, string | undefined>())
  const citationCacheHashRef = useRef<string | null>(null)
  const citationCacheSavedContentRef = useRef<string | null>(null)
  const citationCacheSaveBlockedRef = useRef(false)
  const citationBibliographyRef = useRef<{ path: string; hash: string | null }>({ path: DEFAULT_ACQUISITION_BIBLIOGRAPHY, hash: null })
  const citationAcquisitionRunningRef = useRef(false)
  const executionManifestHashRef = useRef(new Map<string, string | null>())
  const executionAbortRef = useRef<AbortController | null>(null)
  const executionTrackerRef = useRef<ExecutionFreshnessTracker | undefined>(undefined)
  const executionTrackerRootRef = useRef<string | undefined>(undefined)
  const executionSequenceRef = useRef(0)
  const kernelFreshRef = useRef<Record<ExecutionLanguage, boolean>>({ python: true, r: true, julia: true })
  const executionPlanBusyRef = useRef<symbol | undefined>(undefined)
  const pendingExecutionCommandRef = useRef<PendingExecution | undefined>(undefined)
  const pendingConsoleRef = useRef<{ language: ExecutionLanguage; code: string; resolve: (result: NormalizedExecutionResult) => void; reject: (error: Error) => void } | undefined>(undefined)
  const setupActivityIdRef = useRef<string | undefined>(undefined)
  const pendingSetupLanguagesRef = useRef<ExecutionLanguage[]>([])
  const projectSetupRunningRef = useRef(false)
  const manuscriptSelectionRunningRef = useRef(false)
  const recoveryActionRunningRef = useRef(false)
  const environmentCheckRequestRef = useRef(false)
  const executionActiveCellRef = useRef<string | undefined>(undefined)
  const executionActiveLanguageRef = useRef<ExecutionLanguage | undefined>(undefined)
  const kernelCellFailureSequenceRef = useRef(0)
  const crossrefSessionRef = useRef<CrossrefSearchSession | null>(null)

  const openExecutionEnvironment = (language = selectedEnvironmentLanguage) => {
    setSelectedEnvironmentLanguage(language)
    setExpandedEnvironmentLanguage(language)
    setExecutionWorkspaceOpen(true)
  }

  useEffect(() => {
    let cancelled = false
    setProjectExecutionTrust(undefined)
    if (executionWorkspaceOpen && desktopSession?.root) void executionTrust.executionTrustStatus(desktopSession.root).then((status) => {
      if (!cancelled) setProjectExecutionTrust(status)
    }).catch(() => { /* Keep language actions locked if trust cannot be verified. */ })
    return () => { cancelled = true }
  }, [desktopSession?.root, executionWorkspaceOpen])

  const startSetupActivity = (title: string, message: string, language?: ExecutionLanguage, origin: SetupOrigin = 'user') => {
    const id = globalThis.crypto?.randomUUID?.() ?? `setup-${Date.now()}-${Math.random().toString(16).slice(2)}`
    setupActivityIdRef.current = id
    const command = language === 'julia' ? '$ julia --project=.\n' : ''
    setSetupActivity({ id, title, status: 'running', output: `${command}${message.trim()}\n`, language })
    return id
  }

  const openKernelTerminal = (language?: ExecutionLanguage) => {
    if (language) {
      setKernelConsolePreferredLanguage(language)
      setKernelConsolePreferredLanguageEpoch((current) => current + 1)
    }
    setJuliaPackagesOpen(false)
    setExpandedEnvironmentLanguage(undefined)
    setKernelConsoleOpen(true)
  }

  const appendSetupActivity = (id: string, message: string) => {
    const cleaned = cleanTaskOutput(message)
    if (!cleaned) return
    setSetupActivity((current) => {
      if (!current || current.id !== id) return current
      const output = `${current.output}${cleaned}`
      return { ...current, output: output.slice(-80_000) }
    })
  }

  const finishSetupActivity = (id: string, status: Exclude<SetupActivityStatus, 'running'>, message: string) => {
    setSetupActivity((current) => {
      if (!current || current.id !== id) return current
      const output = `${current.output}${message.trim()}\n`
      return { ...current, status, output: output.slice(-80_000) }
    })
  }

  useEffect(() => {
    if (!isTauri()) return
    let unlisten: UnlistenFn | undefined
    void listen<TaskProgressEvent>('draftmatter-task-progress', (event) => {
      if (event.payload.taskId !== setupActivityIdRef.current) return
      appendSetupActivity(event.payload.taskId, event.payload.message)
    }).then((dispose) => { unlisten = dispose }).catch(() => undefined)
    return () => unlisten?.()
  }, [])

  const activeCollaborationCapabilities = collaborationRole ? workspaceRoleCapabilities(collaborationRole) : null
  const canEditManuscript = !collaborationSessionActive || Boolean(activeCollaborationCapabilities?.edit)
  manuscriptEditAllowedRef.current = canEditManuscript
  const canCommentReview = !collaborationSessionActive || Boolean(activeCollaborationCapabilities?.comment)
  const phoneReading = isPhone && (!phoneEditing || !canEditManuscript)
  const canSuggestReview = !collaborationSessionActive || Boolean(activeCollaborationCapabilities?.suggest)
  const canDecideReview = !collaborationSessionActive || Boolean(activeCollaborationCapabilities?.decide)
  const activeReviewAuthor = collaborativeEditorBinding?.user
    ? { id: collaborativeEditorBinding.user.id, name: collaborativeEditorBinding.user.name }
    : userSettings.author
  draftRef.current = draft
  if (!crossrefSessionRef.current) {
    crossrefSessionRef.current = new CrossrefSearchSession({
      search: (request, signal) => desktopHost.searchCrossref(request, signal),
    })
  }

  const recoveryDocumentIdentity = useMemo<RecoveryDocumentIdentity | undefined>(() => {
    if (desktopSession) return { kind: 'desktop', projectRoot: desktopSession.root, documentPath: desktopSession.path }
    if (awaitingDesktopLaunch) return undefined
    if (activeCollaborationLaunch) return {
      kind: 'collaboration', serviceUrl: activeCollaborationLaunch.serviceUrl,
      workspaceId: activeCollaborationLaunch.workspaceId, projectId: activeCollaborationLaunch.projectId, documentPath: filename,
    }
    return { kind: 'browser', browserAssetScope, documentPath: filename }
  }, [desktopSession?.root, desktopSession?.path, awaitingDesktopLaunch, activeCollaborationLaunch?.serviceUrl,
    activeCollaborationLaunch?.workspaceId, activeCollaborationLaunch?.projectId, browserAssetScope, filename])
  const activeRecoveryIdentityRef = useRef(recoveryDocumentIdentity)
  activeRecoveryIdentityRef.current = recoveryDocumentIdentity
  const recoveries = useMemo(() => {
    if (!recoveryDocumentIdentity) return []
    const versions = new Map<string, HistoryVersion>()
    for (const snapshot of [...recoverySnapshots, ...diskRecoverySnapshots, ...archivedRecoveryVersions]) {
      if (recoverySnapshotMatchesDocument(snapshot, recoveryDocumentIdentity)) versions.set(snapshot.id, snapshot)
    }
    const protectedIds = new Set(readRecoveryPinnedSnapshotIds(manuscriptStorage, recoveryDocumentIdentity))
    for (const version of versions.values()) {
      if (version.kind !== 'autosave' && version.restoredFromId) protectedIds.add(version.restoredFromId)
    }
    const retainedAutomatic = selectAutomaticRecoveryIds([...versions.values()].map((version) => ({
      id: version.id, kind: version.kind, savedAtMillis: Date.parse(version.savedAt),
    })), protectedIds)
    return [...versions.values()].sort((left, right) => Date.parse(right.savedAt) - Date.parse(left.savedAt))
      .filter((version) => version.kind !== 'autosave' || protectedIds.has(version.id) || retainedAutomatic.has(version.id))
  }, [recoverySnapshots, diskRecoverySnapshots, archivedRecoveryVersions, recoveryDocumentIdentity])

  const archivedHistoryVersion = (version: SavedDocumentVersionMetadata, identity: RecoveryDocumentIdentity): HistoryVersion => ({
    id: version.kind === 'origin' && version.restoredFromId ? version.restoredFromId : `saved:${version.id}`,
    archiveId: version.id, filename: version.documentPath.split('/').at(-1) ?? version.documentPath,
    title: version.title ?? version.documentPath.split('/').at(-1) ?? version.documentPath,
    savedAt: new Date(version.originalSavedAtMillis ?? version.savedAtMillis).toISOString(),
    sourceHash: version.sourceHash, kind: version.kind, label: version.label, restoredFromId: version.restoredFromId,
    documentIdentity: identity,
  })

  const loadHistorySnapshot = async (version: HistoryVersion): Promise<LoadedHistoryVersion> => {
    if (typeof version.source === 'string' && version.draft) return version as LoadedHistoryVersion
    const identity = activeRecoveryIdentityRef.current
    if (!identity || identity.kind !== 'desktop' || !version.archiveId || !recoverySnapshotMatchesDocument(version, identity)) throw new Error('This version belongs to another manuscript. The current paper is unchanged.')
    const copy = await desktopHost.readSavedDocumentVersion(identity.projectRoot, identity.documentPath, version.archiveId)
    if (copy.documentPath !== identity.documentPath || copy.id !== version.archiveId || copy.sourceHash !== version.sourceHash
      || !activeRecoveryIdentityRef.current || recoveryDocumentStorageKey(activeRecoveryIdentityRef.current) !== recoveryDocumentStorageKey(identity)) {
      throw new Error('This saved version changed or the manuscript was switched. Reopen history to inspect it safely.')
    }
    const parsed = parsePortableDocument(copy.source, { ...initialDraft, title: version.title })
    return { ...version, source: copy.source, draft: parsed.draft, title: parsed.draft.title } as LoadedHistoryVersion
  }

  useEffect(() => {
    setRecoveries(recoveryDocumentIdentity ? readRecoverySnapshots(manuscriptStorage, recoveryDocumentIdentity) : [])
    const basename = recoveryDocumentIdentity?.documentPath.split('/').at(-1)
    setHasUnassignedRecoveryVersions(Boolean(basename && readRecoverySnapshots(manuscriptStorage).some((snapshot) => snapshot.filename === basename)))
  }, [recoveryDocumentIdentity, recoveryOpen])

  useEffect(() => {
    let cancelled = false
    setDiskRecoverySnapshots([])
    setArchivedRecoveryVersions([])
    setDiskRecoveryProblem('')
    setDiskRecoveryLoading(false)
    if (!recoveryOpen || recoveryDocumentIdentity?.kind !== 'desktop') return
    const identity = recoveryDocumentIdentity
    setDiskRecoveryLoading(true)
    void Promise.allSettled([
      desktopHost.listDocumentRecoveries(identity.projectRoot, identity.documentPath),
      desktopHost.listSavedDocumentVersions(identity.projectRoot, identity.documentPath),
    ]).then(([recent, saved]) => {
      if (cancelled) return
      const versions = recent.status === 'fulfilled' ? recent.value : []
      const snapshots = versions.flatMap((version): RecoverySnapshot[] => {
        if (version.documentPath !== identity.documentPath || !Number.isFinite(version.savedAtMillis)
          || Math.abs(version.savedAtMillis) > 8_640_000_000_000_000) return []
        const filename = identity.documentPath.split('/').at(-1) ?? identity.documentPath
        const parsed = parsePortableDocument(version.source, { ...initialDraft, title: filename })
        return [{ id: `disk:${version.id}`, filename, title: parsed.draft.title,
          savedAt: new Date(version.savedAtMillis).toISOString(), sourceHash: sourceHash(version.source),
          source: version.source, draft: parsed.draft, documentIdentity: identity, kind: 'autosave' }]
      })
      setDiskRecoverySnapshots(snapshots)
      if (saved.status === 'fulfilled') setArchivedRecoveryVersions(saved.value
        .filter((version) => version.documentPath === identity.documentPath)
        .map((version) => archivedHistoryVersion(version, identity)))
      const problems = [recent, saved].flatMap((result) => result.status === 'rejected' ? [readableError(result.reason)] : [])
      if (problems.length) setDiskRecoveryProblem(`Some saved versions could not be read: ${problems.join(' · ')}`)
    }).catch((error) => {
      if (!cancelled) setDiskRecoveryProblem(`Saved-on-disk versions could not be read: ${readableError(error)}`)
    }).finally(() => { if (!cancelled) setDiskRecoveryLoading(false) })
    return () => { cancelled = true }
  }, [recoveryDocumentIdentity, recoveryOpen])

  const writeRecoverySnapshot = (nextDraft: DraftState, nextFilename: string, source: string, savedAt?: string, preserveSnapshotId?: string, documentIdentity = recoveryDocumentIdentity, options: RecoverySnapshotOptions = {}) => {
    if (!documentIdentity) return null
    try {
      const next = saveRecoverySnapshot(manuscriptStorage, nextDraft, nextFilename, source, savedAt, documentIdentity.kind === 'browser' ? documentIdentity.browserAssetScope : undefined, { ...options, preserveSnapshotId, documentIdentity })
      if (activeRecoveryIdentityRef.current && recoveryDocumentStorageKey(activeRecoveryIdentityRef.current) === recoveryDocumentStorageKey(documentIdentity)) setRecoveries(next)
      return next
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setSaveProblem(`Local recovery journal unavailable: ${message}`)
      if (!desktopSessionRef.current) setSaveState('error')
      return null
    }
  }

  const captureRecoverySnapshot = (source: string, capturedDocumentKey: string) => {
    const identity = activeRecoveryIdentityRef.current
    const session = desktopSessionRef.current
    if (recoveryOpen || !identity || capturedDocumentKey !== recoveryDocumentStorageKey(identity)
      || source !== manuscriptSourceRef.current
      || (session ? identity.kind !== 'desktop' || session.root !== identity.projectRoot || session.path !== identity.documentPath : identity.kind === 'desktop')) return false
    const journal = writeRecoverySnapshot(draftRef.current, filename, source, undefined, undefined, identity)
    // Continuous typing can postpone the ordinary file save. Its recovery
    // deadline must also keep the pending source on disk, beyond browser storage.
    if (session && session.savedRevision !== draftRevisionRef.current && !collaborationSessionActiveRef.current) {
      void desktopHost.createDocumentRecovery(session.root, session.path, source, undefined, { kind: 'autosave' })
        .then((copy) => {
          if (copy.documentPath !== session.path || copy.source !== source) throw new Error('The automatic recovery copy could not be verified.')
        }).catch((error) => {
          if (activeRecoveryIdentityRef.current && recoveryDocumentStorageKey(activeRecoveryIdentityRef.current) === recoveryDocumentStorageKey(identity)) {
            setSaveProblem(`Automatic recovery on disk unavailable: ${readableError(error)}`)
          }
        })
    }
    return journal !== null
  }

  const preserveDesktopConflict = (message: string) => {
    const session = desktopSessionRef.current
    const recoveryFilename = session?.path.split('/').at(-1) ?? filename
    const recovered = writeRecoverySnapshot(
      draftRef.current,
      recoveryFilename,
      manuscriptSourceRef.current,
      new Date().toISOString(),
    ) !== null
    desktopSaveBlockedRef.current = true
    setSaveProblem(`${message} ${recovered
      ? 'A recovery snapshot of your editor copy was saved before disk reload.'
      : 'Download your editor copy before reloading the disk version.'}`)
    setSaveState('conflict')
  }

  const reviewProposal = reviewAuthorFilter === 'dm-a01' || activeReviewId === 'dm-c01'
    ? 'alice'
    : reviewAuthorFilter === 'dm-a02' || activeReviewId === 'dm-c02'
      ? 'marcus'
      : draft.activeProposal
  const activeReplacement = reviewProposal === 'alice'
    ? 'reduced leaf area by 18%'
    : 'lowered leaf expansion during the treatment period'
  const collisionSafeZoteroRecords = useMemo(
    () => assignCollisionSafeCitekeys(zoteroResultQuery === citationQuery ? zoteroRecords : [], mergeCitationRecords(citations, stagedCitationRecords)).records,
    [citations, stagedCitationRecords, zoteroRecords, zoteroResultQuery, citationQuery],
  )
  const localPickerRecords = useMemo(
    () => mergeCitationRecords(citations, [...stagedCitationRecords, ...collisionSafeZoteroRecords]),
    [citations, stagedCitationRecords, collisionSafeZoteroRecords],
  )
  const projectKeys = useMemo(() => new Set(citations.map(record => record.citekey)), [citations])
  const localDois = useMemo(() => new Set([...citations, ...collisionSafeZoteroRecords].map(record => record.doi?.trim().toLowerCase()).filter(Boolean)), [citations, collisionSafeZoteroRecords])
  const citationResults = useMemo(() => {
    const matches = searchCitations(localPickerRecords, citationQuery)
    const project = matches.filter(record => projectKeys.has(record.citekey))
    const projectDois = new Set(project.map(record => record.doi?.trim().toLowerCase()).filter(Boolean))
    const other = matches.filter(record => !projectKeys.has(record.citekey) && !projectDois.has(record.doi?.trim().toLowerCase()))
    return [...project, ...other].slice(0, 8)
  }, [localPickerRecords, citationQuery, projectKeys])
  const rankedCrossrefRecords = useMemo(() => {
    if (crossrefResultQuery !== citationQuery || zoteroResultQuery !== citationQuery) return []
    const occupied = [...localPickerRecords]
    return crossrefCandidates.slice(0, 8).map((candidate) => {
      const staged = stagedCitationRecords.find(source => source.doi?.toLowerCase() === candidate.doi.toLowerCase())
      if (staged) return { candidate, record: staged }
      const generated = crossrefCandidateToCitationRecord(candidate, occupied)
      const record = assignCollisionSafeCitekeys([generated], occupied).records[0]
      occupied.push(record)
      return { candidate, record }
    })
  }, [localPickerRecords, stagedCitationRecords, crossrefCandidates, citationQuery, crossrefResultQuery, zoteroResultQuery])
  const crossrefPickerResults = useMemo(
    () => rankedCrossrefRecords.filter(({ record }) => !localDois.has(record.doi?.trim().toLowerCase()) && !citationResults.some((local) => local.citekey.toLowerCase() === record.citekey.toLowerCase())),
    [citationResults, rankedCrossrefRecords, localDois],
  )
  const crossrefRecords = useMemo(() => crossrefPickerResults.map(({ record }) => record), [crossrefPickerResults])
  const transientAcquisitionRecords = useMemo(
    () => mergeCitationRecords([], [...stagedCitationRecords, ...collisionSafeZoteroRecords, ...crossrefRecords]),
    [stagedCitationRecords, collisionSafeZoteroRecords, crossrefRecords],
  )
  const pickerResults = [...citationResults, ...crossrefRecords]
  const library = useMemo(() => desktopProject && desktopSession
    ? desktopBibliography(desktopProject, manuscriptSource, desktopSession.path)
    : { paths: [], legacy: [], error: '' }, [desktopProject, desktopSession?.path, manuscriptSource])
  const requiresMigration = Boolean(library.legacy.length || library.error)
  const convertBeforeSync = requiresMigration && startCollaborationOpen && !desktopProject?.config.collaboration
  const libraryRecords = useMemo(() => citations.filter(record => record.availability !== 'cached'), [citations])
  const draftCitationItems = citationItemsForDraft(draft)
  const reviewDocument = useMemo(() => parseReviewMarkup(manuscriptSource), [manuscriptSource])
  // Editing proposed wording changes the review records while the anchored body stays identical.
  const manuscriptBody = reviewDocument.sectionStart === undefined ? manuscriptSource
    : manuscriptSource.slice(0, reviewDocument.sectionStart) + manuscriptSource.slice(reviewDocument.sectionEnd ?? manuscriptSource.length)
  const workingDocument = useMemo(() => parseStructuredManuscript(manuscriptBody).document, [manuscriptBody])
  const manuscriptCitationClusters = useMemo(
    () => structuredMode ? structuredCitationClusters(workingDocument) : [],
    [workingDocument, structuredMode],
  )
  const { renderedCitations, renderedBibliography, cslState, cslDiagnostics } = useCslDocument({
    records: citations,
    clusters: structuredMode ? manuscriptCitationClusters : [
      { id: 'introduction', items: draftCitationItems },
      { id: 'results', items: [{ citekey: 'coutellier2022' }] },
    ],
    style: citationStyle,
    locale: citationLocale,
  })
  const bibliographyEntries = useMemo(() => (
    <div className="bibliography-entries">{renderedBibliography.map((entry) => <p key={entry.id} data-citekey={entry.id}>{entry.value}</p>)}</div>
  ), [renderedBibliography])
  const documentCitationKeys = useMemo(() => structuredMode
    ? [...new Set(manuscriptCitationClusters.flatMap((cluster) => cluster.items.map((item) => item.citekey)))]
    : draft.citationKeys, [structuredMode, manuscriptCitationClusters, draft.citationKeys])
  const yearSuffixes = useMemo(() => cslState !== 'ready' && citationStyle === 'draftmatter-author-date'
    ? fallbackYearSuffixes(citations, documentCitationKeys, citationLocale)
    : undefined, [cslState, citationStyle, citations, documentCitationKeys, citationLocale])
  const fallbackCitationLabel = (items: CitationItem[]) => items.every((item) => citations.some((record) => record.citekey === item.citekey))
    ? formatCitationCluster(citations, items, yearSuffixes)
    : `(${items.map((item) => item.citekey).join('; ')})`
  const structuredCitationLabels = useMemo(() => Object.fromEntries(manuscriptCitationClusters.map((cluster) => [
    cluster.signature,
    renderedCitations[cluster.id] || fallbackCitationLabel(cluster.items),
  ])), [citations, manuscriptCitationClusters, renderedCitations, yearSuffixes])
  useEffect(() => {
    if (findOpen) structuredEditorRef.current?.setSearch(findQuery, findSettings)
  }, [findOpen, findQuery, findSettings, manuscriptSource, renderedBibliography])
  useEffect(() => {
    if (!findOpen) structuredEditorRef.current?.setSearch('')
  }, [findOpen])

  const detailCitationItems = structuredMode && structuredCitationSelection ? structuredCitationSelection.items : draftCitationItems
  const citationLabel = renderedCitations.introduction ?? formatCitationCluster(citations, draftCitationItems, yearSuffixes)
  const detailCitationLabel = structuredMode && structuredCitationSelection
    ? structuredCitationLabels[serializeCitationCluster(detailCitationItems)] ?? fallbackCitationLabel(detailCitationItems)
    : citationLabel
  const resultsCitationLabel = renderedCitations.results ?? formatCitationCluster(citations, [{ citekey: 'coutellier2022' }], yearSuffixes)
  const publicationCitationLabels = structuredMode
    ? structuredCitationLabels
    : {
      [serializeCitationCluster(draftCitationItems)]: citationLabel,
      '[@coutellier2022]': resultsCitationLabel,
    }
  const activeCitationItem = detailCitationItems.find((item) => item.citekey === citationEditKey) ?? detailCitationItems[0]
  const activeCitationRecord = citations.find((record) => record.citekey === activeCitationItem?.citekey)
  const activeZoteroItemKey = activeCitationRecord?.sourceIdentity?.provider === 'zotero' ? activeCitationRecord.sourceIdentity.itemKey : undefined
  const activeCitationBadge = citationSourceBadge(activeCitationRecord)
  const currentAuthorInitials = authorInitials(activeReviewAuthor.name)
  const publicationMetadata = useMemo(() => parsePublicationMetadata(manuscriptBody), [manuscriptBody])
  const publicationAuthors = publicationMetadata.authors
  const publicationByline = useMemo(
    () => buildPublicationByline(publicationMetadata.authorDetails, publicationAuthors),
    [publicationAuthors, publicationMetadata.authorDetails],
  )
  const commandUsesMetaKey = useMemo(() => typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform), [])

  const openSettings = () => {
    setSettingsName(userSettings.author.name)
    setSettingsProblem('')
    setSettingsOpen(true)
  }

  const commitSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    try {
      const next = renameLocalAuthor(userSettings, settingsName)
      saveUserSettings(localStorage, next)
      setUserSettings(next)
      setSettingsOpen(false)
      setSettingsProblem('')
      setToast(next === userSettings ? 'Review identity unchanged' : 'Review identity updated · earlier attribution preserved')
    } catch (error) {
      setSettingsProblem(error instanceof Error ? error.message : String(error))
    }
  }

  const openPublicationAuthors = () => {
    if (!canEditManuscript) return
    refreshAuthorBank(value => value + 1)
    setPublicationAuthorNames(publicationMetadata.authorDetails.length
      ? publicationMetadata.authorDetails.map((author, sourceIndex) => publicationAuthorDraft(author, sourceIndex))
      : [publicationAuthorDraft()])
    setPublicationAuthorsProblem('')
    setPublicationAuthorsOpen(true)
  }

  const updatePublicationAuthorName = (index: number, name: string) => {
    setPublicationAuthorNames((current) => current.map((candidate, candidateIndex) => candidateIndex === index ? { ...candidate, name } : candidate))
  }

  const updatePublicationAuthorOrcid = (index: number, orcid: string) => {
    setPublicationAuthorNames((current) => current.map((candidate, candidateIndex) => candidateIndex === index ? { ...candidate, orcid } : candidate))
  }

  const updatePublicationAuthorAffiliations = (index: number, affiliations: string) => {
    setPublicationAuthorNames((current) => current.map((candidate, candidateIndex) => candidateIndex === index
      ? { ...candidate, affiliations: affiliations.split(/\r\n|\r|\n/).map((value) => value.trim()).filter(Boolean) }
      : candidate))
  }

  const removePublicationAuthor = (index: number) => {
    setPublicationAuthorNames((current) => current.length === 1 ? [publicationAuthorDraft()] : current.filter((_candidate, candidateIndex) => candidateIndex !== index))
  }

  const useMyPublicationProfile = () => {
    const profile = publicationProfile.profile
    if (!profile) return
    setPublicationAuthorNames(current => {
      const index = current.findIndex(author => (profile.orcid && author.orcid === profile.orcid)
        || author.name.trim().toLocaleLowerCase() === profile.name.toLocaleLowerCase())
      if (index >= 0) return current.map((author, position) => position === index
        ? { ...author, name: profile.name, orcid: profile.orcid ?? '', affiliations: profile.affiliations ?? [] } : author)
      const author = publicationAuthorDraft(profile)
      return current.length === 1 && !current[0].name.trim() ? [author] : [...current, author]
    })
  }

  const addRememberedAuthorToManuscript = (author: RememberedAuthor) => {
    setPublicationAuthorNames((current) => {
      const duplicate = current.some((candidate) => (
        candidate.id === author.id
        || (candidate.orcid && author.orcid && candidate.orcid.toUpperCase() === author.orcid.toUpperCase())
        || candidate.name.trim().toLocaleLowerCase() === author.name.toLocaleLowerCase()
      ))
      if (duplicate) return current
      const next = { ...publicationAuthorDraft(author), id: author.id }
      return current.length === 1 && !current[0].name.trim() ? [next] : [...current, next]
    })
  }

  const removeRememberedAuthor = (id: string) => {
    const next = forgetAuthor(readAuthorBank(localStorage, authorScope), id)
    saveAuthorBank(localStorage, next, authorScope)
    refreshAuthorBank(value => value + 1)
  }

  const commitPublicationAuthors = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canEditManuscript) return
    try {
      const populated = publicationAuthorNames.filter((author) => author.name.trim())
      const details = populated.map((author) => normalizeAuthorProfile({ name: author.name, orcid: author.orcid, affiliations: author.affiliations }))
      const nextSource = updatePublicationAuthorDetails(manuscriptSource, details, populated.map((author) => author.sourceIndex))
      const nextBank = rememberAuthors(readAuthorBank(localStorage, authorScope), populated.map((author, index) => ({ ...details[index], id: author.id })))
      saveAuthorBank(localStorage, nextBank, authorScope)
      refreshAuthorBank(value => value + 1)
      if (!structuredMode) setStructuredMode(true)
      updateStructuredManuscript(nextSource)
      setPublicationAuthorsOpen(false)
      setPublicationAuthorsProblem('')
      setToast(details.length
        ? `Manuscript authors updated · ${details.length} portable profile${details.length === 1 ? '' : 's'}`
        : 'Manuscript authors removed from publication metadata')
    } catch (error) {
      setPublicationAuthorsProblem(error instanceof Error ? error.message : String(error))
    }
  }

  const openDocumentFind = () => {
    structuredEditorRef.current?.captureTextSelection()
    fileWorkspaceRef.current?.showManuscript()
    setInsertMenuOpen(false)
    setReviewOptionsOpen(false)
    setLeftPanelOpen(true)
    setFindOpen(true)
    setFindFocusRequest((current) => current + 1)
  }

  const closeDocumentFind = () => {
    setFindOpen(false)
    if (isPhone) setLeftPanelOpen(false)
    structuredEditorRef.current?.setSearch('')
    structuredEditorRef.current?.focus()
  }

  const enterFocusMode = () => {
    fileWorkspaceRef.current?.showManuscript()
    setFocusMode(true)
  }

  const replaceDocumentMatch = (all = false) => {
    if (!canEditManuscript || !structuredMode || structuredReviewProjection || suggestionMode) return
    const editor = structuredEditorRef.current
    if (!editor) return
    editor.setSearch(findQuery, findSettings)
    const result = editor.replaceSearch(findReplacement, all)
    setFindReplacementMessage(result.error ?? `${result.replaced} replacement${result.replaced === 1 ? '' : 's'}${result.skipped ? ` · ${result.skipped} protected match${result.skipped === 1 ? '' : 'es'} unchanged` : ''}`)
  }

  const documentSearchRegions = useMemo(() => () => ({
    before: [...(editorAreaRef.current?.querySelectorAll<HTMLElement>('.paper-title') ?? [])],
    after: [...(editorAreaRef.current?.querySelectorAll<HTMLElement>('.bibliography-section .bibliography-entries') ?? [])],
  }), [])

  const replaceDesktopSession = (next: DesktopSession | null) => {
    if (desktopSessionRef.current?.root !== next?.root) {
      setJuliaEnvironment(undefined)
      setJuliaPackageProblem('')
      setFormatterStatuses({})
    }
    desktopSessionRef.current = next
    setDesktopSession(next)
  }

  const replaceBuiltInProject = (next: BuiltInExampleId | null) => {
    if (next) localStorage.setItem(BUILT_IN_PROJECT_KEY, next)
    else localStorage.removeItem(BUILT_IN_PROJECT_KEY)
    setBuiltInProject(next)
    if (!next) setExampleTourOpen(false)
  }

  const replaceManuscriptSource = (next: string) => {
    manuscriptSourceRef.current = next
    setManuscriptSource(next)
  }

  const setCurrentRevision = (revision: number) => {
    draftRevisionRef.current = revision
    setDraftRevision(revision)
  }

  const resetDraftRevision = () => setCurrentRevision(0)

  const markDraftChanged = () => {
    if (!desktopSaveBlockedRef.current && !collaborationSessionActiveRef.current) {
      setSaveState('saving')
      setSaveProblem('')
    }
    setCurrentRevision(draftRevisionRef.current + 1)
  }

  const updateDraft = (patch: Partial<DraftState>) => {
    markDraftChanged()
    updateDraftHistory(patch)
  }

  const updateManuscriptText = (field: ManuscriptTextField, value: string) => {
    if (!canEditManuscript) return
    updateDraft(applyDraftTextTransaction(draft, field, value))
  }

  const undoDraft = () => {
    if (!canEditManuscript || !canUndo) return
    markDraftChanged()
    undoDraftHistory()
  }

  const redoDraft = () => {
    if (!canEditManuscript || !canRedo) return
    markDraftChanged()
    redoDraftHistory()
  }

  const updateStructuredManuscript = (next: string) => {
    if (!canEditManuscript || next === manuscriptSourceRef.current) return
    replaceManuscriptSource(next)
    const parsed = parsePortableDocument(next, draft)
    markDraftChanged()
    commitDraftHistory({ ...parsed.draft, cellStatus: draft.cellStatus })
    setDiagnostics(parsed.diagnostics)
  }

  useEffect(() => {
    const next = reviewedProjection(draft)
    if (next !== manuscriptSourceRef.current) replaceManuscriptSource(next)
  }, [draft])

  useEffect(() => {
    if (initialExperience !== 'browser-new' || initialBrowserAuthorApplied.current || !publicationProfile.profile) return
    initialBrowserAuthorApplied.current = true
    const source = manuscriptSourceRef.current
    const metadata = parsePublicationMetadata(source)
    if (!metadata.authors.length && !metadata.authorDetails.length) {
      updateStructuredManuscript(updatePublicationAuthorDetails(source, [publicationProfile.profile]))
    }
  }, [initialExperience, publicationProfile.profile])

  useEffect(() => {
    let disposed = false
    setCitationAttachments([])
    if (!citationOpen || !activeZoteroItemKey) {
      setCitationAttachmentState('idle')
      return
    }
    if (!desktopHost.available) {
      setCitationAttachmentState('desktop-only')
      return
    }
    setCitationAttachmentState('loading')
    void desktopHost.zoteroItemAttachments(activeZoteroItemKey).then((attachments) => {
      if (disposed) return
      setCitationAttachments(attachments)
      setCitationAttachmentState('available')
    }).catch(() => {
      if (disposed) return
      setCitationAttachmentState('unavailable')
    })
    return () => { disposed = true }
  }, [activeZoteroItemKey, citationOpen])

  useLayoutEffect(() => {
    const panel = valueSelection ? valuePanelRef.current : structuredCitationDetailRef.current
    const anchor = valueSelection?.anchor ?? structuredCitationSelection?.anchor
    const boundary = editorAreaRef.current
    const manuscript = anchor?.closest<HTMLElement>('.manuscript')
    if ((!valueSelection && !citationOpen) || !panel || !anchor || !boundary || !manuscript) return

    let frame: number | undefined
    const place = () => {
      if (!anchor.isConnected) { if (valueSelection) setValueSelection(undefined); return }
      const anchorRect = anchor.getBoundingClientRect()
      const boundaryRect = boundary.getBoundingClientRect()
      const manuscriptRect = manuscript.getBoundingClientRect()
      const viewportWidth = globalThis.innerWidth || boundaryRect.right
      const viewportHeight = globalThis.innerHeight || boundaryRect.bottom
      const margin = 12
      const gap = 8
      const boundaryHasSize = boundaryRect.width > 0 && boundaryRect.height > 0
      const visibleLeft = (boundaryHasSize ? Math.max(0, boundaryRect.left) : 0) + margin
      const visibleRight = (boundaryHasSize ? Math.min(viewportWidth, boundaryRect.right) : viewportWidth) - margin
      const visibleTop = (boundaryHasSize ? Math.max(0, boundaryRect.top) : 0) + margin
      const visibleBottom = (boundaryHasSize ? Math.min(viewportHeight, boundaryRect.bottom) : viewportHeight) - margin
      if (valueSelection && anchorRect.height && (anchorRect.bottom < visibleTop || anchorRect.top > visibleBottom)) {
        delete panel.dataset.positioned
        return
      }
      const maxWidth = Math.max(0, visibleRight - visibleLeft)
      const maxHeight = Math.max(0, visibleBottom - visibleTop)

      panel.style.maxWidth = `${Math.round(maxWidth)}px`
      panel.style.maxHeight = `${Math.round(maxHeight)}px`
      const panelRect = panel.getBoundingClientRect()
      const panelWidth = panelRect.width || panel.offsetWidth || 395
      const panelHeight = Math.min(panelRect.height || panel.offsetHeight, maxHeight)
      const maxLeft = Math.max(visibleLeft, visibleRight - panelWidth)
      const viewportLeft = Math.min(Math.max(anchorRect.left, visibleLeft), maxLeft)
      const spaceBelow = visibleBottom - anchorRect.bottom - gap
      const spaceAbove = anchorRect.top - visibleTop - gap
      const viewportTop = spaceBelow >= panelHeight || spaceBelow >= spaceAbove
        ? Math.max(visibleTop, Math.min(anchorRect.bottom + gap, visibleBottom - panelHeight))
        : Math.max(visibleTop, anchorRect.top - gap - panelHeight)

      panel.style.left = `${Math.round(viewportLeft - manuscriptRect.left)}px`
      panel.style.top = `${Math.round(viewportTop - manuscriptRect.top)}px`
      panel.dataset.positioned = 'true'
    }
    const schedule = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        frame = undefined
        place()
      })
    }

    place()
    const ResizeObserverConstructor = globalThis.ResizeObserver
    const resizeObserver = ResizeObserverConstructor ? new ResizeObserverConstructor(schedule) : undefined
    resizeObserver?.observe(panel)
    resizeObserver?.observe(boundary)
    globalThis.addEventListener('resize', schedule)
    boundary.addEventListener('scroll', schedule, { passive: true })
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      resizeObserver?.disconnect()
      globalThis.removeEventListener('resize', schedule)
      boundary.removeEventListener('scroll', schedule)
    }
  }, [citationOpen, structuredCitationSelection?.id, structuredCitationSelection?.anchor, valueSelection])

  useEffect(() => {
    if (!valueSelection) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !valuePanelRef.current?.contains(event.target) && !valueSelection.anchor.contains(event.target)) setValueSelection(undefined)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[aria-labelledby="execution-trust-title"]')) return
      event.preventDefault()
      event.stopPropagation()
      setValueSelection(undefined)
      valueSelection.anchor.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [valueSelection])

  useEffect(() => { setValueSelection(undefined); setDrawerSourceId(undefined) }, [filename, desktopSession?.root, activeCollaborationLaunch, manuscriptFileActive])

  const outlineVisible = leftPanelOpen && !findOpen && !projectFilesOpen && !(gitPanelOpen && desktopSession)
  useEffect(() => {
    const boundary = editorAreaRef.current
    const outline = structuredMode ? structuredOutline : legacyOutlineItems
    if (!boundary || !outline.length || !outlineVisible) {
      setActiveOutlineId(undefined)
      return
    }

    let frame: number | undefined
    const updateActiveOutline = () => {
      frame = undefined
      const boundaryRect = boundary.getBoundingClientRect()
      const structuredHeadings = new Map(
        [...boundary.querySelectorAll<HTMLElement>('.structured-manuscript-editor .structured-heading-card[data-dm-id]')]
          .map((element) => [element.dataset.dmId, element] as const),
      )
      const positions = outline.flatMap((item) => {
        const element = structuredMode
          ? structuredHeadings.get(item.id)
          : item.id === 'title'
            ? boundary.querySelector<HTMLElement>('.manuscript:not(.structured-manuscript) .paper-title')
            : boundary.querySelector<HTMLElement>(`#${item.id}`)
        return element ? [{ id: item.id, top: element.getBoundingClientRect().top }] : []
      })
      setActiveOutlineId(activeOutlineIdAtViewport(positions, {
        top: boundaryRect.top,
        height: boundaryRect.height,
      }) ?? outline[0].id)
    }
    const scheduleUpdate = () => {
      if (frame !== undefined) return
      frame = window.requestAnimationFrame(updateActiveOutline)
    }

    updateActiveOutline()
    boundary.addEventListener('scroll', scheduleUpdate, { passive: true })
    window.addEventListener('resize', scheduleUpdate)
    const manuscript = boundary.querySelector<HTMLElement>('.manuscript')
    const resizeObserver = typeof ResizeObserver === 'undefined' || !manuscript
      ? undefined
      : new ResizeObserver(scheduleUpdate)
    if (resizeObserver && manuscript) resizeObserver.observe(manuscript)

    return () => {
      boundary.removeEventListener('scroll', scheduleUpdate)
      window.removeEventListener('resize', scheduleUpdate)
      resizeObserver?.disconnect()
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
  }, [structuredMode, structuredOutline, outlineVisible])

  useEffect(() => {
    keepActiveOutlineItemVisible(outlineTreeRef.current)
  }, [activeOutlineId, leftPanelOpen, outlineMaxDepth, outlineQuery])

  const saveBrowserCopy = () => {
    try {
      manuscriptStorage.setItem(LOCAL_DRAFT_KEY, JSON.stringify({ ...draftRef.current, lastSavedAt: new Date().toISOString() }))
      manuscriptStorage.setItem(STRUCTURED_SOURCE_KEY, manuscriptSourceRef.current)
      manuscriptStorage.setItem(STRUCTURED_MODE_KEY, String(structuredMode))
      if (!desktopSessionRef.current && !collaborationSessionActiveRef.current) localStorage.setItem(BROWSER_ASSET_SCOPE_KEY, browserAssetScopeRef.current)
      if (!desktopSessionRef.current) setSaveState('saved')
      return true
    } catch (error) {
      const message = `Local autosave unavailable: ${readableError(error)}`
      setSaveProblem(message)
      if (!desktopSessionRef.current) {
        setSaveState('error')
        setToast(message)
      }
      return false
    }
  }

  const saveDesktopRevision = () => {
    const session = desktopSessionRef.current
    const operation = desktopSaveQueueRef.current.then(async () => {
      const current = desktopSessionRef.current
      if (!current || current.root !== session?.root || current.path !== session.path
        || desktopSaveBlockedRef.current || citationAcquisitionRunningRef.current || collaborationSessionActiveRef.current) return false
      const revision = draftRevisionRef.current
      if (current.savedRevision === revision) return true
      setSaveState('saving')
      try {
        const result = await desktopHost.saveDocument({ root: current.root, path: current.path, content: manuscriptSourceRef.current, expectedHash: current.hash })
        replaceDesktopSession({ ...current, hash: result.hash, savedRevision: revision })
        if (draftRevisionRef.current === revision) setSaveState('saved')
        return true
      } catch (error) {
        const failure = normaliseHostFailure(error)
        if (failure.kind === 'conflict') preserveDesktopConflict(failure.message)
        else {
          writeRecoverySnapshot(draftRef.current, filename, manuscriptSourceRef.current)
          setSaveProblem(failure.message)
          setSaveState('error')
        }
        return false
      }
    })
    desktopSaveQueueRef.current = operation.then(() => undefined)
    return operation
  }

  const flushDraftBeforeLeave = async () => {
    if (fileWorkspaceRef.current && !fileWorkspaceRef.current.canLeave(true)) return false
    if (sourceEditing && sourceBuffer !== manuscriptSourceRef.current) {
      setToast('Apply or cancel your source edits before leaving the manuscript.')
      return false
    }
    if (citationAcquisitionRunningRef.current) {
      setToast('Wait for the citation to finish saving before leaving the manuscript.')
      return false
    }
    if (collaborationSessionActiveRef.current && collaborationSaveGuardRef.current && !await collaborationSaveGuardRef.current()) {
      setCollaborationOpen(true)
      setToast('Offline recovery could not be saved. Keep this manuscript open until it is safe to leave.')
      return false
    }
    const session = desktopSessionRef.current
    if (!session || collaborationSessionActiveRef.current) {
      const saved = saveBrowserCopy()
      if (draftRevisionRef.current !== 0) writeRecoverySnapshot(draftRef.current, filename, manuscriptSourceRef.current)
      return saved
    }
    while (desktopSessionRef.current?.savedRevision !== draftRevisionRef.current) {
      if (!await saveDesktopRevision()) return false
    }
    return true
  }

  useImperativeHandle(saveBeforeLeaveRef, () => flushDraftBeforeLeave)

  useImperativeHandle(collaborationSession?.captureOnLockRef, () => () => {
    const project = activeCollaborationLaunch
    if (!project || desktopSessionRef.current || project.profile.userId !== collaborationSession?.profile?.userId
      || project.serviceUrl !== collaborationSession.serviceUrl) return
    const files = fileWorkspaceRef.current?.unsavedOnlineFiles(project.serviceUrl, project.workspaceId, project.projectId, project.profile.userId) ?? []
    // Connected editors already journal their updates under this identity.
    // A disconnected draft or unapplied source buffer has no such journal.
    if (sourceEditing && sourceBuffer !== manuscriptSourceRef.current) files.push({ path: filename, content: sourceBuffer })
    else if (!collaborativeEditorBinding && draftRevisionRef.current > 0) files.push({ path: filename, content: manuscriptSourceRef.current })
    keepInterruptedEdits(project, files)
  })

  const leaveEditor = async (navigate?: () => void) => {
    if (navigate && await flushDraftBeforeLeave()) navigate()
  }

  useEffect(() => {
    const timeout = window.setTimeout(saveBrowserCopy, 380)
    return () => window.clearTimeout(timeout)
  }, [draft, desktopSession, structuredMode, manuscriptStorage])

  useEffect(() => {
    if (!desktopSession || draftRevision === 0 || desktopSaveBlockedRef.current || citationAcquisitionRunningRef.current
      || collaborationSessionActiveRef.current) return
    const timeout = window.setTimeout(() => void saveDesktopRevision(), 900)
    return () => window.clearTimeout(timeout)
  }, [draftRevision, desktopSession?.path, desktopSession?.root, manuscriptSource])

  useEffect(() => {
    // Browsers cannot await the desktop host or delay a reload to finish a pending timer.
    const beforeUnload = (event: BeforeUnloadEvent) => {
      const session = desktopSessionRef.current
      let mustStay = sourceEditing && sourceBuffer !== manuscriptSourceRef.current
      if (!session || draftRevisionRef.current !== 0) {
        const saved = saveBrowserCopy()
        if (session && !collaborationSessionActiveRef.current && session.savedRevision !== draftRevisionRef.current) {
          writeRecoverySnapshot(draftRef.current, filename, manuscriptSourceRef.current)
          mustStay = true
        } else if (!session && !saved) mustStay = true
      }
      if (mustStay) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [filename, sourceEditing, sourceBuffer, structuredMode, manuscriptStorage])

  useEffect(() => {
    if (!desktopSession) return
    let disposed = false

    const checkExternalStatus = async () => {
      if (disposed || gitOperationRunningRef.current || collaborationSessionActiveRef.current || externalCheckRunningRef.current || desktopSaveBlockedRef.current || citationAcquisitionRunningRef.current) return
      externalCheckRunningRef.current = true
      try {
        const expected = desktopSessionRef.current
        if (!expected) return
        const status = await desktopHost.documentStatus(expected.root, expected.path, expected.hash)
        if (disposed || gitOperationRunningRef.current) return
        const current = desktopSessionRef.current
        if (!current || current.root !== expected.root || current.path !== expected.path || current.hash !== expected.hash) return

        const bibliographyOnly = status.kind === 'current'
        if (bibliographyOnly) {
          const known = bibliographyHashesRef.current
          const paths = [...known.keys()]
          let changed = false
          for (let index = 0; index < paths.length && !changed; index += 32) {
            const files = await desktopHost.inspectExecutionArtifacts(current.root, paths.slice(index, index + 32))
            changed = files.some(file => (file.hash ?? undefined) !== known.get(file.path))
          }
          if (!changed || disposed || citationAcquisitionRunningRef.current) return
        }
        if (status.kind === 'renamed') {
          const next = { ...current, path: status.path, hash: status.hash }
          replaceDesktopSession(next)
          setFilename(status.path.split('/').at(-1) ?? status.path)
          setToast(`Manuscript moved in the project · ${status.path}`)
          void desktopHost.setMainDocument(current.root, status.path, current.path).then((project) => {
            if (desktopSessionRef.current?.root === current.root && desktopSessionRef.current.path === status.path) {
              setDesktopProject(project)
              rememberLocalProject(localStorage, project)
            }
          }).catch((error) => {
            setToast(normaliseHostFailure(error).message)
          })
          return
        }
        if (status.kind === 'deleted') {
          preserveDesktopConflict(`${current.path} was deleted outside DraftMatter. Your editor copy has not been overwritten.`)
          return
        }

        const dirty = draftRevisionRef.current !== current.savedRevision
        if (!bibliographyOnly && (dirty || sourceEditing)) {
          preserveDesktopConflict(`${current.path} changed outside DraftMatter while you had unsaved edits.`)
          return
        }

        const document = bibliographyOnly
          ? { content: manuscriptSourceRef.current, hash: current.hash }
          : await desktopHost.readDocument(current.root, current.path)
        const paths = desktopProject ? desktopBibliography(desktopProject, document.content, current.path).paths : []
        const hashes = new Map<string, string | undefined>(paths.map(path => [path, undefined]))
        const bibliography = await loadProjectBibliographies(paths, async path => {
          const file = await desktopHost.readBibliography(current.root, path)
          hashes.set(path, file.hash)
          return file.content
        })
        if (disposed || gitOperationRunningRef.current) return
        const activeSession = desktopSessionRef.current
        if (!activeSession || activeSession.root !== current.root || activeSession.path !== current.path || activeSession.hash !== current.hash) return
        if (citationAcquisitionRunningRef.current || collaborationSessionActiveRef.current) return
        if (bibliographyOnly && document.content !== manuscriptSourceRef.current) return
        if (!bibliographyOnly && draftRevisionRef.current !== current.savedRevision) {
          preserveDesktopConflict(`${current.path} changed outside DraftMatter while you were editing.`)
          return
        }
        const openedSource = workingReviewSource(document.content)
        const parsed = parsePortableDocument(openedSource, initialDraft)
        const path = DEFAULT_ACQUISITION_BIBLIOGRAPHY
        bibliographyHashesRef.current = hashes
        citationBibliographyRef.current = { path, hash: hashes.get(path) ?? null }
        setCitations(hydrateCitationsFromCache(bibliography.records, citationCacheRef.current))
        setBibliographyDiagnostics(bibliography.diagnostics)
        if (bibliographyOnly) return
        replaceManuscriptSource(openedSource)
        resetDraftHistory(parsed.draft)
        resetDraftRevision()
        replaceDesktopSession({ ...current, hash: document.hash, savedRevision: 0 })
        setDiagnostics(parsed.diagnostics)
        setSaveProblem('')
        setSaveState('saved')
        setToast(`Reloaded external changes · ${current.path}`)
      } catch (error) {
        if (!disposed) setToast(normaliseHostFailure(error).message)
      } finally {
        externalCheckRunningRef.current = false
      }
    }

    const firstCheck = window.setTimeout(() => void checkExternalStatus(), 1200)
    const interval = window.setInterval(() => void checkExternalStatus(), 2200)
    return () => {
      disposed = true
      window.clearTimeout(firstCheck)
      window.clearInterval(interval)
    }
  }, [desktopSession?.hash, desktopSession?.path, desktopSession?.root, sourceEditing, desktopProject])

  useEffect(() => {
    if (!desktopSession || !desktopHost.available) {
      setAssistantConnectionsStatus(undefined)
      return
    }
    let active = true
    void Promise.all([
      desktopHost.assistantConnectionsStatus(),
      desktopHost.agentIntegrationStatus(desktopSession.root),
    ]).then(([connections, projectStatus]) => {
      if (!active) return
      setAssistantConnectionsStatus(connections)
      setAgentIntegrationStatus(projectStatus)
    }).catch(() => {
      // The project remains usable when assistant discovery is unavailable.
    })
    return () => { active = false }
  }, [desktopSession?.root])

  useRecoveryAutosave({
    documentKey: recoveryDocumentIdentity ? recoveryDocumentStorageKey(recoveryDocumentIdentity) : undefined,
    source: manuscriptSource,
    paused: recoveryOpen,
    onSnapshot: captureRecoverySnapshot,
  })

  useEffect(() => {
    if (initialExperience === 'browser-new') localStorage.removeItem(BUILT_IN_PROJECT_KEY)
  }, [initialExperience])

  useEffect(() => {
    manuscriptStorage.setItem(PROJECT_META_KEY, JSON.stringify({ filename, projectName, citationStyle, citationLocale }))
  }, [filename, projectName, citationStyle, citationLocale, manuscriptStorage])

  useEffect(() => {
    if (desktopSession?.root) return
    try {
      manuscriptStorage.setItem(CITATIONS_KEY, referenceJson(libraryRecords))
    } catch { /* Optional browser snapshot. Citation diagnostics report actual missing records. */ }
  }, [libraryRecords, desktopSession?.root, manuscriptStorage])

  useEffect(() => {
    const root = desktopSession?.root
    const previous = citationCacheRef.current
    const result = createCitationCache(citations, documentCitationKeys, previous)
    if (root) {
      // A project can contain several manuscripts. Preserve records cached for
      // the other manuscripts while refreshing records from the current one.
      result.cache.records = [...new Map([...previous.records, ...result.cache.records]
        .map((record) => [record.citekey.toLowerCase(), record] as const)).values()]
    }
    citationCacheRef.current = result.cache
    setCitationCacheDiagnostics(result.diagnostics)
    if (!root) {
      try {
        writeCitationCache(manuscriptStorage, `browser:${filename}`, result.cache)
      } catch { /* The bibliography remains authoritative. */ }
      return
    }
    if (citationCacheSaveBlockedRef.current) return
    if (citationAcquisitionRunningRef.current || (!result.cache.records.length && citationCacheHashRef.current === null)) return
    const content = serializeCitationCache(result.cache)
    if (content === citationCacheSavedContentRef.current) return
    const timeout = window.setTimeout(() => {
      // Acquisition writes the cache and lock together. Use the same queue so
      // its expected hashes include any earlier autosave.
      citationLockSaveQueueRef.current = citationLockSaveQueueRef.current.then(async () => {
        if (desktopSessionRef.current?.root !== root || citationCacheSaveBlockedRef.current
          || citationAcquisitionRunningRef.current || content === citationCacheSavedContentRef.current) return
        try {
          const saved = await desktopHost.saveCitationCache({ root, content, expectedHash: citationCacheHashRef.current })
          if (desktopSessionRef.current?.root !== root) return
          citationCacheHashRef.current = saved.hash
          citationCacheSavedContentRef.current = content
        } catch (error) {
          if (desktopSessionRef.current?.root !== root) return
          const failure = normaliseHostFailure(error)
          if (failure.kind === 'conflict') citationCacheSaveBlockedRef.current = true
        }
      })
    }, 700)
    return () => window.clearTimeout(timeout)
  }, [citations, desktopSession?.root, documentCitationKeys.join('\u0000'), filename, manuscriptStorage])

  useEffect(() => {
    const lock = buildCitationLock(citations.filter((record) => record.source !== 'sample'), citationLockRef.current)
    const content = serializeCitationLock(lock)
    citationLockRef.current = lock
    setCitationLockDiagnostics([
      ...citationLockLoadDiagnosticsRef.current,
      ...diagnoseCitationLock(citations, documentCitationKeys, lock),
    ])

    const root = desktopSession?.root
    if (!root || citationLockSaveBlockedRef.current || citationAcquisitionRunningRef.current || content === citationLockSavedContentRef.current) return
    const timeout = window.setTimeout(() => {
      citationLockSaveQueueRef.current = citationLockSaveQueueRef.current.then(async () => {
        if (desktopSessionRef.current?.root !== root || citationLockSaveBlockedRef.current || citationAcquisitionRunningRef.current) return
        try {
          const saved = await desktopHost.saveCitationLock({
            root,
            content,
            expectedHash: citationLockHashRef.current,
          })
          if (desktopSessionRef.current?.root !== root) return
          citationLockHashRef.current = saved.hash
          citationLockSavedContentRef.current = content
          setCitationLockHostDiagnostics([])
        } catch (error) {
          if (desktopSessionRef.current?.root !== root) return
          const failure = normaliseHostFailure(error)
          if (failure.kind === 'conflict') citationLockSaveBlockedRef.current = true
          setCitationLockHostDiagnostics([{
            code: 'citation-lock-save',
            level: 'error',
            message: `${failure.message} Citation edits remain in the manuscript and local recovery journal.`,
          }])
        }
      })
    }, 700)
    return () => window.clearTimeout(timeout)
  }, [citations, desktopSession?.root, documentCitationKeys.join('\u0000')])

  useEffect(() => {
    if (!citationSearchOpen) {
      setZoteroRecords([])
      return
    }
    if (!desktopHost.available) {
      setZoteroRecords([])
      setZoteroState('desktop-only')
      return
    }

    let disposed = false
    const timeout = window.setTimeout(async () => {
      setZoteroState('searching')
      const result = await queryZoteroLibrary({
        status: () => desktopHost.zoteroStatus(),
        search: (query, limit) => desktopHost.searchZotero(query, limit),
      }, citationQuery, zoteroVersionRef.current)
      if (disposed) return

      setZoteroResultQuery(citationQuery)
      setZoteroState(result.available ? 'available' : 'unavailable')
      setZoteroDiagnostics(result.diagnostics)
      if (!result.available) {
        setZoteroRecords([])
        return
      }

      setZoteroRecords(result.records)
      zoteroVersionRef.current = result.version
      try {
        localStorage.setItem(ZOTERO_VERSION_KEY, JSON.stringify(result.version))
      } catch { /* Optional version hint for the next search. */ }

    }, 280)

    return () => {
      disposed = true
      window.clearTimeout(timeout)
    }
  }, [citationQuery, citationSearchOpen, zoteroRefreshRevision])

  const citationWasOpen = useRef(false)
  useEffect(() => {
    const session = crossrefSessionRef.current!
    setCrossrefResultQuery(null)
    setCrossrefCandidates([])
    setCrossrefState(desktopHost.available ? 'idle' : 'desktop-only')
    setCrossrefDiagnostics([])
    if (!citationSearchOpen) {
      setZoteroResultQuery(null)
      setStagedCitationRecords([])
      if (active && citationWasOpen.current) structuredEditorRef.current?.focus()
    }
    citationWasOpen.current = citationSearchOpen
    return () => session.cancel()
  }, [active, citationQuery, citationSearchOpen])

  const searchCrossref = async () => {
    if (!desktopHost.available || citationQuery.trim().length < 2 || crossrefState === 'searching') return
    setCrossrefState('searching')
    const result = await crossrefSessionRef.current!.search(citationQuery)
    if (result.stale) return
    setCrossrefResultQuery(citationQuery)
    setCrossrefCandidates(result.candidates)
    setCrossrefDiagnostics(result.diagnostics)
    setCrossrefState(result.diagnostics.some((diagnostic) => diagnostic.code !== 'crossref-empty') ? 'unavailable' : 'available')
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!active) return
      if (citationSearchOpen) {
        if (event.key === 'Escape' && !event.isComposing && !citationAcquisitionRunningRef.current) {
          event.preventDefault()
          setCitationSearchOpen(false)
        }
        return
      }
      if (recoveryOpen) {
        if (event.key === 'Escape') setRecoveryOpen(false)
        return
      }
      if (projectBusy || (awaitingDesktopLaunch && !pendingProject)) return
      if (pendingProject) {
        if (event.key === 'Escape') closeManuscriptPicker()
        return
      }
      const target = event.target instanceof HTMLElement ? event.target : null
      const nativeTextField = target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')
      const modifier = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (manuscriptFileActive && modifier && !event.altKey && !nativeTextField && !event.defaultPrevented && (key === 'z' || key === 'y')) {
        const redo = key === 'y' || event.shiftKey
        event.preventDefault()
        if (structuredMode) {
          const editor = structuredEditorRef.current
          if (redo) editor?.redo()
          else editor?.undo()
        } else {
          if (redo) redoDraft()
          else undoDraft()
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault()
        setCommandOpen((open) => !open)
      }
      if (modifier && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        openDocumentFind()
      }
      if (modifier && event.shiftKey && event.key.toLowerCase() === 'c') {
        event.preventDefault()
        setCommandOpen(false)
        openCitationPicker()
      }
      if (event.key === 'Escape') {
        if (findOpen) closeDocumentFind()
        setInsertMenuOpen(false)
        setRecoveryOpen(false)
        setCommandOpen(false)
        setCitationOpen(false)
        setCitationSearchOpen(false)
        setExportOpen(false)
        setProjectMenuOpen(false)
        setCreateProjectOpen(false)
        setLocalExecutionCopyOpen(false)
        setExpandedEnvironmentLanguage(undefined)
        setLinkDialogOpen(false)
        if (!juliaPackageBusy) setJuliaPackagesOpen(false)
        setOutlineOptionsOpen(false)
        setPublicationAuthorsOpen(false)
        if (!executionTrustBusy) setExecutionTrustOpen(false)
        setSourceOpen(false)
        setSourceEditing(false)
        setExecutionWorkspaceOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, canRedo, canUndo, draft, executionTrustBusy, juliaPackageBusy, pendingProject, projectBusy, awaitingDesktopLaunch, structuredMode, structuredCitationSelection, findOpen, manuscriptFileActive, recoveryOpen, citationSearchOpen])

  useEffect(() => {
    if (!commandOpen) return
    setCommandQuery('')
    setCommandActiveIndex(0)
  }, [commandOpen])


  useLayoutEffect(() => {
    if (focusMode) {
      focusModeExit.current?.focus({ preventScroll: true })
    } else if (wasInFocusMode.current && document.activeElement === document.body) {
      focusModeEntry.current?.focus({ preventScroll: true })
    }
    wasInFocusMode.current = focusMode
  }, [focusMode])

  useEffect(() => {
    if (!focusMode || !active || recoveryOpen) return
    const exitFocus = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (event.key !== 'Escape' || event.isComposing || target?.closest('[role="dialog"], [role="menu"], input, select, textarea')
        || commandOpen || findOpen || insertMenuOpen || citationOpen || citationSearchOpen || linkDialogOpen) return
      event.preventDefault()
      setFocusMode(false)
    }
    globalThis.addEventListener('keydown', exitFocus, true)
    return () => globalThis.removeEventListener('keydown', exitFocus, true)
  }, [focusMode, active, recoveryOpen, commandOpen, findOpen, insertMenuOpen, citationOpen, citationSearchOpen, linkDialogOpen])

  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(''), 2600)
    return () => window.clearTimeout(timeout)
  }, [toast])

  const manuscriptMetrics = useMemo(() => measurePortableManuscript(manuscriptBody, workingDocument), [manuscriptBody, workingDocument])
  const words = manuscriptMetrics.words

  const cleanSourceResult = sourceTab === 'reviewed' ? null : projectCurrentManuscriptSource(manuscriptSource, draft, structuredMode, sourceTab)
  const sourceDiagnostics = cleanSourceResult && !cleanSourceResult.ok ? cleanSourceResult.diagnostics : []
  const sourceBlocked = sourceDiagnostics.length > 0
  const source = sourceTab === 'reviewed'
    ? manuscriptSource
    : cleanSourceResult?.ok
      ? cleanSourceResult.source
      : `Final projection unavailable.\n\n${sourceDiagnostics.map((diagnostic) => `- ${diagnostic.message}`).join('\n')}`
  const displayedSource = sourceEditing ? sourceBuffer : source
  const executionProjection = useMemo(() => cleanExecutionProjection(reviewDocument), [reviewDocument])
  const executionSource = executionProjection.ok ? executionProjection.source : manuscriptSource
  // Keep the chosen reviewer available after their last suggestion is resolved.
  const reviewAuthorOptions = selectedReviewAuthor && !reviewDocument.authors.some((author) => author.id === selectedReviewAuthor.id)
    ? [...reviewDocument.authors, selectedReviewAuthor]
    : reviewDocument.authors
  const allReviewQueue = useMemo(() => buildReviewQueue(reviewDocument), [reviewDocument])
  const reviewQueue = useMemo(() => reviewAuthorFilter === 'all'
    ? allReviewQueue
    : allReviewQueue.filter((item) => item.authorId === reviewAuthorFilter), [allReviewQueue, reviewAuthorFilter])
  const hasReviewChanges = reviewQueue.some((item) => item.kind === 'change' || item.kind === 'unplaced-change')
  const pendingReviewChanges = useMemo(() => reviewQueue.filter(isPendingReviewChange), [reviewQueue])
  const [decisionTargetId, setDecisionTargetId] = useState<string>()
  const decisionTarget = pendingReviewChanges.find(item => item.id === decisionTargetId)


  const activeReviewAnchorId = allReviewQueue.find((item) => item.id === activeReviewId)?.anchorId
    ?? reviewDocument.changes.find((change) => change.id === activeReviewId)?.anchorId
    ?? reviewDocument.threads.find((thread) => thread.id === activeReviewId)?.anchorId
  const structuredReviewProjection = useMemo(() => {
    if (!structuredMode || (markupView !== 'original' && markupView !== 'final')) return null
    return projectPortableReviewSource(reviewDocument, { view: markupView })
  }, [reviewDocument, markupView, structuredMode])
  const structuredEditorSource = structuredReviewProjection?.ok ? structuredReviewProjection.source : manuscriptSource
  const structuredDocument = useMemo(() => structuredEditorSource === manuscriptSource
    ? workingDocument
    : parseStructuredManuscript(structuredEditorSource).document, [structuredEditorSource, manuscriptSource, workingDocument])
  const semanticObjects = useMemo(() => semanticManuscriptObjects(structuredDocument), [structuredDocument])
  const semanticReferenceDiagnostics = useMemo(() => referenceIntegrityDiagnostics(structuredDocument), [structuredDocument])
  const demoAliceChange = reviewDocument.changes.find((change) => change.id === 'dm-c01')
  const demoMarcusChange = reviewDocument.changes.find((change) => change.id === 'dm-c02')
  const demoCommentThread = reviewDocument.threads.find((thread) => thread.id === 'dm-comment-01')
  const demoReviewAvailable = !collaborationSessionActive && Boolean(demoAliceChange && demoMarcusChange && demoCommentThread)
  const reviewProposalStatus = reviewProposal === 'alice' ? draft.aliceStatus : draft.marcusStatus
  const executableCellParse = useMemo(() => extractExecutableCells(executionSource), [executionSource])
  const executableCells = executableCellParse.cells
  const sharedManuscript = Boolean(activeCollaborationLaunch || collaborationSessionActive)
  const executionBoundaryKind = desktopSession
    ? 'desktop'
    : builtInProject
      ? 'template'
      : sharedManuscript
        ? desktopHost.available ? 'shared-desktop' : 'shared-browser'
        : 'portable-browser'
  const openInDesktopHref = executionBoundaryKind === 'shared-browser'
    ? desktopLaunchUrl(new URL(window.location.pathname, window.location.origin).href)
    : null
  const demoInitialSource = useMemo(() => demoMode ? workingReviewSource(inspectableExample.source) : '', [demoMode])
  const demoEdited = demoMode && builtInProject === 'inspectable-paper' && manuscriptSource !== demoInitialSource
  const resultDesktopHref = !desktopHost.available && builtInProject ? exampleDesktopUrl : openInDesktopHref
  const setupCells = executableCells.filter(isSetupCell)
  const setupCell = setupCells[0]
  const panelManagedCells = executableCells.filter(isPanelManagedCell).sort((left, right) => (
    Number(right.role === 'setup') - Number(left.role === 'setup')
  ))
  const manuscriptCodeCells = executableCells.filter((cell) => !isPanelManagedCell(cell))
  const primaryCell = executableCells.find((cell) => cell.id === PRIMARY_EXECUTION_CELL) ?? executableCells[0]
  const retainedOutputParse = useMemo(() => parseRetainedOutputs(executionSource), [executionSource])
  const retainedOutputs = retainedOutputParse.outputs
  const projectPdfs = useMemo(() => {
    const files = new Map<string, SharedProjectImage>()
    for (const image of [...browserProjectImages, ...sharedResources.images]) {
      if (image.mimeType === 'application/pdf') files.set(image.path, image)
    }
    return files.size ? files : undefined
  }, [browserProjectImages, sharedResources.images])
  const localFigurePaths = useMemo(() => {
    const paths = new Set<string>()
    structuredDocument.descendants((node) => {
      if (node.type.name === 'image' && typeof node.attrs.src === 'string') paths.add(node.attrs.src)
    })
    for (const output of retainedOutputs) for (const path of output.artifactPaths) paths.add(path)
    return [...paths].filter((path) => projectFigureType(path) === 'application/pdf'
      || (!sharedResources.images.some((image) => image.path === path)
      && !browserProjectImages.some((image) => image.path === path)))
  }, [structuredDocument, retainedOutputs, sharedResources.images, browserProjectImages])
  const localImageRevision = useMemo(() => ({ executionResults, localImageRefreshRevision }), [executionResults, localImageRefreshRevision])
  const localFigureImages = useProjectImageUrls(desktopSession?.root, localFigurePaths, localImageRevision, projectPdfs)
  const assetResolutionRevision = useMemo(() => ({ browserProjectImages, sharedImages: sharedResources.images, localImages: localFigureImages.urls, builtInProject }), [browserProjectImages, sharedResources.images, localFigureImages.urls, builtInProject])
  const retainedPublishedValueParse = useMemo(() => parseRetainedPublishedValues(manuscriptBody), [manuscriptBody])
  const retainedPublishedValues = useMemo(() => Object.values(retainedPublishedValueParse.values), [retainedPublishedValueParse])
  const cellStatuses = useMemo(() => {
    const statuses: Record<string, ExecutionCellFreshness['status']> = Object.fromEntries(executionCellStates.map((state) => [state.cellId, state.status]))
    const cells = new Map(executableCells.map((cell) => [cell.id, cell]))
    for (const { provenance } of retainedPublishedValues) {
      const { cellId, language, codeHash, runHash } = provenance
      if (Object.hasOwn(statuses, cellId) && !['current', 'never-run'].includes(statuses[cellId])) continue
      const cell = cells.get(cellId)
      statuses[cellId] = cell?.language === language && executionTrackerRef.current?.matchesRetainedResult(cell, codeHash, runHash) ? 'current' : 'stale'
    }
    return statuses
  }, [executionCellStates, executableCells, retainedPublishedValues])
  const inspectedValue = valueSelection && computedValueSource(valueSelection.name, executableCellParse, retainedPublishedValueParse, valueSelection.cellId)
  const inspectedCell = inspectedValue?.cell
  const inspectedCount = valueSelection ? structuredEditorRef.current?.countComputedValueOccurrences(valueSelection.name) ?? 0 : 0
  const canEditCellSource = canEditManuscript && !structuredReviewProjection && (
    Boolean(desktopSession) || (executionBoundaryKind !== 'template' && collaborationSessionActive && Boolean(collaborativeEditorBinding) && Boolean(activeCollaborationCapabilities?.edit))
  )
  const allDiagnostics = [...diagnostics, ...semanticReferenceDiagnostics, ...bibliographyDiagnostics, ...citationLockDiagnostics, ...citationLockHostDiagnostics, ...citationCacheDiagnostics, ...zoteroDiagnostics, ...crossrefDiagnostics, ...cslDiagnostics, ...citationPreferenceDiagnostics, ...executionDiagnostics, ...retainedOutputParse.diagnostics, ...retainedPublishedValueParse.diagnostics]
  const prioritizedDiagnostics = prioritizeProjectDiagnostics(allDiagnostics)
  const selectedKernelForLanguage = (language: ExecutionLanguage, inventory = runtimeInventory) => {
    const healthy = inventory ? healthyKernelsFor(inventory, language) : []
    const selectedName = selectedKernelNames[language]
    return selectedName ? healthy.find((kernel) => kernel.name === selectedName) : healthy[0]
  }
  const executionEnvironmentAvailable = (cell: ExecutableCell, inventory = runtimeInventory) => {
    if (!inventory) return false
    return Boolean(selectedKernelForLanguage(cell.language, inventory))
  }
  const codeCellRunAboveEnabled = Object.fromEntries(executableCells.flatMap((cell, index) => (
    index === 0
      ? []
      : [[cell.id, !executionPlanBusy]]
  )))
  const executionViews = buildExecutionAvailability({
    cells: executableCells,
    states: executionCellStates,
    inventory: runtimeInventory,
    retainedOutputs,
    cachedResultCells: new Set(Object.keys(executionResults)),
  })
  const executionView = primaryCell ? executionViews.find((view) => view.cellId === primaryCell.id) : undefined
  const executionSummaryStatus = executionActiveCell ? 'running' : executionView?.freshness ?? 'never-run'
  const selectedEnvironmentKernel = selectedKernelForLanguage(selectedEnvironmentLanguage)
  const selectedEnvironmentRuntime = runtimeInventory?.executables[selectedEnvironmentLanguage]
  const selectedEnvironmentSetupExecutable = runtimeExecutableForKernelSetup(
    selectedEnvironmentKernel,
    selectedEnvironmentPaths[selectedEnvironmentLanguage],
    selectedEnvironmentRuntime,
  )
  const terminalLauncherLanguage = kernelCellFailure?.language ?? primaryCell?.language ?? selectedEnvironmentLanguage
  const terminalKernelStatus = kernelConsoleStatuses[terminalLauncherLanguage]
  const terminalLauncherStatus = setupActivity?.status === 'running'
    ? 'running'
    : terminalKernelStatus === 'failed' || terminalKernelStatus === 'interrupted'
      ? terminalKernelStatus
      : setupActivity?.status ?? terminalKernelStatus
  const terminalLauncherStatusLabel = terminalLauncherStatus === 'running'
    ? 'Working…'
    : terminalLauncherStatus === 'succeeded'
      ? 'Ready'
      : terminalLauncherStatus === 'failed'
        ? 'Needs attention'
        : kernelConsoleStatusLabel(terminalLauncherStatus)
  const updateKernelConsoleStatus = (language: ExecutionLanguage, status: KernelConsoleStatus) => {
    setKernelConsoleStatuses((current) => current[language] === status ? current : { ...current, [language]: status })
  }
  const noteKernelRestart = (language: ExecutionLanguage) => {
    setKernelConsoleRestartEpochs((current) => ({ ...current, [language]: current[language] + 1 }))
  }
  const resetKernelConsoleState = () => {
    setKernelConsoleStatuses(initialKernelConsoleStatuses())
    setKernelConsoleRestartEpochs((current) => ({ python: current.python + 1, r: current.r + 1, julia: current.julia + 1 }))
    setKernelConsoleDirty(false)
  }

  useEffect(() => {
    for (const language of ['python', 'r', 'julia'] as const) {
      const selected = selectedKernelForLanguage(language)
      if (selected) kernelSelections[language] = selected
      else delete kernelSelections[language]
    }
  }, [runtimeInventory, selectedKernelNames])

  useLayoutEffect(() => { setSelectedReviewAuthor(undefined) }, [recoveryDocumentIdentity])

  useLayoutEffect(() => {
    setPhoneEditing(false)
    setPhoneCaretAnchor(undefined)
    setPhoneReviewId(undefined)
  }, [recoveryDocumentIdentity, isPhone])

  useLayoutEffect(() => {
    const editor = editorAreaRef.current
    const range = commentRangeRef.current
    if (!commentComposerOpen || !editor || !range) return
    const measure = () => {
      if (!range.startContainer.isConnected) return
      const rect = range.getBoundingClientRect()
      setComposerAnchorTop(Math.max(8, rect.top + editor.scrollTop - editor.getBoundingClientRect().top))
    }
    measure()
    const observer = globalThis.ResizeObserver ? new ResizeObserver(measure) : undefined
    observer?.observe(editor)
    const highlights = globalThis.CSS?.highlights
    if (highlights && typeof Highlight !== 'undefined') highlights.set('draftmatter-comment-selection', new Highlight(range))
    return () => {
      observer?.disconnect()
      highlights?.delete('draftmatter-comment-selection')
    }
  }, [commentComposerOpen, rightPanelOpen])

  const closeReviewOptions = () => {
    setReviewOptionsOpen(false)
    reviewOptionsTriggerRef.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!reviewOptionsOpen) return
    const panel = reviewOptionsRef.current
    const trigger = reviewOptionsTriggerRef.current
    panel?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && (panel?.contains(event.target) || trigger?.contains(event.target))) return
      setReviewOptionsOpen(false)
    }
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const focused = document.activeElement
      if (panel?.contains(focused) || focused === trigger || focused === document.body) {
        event.preventDefault()
        event.stopPropagation()
        trigger?.focus({ preventScroll: true })
      }
      setReviewOptionsOpen(false)
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [reviewOptionsOpen])

  useEffect(() => {
    if (!reviewContextMenu) return
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      if (event instanceof MouseEvent && event.target instanceof Element && event.target.closest('.editor-review-context-menu')) return
      setReviewContextMenu(undefined)
    }
    globalThis.document.addEventListener('mousedown', close)
    globalThis.document.addEventListener('keydown', close)
    return () => {
      globalThis.document.removeEventListener('mousedown', close)
      globalThis.document.removeEventListener('keydown', close)
    }
  }, [reviewContextMenu])

  useEffect(() => {
    const trackerRoot = desktopSession?.root ?? `browser:${filename}`
    let cancelled = false
    void (async () => {
      let tracker = executionTrackerRef.current
      if (!tracker || executionTrackerRootRef.current !== trackerRoot) {
        tracker = await ExecutionFreshnessTracker.create(executableCells, exampleRuns(builtInProject).map(run => run.manifest))
        if (cancelled) return
        executionTrackerRef.current = tracker
        executionTrackerRootRef.current = trackerRoot
      } else {
        await tracker.reconcileCells(executableCells)
        if (cancelled) return
      }
      setExecutionCellStates(tracker.snapshot())
      setCleanRunCertification(tracker.cleanRunCertification())
    })()
    return () => { cancelled = true }
  }, [desktopSession?.root, filename, manuscriptSource, builtInProject])

  useEffect(() => {
    const root = desktopSession?.root
    if (!root) return
    let disposed = false
    let running = false
    let checkedRun: { source: string; id: string; problem?: string } | undefined
    const verifyExecutionFiles = async () => {
      if (running || disposed) return
      const tracker = executionTrackerRef.current
      if (!tracker || executionTrackerRootRef.current !== root) return
      running = true
      try {
        const cellById = new Map(executableCells.map((cell) => [cell.id, cell]))
        for (const state of tracker.snapshot()) {
          if (!state.lastSuccessful) continue
          const cell = cellById.get(state.cellId)
          if (!cell) continue
          let paths: string[]
          try {
            paths = declaredInputPaths(cell)
            if (paths.length === 0) continue
            const inputs = await desktopHost.fingerprintExecutionInputs(root, paths)
            tracker.inputsChanged(cell.id, await executionInputsFingerprint(inputs))
          } catch (error) {
            tracker.inputsUnavailable(cell.id, `Declared input check failed: ${normaliseHostFailure(error).message}`)
          }
        }
        const artifactPaths = [...new Set(tracker.snapshot().flatMap((state) => state.lastSuccessful?.artifacts.map((artifact) => artifact.path) ?? []))]
        if (artifactPaths.length) {
          try {
            const fingerprints: Array<{ path: string; hash?: string }> = []
            for (let index = 0; index < artifactPaths.length; index += 32) {
              fingerprints.push(...await desktopHost.inspectExecutionArtifacts(root, artifactPaths.slice(index, index + 32)))
            }
            tracker.verifyArtifacts(new Map(fingerprints.flatMap((artifact) => artifact.hash ? [[artifact.path, artifact.hash] as const] : [])))
          } catch {
            tracker.verifyArtifacts(new Map())
          }
        }
        const states = tracker.snapshot()
        const certification = tracker.cleanRunCertification()
        if (certification && executionProjection.ok && checkedRun?.id !== certification.cleanRunId) {
          const problem = await publicationFreshnessSnapshotProblem(executionProjection.source, states, 'all-cells')
          checkedRun = { source: manuscriptSource, id: certification.cleanRunId, problem }
        }
        if (!disposed && executionTrackerRef.current === tracker) {
          setExecutionCellStates(previous => JSON.stringify(previous) === JSON.stringify(states) ? previous : states)
          setCleanRunCertification(previous => JSON.stringify(previous) === JSON.stringify(certification) ? previous : certification)
          setVerifiedRun(certification ? checkedRun : undefined)
        }
      } finally {
        running = false
      }
    }
    void verifyExecutionFiles()
    const interval = window.setInterval(() => void verifyExecutionFiles(), 2500)
    return () => {
      disposed = true
      window.clearInterval(interval)
    }
  }, [desktopSession?.root, desktopSession?.path, manuscriptSource, cleanRunCertification?.cleanRunId])

  const openSourceInspector = () => {
    setSourceTab('reviewed')
    setSourceBuffer(manuscriptSource)
    setSourceEditing(false)
    setSourceOpen(true)
  }

  const closeSourceInspector = () => {
    setSourceEditing(false)
    setSourceOpen(false)
  }

  const startSourceEditing = () => {
    if (!canEditManuscript) return
    setSourceTab('reviewed')
    setSourceBuffer(manuscriptSource)
    setSourceEditing(true)
  }

  const cancelSourceEditing = () => {
    setSourceBuffer(manuscriptSource)
    setSourceEditing(false)
  }

  const applySourceEditing = () => {
    if (!canEditManuscript) return
    const nextSource = collaborativeEditorBinding?.publishPortableSource?.(sourceBuffer) ?? sourceBuffer
    const parsed = parsePortableDocument(nextSource, initialDraft)
    replaceManuscriptSource(nextSource)
    markDraftChanged()
    commitDraftHistory(parsed.draft)
    setDiagnostics(parsed.diagnostics)
    setSourceEditing(false)
    setToast(parsed.diagnostics.some((diagnostic) => diagnostic.level === 'error')
      ? 'Source applied with diagnostics to review'
      : 'Portable source applied · undo is available')
  }

  const applyCollaborativeSource = (remoteSource: string) => {
    setStructuredMode(true)
    if (remoteSource === manuscriptSourceRef.current) return
    const local = desktopSessionRef.current
    if (local) {
      const cells = (source: string) => {
        const projected = cleanExecutionProjection(source)
        return extractExecutableCells(projected.ok ? projected.source : source).cells
      }
      if (executableContentChanged(cells(manuscriptSourceRef.current), cells(remoteSource))) {
        // Trust belongs to the project. Cancel pending work, never run new code on receipt.
        executionAbortRef.current?.abort()
        if (pendingExecutionCommandRef.current) {
          pendingExecutionCommandRef.current = undefined
          pendingSetupLanguagesRef.current = []
          setExecutionTrustOpen(false)
          setExecutionProblem('The code changed before execution. Review the updated cells and run again.')
        }
      }
    }
    const parsed = parsePortableDocument(remoteSource, initialDraft)
    replaceManuscriptSource(remoteSource)
    markDraftChanged()
    commitDraftHistory(parsed.draft)
    setDiagnostics(parsed.diagnostics)
    setToast(parsed.diagnostics.some((diagnostic) => diagnostic.level === 'error')
      ? 'Live changes synchronized with diagnostics'
      : 'Live changes synchronized')
  }

  const updateCollaborationStatus = (next: CollaborationClientStatus) => {
    setCollaborationStatus(next)
  }

  const updateCollaborationSessionState = (active: boolean) => {
    if (active && !collaborationSessionActiveRef.current) {
      const local = desktopSessionRef.current
      if (local) {
        const beforeSource = manuscriptSourceRef.current
        const baseline = (async () => {
          const paths = publicationAssetPaths(beforeSource)
          const entries = await Promise.all(paths.map(async (path): Promise<[string, string | null]> => {
            try { const assets = await desktopHost.readProjectAssets(local.root, [path]); return [path, assets[0] ? await projectAssetHash(assets[0].bytes) : null] }
            catch { return [path, null] }
          }))
          let bibliographyHash: string | null = null
          try { bibliographyHash = (await desktopHost.readBibliography(local.root, DEFAULT_ACQUISITION_BIBLIOGRAPHY))?.hash ?? null } catch { /* An absent bibliography is guarded as an absent target. */ }
          return { root: local.root, assets: Object.fromEntries(entries), bibliographyHash }
        })()
        collaborationBaselineRef.current = baseline
        void baseline.catch(() => undefined)
      } else collaborationBaselineRef.current = null
    }
    collaborationSessionActiveRef.current = active
    setCollaborationSessionActive(active)
    if (!active) {
      setCollaborationRole(null)
      setCollaborativeEditorBinding(null)
    }
  }

  const updateCollaborationRole = (role: WorkspaceRole | null) => {
    setCollaborationRole(role)
    if (role && !workspaceRoleCapabilities(role).suggest) {
      setSuggestionMode(false)
      setSourceEditing(false)
      setPublicationAuthorsOpen(false)
    }
  }

  const checkpointCollaboration = async (checkpoint: CollaborationCheckpoint) => {
    if (selectiveSync.active && (!selectiveSync.snapshot || selectiveSync.snapshot.busy || selectiveSync.snapshot.stale
      || selectiveSync.snapshot.rows.some((row) => row.tracked && ['conflict', 'local-missing', 'remote-missing', 'error', 'too-large'].includes(row.state)))) {
      throw new Error('Review selective synchronization in Files before writing a project checkpoint. Resolve conflicting copies or stop following those paths first.')
    }
    if (requiresMigration) throw new Error('Convert your bibliography from the project menu before saving a checkpoint.')
    const referencedImages = new Set(publicationAssetPaths(checkpoint.source))
    const checkpointImages = sharedResources.images.filter((image) => referencedImages.has(image.path))
    const working = workingReviewSource(checkpoint.source)
    const parsed = parsePortableDocument(working, initialDraft)
    replaceManuscriptSource(working)
    setDiagnostics(parsed.diagnostics)
    if (!desktopHost.available || !desktopSessionRef.current) {
      if (checkpointImages.length || sharedResources.citations.length) {
        const bibliography = sharedResources.citations.length ? [{ name: DEFAULT_ACQUISITION_BIBLIOGRAPHY, bytes: referenceJson(sharedResources.citations) }] : []
        queueFileExport({ suggestedName: `${filename.replace(/\.(qmd|md)$/i, '')}.project.zip`, bytes: createStoredZip([
          { name: filename.split(/[\\/]/).at(-1) ?? 'paper.qmd', bytes: checkpoint.source },
          ...bibliography,
          ...checkpointImages.map((image) => ({ name: image.path, bytes: base64ToBytes(image.base64) })),
        ]), mimeType: 'application/zip', formatLabel: 'portable collaboration project', successMessage: 'Portable manuscript, figures and references exported' })
        return
      }
      downloadText(filename, checkpoint.source)
      setToast(`Portable collaboration checkpoint downloaded · ${filename}`)
      return
    }
    if (desktopSaveBlockedRef.current) throw new Error(saveProblem || 'Resolve the external file change before checkpointing live collaboration.')

    setSaveState('saving')
    const operation = desktopSaveQueueRef.current.then(async () => {
      const current = desktopSessionRef.current
      if (!current) throw new Error('The desktop project is no longer open.')
      try {
        let savedHash: string
        if (checkpointImages.length || sharedResources.citations.length) {
          const baseline = await collaborationBaselineRef.current
          if (!baseline || baseline.root !== current.root) throw new Error('The local resource baseline is unavailable. Reconnect this project before checkpointing shared figures or references.')
          let combined = sharedResources.citations
          if (combined.length && baseline.bibliographyHash) {
            const file = await desktopHost.readBibliography(current.root, DEFAULT_ACQUISITION_BIBLIOGRAPHY)
            if (file.hash !== baseline.bibliographyHash) throw new Error('The local bibliography changed. Review synchronization before saving a checkpoint.')
            const bytes = await canonicalizeSyncPreview(file.path, new TextEncoder().encode(file.content))
            const existing = parseBibliographyFile(file.path, new TextDecoder().decode(bytes), 'project-file')
            combined = combineBibliographies(existing.records, combined).records
          }
          const bibliography = combined.length ? {
            path: DEFAULT_ACQUISITION_BIBLIOGRAPHY,
            content: referenceJson(combined),
            expectedHash: baseline.bibliographyHash,
          } : undefined
          const result = await desktopHost.saveCollaborationCheckpoint({
            root: current.root, documentPath: current.path, documentContent: checkpoint.source, expectedDocumentHash: current.hash,
            assets: checkpointImages.map((image) => ({ path: image.path, bytes: [...base64ToBytes(image.base64)], expectedHash: baseline.assets[image.path] ?? null })),
            bibliography,
          })
          savedHash = result.documentHash
          if (result.bibliographyHash) citationBibliographyRef.current = { path: DEFAULT_ACQUISITION_BIBLIOGRAPHY, hash: result.bibliographyHash }
          collaborationBaselineRef.current = Promise.resolve({ root: current.root, assets: { ...baseline.assets, ...result.assetHashes }, bibliographyHash: result.bibliographyHash ?? baseline.bibliographyHash })
        } else {
          const result = await desktopHost.saveDocument({ root: current.root, path: current.path, content: checkpoint.source, expectedHash: current.hash })
          savedHash = result.hash
        }
        replaceDesktopSession({ ...current, hash: savedHash, savedRevision: draftRevisionRef.current })
        writeRecoverySnapshot(parsed.draft, filename, checkpoint.source)
        setSaveProblem('')
        setSaveState('saved')
        setToast(`Live collaboration checkpoint written · ${current.path}`)
        const link = desktopProject?.config.collaboration
        if (link) {
          void desktopHost.setCollaborationLink(current.root, { ...link, lastCheckpointHash: checkpoint.contentHash }).then((updated) => {
            setDesktopProject(updated)
            rememberLocalProject(localStorage, updated)
          }).catch((error) => {
            setToast(`Checkpoint saved, but its collaboration identity could not be updated · ${readableError(error)}`)
          })
        }
      } catch (error) {
        const failure = normaliseHostFailure(error)
        setSaveProblem(failure.message)
        if (failure.kind === 'conflict') {
          desktopSaveBlockedRef.current = true
          setSaveState('conflict')
        } else {
          setSaveState('error')
        }
        throw error
      }
    })
    desktopSaveQueueRef.current = operation.catch(() => undefined)
    await operation
  }

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: motionAwareScrollBehavior(), block: 'start' })
  }

  const runStructuredCommand = (command: (editor: StructuredManuscriptEditorHandle) => boolean, label: string) => {
    if (!canEditManuscript) {
      setToast('Your collaboration role has read-only manuscript access')
      return false
    }
    const editor = structuredEditorRef.current
    if (!structuredMode || !editor) {
      setToast(`${label} is available in the full portable manuscript editor`)
      return false
    }
    if (!command(editor)) {
      setToast(`Select manuscript content before using ${label.toLowerCase()}`)
      return false
    }
    return true
  }

  const savePanelManagedCell = (cellId: string, source: string, expectedSource?: string, inline = false) => {
    if (!canEditCellSource || !structuredEditorRef.current?.updateCodeCellSource(cellId, source, expectedSource)) {
      if (!inline) setToast('The project code source could not be updated')
      return false
    }
    if (!inline) setToast(`Project code saved · ${cellId}`)
    return true
  }

  const revealPanelManagedCell = (cellId: string) => {
    setValueSelection(undefined)
    setDrawerSourceId(cellId)
    setExecutionWorkspaceOpen(true)
    window.requestAnimationFrame(() => {
      const escaped = globalThis.CSS?.escape ? globalThis.CSS.escape(cellId) : cellId.replace(/["\\]/g, '\\$&')
      const row = document.querySelector<HTMLElement>(`.code-workspace-drawer .execution-cell-row[data-cell-id="${escaped}"]`)
      const source = row?.querySelector<HTMLDetailsElement>('.managed-code-source')
      if (source) source.open = true
      row?.scrollIntoView?.({ behavior: motionAwareScrollBehavior(), block: 'center' })
      window.requestAnimationFrame(() => row?.querySelector<HTMLElement>('.cm-content')?.focus())
    })
  }

  const consolidateSetupCells = () => {
    const languages = new Set(setupCells.map((cell) => cell.language))
    if (languages.size > 1) {
      setToast('Setup cells use different languages; copy the code you need into one setup before removing the others in source view')
      return
    }
    if (!structuredEditorRef.current?.consolidateSetupCells()) {
      setToast('The setup cells could not be combined')
      return
    }
    setToast('Setup code combined into one cell · duplicate source preserved')
  }

  const openInsertBlock = (kind: InsertBlockKind) => {
    if (!canEditManuscript) return
    if (!structuredMode) setStructuredMode(true)
    if (kind === 'setup-cell' && setupCell) {
      revealPanelManagedCell(setupCell.id)
      setToast('This project already has its single setup cell')
      return
    }
    if (kind === 'setup-cell' || kind === 'values-cell') setExecutionWorkspaceOpen(true)
    setInsertBlockKind(kind)
  }

  const importFigureFiles = (files: File[]) => {
    const session = desktopSessionRef.current
    const binding = collaborativeEditorBinding
    const scope = browserAssetScopeRef.current
    const operation = figureImportQueueRef.current.catch(() => undefined).then(async () => {
      if (!canEditManuscript) throw new Error('Your role does not allow inserting figures.')
      if (!session && !binding && browserAssetsLoading) throw new Error('Project figures are still loading. Try again in a moment.')
      if (!session && !binding && browserAssetsProblem) throw new Error('Existing project figures could not be restored. Reload before adding figures so saved images are preserved.')
      const prepared = await prepareFigureFiles(files)
      const unchanged = () => desktopSessionRef.current?.root === session?.root && desktopSessionRef.current?.path === session?.path && browserAssetScopeRef.current === scope && figureCollaborationBindingRef.current === binding && manuscriptEditAllowedRef.current
      if (!unchanged()) throw new Error('The project changed before the figures could be added. Drop them into the current manuscript again.')
      const images = prepared.map((file) => file.image)
      // Validate the complete online update before creating any local files.
      if (binding) {
        const staged = new Y.Doc()
        try {
          Y.applyUpdate(staged, Y.encodeStateAsUpdate(binding.document))
          publishProjectResources(staged, { images, citations: [] })
        } finally { staged.destroy() }
      }
      if (session) await desktopHost.seedProjectFiles(session.root, prepared.map((file) => ({ path: file.path, bytes: [...file.bytes] })))
      else if (!binding) {
        const next = await saveBrowserProjectImages(scope, images)
        if (!unchanged()) throw new Error('The manuscript changed while saving its figures. The saved files remain in the previous project.')
        browserProjectImagesRef.current = next
        setBrowserProjectImages(next)
        if (!saveBrowserCopy()) throw new Error('The browser could not save this manuscript. The imported image is retained; free browser storage before inserting it.')
      }
      if (binding) {
        if (!unchanged() || figureCollaborationBindingRef.current !== binding) throw new Error('The collaboration session changed while adding figures.')
        publishProjectResources(binding.document, { images, citations: [] })
        setSharedResources((current) => ({ ...current, images: [...new Map([...current.images, ...images].map((image) => [image.path, image])).values()] }))
      }
      if (!unchanged()) throw new Error('The project changed while saving the figures. The files remain in the previous project.')
      setToast(`${prepared.length === 1 ? 'Figure added' : `${prepared.length} figures added`} · ${binding ? 'shared with this manuscript' : session ? 'saved in figures/' : 'saved in this browser'}`)
      return prepared.map((file) => ({ source: file.path, alt: file.alt }))
    })
    figureImportQueueRef.current = operation
    return operation
  }

  const applyBlockStyle = (style: string) => {
    const commands: Record<string, { label: string; run: (editor: StructuredManuscriptEditorHandle) => boolean }> = {
      paragraph: { label: 'Body text', run: (editor) => editor.setParagraph() },
      'heading-1': { label: 'Heading 1', run: (editor) => editor.setHeading(1) },
      'heading-2': { label: 'Heading 2', run: (editor) => editor.setHeading(2) },
      'heading-3': { label: 'Heading 3', run: (editor) => editor.setHeading(3) },
      'heading-4': { label: 'Heading 4', run: (editor) => editor.setHeading(4) },
      'heading-5': { label: 'Heading 5', run: (editor) => editor.setHeading(5) },
      'heading-6': { label: 'Heading 6', run: (editor) => editor.setHeading(6) },
      bullets: { label: 'Bullet list', run: (editor) => editor.wrapBulletList() },
      numbering: { label: 'Numbered list', run: (editor) => editor.wrapOrderedList() },
      quote: { label: 'Block quote', run: (editor) => editor.wrapBlockquote() },
    }
    const selected = commands[style]
    if (selected) runStructuredCommand(selected.run, selected.label)
  }

  const addStructuredLink = () => {
    if (!canEditManuscript) {
      setToast('Your collaboration role has read-only manuscript access')
      return
    }
    if (!structuredMode || !structuredEditorRef.current) {
      setToast('Add link is available in the full portable manuscript editor')
      return
    }
    setLinkDialogOpen(true)
  }

  const insertStructuredLink = (href: string, title?: string) => (
    runStructuredCommand((editor) => editor.setLink(href, title), 'Add link')
  )

  const insertProjectFigure = async (path: string, alt?: string, caption?: string, label?: string) => {
    const session = desktopSessionRef.current
    const binding = figureCollaborationBindingRef.current
    try {
      if (!manuscriptEditAllowedRef.current) return false
      if (binding && !sharedResources.images.some((image) => image.path === path)) {
        let image = browserProjectImagesRef.current.find((candidate) => candidate.path === path)
        if (!image && session) {
          const [asset] = await desktopHost.readProjectAssets(session.root, [path])
          if (asset) image = sharedImage(path, Uint8Array.from(asset.bytes))
        }
        if (!image) throw new Error('Choose an available project image so it can be shared with the manuscript.')
        if (!manuscriptEditAllowedRef.current || figureCollaborationBindingRef.current !== binding || desktopSessionRef.current?.root !== session?.root || desktopSessionRef.current?.path !== session?.path) return false
        publishProjectResources(binding.document, { images: [image], citations: [] })
        setSharedResources((current) => ({ ...current, images: [...current.images.filter((candidate) => candidate.path !== path), image!] }))
      }
      const description = alt ?? path.split('/').at(-1)?.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') ?? 'Figure'
      const inserted = runStructuredCommand((editor) => editor.insertFigure(path, description, caption, label), 'Insert figure')
      if (inserted && session && localFigurePaths.includes(normalizeProjectRelativePath(path) ?? '')) {
        setLocalImageRefreshRevision((revision) => revision + 1)
      }
      if (inserted) setToast(binding ? 'Figure inserted and shared with the manuscript' : 'Figure inserted · numbering follows the manuscript')
      return inserted
    } catch (error) { setToast(`The figure could not be inserted: ${readableError(error)}`); return false }
  }

  const insertStructuredRequest = (request: InsertBlockRequest) => {
    if (request.kind === 'section') {
      const inserted = runStructuredCommand((editor) => editor.insertHeading(request.title, request.level, request.label), 'Add section')
      if (inserted) setToast(`Section added · ${request.title}`)
      return inserted
    }
    if (request.kind === 'figure') {
      return insertProjectFigure(request.source, request.alt, request.caption, request.label)
    }
    if (request.kind === 'table') {
      const inserted = runStructuredCommand((editor) => editor.insertTable(request.rows, request.columns, request.caption, request.label), 'Insert table')
      if (inserted) setToast(`Table inserted · ${request.rows} rows × ${request.columns} columns`)
      return inserted
    }
    if (request.kind === 'equation-inline' || request.kind === 'equation-display') {
      const display = request.kind === 'equation-display'
      const inserted = runStructuredCommand((editor) => editor.insertEquation(request.tex, display, display ? request.label : undefined, display ? request.caption : undefined), `Insert ${display ? 'display' : 'inline'} equation`)
      if (inserted) setToast(`${display ? 'Display' : 'Inline'} equation inserted`)
      return inserted
    }
    if (request.kind === 'cross-reference') {
      const inserted = runStructuredCommand((editor) => editor.insertCrossReference(request.target, request.targetNodeId), 'Insert cross-reference')
      if (inserted) setToast('Cross-reference inserted')
      return inserted
    }
    if (request.kind === 'footnote') {
      const inserted = runStructuredCommand((editor) => editor.insertFootnote(request.label, request.content), 'Insert footnote')
      if (inserted) setToast(`Footnote inserted · ${request.label}`)
      return inserted
    }
    if (request.kind === 'published-value') {
      const inserted = runStructuredCommand((editor) => editor.insertPublishedValue(request.name), 'Insert computed value')
      if (inserted) setToast(`Computed value inserted · ${request.name}`)
      return inserted
    }
    if (request.kind === 'setup-cell') {
      const inserted = runStructuredCommand((editor) => editor.insertSetupCell(request.language), 'Add shared setup')
      if (inserted) {
        setExecutionWorkspaceOpen(true)
        setToast(`${runtimeName(request.language)} setup added to Code & computation · runs first in a fresh kernel`)
      }
      return inserted
    }
    const output = request.kind === 'figure-cell' ? 'figure' : request.kind === 'table-cell' ? 'table' : 'values'
    const inserted = runStructuredCommand((editor) => editor.insertCodeCell(request.language, output), `Add reproducible ${output}`)
    if (inserted) {
      if (output === 'values') setExecutionWorkspaceOpen(true)
      setToast(output === 'values'
        ? 'Computed value calculation added to Code & computation'
        : `Reproducible ${output} code block added to the manuscript`)
    }
    return inserted
  }

  const addStructuredSection = () => openInsertBlock('section')

  const discoverExecutionEnvironments = async (showPanel = false, checkedLanguage?: ExecutionLanguage) => {
    if (showPanel) { openExecutionEnvironment(); return runtimeInventory }
    if (!desktopHost.available || !desktopSessionRef.current) {
      setToast('Local environments are available after opening a desktop project')
      return undefined
    }
    setRuntimeDiscoveryState('discovering')
    setCheckingEnvironmentLanguage(checkedLanguage)
    setExecutionProblem('')
    try {
      const projectRoot = desktopSessionRef.current.root
      const inventory = checkedLanguage ? await (async (): Promise<RuntimeInventory> => {
        const [runtime, kernels] = await Promise.all([
          desktopHost.probeRuntime(checkedLanguage).catch((error) => ({ language: checkedLanguage, health: 'unhealthy' as const, message: normaliseHostFailure(error).message })),
          desktopHost.discoverJupyterKernels().catch((error) => ({ health: 'unhealthy' as const, kernels: [], searchedLocations: [], message: normaliseHostFailure(error).message })),
        ])
        return {
          discoveredAt: new Date().toISOString(),
          executables: {
            python: runtimeInventory?.executables.python ?? { language: 'python', health: 'missing' },
            r: runtimeInventory?.executables.r ?? { language: 'r', health: 'missing' },
            julia: runtimeInventory?.executables.julia ?? { language: 'julia', health: 'missing' },
            [checkedLanguage]: runtime,
          },
          jupyter: kernels,
        }
      })() : await discoverRuntimeInventory(desktopHost)
      if (desktopSessionRef.current?.root !== projectRoot) return undefined
      if (desktopSessionRef.current) {
        const nextKernelNames: Partial<Record<ExecutionLanguage, string>> = { ...selectedKernelNames }
        const nextEnvironmentPaths: Partial<Record<ExecutionLanguage, string>> = { ...selectedEnvironmentPaths }
        for (const language of ['python', 'r', 'julia'] as const) {
          if (checkedLanguage && language !== checkedLanguage) continue
          const healthy = healthyKernelsFor(inventory, language)
          const requestedName = nextKernelNames[language]
          const selected = requestedName
            ? healthy.find((kernel) => kernel.name === requestedName)
            : healthy[0]
          if (selected) {
            if (!requestedName) nextKernelNames[language] = selected.name
            kernelSelections[language] = selected
            nextEnvironmentPaths[language] = selected.executable ?? selected.resourceDir
          } else {
            delete kernelSelections[language]
            if (!requestedName) delete nextKernelNames[language]
          }
        }
        setSelectedKernelNames(nextKernelNames)
        setSelectedEnvironmentPaths(nextEnvironmentPaths)
        setRuntimeInventory(inventory)
        setCheckedEnvironmentLanguages((current) => checkedLanguage ? [...new Set([...current, checkedLanguage])] : ['python', 'r', 'julia'])
        setRuntimeDiscoveryState('ready')
        const tracker = executionTrackerRef.current
        if (tracker) {
          for (const language of ['python', 'r', 'julia'] as const) {
            const selected = kernelSelections[language]
            const previous = tracker.snapshot().find((state) => state.language === language)?.lastSuccessful
            if (selected && previous?.environmentIdentity !== selected.name) {
              tracker.environmentChanged(language, await executionEnvironmentFingerprint(language, {
                identity: selected.name,
                details: executionEnvironmentDetails(language, desktopSessionRef.current?.root, selected.name),
              }))
            }
          }
          setExecutionCellStates(tracker.snapshot())
          setCleanRunCertification(tracker.cleanRunCertification())
        }
      }
      return inventory
    } catch (error) {
      const message = normaliseHostFailure(error).message
      setRuntimeDiscoveryState('idle')
      setExecutionProblem(message)
      setToast(message)
      return undefined
    } finally {
      setCheckingEnvironmentLanguage(undefined)
    }
  }

  const checkExecutionLanguage = async (language: ExecutionLanguage) => {
    const session = desktopSessionRef.current
    if (!session || environmentCheckRequestRef.current || projectSetupRunningRef.current || executionPlanBusyRef.current || kernelSetupBusy || formatterSetupBusy || juliaPackageBusy || runtimeDiscoveryState === 'discovering') return
    environmentCheckRequestRef.current = true
    const previousDiscoveryState = runtimeDiscoveryState
    setRuntimeDiscoveryState('discovering')
    setCheckingEnvironmentLanguage(language)
    openExecutionEnvironment(language)
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (desktopSessionRef.current?.root !== session.root) return
      setProjectExecutionTrust(trust)
      if (!trust.trusted) { setToast('Trust this project before checking its language environments.'); return }
      await discoverExecutionEnvironments(false, language)
    } catch (error) { setExecutionProblem(normaliseHostFailure(error).message) }
    finally {
      environmentCheckRequestRef.current = false
      if (desktopSessionRef.current?.root === session.root) {
        setRuntimeDiscoveryState((current) => current === 'discovering' ? previousDiscoveryState : current)
        setCheckingEnvironmentLanguage(undefined)
      }
    }
  }

  const requestProjectExecutionTrust = async () => {
    const session = desktopSessionRef.current
    if (!session) return
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (desktopSessionRef.current?.root !== session.root) return
      setProjectExecutionTrust(trust)
      if (trust.trusted) return
      setExecutionTrustPurpose('trust')
      setExecutionTrustWarning(trust.warning)
      setExecutionTrustOpen(true)
    } catch (error) { setExecutionProblem(normaliseHostFailure(error).message) }
  }

  const persistExecutionPreferences = async (
    kernels: Partial<Record<ExecutionLanguage, string>>,
  ) => {
    const session = desktopSessionRef.current
    if (!session) return true
    try {
      await desktopHost.setExecutionPreferences(session.root, projectExecutionPreferences(kernels, Object.fromEntries(
        (['python', 'r', 'julia'] as const).flatMap((language) => {
          const selected = kernelSelections[language]
          const environment = selected?.executable ?? selected?.resourceDir
          return environment ? [[language, environment]] : []
        }),
      )))
      return true
    } catch (error) {
      const message = `The environment is active for this session, but its project preference could not be saved. ${normaliseHostFailure(error).message}`
      setExecutionProblem(message)
      setToast(message)
      return false
    }
  }

  const selectExecutionKernel = async (language: ExecutionLanguage, name: string) => {
    const kernel = runtimeInventory ? healthyKernelsFor(runtimeInventory, language).find((candidate) => candidate.name === name) : undefined
    if (!kernel) {
      setExecutionProblem(`Jupyter kernel ${name} is no longer available.`)
      return
    }
    const previous = kernelSelections[language]
    if (previous?.name !== name) {
      try {
        await kernelExecution.terminate(language)
      } catch {
        // Selecting a kernel is also valid before a session has been started.
      }
      updateKernelConsoleStatus(language, 'not-started')
      noteKernelRestart(language)
    }
    kernelSelections[language] = kernel
    setSelectedEnvironmentPaths((current) => ({ ...current, [language]: kernel.executable ?? kernel.resourceDir }))
    const nextKernelNames = { ...selectedKernelNames, [language]: name }
    setSelectedKernelNames(nextKernelNames)
    const tracker = executionTrackerRef.current
    if (tracker) {
      tracker.environmentChanged(language, await executionEnvironmentFingerprint(language, {
        identity: kernel.name,
        details: executionEnvironmentDetails(language, desktopSessionRef.current?.root, kernel.name),
      }))
      syncExecutionTracker(tracker)
    }
    if (await persistExecutionPreferences(nextKernelNames)) {
      setExecutionProblem('')
      setToast(`${runtimeName(language)} kernel selected · ${kernel.displayName}`)
    }
  }

  const setupKernelIntegrationTrusted = async (language: ExecutionLanguage, inventoryOverride = runtimeInventory, origin: SetupOrigin = 'user', executable?: string) => {
    const session = desktopSessionRef.current
    if (!session || kernelSetupBusy) return
    setKernelSetupBusy(true)
    setExecutionProblem('')
    const taskId = startSetupActivity(
      `Setting up ${runtimeName(language)}`,
      `DraftMatter is preparing ${runtimeName(language)} for this project. The application remains usable while setup runs.`,
      language,
      origin,
    )
    try {
      const environment = executable ?? runtimeExecutableForKernelSetup(
        selectedKernelForLanguage(language, inventoryOverride),
        selectedEnvironmentPaths[language],
        inventoryOverride?.executables[language],
      )
      const setup = await desktopHost.setupKernelIntegration(session.root, language, environment, taskId)
      const inventory = await discoverRuntimeInventory(desktopHost)
      if (desktopSessionRef.current?.root !== session.root) {
        finishSetupActivity(taskId, 'failed', 'The project changed before setup finished; its result was not applied.')
        return undefined
      }
      setRuntimeInventory({ ...inventory, jupyter: setup.inventory })
      setCheckedEnvironmentLanguages(['python', 'r', 'julia'])
      setRuntimeDiscoveryState('ready')
      const selected = setup.kernelName
        ? setup.inventory.kernels.find((kernel) => kernel.name === setup.kernelName && kernel.health === 'available')
        : setup.inventory.kernels.find((kernel) => kernel.language === language && kernel.health === 'available')
      if (!selected) throw new Error(`${runtimeName(language)} integration finished, but its Jupyter kernel could not be verified.`)
      try {
        await kernelExecution.terminate(language)
      } catch {
        // Integration setup is also valid before a session has been started.
      }
      kernelSelections[language] = selected
      updateKernelConsoleStatus(language, 'not-started')
      noteKernelRestart(language)
      setSelectedEnvironmentPaths((current) => ({ ...current, [language]: selected.executable ?? selected.resourceDir }))
      const next = { ...selectedKernelNames, [language]: selected.name }
      setSelectedKernelNames(next)
      await persistExecutionPreferences(next)
      setKernelSetupLanguage(undefined)
      finishSetupActivity(taskId, 'succeeded', `${runtimeName(language)} is ready to run code in this project.`)
      setToast(`${runtimeName(language)} kernel integration is ready · ${selected.displayName}`)
      return inventory
    } catch (error) {
      const message = normaliseHostFailure(error).message
      finishSetupActivity(taskId, 'failed', message)
      setExecutionProblem(message)
      openExecutionEnvironment(language)
      setToast(`${runtimeName(language)} setup needs attention`)
      return undefined
    } finally {
      setKernelSetupBusy(false)
    }
  }

  const requestKernelIntegrationSetup = async (language: ExecutionLanguage, executable?: string) => {
    const session = desktopSessionRef.current
    const runtime = runtimeInventory?.executables[language]
    if (!session) return
    setSelectedEnvironmentLanguage(language)
    const environment = executable ?? runtimeExecutableForKernelSetup(
      selectedKernelForLanguage(language),
      selectedEnvironmentPaths[language],
      runtime,
    )
    if (!environment && language !== 'python') {
      setExecutionProblem(runtimeInstallationGuidance(language))
      return
    }
    setKernelSetupExecutable(executable)
    setKernelSetupLanguage(language)
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (!trust.trusted) {
        setExecutionTrustPurpose('kernel-setup')
        setExecutionTrustWarning(`${trust.warning} ${language === 'python'
          ? 'DraftMatter will use an existing compatible uv or acquire a pinned copy, create .venv, and add ipykernel and Ruff to this project.'
          : language === 'r'
            ? 'DraftMatter will bootstrap renv in this project, restore renv.lock when present, and add IRkernel and styler to the isolated library.'
            : 'DraftMatter will instantiate the Julia project, add IJulia when needed, and register its project kernel.'}`)
        setExecutionTrustOpen(true)
        return
      }
      await setupKernelIntegrationTrusted(language, runtimeInventory, 'user', executable)
    } catch (error) {
      const message = normaliseHostFailure(error).message
      setExecutionProblem(message)
      setToast(message)
    }
  }

  const prepareTrustedProjectLanguages = async (languages: ExecutionLanguage[]) => {
    const session = desktopSessionRef.current
    if (!session || projectSetupRunningRef.current || languages.length === 0) return false
    projectSetupRunningRef.current = true
    try {
      let inventory = await discoverExecutionEnvironments()
      if (!inventory || desktopSessionRef.current?.root !== session.root) return false

      for (const language of languages) {
        const healthyKernels = healthyKernelsFor(inventory, language)
        let ready = language === 'julia'
          ? healthyKernels.length > 0
          : healthyKernels.some((kernel) => kernel.displayName.includes('DraftMatter'))
        if (language === 'julia' && inventory.executables.julia.health === 'available') {
          const taskId = startSetupActivity(
            'Checking the Julia project',
            'Inspecting Project.toml, Manifest.toml, and the active Julia environment…',
            'julia',
            'project-setup',
          )
          try {
            const environment = await desktopHost.listJuliaPackages(session.root, taskId)
            if (desktopSessionRef.current?.root !== session.root) {
              finishSetupActivity(taskId, 'failed', 'The project changed before the Julia environment check finished.')
              return false
            }
            setJuliaEnvironment(environment)
            const hasProjectIJulia = environment.packages.some((dependency) => dependency.name.toLocaleLowerCase() === 'ijulia')
            ready = ready && environment.projectFile && environment.manifestFile && hasProjectIJulia
            finishSetupActivity(taskId, 'succeeded', ready
              ? 'The Julia project and kernel integration are ready.'
              : 'The Julia project needs its local IJulia integration; DraftMatter will prepare it now.')
          } catch (error) {
            const message = normaliseHostFailure(error).message
            finishSetupActivity(taskId, 'failed', message)
            ready = false
          }
        }
        if (ready) {
          kernelSelections[language] = kernelSelections[language]
            ?? healthyKernels.find((kernel) => kernel.displayName.includes('DraftMatter'))
            ?? healthyKernels[0]
          continue
        }

        const runtime = inventory.executables[language]
        if ((runtime.health !== 'available' || !runtime.executable) && language !== 'python') {
          setSelectedEnvironmentLanguage(language)
          setExecutionProblem(runtimeInstallationGuidance(language))
          openExecutionEnvironment(language)
          return false
        }
        setSelectedEnvironmentLanguage(language)
        const updated = await setupKernelIntegrationTrusted(language, inventory, 'project-setup')
        if (!updated) {
          openExecutionEnvironment(language)
          return false
        }
        inventory = updated
      }
      const detectedKernels = Object.fromEntries((['python', 'r', 'julia'] as const).flatMap((language) => {
        const kernel = kernelSelections[language]
        return kernel ? [[language, kernel.name]] : []
      }))
      if (desktopSessionRef.current?.root !== session.root || !await persistExecutionPreferences(detectedKernels)) return false
      setSelectedKernelNames(detectedKernels)
      setExecutionProblem('')
      setToast(`${languages.map(runtimeName).join(', ')} ${languages.length === 1 ? 'environment is' : 'environments are'} ready`)
      return true
    } finally {
      projectSetupRunningRef.current = false
    }
  }

  const prepareAndRun = async (languages: ExecutionLanguage[], pending: PendingExecution | undefined) => {
    const session = desktopSessionRef.current
    if (!session) return
    const ready = await prepareTrustedProjectLanguages(languages)
    if (pending !== pendingExecutionCommandRef.current) return
    pendingExecutionCommandRef.current = undefined
    if (ready && pending && desktopSessionRef.current?.root === session.root && desktopSessionRef.current.path === session.path) await runExecutionCommandTrusted(pending)
  }

  const ensureProjectLanguageSetup = async (languages: ExecutionLanguage[], command?: PendingExecution) => {
    const session = desktopSessionRef.current
    if (!session || languages.length === 0 || projectSetupRunningRef.current) return
    pendingExecutionCommandRef.current = command
    try {
      let trust = await executionTrust.executionTrustStatus(session.root)
      if (command !== pendingExecutionCommandRef.current) return
      if (!trust.trusted && !executionTrust.needsReview(session.root) && trustedProjectRoots(localStorage).has(session.root)) {
        trust = await executionTrust.trustProjectForSession(session.root, EXECUTION_TRUST_ACKNOWLEDGEMENT)
        if (command !== pendingExecutionCommandRef.current) return
      }
      setProjectExecutionTrust(trust)
      if (desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) {
        pendingExecutionCommandRef.current = undefined
        return
      }
      if (!trust.trusted) {
        pendingSetupLanguagesRef.current = languages
        setExecutionTrustPurpose('project-setup')
        const setupDetails = languages.map((language) => language === 'python'
          ? 'Python: use an existing installation or download a managed Python, then prepare this project’s packages.'
          : language === 'r'
            ? 'R: use your installed R and restore this project’s packages in an isolated library.'
            : 'Julia: use your installed Julia and restore this project’s packages.').join(' ')
        setExecutionTrustWarning(`${trust.warning} ${setupDetails} ${command ? 'When preparation finishes, DraftMatter will run the computation you requested.' : 'Preparation does not run manuscript computations.'}`)
        setExecutionTrustOpen(true)
        return
      }
      await prepareAndRun(languages, command)
    } catch (error) {
      if (command === pendingExecutionCommandRef.current) pendingExecutionCommandRef.current = undefined
      const message = normaliseHostFailure(error).message
      setExecutionProblem(message)
      setToast(message)
    }
  }

  const resetKernelSessions = async () => {
    executionAbortRef.current?.abort()
    if (desktopHost.available) {
      await Promise.allSettled((['python', 'r', 'julia'] as const).map((language) => kernelExecution.terminate(language)))
    }
    for (const language of ['python', 'r', 'julia'] as const) delete kernelSelections[language]
    kernelFreshRef.current = { python: true, r: true, julia: true }
    setSelectedKernelNames({})
    setSelectedEnvironmentPaths({})
    setKernelConsoleOpen(false)
    resetKernelConsoleState()
  }

  const persistExecutionManifest = async (root: string, manifest: ExecutionManifest) => {
    try {
      const saved = await desktopHost.saveExecutionManifest({
        root,
        cellId: manifest.cellId,
        content: serializeExecutionManifest(manifest),
        expectedHash: executionManifestHashRef.current.get(manifest.cellId) ?? null,
      })
      if (desktopSessionRef.current?.root === root) executionManifestHashRef.current.set(manifest.cellId, saved.hash)
      setExecutionDiagnostics((current) => current.filter((diagnostic) => diagnostic.code !== 'execution-manifest-save'))
    } catch (error) {
      const message = normaliseHostFailure(error).message
      setExecutionDiagnostics((current) => [
        ...current.filter((diagnostic) => diagnostic.code !== 'execution-manifest-save'),
        { code: 'execution-manifest-save', level: 'warning', message: `The generated output is available, but its run manifest could not be saved. ${message}` },
      ])
    }
  }

  const syncExecutionTracker = (tracker: ExecutionFreshnessTracker) => {
    setExecutionCellStates(tracker.snapshot())
    setCleanRunCertification(tracker.cleanRunCertification())
  }

  const ensureExecutionTracker = async (root: string, cells: ExecutableCell[]) => {
    let tracker = executionTrackerRef.current
    if (!tracker || executionTrackerRootRef.current !== root) {
      tracker = await ExecutionFreshnessTracker.create(cells)
      executionTrackerRef.current = tracker
      executionTrackerRootRef.current = root
    } else {
      await tracker.reconcileCells(cells)
    }
    syncExecutionTracker(tracker)
    return tracker
  }

  const surfaceCellFailure = (cell: ExecutableCell, result?: NormalizedExecutionResult, message?: string) => {
    setKernelCellFailure({
      id: ++kernelCellFailureSequenceRef.current,
      cellId: cell.id,
      language: cell.language,
      result,
      message,
    })
    setExecutionWorkspaceOpen(false)
    setKernelConsoleOpen(true)
  }

  const executeTrustedCell = async (
    cell: ExecutableCell,
    tracker: ExecutionFreshnessTracker,
    sequence: number,
    checkRunContext: () => void,
  ) => {
    const session = desktopSessionRef.current
    const runToken = executionPlanBusyRef.current
    if (!session) return undefined

    const controller = new AbortController()
    executionAbortRef.current = controller
    executionActiveCellRef.current = cell.id
    executionActiveLanguageRef.current = cell.language
    setExecutionActiveCell(cell.id)
    tracker.markRunning(cell.id)
    syncExecutionTracker(tracker)
    if (cell.id === primaryCell?.id) updateDraftHistory({ cellStatus: 'running' })
    setExecutionProblem('')
    setExecutionDiagnostics((current) => current.filter((diagnostic) => !diagnostic.code.startsWith('execution-run-')))
    setKernelConsoleStatuses((current) => ({ ...current, [cell.language]: current[cell.language] === 'not-started' ? 'starting' : 'busy' }))
    try {
      const request = await executionRequestForCell(cell, session.root)
      checkRunContext()
      const result = await kernelExecution.run(session.root, request, controller.signal)
      checkRunContext()
      updateKernelConsoleStatus(cell.language, result.status === 'interrupted' ? 'interrupted' : result.status === 'failed' ? 'failed' : 'ready')
      setExecutionResult(result)
      setExecutionResults((current) => ({ ...current, [cell.id]: result }))
      const manifest = tracker.recordResult(result, sequence)
      syncExecutionTracker(tracker)

      if (result.status === 'succeeded') {
        const currentSource = manuscriptSourceRef.current
        const materialized = materializeExecutionOutput({
          source: currentSource,
          cellId: cell.id,
          result,
          presentation: executionObjectPresentation(cell),
        })
        if (materialized.ok) {
          const parsed = parsePortableDocument(materialized.source, initialDraft)
          const nextDraft = { ...parsed.draft, cellStatus: cell.id === primaryCell?.id ? 'current' as const : draft.cellStatus }
          replaceManuscriptSource(materialized.source)
          markDraftChanged()
          commitDraftHistory(nextDraft)
          setDiagnostics(parsed.diagnostics)
          writeRecoverySnapshot(nextDraft, filename, materialized.source)
          setToast(`${cell.id} completed · run ${result.hashes.result.slice(7, 15)}`)
        } else {
          const detail = materialized.diagnostics[0]?.message ?? 'The result could not be saved in the manuscript.'
          tracker.markStopped(cell.id, 'failed', detail)
          syncExecutionTracker(tracker)
          if (cell.id === primaryCell?.id) updateDraftHistory({ cellStatus: 'failed' })
          setExecutionDiagnostics((current) => [
            ...current,
            ...materialized.diagnostics.map((diagnostic) => ({ ...diagnostic, code: `execution-run-${diagnostic.code}` })),
          ])
          setExecutionProblem(detail)
          setToast('The result could not be saved · previous output retained')
        }
      } else {
        if (cell.id === primaryCell?.id) updateDraftHistory({ cellStatus: result.status })
        const detail = result.errors[0]?.message
          ?? result.streams.find((stream) => stream.name === 'stderr')?.text.trim()
          ?? `The ${cell.language} process ${result.status}.`
        setExecutionProblem(detail)
        if (result.status === 'failed') surfaceCellFailure(cell, result, detail)
        setToast(result.status === 'interrupted' ? 'Execution interrupted · retained output preserved' : 'Execution failed · details opened in Terminal')
      }
      await persistExecutionManifest(session.root, manifest)
      return result
    } catch (error) {
      if (executionPlanBusyRef.current !== runToken || desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) return undefined
      const interrupted = controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')
      const message = controller.signal.aborted ? 'The run was interrupted.' : error instanceof DOMException ? error.message : normaliseHostFailure(error).message
      updateKernelConsoleStatus(cell.language, interrupted ? 'interrupted' : 'failed')
      if (tracker.snapshot().some((state) => state.cellId === cell.id)) {
        tracker.markStopped(cell.id, interrupted ? 'interrupted' : 'failed', message)
      }
      syncExecutionTracker(tracker)
      if (cell.id === primaryCell?.id && manuscriptEditAllowedRef.current) updateDraftHistory({ cellStatus: interrupted ? 'interrupted' : 'failed' })
      setExecutionProblem(message)
      if (!interrupted) surfaceCellFailure(cell, undefined, message)
      setToast(interrupted ? 'Execution interrupted · retained output preserved' : 'Execution failed · details opened in Terminal')
      return undefined
    } finally {
      if (executionAbortRef.current === controller) executionAbortRef.current = null
      if (executionPlanBusyRef.current === runToken && executionActiveCellRef.current === cell.id) {
        executionActiveCellRef.current = undefined
        executionActiveLanguageRef.current = undefined
        setExecutionActiveCell(undefined)
      }
    }
  }

  const runExecutionCommandTrusted = async ({ command, cells: requestedCells }: PendingExecution) => {
    const session = desktopSessionRef.current
    if (!session || executionPlanBusyRef.current || !manuscriptEditAllowedRef.current || executionTrust.needsReview(session.root)) return
    let checkedSource = manuscriptSourceRef.current
    const projection = cleanExecutionProjection(checkedSource)
    if (!projection.ok) {
      setExecutionProblem('Execution needs a clean Final projection. Resolve overlapping review alternatives before running code.')
      setToast('Execution blocked · resolve overlapping review alternatives')
      return
    }
    const cells = extractExecutableCells(projection.source).cells
    // Code may also have changed locally during discovery, approval or setup.
    if (executableContentChanged(requestedCells, cells)) {
      setExecutionProblem('The code changed before execution. Review the updated cells and run again.')
      return
    }
    const runToken = Symbol()
    const checkRunContext = () => {
      if (executionPlanBusyRef.current !== runToken || desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path
        || !manuscriptEditAllowedRef.current || executionTrust.needsReview(session.root)) {
        throw new DOMException('The project or its editing permissions changed. Previous outputs were retained.', 'AbortError')
      }
      const current = manuscriptSourceRef.current
      if (current === checkedSource) return
      const projected = cleanExecutionProjection(current)
      if (!projected.ok || executableContentChanged(cells, extractExecutableCells(projected.source).cells)) {
        throw new DOMException('The code changed during execution. Previous outputs were retained.', 'AbortError')
      }
      checkedSource = current
    }
    let targets = executionTargets(command, cells)
    if (targets.length === 0) {
      setToast(command.kind === 'above' ? 'There are no executable cells above this cell' : 'No matching executable cells were found')
      return
    }
    executionPlanBusyRef.current = runToken
    setExecutionPlanBusy(true)
    try {
      const tracker = await ensureExecutionTracker(session.root, cells)
      checkRunContext()
      if (command.kind === 'clean-all') {
        setLastRunAll(undefined)
        setExecutionProblem('')
        const previousStates = tracker.snapshot()
        const existingManifests = previousStates.flatMap((state) => state.lastSuccessful ? [state.lastSuccessful] : state.lastAttempt ? [state.lastAttempt] : [])
        const presentation = Object.fromEntries(cells.map((cell) => [cell.id, executionObjectPresentation(cell)]))
        const cleanLanguages = [...new Set(cells.map((cell) => cell.language))]
        for (const language of cleanLanguages) {
          tracker.sessionRestarted(language)
          updateKernelConsoleStatus(language, 'starting')
          noteKernelRestart(language)
        }
        syncExecutionTracker(tracker)
        const outcome = await cleanExecutePortableDocument({
          source: projection.source,
          root: session.root,
          execution: kernelExecution,
          existingManifests,
          presentation,
          requestFactory: async (cell, root) => {
            checkRunContext()
            const request = await executionRequestForCell(cell, root)
            checkRunContext()
            return request
          },
          onLifecycleChange: (states) => {
            if (executionPlanBusyRef.current !== runToken || desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) return
            const previous = new Map(previousStates.map((state) => [state.cellId, state]))
            setExecutionCellStates(states.map((state) => ({
              ...previous.get(state.cellId),
              cellId: state.cellId,
              language: state.language,
              status: state.status === 'succeeded' ? 'current' : state.status,
              ...(state.message ? { reason: state.message } : {}),
            })))
            const active = states.find((state) => state.status === 'running')
            executionActiveCellRef.current = active?.cellId
            executionActiveLanguageRef.current = active?.language
            setExecutionActiveCell(active?.cellId)
            for (const language of cleanLanguages) {
              const languageStates = states.filter((state) => state.language === language)
              const status = languageStates.some((state) => state.status === 'running') ? 'busy'
                : languageStates.some((state) => state.status === 'failed') ? 'failed'
                  : languageStates.some((state) => state.status === 'interrupted') ? 'interrupted'
                    : languageStates.length > 0 && languageStates.every((state) => state.status === 'succeeded') ? 'ready'
                      : 'starting'
              updateKernelConsoleStatus(language, status)
            }
          },
        })
        if (executionPlanBusyRef.current !== runToken || desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) return
        setLastRunAll(outcome.summary)
        syncExecutionTracker(tracker)
        checkRunContext()
        setExecutionResults(Object.fromEntries(outcome.results.map((result) => [result.cellId, result])))
        setExecutionResult(outcome.results.at(-1))
        if (!outcome.ok) {
          for (const result of outcome.results) {
            if (result.status !== 'succeeded') {
              tracker.recordResult(result, cells.findIndex((cell) => cell.id === result.cellId), outcome.cleanRunId)
            }
          }
          const problemCell = outcome.summary.problemCellId
          if (problemCell && !outcome.results.some((result) => result.cellId === problemCell && result.status !== 'succeeded')) {
            tracker.markStopped(problemCell, outcome.summary.interrupted ? 'interrupted' : 'failed', outcome.error ?? 'This cell needs attention.')
          }
          syncExecutionTracker(tracker)
          setExecutionDiagnostics((current) => [
            ...current.filter((diagnostic) => !diagnostic.code.startsWith('execution-clean-')),
            ...outcome.diagnostics.map((diagnostic) => ({ ...diagnostic, code: `execution-clean-${diagnostic.code}` })),
          ])
          setExecutionProblem(outcome.error ?? 'Run all cells did not complete. Previous outputs were retained.')
          setToast(`Run all cells: ${runAllSummaryText(outcome.summary)}. Previous outputs retained.`)
          return
        }

        for (const language of cleanLanguages) updateKernelConsoleStatus(language, 'ready')

        const materializationBase = manuscriptSourceRef.current
        let materializedSource = materializationBase
        for (const result of outcome.results) {
          const materialized = materializeExecutionOutput({ source: materializedSource, cellId: result.cellId, result, presentation: presentation[result.cellId] })
          if (!materialized.ok) {
            syncExecutionTracker(tracker)
            setExecutionDiagnostics((current) => [
              ...current.filter((diagnostic) => !diagnostic.code.startsWith('execution-clean-')),
              ...materialized.diagnostics.map((diagnostic) => ({ ...diagnostic, code: `execution-clean-${diagnostic.code}` })),
            ])
            setExecutionProblem(`Output materialization failed for ${result.cellId}; previous outputs were retained.`)
            setLastRunAll({ ...outcome.summary, problemCellId: result.cellId })
            setToast('The output could not be applied. Previous outputs retained.')
            return
          }
          materializedSource = materialized.source
        }

        const cleanTracker = await ExecutionFreshnessTracker.create(cells, outcome.manifests)
        checkRunContext()
        if (manuscriptSourceRef.current !== materializationBase) {
          setExecutionProblem('The manuscript changed while the results were being prepared. Run all cells again to update its outputs.')
          return
        }
        const certification = cleanTracker.certifyCleanRun(outcome.cleanRunId)
        executionTrackerRef.current = cleanTracker
        executionTrackerRootRef.current = session.root
        executionSequenceRef.current = Math.max(executionSequenceRef.current, cells.length)
        syncExecutionTracker(cleanTracker)
        setCleanRunCertification(certification)
        const parsed = parsePortableDocument(materializedSource, initialDraft)
        const nextDraft = { ...parsed.draft, cellStatus: primaryCell ? 'current' as const : draft.cellStatus }
        replaceManuscriptSource(materializedSource)
        markDraftChanged()
        commitDraftHistory(nextDraft)
        setDiagnostics(parsed.diagnostics)
        setExecutionDiagnostics((current) => current.filter((diagnostic) => !diagnostic.code.startsWith('execution-clean-')))
        setExecutionProblem('')
        for (const language of ['python', 'r', 'julia'] as const) {
          if (cells.some((cell) => cell.language === language)) kernelFreshRef.current[language] = false
        }
        writeRecoverySnapshot(nextDraft, filename, materializedSource)
        setToast(`Run all cells: ${runAllSummaryText(outcome.summary)}.`)
        for (const manifest of outcome.manifests) await persistExecutionManifest(session.root, manifest)
        return
      }
      const requestedLanguages = [...new Set(targets.map((cell) => cell.language))]
      const setup = requestedLanguages.flatMap((language) => kernelFreshRef.current[language]
        ? cells.filter((cell) => cell.language === language && isSetupCell(cell))
        : [])
      targets = [...setup, ...targets.filter((cell) => !setup.some((setupCell) => setupCell.id === cell.id))]
      let completed = 0
      for (const [index, cell] of targets.entries()) {
        tracker.markQueued(cell.id)
        syncExecutionTracker(tracker)
        const result = await executeTrustedCell(cell, tracker, executionSequenceRef.current++, checkRunContext)
        if (!result || result.status !== 'succeeded') break
        completed += 1
        if (isSetupCell(cell)) {
          const remainingSetup = setup.filter((candidate) => candidate.language === cell.language && !targets.slice(0, index + 1).some((done) => done.id === candidate.id))
          if (remainingSetup.length === 0) kernelFreshRef.current[cell.language] = false
        }
      }
      if (completed === targets.length && targets.length > 1) {
        setToast(`${targets.length} cells completed in document order`)
      }
    } catch (error) {
      if (executionPlanBusyRef.current !== runToken || desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) return
      const message = error instanceof DOMException ? error.message : normaliseHostFailure(error).message
      setExecutionProblem(message)
      setToast(message)
    } finally {
      if (executionPlanBusyRef.current === runToken) {
        executionPlanBusyRef.current = undefined
        setExecutionPlanBusy(false)
        executionActiveCellRef.current = undefined
        executionActiveLanguageRef.current = undefined
        setExecutionActiveCell(undefined)
      }
    }
  }

  const requestExecution = async (command: ExecutionCommand) => {
    setCommandOpen(false)
    const session = desktopSessionRef.current
    if (projectSetupRunningRef.current || executionPlanBusyRef.current || !manuscriptEditAllowedRef.current) return
    if (!desktopHost.available || !session) {
      setToast('Code execution is available only in an opened desktop project')
      return
    }
    const projection = cleanExecutionProjection(manuscriptSourceRef.current)
    if (!projection.ok) {
      setExecutionProblem('Execution needs a clean Final projection. Resolve overlapping review alternatives before running code.')
      setToast('Execution blocked · resolve overlapping review alternatives')
      return
    }
    const cells = extractExecutableCells(projection.source).cells
    const targets = executionTargets(command, cells)
    if (targets.length === 0) {
      setToast(command.kind === 'above' ? 'There are no executable cells above this cell' : 'No matching executable cells were found')
      return
    }
    const pending = { command, cells }
    pendingExecutionCommandRef.current = pending
    const inventory = runtimeInventory ?? await discoverExecutionEnvironments()
    if (pending !== pendingExecutionCommandRef.current) return
    if (!inventory || desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) {
      pendingExecutionCommandRef.current = undefined
      return
    }
    const unavailableCells = targets.filter((cell) => !executionEnvironmentAvailable(cell, inventory))
    const unavailable = [...new Set(unavailableCells.map((cell) => cell.language))]
    if (unavailable.length) {
      setSelectedEnvironmentLanguage(unavailable[0])
      await ensureProjectLanguageSetup(unavailable, pending)
      return
    }
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (pending !== pendingExecutionCommandRef.current) return
      if (!trust.trusted) {
        setExecutionTrustPurpose('run')
        setExecutionTrustWarning(trust.warning)
        setExecutionTrustOpen(true)
        return
      }
      pendingExecutionCommandRef.current = undefined
      await runExecutionCommandTrusted(pending)
    } catch (error) {
      if (pending === pendingExecutionCommandRef.current) pendingExecutionCommandRef.current = undefined
      const message = normaliseHostFailure(error).message
      setExecutionProblem(message)
      setToast(message)
    }
  }

  const runCell = async () => {
    const projection = cleanExecutionProjection(manuscriptSourceRef.current)
    if (!projection.ok) {
      setToast('Execution blocked · resolve overlapping review alternatives')
      return
    }
    const cell = extractExecutableCells(projection.source).cells
      .find((candidate) => candidate.id === PRIMARY_EXECUTION_CELL)
      ?? extractExecutableCells(projection.source).cells[0]
    if (!cell) {
      setToast('No explicit executable cell is available')
      return
    }
    await requestExecution({ kind: 'cell', cellId: cell.id })
  }

  const loadJuliaPackagesTrusted = async () => {
    const session = desktopSessionRef.current
    if (!session || juliaPackageBusy) return
    setJuliaPackagesOpen(false)
    setJuliaPackageBusy(true)
    setJuliaPackageProblem('')
    setJuliaEnvironment(undefined)
    const taskId = startSetupActivity(
      'Inspecting the Julia environment',
      'Starting Julia and reading the active project environment…',
      'julia',
    )
    try {
      const environment = await desktopHost.listJuliaPackages(session.root, taskId)
      if (desktopSessionRef.current?.root !== session.root) {
        finishSetupActivity(taskId, 'failed', 'The project changed before the Julia environment check finished.')
        return
      }
      setJuliaEnvironment(environment)
      finishSetupActivity(taskId, 'succeeded', 'The Julia project environment is ready.')
    } catch (error) {
      const message = normaliseHostFailure(error).message
      finishSetupActivity(taskId, 'failed', message)
      setJuliaPackageProblem(message)
    } finally {
      setJuliaPackageBusy(false)
      if (desktopSessionRef.current?.root === session.root) setJuliaPackagesOpen(true)
    }
  }

  const openJuliaPackages = async () => {
    const session = desktopSessionRef.current
    setJuliaPackageProblem('')
    if (!session) {
      setJuliaPackagesOpen(true)
      setJuliaPackageProblem('Julia packages are available after opening a desktop project.')
      return
    }
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (!trust.trusted) {
        setExecutionTrustPurpose('packages')
        setExecutionTrustWarning(trust.warning)
        setExecutionTrustOpen(true)
        return
      }
      await loadJuliaPackagesTrusted()
    } catch (error) {
      setJuliaPackageProblem(normaliseHostFailure(error).message)
    }
  }

  const invalidateJuliaEnvironment = async (taskId?: string) => {
    const session = desktopSessionRef.current
    if (!session) return
    if (taskId) appendSetupActivity(taskId, 'Restarting the shared Julia kernel so the package change is active…\n')
    try {
      await kernelExecution.restart(session.root, 'julia')
      kernelFreshRef.current.julia = true
    } catch {
      // A package change remains valid when no Julia process or kernel exists yet.
    }
    const tracker = executionTrackerRef.current
    if (tracker) {
      tracker.environmentChanged('julia', await sha256(`julia-project-files:${Date.now()}:${Math.random()}`))
      syncExecutionTracker(tracker)
    }
    setCleanRunCertification(undefined)
  }

  const mutateJuliaPackage = async (action: 'add' | 'remove', name: string, showPackageManager = true) => {
    const session = desktopSessionRef.current
    if (!session || juliaPackageBusy) return
    setJuliaPackagesOpen(false)
    setJuliaPackageBusy(true)
    setJuliaPackageProblem('')
    setJuliaEnvironment(undefined)
    const taskId = startSetupActivity(
      `${action === 'add' ? 'Adding' : 'Removing'} ${name}`,
      `${action === 'add' ? 'Installing' : 'Removing'} ${name} in the active Julia project…`,
      'julia',
    )
    try {
      const environment = action === 'add'
        ? await desktopHost.addJuliaPackage({ root: session.root, name }, taskId)
        : await desktopHost.removeJuliaPackage({ root: session.root, name }, taskId)
      if (desktopSessionRef.current?.root !== session.root) {
        finishSetupActivity(taskId, 'failed', 'The project changed before the Julia package task finished.')
        return
      }
      setJuliaEnvironment(environment)
      if (action === 'add') setJuliaPackageName('')
      await invalidateJuliaEnvironment(taskId)
      finishSetupActivity(taskId, 'succeeded', `${name} was ${action === 'add' ? 'installed' : 'removed'} successfully.`)
      setToast(`${name} ${action === 'add' ? 'added to' : 'removed from'} the Julia project environment`)
    } catch (error) {
      const message = normaliseHostFailure(error).message
      finishSetupActivity(taskId, 'failed', message)
      setJuliaPackageProblem(message)
    } finally {
      setJuliaPackageBusy(false)
      if (desktopSessionRef.current?.root === session.root) {
        if (showPackageManager) setJuliaPackagesOpen(true)
        else openExecutionEnvironment('julia')
      }
    }
  }

  const requestJuliaFormatterSetup = async () => {
    const session = desktopSessionRef.current
    if (!session || juliaPackageBusy) return
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (desktopSessionRef.current?.root !== session.root) return
      setProjectExecutionTrust(trust)
      if (!trust.trusted) { await requestProjectExecutionTrust(); return }
      await mutateJuliaPackage('add', 'JuliaFormatter', false)
    } catch (error) { setJuliaPackageProblem(normaliseHostFailure(error).message) }
  }

  const formatCodeCell = async (_cellId: string, language: ExecutionLanguage, code: string, optional = false) => {
    const session = desktopSessionRef.current
    if (!session) {
      setToast('Code formatting is available only in an opened desktop project')
      return undefined
    }
    if (language !== 'julia' && formatterStatuses[language]?.available === false) return undefined
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (!trust.trusted) {
        if (optional) return undefined
        setExecutionTrustPurpose('format')
        setExecutionTrustWarning(trust.warning)
        setExecutionTrustOpen(true)
        setToast(`Trust this project to enable automatic ${runtimeName(language)} formatting`)
        return undefined
      }
      const result = language === 'julia'
        ? await desktopHost.formatJuliaCode({ root: session.root, code })
        : await desktopHost.formatCode({
          root: session.root,
          language,
          executable: runtimeExecutableForKernelSetup(
            selectedKernelForLanguage(language),
            selectedEnvironmentPaths[language],
            runtimeInventory?.executables[language],
          ),
          code,
        })
      return result.code
    } catch (error) {
      const message = normaliseHostFailure(error).message
      if (language !== 'julia') {
        setFormatterStatuses((current) => ({
          ...current,
          [language]: { language, package: language === 'python' ? 'Ruff' : 'styler', available: false },
        }))
      }
      if (!optional) { setExecutionProblem(message); setToast(message) }
      return undefined
    }
  }

  const formatterRequest = (language: Exclude<ExecutionLanguage, 'julia'>) => ({
    root: desktopSessionRef.current?.root ?? '',
    language,
    executable: runtimeExecutableForKernelSetup(
      selectedKernelForLanguage(language),
      selectedEnvironmentPaths[language],
      runtimeInventory?.executables[language],
    ),
  })

  const probeCodeFormatter = async (language: Exclude<ExecutionLanguage, 'julia'>) => {
    const session = desktopSessionRef.current
    if (!session || !formatterRequest(language).executable) return
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (!trust.trusted) return
      const status = await desktopHost.probeCodeFormatter(formatterRequest(language))
      if (desktopSessionRef.current?.root === session.root) {
        setFormatterStatuses((current) => ({ ...current, [language]: status }))
      }
    } catch {
      if (desktopSessionRef.current?.root === session.root) {
        setFormatterStatuses((current) => ({
          ...current,
          [language]: { language, package: language === 'python' ? 'Ruff' : 'styler', available: false },
        }))
      }
    }
  }

  const installCodeFormatterTrusted = async (language: Exclude<ExecutionLanguage, 'julia'>) => {
    const session = desktopSessionRef.current
    if (!session || formatterSetupBusy) return
    const packageName = language === 'python' ? 'Ruff' : 'styler'
    setFormatterSetupBusy(true)
    setExecutionProblem('')
    const taskId = startSetupActivity(
      `Installing ${packageName}`,
      `Installing ${packageName} in the selected ${runtimeName(language)} environment…`,
      language,
    )
    try {
      const status = await desktopHost.installCodeFormatter(formatterRequest(language), taskId)
      if (desktopSessionRef.current?.root !== session.root) {
        finishSetupActivity(taskId, 'failed', 'The project changed before formatter setup finished.')
        return
      }
      setFormatterStatuses((current) => ({ ...current, [language]: status }))
      finishSetupActivity(taskId, 'succeeded', `${packageName} ${status.version ?? ''} is ready.`.trim())
      setToast(`${packageName} is ready · ${runtimeName(language)} cells will format automatically`)
    } catch (error) {
      const message = normaliseHostFailure(error).message
      finishSetupActivity(taskId, 'failed', message)
      setExecutionProblem(message)
      setToast(`${packageName} setup needs attention`)
    } finally {
      setFormatterSetupBusy(false)
      setFormatterSetupLanguage(undefined)
      if (desktopSessionRef.current?.root === session.root) openExecutionEnvironment(language)
    }
  }

  const requestCodeFormatterSetup = async (language: Exclude<ExecutionLanguage, 'julia'>) => {
    const session = desktopSessionRef.current
    if (!session) return
    const request = formatterRequest(language)
    const packageName = language === 'python' ? 'Ruff' : 'styler'
    if (!request.executable) {
      setExecutionProblem(`Select or set up a ${runtimeName(language)} environment before installing ${packageName}.`)
      return
    }
    setFormatterSetupLanguage(language)
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (!trust.trusted) {
        setExecutionTrustPurpose('formatter-setup')
        setExecutionTrustWarning(`${trust.warning} DraftMatter will install ${packageName} into the selected ${runtimeName(language)} environment.`)
        setExecutionTrustOpen(true)
        return
      }
      await installCodeFormatterTrusted(language)
    } catch (error) {
      const message = normaliseHostFailure(error).message
      setExecutionProblem(message)
      setToast(message)
    }
  }

  useEffect(() => {
    if (!executionWorkspaceOpen || !expandedEnvironmentLanguage || expandedEnvironmentLanguage === 'julia' || !projectExecutionTrust?.trusted || !checkedEnvironmentLanguages.includes(expandedEnvironmentLanguage) || formatterSetupBusy) return
    const language = expandedEnvironmentLanguage
    const timeout = window.setTimeout(() => void probeCodeFormatter(language), 100)
    return () => window.clearTimeout(timeout)
  }, [executionWorkspaceOpen, expandedEnvironmentLanguage, projectExecutionTrust?.trusted, checkedEnvironmentLanguages, selectedEnvironmentSetupExecutable, formatterSetupBusy])

  const executeConsoleTrusted = async (language: ExecutionLanguage, code: string) => {
    const session = desktopSessionRef.current
    if (!session) throw new Error('The shared kernel terminal is available only in an opened desktop project.')
    const sequence = ++executionSequenceRef.current
    return kernelExecution.run(session.root, {
      cellId: `console-${language}-${sequence}`,
      language,
      code,
      workingDirectory: session.root,
      attributes: { role: 'console' },
      inputs: [],
    })
  }

  const executeConsole = async (language: ExecutionLanguage, code: string) => {
    const session = desktopSessionRef.current
    if (!session) throw new Error('Open a desktop project before using the shared kernel terminal.')
    if (!kernelSelections[language]) {
      await discoverExecutionEnvironments()
      if (!kernelSelections[language]) {
        setSelectedEnvironmentLanguage(language)
        openExecutionEnvironment(language)
        throw new Error(`No healthy ${runtimeName(language)} Jupyter kernel is selected.`)
      }
    }
    const trust = await executionTrust.executionTrustStatus(session.root)
    if (trust.trusted) return executeConsoleTrusted(language, code)
    return new Promise<NormalizedExecutionResult>((resolve, reject) => {
      pendingConsoleRef.current?.reject(new Error('The previous terminal command was cancelled.'))
      pendingConsoleRef.current = { language, code, resolve, reject }
      setExecutionTrustPurpose('console')
      setExecutionTrustWarning(trust.warning)
      setExecutionTrustOpen(true)
    })
  }

  const cancelExecutionTrust = () => {
    if (executionTrustBusy) return
    if (executionTrustPurpose === 'console') {
      pendingConsoleRef.current?.reject(new Error('Terminal execution was cancelled.'))
      pendingConsoleRef.current = undefined
    }
    if (executionTrustPurpose === 'kernel-setup') setKernelSetupLanguage(undefined)
    if (executionTrustPurpose === 'formatter-setup') setFormatterSetupLanguage(undefined)
    if (executionTrustPurpose === 'project-setup') pendingSetupLanguagesRef.current = []
    pendingExecutionCommandRef.current = undefined
    setExecutionTrustOpen(false)
  }

  const confirmExecutionTrust = async () => {
    const session = desktopSessionRef.current
    if (!session || executionTrustBusy) return
    const command = pendingExecutionCommandRef.current
    setExecutionTrustBusy(true)
    try {
      const trust = await executionTrust.trustProjectForSession(session.root, EXECUTION_TRUST_ACKNOWLEDGEMENT)
      if (!trust.trusted) throw new Error('The project was not trusted for execution.')
      if (desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) {
        pendingSetupLanguagesRef.current = []
        pendingExecutionCommandRef.current = undefined
        return
      }
      rememberProjectTrust(localStorage, session.root)
      setProjectExecutionTrust(trust)
      setExecutionTrustOpen(false)
      if (executionTrustPurpose === 'trust') {
        setToast('Project trusted · choose a language to check or set up')
        return
      }
      if (executionTrustPurpose === 'project-setup') {
        if (command !== pendingExecutionCommandRef.current) return
        const languages = pendingSetupLanguagesRef.current
        pendingSetupLanguagesRef.current = []
        await prepareAndRun(languages, command)
        return
      }
      if (executionTrustPurpose === 'packages') {
        await loadJuliaPackagesTrusted()
        return
      }
      if (executionTrustPurpose === 'format') {
        setToast('Project trusted · supported code cells will format automatically after edits')
        return
      }
      if (executionTrustPurpose === 'formatter-setup') {
        const language = formatterSetupLanguage
        if (language) await installCodeFormatterTrusted(language)
        return
      }
      if (executionTrustPurpose === 'kernel-setup') {
        const language = kernelSetupLanguage
        if (language) await setupKernelIntegrationTrusted(language, runtimeInventory, 'user', kernelSetupExecutable)
        return
      }
      if (executionTrustPurpose === 'console') {
        const pending = pendingConsoleRef.current
        pendingConsoleRef.current = undefined
        if (pending) {
          try {
            pending.resolve(await executeConsoleTrusted(pending.language, pending.code))
          } catch (error) {
            pending.reject(error instanceof Error ? error : new Error(String(error)))
          }
        }
        return
      }
      if (!command || command !== pendingExecutionCommandRef.current) return
      pendingExecutionCommandRef.current = undefined
      await runExecutionCommandTrusted(command)
    } catch (error) {
      const message = normaliseHostFailure(error).message
      if (command === pendingExecutionCommandRef.current) pendingExecutionCommandRef.current = undefined
      if (executionTrustPurpose === 'console') {
        pendingConsoleRef.current?.reject(error instanceof Error ? error : new Error(message))
        pendingConsoleRef.current = undefined
      }
      setExecutionProblem(message)
      setToast(message)
    } finally {
      setExecutionTrustBusy(false)
    }
  }

  const forgetCurrentProjectTrust = async () => {
    const session = desktopSessionRef.current
    if (!session) return
    try {
      const trust = await executionTrust.revokeProjectTrust(session.root)
      if (desktopSessionRef.current?.root === session.root) setProjectExecutionTrust(trust)
      forgetProjectTrust(localStorage, session.root)
      pendingSetupLanguagesRef.current = []
      setToast('Project trust forgotten · DraftMatter will ask before the next setup or execution')
    } catch (error) {
      setToast(normaliseHostFailure(error).message)
    }
  }

  const interruptExecution = async (requestedLanguage?: ExecutionLanguage) => {
    const language = requestedLanguage ?? executionActiveLanguageRef.current ?? primaryCell?.language ?? 'python'
    executionAbortRef.current?.abort()
    try {
      await kernelExecution.interrupt(language)
      updateKernelConsoleStatus(language, 'interrupted')
    } catch (error) {
      updateKernelConsoleStatus(language, 'failed')
      setToast(normaliseHostFailure(error).message)
    }
  }

  const restartExecution = async (requestedLanguage?: ExecutionLanguage) => {
    const session = desktopSessionRef.current
    if (!session) return
    const language = requestedLanguage ?? executionActiveLanguageRef.current ?? primaryCell?.language ?? 'python'
    try {
      const trust = await executionTrust.executionTrustStatus(session.root)
      if (!trust.trusted) {
        setToast('Run a cell and trust this project before restarting its execution environment')
        return
      }
      if (executionActiveLanguageRef.current === language) executionAbortRef.current?.abort()
      const wasStarted = kernelConsoleStatuses[language] !== 'not-started'
      updateKernelConsoleStatus(language, 'starting')
      await kernelExecution.restart(session.root, language)
      kernelFreshRef.current[language] = true
      executionTrackerRef.current?.sessionRestarted(language)
      if (executionTrackerRef.current) syncExecutionTracker(executionTrackerRef.current)
      noteKernelRestart(language)
      updateKernelConsoleStatus(language, wasStarted ? 'ready' : 'not-started')
      setToast(`${runtimeName(language)} kernel restarted`)
    } catch (error) {
      updateKernelConsoleStatus(language, 'failed')
      setToast(normaliseHostFailure(error).message)
    }
  }

  const terminateExecution = async (requestedLanguage?: ExecutionLanguage) => {
    const language = requestedLanguage ?? executionActiveLanguageRef.current ?? primaryCell?.language ?? 'python'
    try {
      if (executionActiveLanguageRef.current === language) executionAbortRef.current?.abort()
      await kernelExecution.terminate(language)
      kernelFreshRef.current[language] = true
      executionTrackerRef.current?.sessionRestarted(language)
      if (executionTrackerRef.current) syncExecutionTracker(executionTrackerRef.current)
      noteKernelRestart(language)
      updateKernelConsoleStatus(language, 'not-started')
      updateDraftHistory({ cellStatus: draft.cellStatus === 'running' ? 'interrupted' : draft.cellStatus })
      setToast(`${runtimeName(language)} kernel terminated`)
    } catch (error) {
      updateKernelConsoleStatus(language, 'failed')
      setToast(normaliseHostFailure(error).message)
    }
  }

  const copyPortableReference = async (label: string) => {
    const reference = `@${label}`
    const copied = await copyPlainText(reference)
    setToast(copied ? `Copied ${reference}` : `Reference · ${reference}`)
  }

  const applyPortableReviewSource = (source: string, message: string) => {
    const nextSource = collaborativeEditorBinding?.publishPortableSource?.(source) ?? source
    if (!collaborativeEditorBinding) structuredEditorRef.current?.applyLocalReviewSource(manuscriptSourceRef.current, nextSource)
    const parsed = parsePortableDocument(nextSource, initialDraft)
    replaceManuscriptSource(nextSource)
    markDraftChanged()
    commitDraftHistory(parsed.draft)
    setDiagnostics(parsed.diagnostics)
    setToast(message)
    return nextSource
  }

  useEffect(() => {
    if (!decisionTargetId) return
    if (!decisionTarget || !manuscriptFileActive || sourceEditing || !canDecideReview) {
      setDecisionTargetId(undefined)
      return
    }
    const leaveReview = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.closest('.sequential-review-actions')) setDecisionTargetId(undefined)
    }
    const cancelShortcut = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.metaKey || event.ctrlKey) setDecisionTargetId(undefined)
    }
    window.addEventListener('pointerdown', leaveReview, true)
    window.addEventListener('focusin', leaveReview, true)
    window.addEventListener('keydown', cancelShortcut, true)
    return () => {
      window.removeEventListener('pointerdown', leaveReview, true)
      window.removeEventListener('focusin', leaveReview, true)
      window.removeEventListener('keydown', cancelShortcut, true)
    }
  }, [decisionTargetId, decisionTarget, manuscriptFileActive, sourceEditing, canDecideReview])

  const decideSuggestion = (changeId: string, action: 'accepted' | 'rejected', advance = false) => {
    if (!canDecideReview || !manuscriptFileActive || sourceEditing) return
    try {
      structuredEditorRef.current?.flushReviewEdits()
      const document = reviewDocument.source === manuscriptSourceRef.current
        ? reviewDocument : parseReviewMarkup(manuscriptSourceRef.current)
      const status = document.changes.find((change) => change.id === changeId)?.status
      if (status !== 'open' && !(status === 'needs-rebase' && action === 'rejected')) {
        setToast('This suggestion has already changed. Review the current wording.')
        return
      }
      const result = decidePortableSuggestion(document, changeId, action, activeReviewAuthor, collaborativeEditorBinding?.review)
      const source = applyPortableReviewSource(result.source, result.message)
      if (result.undo) structuredEditorRef.current?.recordSharedDecision(result.undo)
      if (!advance) return

      // Accepting one alternative can also put other changes into needs-rebase.
      const queue = buildReviewQueue(parseReviewMarkup(source), {
        authorIds: reviewAuthorFilter === 'all' ? undefined : [reviewAuthorFilter],
      })
      const next = nextChangeAfterDecision(reviewQueue, queue, changeId)
      setDecisionTargetId(next?.id)
      setActiveReviewId(next?.id)
      if (next) setRailNavigation({ id: next.id })
      showReviewPanel()
      if (markupView === 'original' || markupView === 'final') setMarkupView('all')
      if (next) {
        requestAnimationFrame(() => {
          if (!structuredEditorRef.current?.scrollToReviewAnchor(next.anchorId)) {
            globalThis.document.getElementById(`review-item-${next.id}`)?.scrollIntoView?.({ block: 'nearest' })
          }
        })
      } else {
        if (globalThis.document.activeElement?.closest('.sequential-review-actions')) {
          reviewOptionsTriggerRef.current?.focus({ preventScroll: true })
        }
        setToast(`${result.message} · No further changes ready for review`)
      }
    } catch (error) {
      setToast(readableError(error))
    }
  }

  const reviewFromToolbar = (action: 'accepted' | 'rejected') => {
    if (decisionTarget) {
      decideSuggestion(decisionTarget.id, action, true)
      return
    }
    const anchor = structuredEditorRef.current?.reviewAnchorAtCaret(new Set(pendingReviewChanges.map(item => item.anchorId)))
    const first = pendingReviewChanges.find(item => item.anchorId === anchor) ?? pendingReviewChanges[0]
    if (!first) return
    if (markupView === 'original' || markupView === 'final') setMarkupView('all')
    setDecisionTargetId(first.id)
    setActiveReviewId(first.id)
    setRailNavigation({ id: first.id })
    showReviewPanel()
    requestAnimationFrame(() => structuredEditorRef.current?.scrollToReviewAnchor(first.anchorId))
  }

  const queueFileExport = (file: GeneratedFileExport) => {
    setExportOpen(false)
    setFileExportProblem('')
    setFileExportBusy(false)
    setPendingFileExport(file)
  }

  const savePendingFileExport = async (filename: string) => {
    if (!pendingFileExport || fileExportBusy) return
    const file = { ...pendingFileExport, suggestedName: filename }
    setFileExportBusy(true)
    setFileExportProblem('')
    try {
      if (desktopHost.available) {
        const result = await desktopHost.saveExportFile({ suggestedName: filename, bytes: Array.from(file.bytes) })
        if (!result) {
          setFileExportBusy(false)
          return
        }
        setToast(`${file.successMessage} · ${result.path}`)
      } else {
        const method = await saveGeneratedFileInBrowser(file)
        if (method === 'cancelled') {
          setFileExportBusy(false)
          return
        }
        setToast(`${file.successMessage}${method === 'download' ? ' · saved through browser downloads' : ''}`)
      }
      setPendingFileExport(undefined)
    } catch (error) {
      setFileExportProblem(normaliseHostFailure(error).message || readableError(error))
      setFileExportBusy(false)
    }
  }

  const download = (kind: 'reviewed' | 'final' | 'original' | 'report') => {
    if (kind === 'reviewed' && (builtInProject || browserProjectImages.length || sharedResources.images.length
      || (!desktopSession && libraryRecords.some(record => record.source !== 'sample')))) {
      void downloadProjectCopy()
      return
    }
    const base = filename.replace(/\.(qmd|md)$/i, '')
    if (kind === 'report') {
      queueFileExport({
        suggestedName: `${base}.review.md`,
        bytes: new TextEncoder().encode(renderReviewReport(manuscriptSource)),
        mimeType: 'text/markdown;charset=utf-8',
        formatLabel: 'review report',
        successMessage: 'Separate review report exported',
      })
      return
    }
    let content: string
    if (kind === 'reviewed') {
      content = manuscriptSource
    } else {
      const projection = projectCurrentManuscriptSource(manuscriptSource, draft, structuredMode, kind)
      if (!projection.ok) {
        setDiagnostics((current) => [
          ...current.filter((diagnostic) => !diagnostic.code.startsWith('final-projection-')),
          ...projection.diagnostics,
        ])
        setExportOpen(false)
        setToast('Final export blocked · resolve the overlapping alternatives')
        return
      }
      content = projection.source
      setDiagnostics((current) => current.filter((diagnostic) => !diagnostic.code.startsWith('final-projection-')))
    }
    queueFileExport({
      suggestedName: kind === 'reviewed' ? filename : `${base}.${kind}.qmd`,
      bytes: new TextEncoder().encode(content),
      mimeType: 'text/markdown;charset=utf-8',
      formatLabel: kind === 'reviewed' ? 'portable manuscript' : `${kind} manuscript projection`,
      successMessage: kind === 'reviewed' ? 'Portable project source exported' : `Clean ${kind} projection exported`,
    })
  }

  const readPublicationAssets = async (source: string, preferLocal = false): Promise<PublicationAsset[]> => {
    const paths = publicationAssetPaths(source)
    if (!paths.length) return []
    if (desktopSession && (preferLocal || !collaborationSessionActive)) {
      const assets = await desktopHost.readProjectAssets(desktopSession.root, paths)
      return assets.map((asset) => ({ path: asset.path, bytes: Uint8Array.from(asset.bytes) }))
    }
    const known = paths.flatMap((path) => {
      const browser = browserProjectImages.find((image) => image.path === path)
      if (browser) return [{ path, bytes: base64ToBytes(browser.base64), mimeType: browser.mimeType }]
      const shared = sharedResources.images.find((image) => image.path === path)
      if (shared) return [{ path, bytes: base64ToBytes(shared.base64), mimeType: shared.mimeType }]
      if (path === 'figures/generated/fig-canopy.svg' && !collaborationLaunch) return [{ path, bytes: new TextEncoder().encode(sampleFigure), mimeType: 'image/svg+xml' }]
      const fixture = builtInProject ? completeExampleProjectFiles.find((file) => file.path === path) : undefined
      return fixture ? [{ path, bytes: new TextEncoder().encode(fixture.content), mimeType: 'image/svg+xml' }] : []
    })
    const missing = paths.filter((path) => !known.some((asset) => asset.path === path))
    return [...known, ...await readBrowserPublicationAssets(missing, window.location.href)]
  }

  const loadSharedProjectResources = async (preferLocal = false): Promise<ProjectResources> => {
    const link = desktopProject?.config.collaboration
    if (desktopSession && link) {
      const { serviceUrl, workspaceId, projectId } = link
      return selectedSyncResources(desktopSession.root, { serviceUrl, workspaceId, projectId }, manuscriptSource, desktopSession.path)
    }
    const assets = await readPublicationAssets(manuscriptSource, preferLocal)
    return { images: assets.map((asset) => sharedImage(asset.path, asset.bytes)), citations: libraryRecords }
  }

  const downloadProjectCopy = async () => {
    try {
      const files = new Map<string, string | Uint8Array>()
      if (builtInProject) {
        for (const file of completeExampleProjectFiles) files.set(file.path, file.content)
        for (const run of exampleRuns(builtInProject)) files.set(run.path, serializeExecutionManifest(run.manifest))
      }
      for (const image of [...browserProjectImages, ...sharedResources.images]) files.set(image.path, base64ToBytes(image.base64))
      for (const asset of await readPublicationAssets(manuscriptSource)) files.set(asset.path, asset.bytes)
      const bibliography = libraryRecords.length ? {
        path: DEFAULT_ACQUISITION_BIBLIOGRAPHY,
        content: referenceJson(libraryRecords),
      } : undefined
      const source = bibliography ? prepareCollaborationCheckpointSource(manuscriptSource, libraryRecords, canonicalBibliographyPath(filename)) : manuscriptSource
      queueFileExport({
        suggestedName: `${filename.replace(/\.(qmd|md)$/i, '')}.project.zip`,
        bytes: createPortableProjectBundle({ projectName, manuscriptPath: filename, source, files: [...files].map(([path, content]) => ({ path, content })), bibliography, citationStyle, citationLocale }),
        mimeType: 'application/zip',
        formatLabel: 'project with figures and references',
        successMessage: 'Project copy downloaded · extract the ZIP and open its folder in DraftMatter desktop',
      })
    } catch (error) { setToast(`The project copy could not be prepared: ${readableError(error)}`) }
  }
  const applySharedProjectResources = (resources: ProjectResources) => {
    setSharedResources(resources)
    setCitations((current) => {
      const incoming = new Map(resources.citations.map((record) => [record.citekey, record]))
      const merged = [...current.filter((record) => !incoming.has(record.citekey)), ...resources.citations]
      return JSON.stringify(current) === JSON.stringify(merged) ? current : merged
    })
  }

  const freshPublicationProblem = async (source: string) => {
    if (!requireFreshPublication) return undefined
    return publicationFreshnessSnapshotProblem(source, executionCellStates)
  }

  const exportPublication = async (kind: 'html' | 'pdf' | 'zenodo') => {
    const projection = projectPublicationSource(structuredMode ? manuscriptSource : reviewedProjection(draft))
    if (!projection.ok) {
      setDiagnostics((current) => [
        ...current.filter((diagnostic) => !diagnostic.code.startsWith('final-projection-')),
        ...projection.diagnostics,
      ])
      setExportOpen(false)
      setToast('Publication export blocked · resolve the overlapping alternatives')
      return
    }
    const freshnessProblem = await freshPublicationProblem(projection.source)
    if (freshnessProblem) {
      setExportOpen(false)
      setToast(`Publication export blocked · ${freshnessProblem}`)
      return
    }
    try {
      const [assets, formatted] = await Promise.all([readPublicationAssets(projection.source), preparePublicationCitations(projection.source, structuredClone(citations), citationStyle, citationLocale)])
      const assetProblem = requireFreshPublication ? await publicationAssetFreshnessProblem(assets, executionCellStates) : undefined
      if (assetProblem) throw new Error(assetProblem)
      const html = renderNativeHtmlExport(projection.source, { title: draft.title, ...formatted, assets, requireAssets: true, lineNumbers: true, passive: kind !== 'html' })
      const base = filename.replace(/\.(qmd|md)$/i, '')
      if (kind === 'zenodo') {
        const metadata = parsePublicationMetadata(projection.source)
        const byline = buildPublicationByline(metadata.authorDetails, metadata.authors)
        if (!byline.authors.length) throw new Error('Add an author before publishing.')
        const resources = new Map<string, string | Uint8Array>()
        if (builtInProject) {
          for (const file of completeExampleProjectFiles) resources.set(file.path, file.content)
          resources.set('references.json', completeExampleReferences)
        }
        for (const image of [...browserProjectImages, ...sharedResources.images]) resources.set(image.path, base64ToBytes(image.base64))
        for (const asset of assets) resources.set(asset.path, asset.bytes)
        if (libraryRecords.length) resources.set(DEFAULT_ACQUISITION_BIBLIOGRAPHY, exportBibliography(libraryRecords, 'json'))
        const files = await publicationFiles({ manuscript: desktopSession?.path ?? filename, source: projection.source, root: desktopSession?.root, remote: collaborationFileService, resources, renderedAssets: assets })
        setSandboxPaper({ files, pending: projection.pending.map(({ id, anchorId }) => ({ id, anchorId })), publishedDoi: metadata.preprintDoi, previousVersionDoi: metadata.previousVersionDoi, title: metadata.title || draft.title, authors: byline.authors.map(({ name, affiliations, orcid }) => ({ name, affiliations, orcid })), html })
        setExportOpen(false)
        return
      }
      if (kind === 'html') queueFileExport({
        suggestedName: `${base}.html`,
        bytes: new TextEncoder().encode(html),
        mimeType: 'text/html;charset=utf-8',
        formatLabel: 'clean HTML document',
        successMessage: 'Clean native HTML exported',
      })
      else await printNativeHtml(html, isTauri() ? () => invoke('print_publication') : undefined)
      if (kind === 'pdf') {
        setExportOpen(false)
        setToast('System print dialog opened · choose Save as PDF, its folder, and file name')
      }
    } catch (error) {
      setExportOpen(false)
      setToast(`Export blocked · ${readableError(error)}`)
    }
  }

  const exportDocx = async () => {
    const projection = projectCurrentManuscriptSource(manuscriptSource, draft, structuredMode, 'final')
    if (!projection.ok) {
      setExportOpen(false)
      setToast('DOCX export blocked · resolve the overlapping alternatives')
      return
    }
    const freshnessProblem = await freshPublicationProblem(projection.source)
    if (freshnessProblem) {
      setExportOpen(false)
      setToast(`DOCX export blocked · ${freshnessProblem}`)
      return
    }
    try {
      const [images, formatted] = await Promise.all([readPublicationAssets(projection.source), preparePublicationCitations(projection.source, structuredClone(citations), citationStyle, citationLocale)])
      const assetProblem = requireFreshPublication ? await publicationAssetFreshnessProblem(images, executionCellStates) : undefined
      if (assetProblem) throw new Error(assetProblem)
      const assets = await preparePublicationAssetsForDocx(images, projection.source)
      const result = renderDocxExport(projection.source, { ...formatted, assets, requireAssets: true })
      const base = filename.replace(/\.(qmd|md)$/i, '')
      queueFileExport({
        suggestedName: `${base}.docx`,
        bytes: result.bytes,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        formatLabel: 'clean Word document',
        successMessage: result.diagnostics.length
          ? `Clean DOCX exported · ${result.diagnostics.length} figure note${result.diagnostics.length === 1 ? '' : 's'} retained as path references`
          : 'Clean DOCX exported',
      })
    } catch (error) {
      setExportOpen(false)
      setToast(`DOCX export blocked · ${readableError(error)}`)
    }
  }

  const openExternalExport = async () => {
    if (!desktopSession) {
      setExportOpen(false)
      setToast('Pandoc and Quarto exports are available for desktop project folders')
      return
    }
    const projection = projectCurrentManuscriptSource(manuscriptSource, draft, structuredMode, 'final')
    if (!projection.ok) {
      setExportOpen(false)
      setToast('External export blocked · resolve the overlapping alternatives')
      return
    }
    const freshnessProblem = await freshPublicationProblem(projection.source)
    if (freshnessProblem) {
      setExportOpen(false)
      setToast(`External export blocked · ${freshnessProblem}`)
      return
    }
    setExternalExportSource(projectComputationsForPublication(projection.source))
    setExportOpen(false)
  }

  const openSubmissionPreparation = async () => {
    const projection = projectCurrentManuscriptSource(manuscriptSource, draft, structuredMode, 'final')
    if (!projection.ok) {
      setDiagnostics((current) => [
        ...current.filter((diagnostic) => !diagnostic.code.startsWith('final-projection-')),
        ...projection.diagnostics,
      ])
      setExportOpen(false)
      setToast('Submission preparation blocked · resolve the overlapping alternatives')
      return
    }
    const freshnessProblem = await freshPublicationProblem(projection.source)
    if (freshnessProblem) {
      setExportOpen(false)
      setToast(`Submission preparation blocked · ${freshnessProblem}`)
      return
    }
    setDiagnostics((current) => current.filter((diagnostic) => !diagnostic.code.startsWith('final-projection-')))
    try {
      const records = structuredClone(citations)
      const [formatted, assets] = await Promise.all([preparePublicationCitations(projection.source, records, citationStyle, citationLocale), readPublicationAssets(projection.source)])
      const assetProblem = requireFreshPublication ? await publicationAssetFreshnessProblem(assets, executionCellStates) : undefined
      if (assetProblem) throw new Error(assetProblem)
      setSubmissionReferences({ records, ...formatted, assets })
      setSubmissionExportSource(projectComputationsForPublication(projection.source))
      setExportOpen(false)
    } catch (error) { setToast(`Submission preparation blocked · ${readableError(error)}`) }
  }

  const openProjectFiles = () => {
    setGitPanelOpen(false)
    setProjectFilesOpen(true)
    setLeftPanelOpen(true)
  }

  const toggleNavigationPanel = (files: boolean) => {
    if (!files) fileWorkspaceRef.current?.showManuscript()
    setLeftPanelOpen(findOpen || !leftPanelOpen || gitPanelOpen || projectFilesOpen !== files)
    setFindOpen(false)
    setGitPanelOpen(false)
    setProjectFilesOpen(files)
  }

  const showReviewPanel = () => {
    fileWorkspaceRef.current?.showManuscript()
    setFocusMode(false)
    setRightPanelOpen(true)
  }

  const setTrackedChangesDisplay = (display: MarkupView) => {
    setMarkupView(display)
    if (display === 'simple' && !isPhone) showReviewPanel()
  }

  const toggleTrackChanges = () => {
    if (!canSuggestReview || !structuredMode) return
    const enabled = !suggestionMode
    setSuggestionMode(enabled)
    if (enabled) {
      setMarkupView('all')
      if (isPhone) setPhoneEditing(true)
      else showReviewPanel()
      setToast('Track changes on · additions and deletions will be proposed for review')
    } else setToast('Track changes off · edits apply directly')
  }

  const openReviewContextMenu = (selection: StructuredReviewSelection | null, point: { x: number; y: number; hasSelection: boolean; blockId?: string }) => {
    setStructuredReviewSelection(selection)
    setReviewContextMenu({ selection, ...point })
  }

  const addCommentToSelection = (selection: StructuredReviewSelection, range?: Range) => {
    if (!canCommentReview) return
    // Keep the passage when tapping the reply field collapses the iOS selection.
    phoneCommentTarget.current = selection
    setPhoneReviewId(undefined)
    commentRangeRef.current = range ?? null
    const editor = editorAreaRef.current
    const rect = range?.getBoundingClientRect()
    if (selection.proposalTarget) structuredEditorRef.current?.flushReviewEdits()
    setComposerAnchorTop(editor && rect ? Math.max(8, rect.top + editor.scrollTop - editor.getBoundingClientRect().top) : undefined)
    setStructuredReviewSelection(selection)
    setReviewContextMenu(undefined)
    setCommentComposerOpen(true)
    setRailNavigation({ id: 'new-comment' })
    showReviewPanel()
    if (markupView === 'original' || markupView === 'final') setMarkupView('all')
    setOpenCommentRequest((request) => request + 1)
  }

  const addCommentFromContextMenu = () => {
    if (!reviewContextMenu || !('selection' in reviewContextMenu) || !reviewContextMenu.selection) return
    const native = window.getSelection()
    const range = native?.rangeCount && !native.isCollapsed ? native.getRangeAt(0).cloneRange() : undefined
    addCommentToSelection(reviewContextMenu.selection, range)
  }

  const selectReviewItem = (id: string | undefined) => {
    setActiveReviewId(id)
    const anchorId = allReviewQueue.find((item) => item.id === id)?.anchorId
    if (!anchorId || markupView === 'original' || markupView === 'final') return
    requestAnimationFrame(() => structuredEditorRef.current?.scrollToReviewAnchor(anchorId))
  }

  const selectReviewAnchor = (anchorId: string, reviewId?: string, toggle = false) => {
    if (toggle && rightPanelOpen && !focusMode && reviewId === activeReviewId && reviewId === focusedThreadId) {
      const card = globalThis.document.getElementById(`review-item-${reviewId}`)
      const viewport = card?.closest('.review-scroll')?.getBoundingClientRect()
      const bounds = card?.getBoundingClientRect()
      if (viewport && bounds && bounds.top >= viewport.top && bounds.top + 32 <= viewport.bottom) {
        setFocusedThreadId(undefined)
        setRightPanelOpen(false)
        return
      }
    }
    showReviewPanel()
    const candidates = reviewQueue.filter((item) => item.anchorId === anchorId)
    const id = reviewId ?? candidates.find((candidate) => candidate.id === activeReviewId)?.id ?? candidates[0]?.id
    if (!id) return
    if (isPhone) setPhoneReviewId(id)
    setActiveReviewId(id)
    setFocusedThreadId(id)
    setRailNavigation({ id })
  }

  const closePhoneReview = () => {
    setRightPanelOpen(false)
    setPhoneReviewId(undefined)
    setFocusedThreadId(undefined)
    setActiveReviewId(undefined)
    setRailNavigation(undefined)
    setCommentComposerOpen(false)
  }

  const addPhoneComment = () => {
    if (!structuredReviewSelection) return
    const native = window.getSelection()
    const range = native?.rangeCount && !native.isCollapsed ? native.getRangeAt(0).cloneRange() : undefined
    addCommentToSelection(structuredReviewSelection, range)
  }

  const liveDocumentSwitchBlocked = () => {
    if (!collaborationSessionActiveRef.current) return false
    setCollaborationOpen(true)
    setToast('Leave the live session before opening another manuscript. Your current changes stay in this shared draft.')
    return true
  }

  const openPortableFile = async (file: File, options: PortableFileOpenOptions = {}): Promise<boolean> => {
    if (liveDocumentSwitchBlocked()) return false
    if (!/\.(qmd|md)$/i.test(file.name)) {
      setToast('Choose a Markdown or Quarto manuscript (.md or .qmd)')
      return false
    }
    if (file.size > 5 * 1024 * 1024) {
      setToast('Manuscripts larger than 5 MB are not opened')
      return false
    }

    const source = workingReviewSource(await file.text())
    const parsed = parsePortableDocument(source, initialDraft)
    const nextName = file.name.replace(/\.(qmd|md)$/i, '')
    const cacheResult = readCitationCache(localStorage, `browser:${file.name}`)
    const executionTracker = await ExecutionFreshnessTracker.create(parsed.executableCells, exampleRuns(options.builtInProject).map(run => run.manifest))
    if (!await flushDraftBeforeLeave()) return false
    const previousRevision = draftRevisionRef.current
    await resetKernelSessions()
    if (draftRevisionRef.current !== previousRevision) {
      setToast('The manuscript changed while opening the file. Open it again after finishing your edit.')
      return false
    }
    replaceDesktopSession(null)
    setDesktopProject(null)
    browserAssetScopeRef.current = crypto.randomUUID()
    setBrowserAssetScope(browserAssetScopeRef.current)
    setSharedResources({ images: [], citations: [] })
    setDismissedInitialCollaboration(true)
    setLinkedCollaborationLaunch(null)
    executionAbortRef.current?.abort()
    executionAbortRef.current = null
    executionManifestHashRef.current.clear()
    executionTrackerRef.current = executionTracker
    executionTrackerRootRef.current = `browser:${file.name}`
    executionSequenceRef.current = 0
    executionPlanBusyRef.current = undefined
    pendingExecutionCommandRef.current = undefined
    executionActiveCellRef.current = undefined
    executionActiveLanguageRef.current = undefined
    setExecutionResult(undefined)
    setExecutionResults({})
    setLastRunAll(undefined)
    setVerifiedRun(undefined)
    setExecutionCellStates(executionTracker.snapshot())
    setCleanRunCertification(undefined)
    setExecutionPlanBusy(false)
    setExecutionActiveCell(undefined)
    setExecutionDiagnostics([])
    setExecutionProblem('')
    setRuntimeInventory(undefined)
    setCheckedEnvironmentLanguages([])
    setRuntimeDiscoveryState('idle')
    setExpandedEnvironmentLanguage(undefined)
    setExecutionTrustOpen(false)
    citationLockRef.current = buildCitationLock(options.citations ?? [])
    citationLockHashRef.current = null
    citationLockSavedContentRef.current = null
    citationLockLoadDiagnosticsRef.current = []
    citationLockSaveBlockedRef.current = false
    setCitationLockDiagnostics([])
    setCitationLockHostDiagnostics([])
    citationCacheRef.current = cacheResult.cache
    citationCacheHashRef.current = null
    citationCacheSavedContentRef.current = null
    citationCacheSaveBlockedRef.current = false
    citationBibliographyRef.current = { path: DEFAULT_ACQUISITION_BIBLIOGRAPHY, hash: null }
    setCitationCacheDiagnostics([])
    if (options.citations) setCitations(options.citations)
    else setCitations((current) => hydrateCitationsFromCache(current, cacheResult.cache))
    if (options.bibliographyDiagnostics) setBibliographyDiagnostics(options.bibliographyDiagnostics)
    desktopSaveBlockedRef.current = false
    resetDraftRevision()
    replaceBuiltInProject(options.builtInProject ?? null)
    initialBrowserAuthorApplied.current = true
    replaceManuscriptSource(source)
    setStructuredMode(true)
    resetDraftHistory(parsed.draft)
    setFilename(file.name)
    setProjectName(options.projectName ?? nextName.replaceAll(/[-_]+/g, ' '))
    if (options.citationStyle) setCitationStyle(options.citationStyle)
    if (options.citationLocale) setCitationLocale(options.citationLocale)
    setDiagnostics(parsed.diagnostics)
    setProjectMenuOpen(false)
    setSaveState('saved')
    const recoveryAvailable = writeRecoverySnapshot(parsed.draft, file.name, source, undefined, undefined,
      { kind: 'browser', browserAssetScope: browserAssetScopeRef.current, documentPath: file.name }) !== null
    const warnings = parsed.diagnostics.filter((item) => item.level !== 'info').length
    setToast(options.successMessage
      ?? `${warnings ? `Opened ${file.name} · ${warnings} check${warnings === 1 ? '' : 's'} to review` : `Opened ${file.name}`}${recoveryAvailable ? '' : ' · local recovery unavailable'}`)
    return true
  }

  const openCompleteExample = async (startTour = true) => {
    if (liveDocumentSwitchBlocked()) return
    if (projectBusy) return
    setProjectBusy(true)
    try {
      const opened = await openPortableFile({
        name: COMPLETE_EXAMPLE_FILENAME,
        size: new TextEncoder().encode(inspectableExample.source).byteLength,
        text: async () => inspectableExample.source,
      } as File, {
        projectName: COMPLETE_EXAMPLE_PROJECT_NAME,
        citations: inspectableExample.citations,
        bibliographyDiagnostics: inspectableExample.bibliography.diagnostics,
        citationStyle: 'draftmatter-author-date',
        citationLocale: 'en-US',
        builtInProject: 'inspectable-paper',
        successMessage: 'Opened the complete example · editable browser copy',
      })
      if (opened) setExampleTourOpen(startTour && (!isPhone || new URLSearchParams(location.search).get('tour') === '1'))
    } catch (error) {
      setToast(`Could not open the complete example · ${readableError(error)}`)
    } finally {
      setProjectBusy(false)
    }
  }

  useEffect(() => {
    if (initialExperience !== 'complete-example' || initialExperienceOpenedRef.current) return
    initialExperienceOpenedRef.current = true
    // The desktop handoff loads the example only to create or reopen a working copy.
    const openingCopy = desktopHost.available && new URLSearchParams(location.search).get('copy') === '1'
    void openCompleteExample(startExampleTour && !openingCopy)
  // This is a one-time route intent; opening the example updates the editor state itself.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialExperience])

  const applyDesktopProject = async (project: ProjectSnapshot, announce = true, selectedPath?: string, remember = true, reloadDisk = false) => {
    if (liveDocumentSwitchBlocked()) return false
    if (fileWorkspaceRef.current && !fileWorkspaceRef.current.canLeave()) return false
    const mainPath = resolveMainDocument(project, selectedPath)
    if (!mainPath) {
      if (selectedPath !== undefined) throw new Error(`The selected manuscript is unavailable in this folder: ${selectedPath}`)
      if (project.documents.length > 1) {
        setPendingProject({ project, announce })
        setProjectMenuOpen(false)
        return
      }
      throw new Error('This folder does not contain a Markdown or Quarto manuscript.')
    }

    if (!reloadDisk && (desktopSessionRef.current || sourceEditing || draftRevisionRef.current !== 0) && !await flushDraftBeforeLeave()) return false
    const previousRevision = draftRevisionRef.current
    const document = await desktopHost.readDocument(project.root, mainPath)
    const bibliographyPaths = desktopBibliography(project, document.content, mainPath).paths
    const bibliographyHashes = new Map<string, string | undefined>(bibliographyPaths.map(path => [path, undefined]))
    const [projectBibliography, lockSnapshot, cacheSnapshot, manifestSnapshots] = await Promise.all([
      loadProjectBibliographies(
        bibliographyPaths,
        async (path) => {
          const file = await desktopHost.readBibliography(project.root, path)
          bibliographyHashes.set(path, file.hash)
          return file.content
        },
      ),
      desktopHost.readCitationLock(project.root),
      desktopHost.readCitationCache(project.root).catch(() => null),
      desktopHost.readExecutionManifests(project.root).catch(() => []),
    ])
    const displayName = mainPath.split('/').at(-1) ?? mainPath
    const openedSource = workingReviewSource(document.content)
    const parsed = parsePortableDocument(openedSource, { ...initialDraft, title: displayName })
    const manifestResults = manifestSnapshots.map((snapshot) => ({ snapshot, ...parseExecutionManifest(snapshot.content) }))
    const validManifests = manifestResults.flatMap(({ manifest }) => manifest ? [manifest] : [])
    const executionTracker = await ExecutionFreshnessTracker.create(parsed.executableCells, validManifests)
    const cleanRunIds = new Set(validManifests.map((manifest) => manifest.cleanRunId).filter((value): value is string => Boolean(value)))
    if (cleanRunIds.size === 1 && validManifests.length === parsed.executableCells.length) {
      executionTracker.certifyCleanRun([...cleanRunIds][0])
    }
    const manifestDiagnostics: DocumentDiagnostic[] = manifestResults.flatMap(({ snapshot, error }) => error ? [{
      code: `execution-manifest-${snapshot.path}`,
      level: 'warning' as const,
      message: `${snapshot.path} was ignored: ${error}`,
    }] : [])
    const primaryManifestResult = manifestResults.find((result) => result.manifest?.cellId === PRIMARY_EXECUTION_CELL)
    const primaryManifest = primaryManifestResult?.manifest
    const primaryCell = parsed.executableCells.find((cell) => cell.id === PRIMARY_EXECUTION_CELL)
    const matchingManifest = primaryManifest && primaryCell && primaryManifest.codeHash === await sha256(primaryCell.source)
      ? primaryManifest
      : undefined
    const openedDraft: DraftState = {
      ...parsed.draft,
      cellStatus: matchingManifest
        ? matchingManifest.status === 'succeeded' ? 'current' : matchingManifest.status === 'interrupted' ? 'interrupted' : 'failed'
        : 'stale',
    }
    const cacheResult = cacheSnapshot
      ? parseCitationCache(cacheSnapshot.content)
      : readCitationCache(localStorage, project.root)
    const projectCitations = hydrateCitationsFromCache(projectBibliography.records, cacheResult.cache)
    const lockResult = lockSnapshot
      ? parseCitationLock(lockSnapshot.content)
      : { lock: buildCitationLock([]), diagnostics: [] }
    const projectLock = buildCitationLock(projectCitations.filter((record) => record.source !== 'sample'), lockResult.lock)
    await resetKernelSessions()
    if (!reloadDisk && draftRevisionRef.current !== previousRevision) {
      setToast('The manuscript changed while opening the project. Open it again after finishing your edit.')
      return false
    }
    if (selectedPath !== undefined || mainPath !== project.config.mainDocument) project = await desktopHost.setMainDocument(project.root, mainPath)
    pendingSetupLanguagesRef.current = []
    if (desktopSessionRef.current?.root !== project.root || desktopSessionRef.current.path !== mainPath) {
      setOutlineQuery('')
      setStructuredOutline([])
      setActiveOutlineId(undefined)
    }
    setSourceEditing(false)
    setSourceOpen(false)
    setStructuredCitationSelection(null)
    setCitationOpen(false)
    setStructuredReviewSelection(null)
    setActiveReviewId(undefined)
    setSelectedKernelNames(executionKernelNamesFromProject(project.config.execution))
    setSelectedEnvironmentPaths(Object.fromEntries((['python', 'r', 'julia'] as const).flatMap((language) => {
      const environment = project.config.execution?.[language]?.environment
      return environment ? [[language, environment]] : []
    })))
    desktopSaveBlockedRef.current = false
    setSaveProblem('')
    executionAbortRef.current?.abort()
    executionAbortRef.current = null
    executionManifestHashRef.current = new Map(manifestResults.flatMap(({ snapshot, manifest }) => manifest ? [[manifest.cellId, snapshot.hash] as const] : []))
    executionTrackerRef.current = executionTracker
    executionTrackerRootRef.current = project.root
    executionSequenceRef.current = Math.max(0, ...validManifests.map((manifest) => manifest.sequence + 1))
    executionPlanBusyRef.current = undefined
    pendingExecutionCommandRef.current = undefined
    executionActiveCellRef.current = undefined
    executionActiveLanguageRef.current = undefined
    setExecutionResult(undefined)
    setExecutionResults({})
    setLastRunAll(undefined)
    setVerifiedRun(undefined)
    setExecutionCellStates(executionTracker.snapshot())
    setCleanRunCertification(executionTracker.cleanRunCertification())
    setExecutionPlanBusy(false)
    setExecutionActiveCell(undefined)
    setExecutionDiagnostics(manifestDiagnostics)
    setExecutionProblem('')
    setRuntimeInventory(undefined)
    setCheckedEnvironmentLanguages([])
    setRuntimeDiscoveryState('idle')
    setExpandedEnvironmentLanguage(undefined)
    setExecutionTrustOpen(false)
    resetDraftRevision()
    citationLockRef.current = projectLock
    citationLockHashRef.current = lockSnapshot?.hash ?? null
    citationLockSavedContentRef.current = lockSnapshot?.content ?? null
    citationLockLoadDiagnosticsRef.current = lockResult.diagnostics
    citationLockSaveBlockedRef.current = lockResult.diagnostics.some((diagnostic) => diagnostic.level === 'error')
    citationCacheRef.current = cacheResult.cache
    citationCacheHashRef.current = cacheSnapshot?.hash ?? null
    citationCacheSavedContentRef.current = cacheSnapshot ? serializeCitationCache(cacheResult.cache) : null
    citationCacheSaveBlockedRef.current = false
    bibliographyHashesRef.current = bibliographyHashes
    const acquisitionPath = DEFAULT_ACQUISITION_BIBLIOGRAPHY
    citationBibliographyRef.current = {
      path: acquisitionPath,
      hash: bibliographyHashes.get(acquisitionPath) ?? project.bibliographies.find((entry) => entry.path === acquisitionPath)?.hash ?? null,
    }
    replaceBuiltInProject(null)
    setSharedResources({ images: [], citations: [] })
    setDismissedInitialCollaboration(true)
    setLinkedCollaborationLaunch(null)
    replaceDesktopSession({ root: project.root, path: mainPath, hash: document.hash, savedRevision: 0 })
    setDesktopProject(project)
    setAwaitingDesktopLaunch(false)
    initialBrowserAuthorApplied.current = true
    replaceManuscriptSource(openedSource)
    setStructuredMode(true)
    resetDraftHistory(openedDraft)
    setFilename(displayName)
    setProjectName(project.config.name)
    setCitationStyle(project.config.citationStyle)
    setCitationLocale(project.config.citationLocale)
    setCitationPreferenceDiagnostics([])
    setDiagnostics(parsed.diagnostics)
    setCitations(projectCitations)
    setBibliographyDiagnostics(projectBibliography.diagnostics)
    setCitationLockDiagnostics([
      ...lockResult.diagnostics,
      ...diagnoseCitationLock(projectCitations, openedDraft.citationKeys, projectLock),
    ])
    setCitationLockHostDiagnostics([])
    setCitationCacheDiagnostics([])
    setProjectMenuOpen(false)
    setPendingProject(null)
    setSaveState('saved')
    if (remember) {
      localStorage.setItem(LAST_PROJECT_ROOT_KEY, project.root)
      rememberLocalProject(localStorage, project)
    }
    writeRecoverySnapshot(openedDraft, displayName, openedSource, undefined, undefined,
      { kind: 'desktop', projectRoot: project.root, documentPath: mainPath })
    if (announce) {
      const sourceCount = projectBibliography.records.length
      setToast(`Opened ${project.config.name} · ${mainPath}${sourceCount ? ` · ${sourceCount} project source${sourceCount === 1 ? '' : 's'}` : ''}`)
    }
    return true
  }

  useEffect(() => {
    if (!desktopProjectLaunch || desktopProjectOpenedRef.current === desktopProjectLaunch.root) return
    desktopProjectOpenedRef.current = desktopProjectLaunch.root
    setProjectBusy(true)
    void applyDesktopProject(desktopProjectLaunch, false, selectedManuscriptPath).catch((error) => {
      setOpenProblem(normaliseHostFailure(error).message)
    }).finally(() => setProjectBusy(false))
  // This route-owned project is opened once; applyDesktopProject owns subsequent editor state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktopProjectLaunch, selectedManuscriptPath])

  useEffect(() => {
    if (!startCollaborationOnMount || !desktopProject || desktopProject.config.collaboration) return
    setStartCollaborationOpen(true)
  }, [desktopProject, startCollaborationOnMount])

  useEffect(() => {
    const link = desktopProject?.config.collaboration
    if (!link || (collaborationLaunch && !dismissedInitialCollaboration) || linkedCollaborationLaunch || collaborationSession?.state !== 'ready') return
    if (collaborationSession.serviceUrl !== link.serviceUrl) return
    const launch = collaborationSession.launchFor(link.workspaceId, link.projectId, { canBootstrap: false })
    if (!launch) return
    setLinkedCollaborationLaunch(launch)
    setCollaborationOpen(true)
  }, [collaborationLaunch, dismissedInitialCollaboration, collaborationSession, desktopProject?.config.collaboration, linkedCollaborationLaunch])

  const acceptStartedCollaboration = ({ project, launch }: StartCollaborationResult) => {
    setDesktopProject(project)
    rememberLocalProject(localStorage, project)
    setLinkedCollaborationLaunch(launch)
    setCollaborationOpen(true)
  }

  const keepLocalProjectSeparate = async () => {
    if (!desktopProject) return
    try {
      const updated = await desktopHost.setCollaborationLink(desktopProject.root, null)
      setDesktopProject(updated)
      rememberLocalProject(localStorage, updated)
      setLinkedCollaborationLaunch(null)
      setStartCollaborationOpen(false)
      setToast('The local project remains separate. No manuscript content was overwritten.')
    } catch (error) {
      setToast(`Could not remove the collaboration link · ${readableError(error)}`)
    }
  }

  const openDesktopProject = async (knownRoot?: string, announce = true, reloadDisk = false) => {
    if (liveDocumentSwitchBlocked()) return
    if (!desktopHost.available || projectBusy) return
    setProjectBusy(true)
    try {
      const root = knownRoot ?? await desktopHost.pickProjectFolder()
      if (!root) return
      await applyDesktopProject(await desktopHost.openProject(root), announce, undefined, true, reloadDisk)
    } catch (error) {
      const failure = normaliseHostFailure(error)
      if (knownRoot) localStorage.removeItem(LAST_PROJECT_ROOT_KEY)
      setToast(failure.message)
    } finally {
      setProjectBusy(false)
    }
  }

  const initializeProjectGit = async () => {
    const session = desktopSessionRef.current
    if (!session || projectBusy || gitOperationRunningRef.current) throw new Error('Finish the current project operation before initializing Git.')
    gitOperationRunningRef.current = true
    setProjectBusy(true)
    setProjectMenuOpen(false)
    try {
      if (!await flushDraftBeforeLeave()) throw new Error('Save the manuscript and edited file tabs before preparing the first Git commit.')
      const plan = await desktopHost.gitInitializationPlan(session.root)
      if (desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) return
      if (plan.hasCommits) throw new Error('This repository already has commits. Use the Git panel to commit selected changes.')
      const suggestedPaths = [session.path]
      const notices: string[] = []
      try { suggestedPaths.push(...referencedBibliographyPaths(manuscriptSourceRef.current, session.path)) }
      catch { notices.push('Bibliography paths could not be identified from the current manuscript metadata.') }
      try { suggestedPaths.push(...publicationAssetPaths(manuscriptSourceRef.current)) }
      catch { notices.push('Some figure paths could not be identified from the current manuscript.') }
      setGitInitializationReview({ root: session.root, manuscriptPath: session.path, plan, suggestedPaths, discoveryNotice: notices.length ? `${notices.join(' ')} Select any additional files you need below.` : undefined })
    } catch (error) {
      if (desktopSessionRef.current?.root === session.root) setToast(`Git initialization could not be prepared: ${readableError(error)}`)
      throw error
    } finally {
      gitOperationRunningRef.current = false
      setProjectBusy(false)
    }
  }

  const confirmGitInitialization = async (paths: string[], message: string) => {
    const review = gitInitializationReview
    const session = desktopSessionRef.current
    if (!review || !session || session.root !== review.root || session.path !== review.manuscriptPath) throw new Error('The project changed. Review the current project before initializing Git.')
    if (projectBusy || gitOperationRunningRef.current) throw new Error('Finish the current project operation before initializing Git.')
    // Save before the native stat check. A changed manuscript then requires a fresh
    // plan, rather than committing an older disk version or unreviewed files.
    if (!await prepareGitCommit(paths)) throw new Error('The selected files could not be saved. No commit was created.')
    gitOperationRunningRef.current = true
    setProjectBusy(true)
    try {
      const selected = new Set(paths)
      const result = await desktopHost.gitInitialize(session.root, {
        paths,
        message,
        expectedIgnore: review.plan.originalIgnoreContent,
        expectedFiles: review.plan.entries.filter((entry) => selected.has(entry.path) && entry.path !== '.gitignore').map(({ path, bytes, modifiedMs }) => ({ path, bytes, modifiedMs })),
      })
      if (desktopSessionRef.current?.root !== session.root) return
      gitDetectionRequestRef.current++
      setGitRepository({ root: session.root, status: result.status })
      setGitInitializationRevision((current) => current + 1)
      setGitPanelOpen(true)
      setLeftPanelOpen(true)
      setGitInitializationReview(undefined)
      setToast(result.initialCommit ? `Git initialized · first commit ${result.initialCommit.shortHash} created locally.` : 'Git initialized locally.')
    } catch (error) {
      // Refresh reviewed metadata for retry after a save or an external edit. The
      // failed action never silently retries with newly discovered files.
      try {
        const plan = await desktopHost.gitInitializationPlan(session.root)
        if (desktopSessionRef.current?.root === session.root && !plan.hasCommits) setGitInitializationReview((current) => current?.root === session.root ? { ...current, plan } : current)
      } catch { /* Keep the original plan and surface the native failure. */ }
      throw error
    } finally {
      gitOperationRunningRef.current = false
      setProjectBusy(false)
    }
  }

  useEffect(() => {
    setGitInitializationReview((current) => current && (current.root !== desktopSession?.root || current.manuscriptPath !== desktopSession.path) ? undefined : current)
  }, [desktopSession?.root, desktopSession?.path])

  const prepareGitCommit = async (paths: string[]) => {
    const session = desktopSessionRef.current
    if (!session || projectBusy || gitOperationRunningRef.current) return false
    if (paths.includes(session.path)) {
      if (collaborationSessionActiveRef.current) throw new Error('Leave live collaboration and save the local manuscript before committing it.')
      if (!await flushDraftBeforeLeave()) throw new Error('Save the current manuscript and edited file tabs before creating a Git commit.')
    } else if (fileWorkspaceRef.current && !fileWorkspaceRef.current.canLeave()) {
      throw new Error('Save or discard edited file tabs before creating a Git commit.')
    }
    return desktopSessionRef.current?.root === session.root && desktopSessionRef.current?.path === session.path
  }

  const pullProjectGit = async (request: GitRemoteRequest): Promise<GitRemoteResult> => {
    const session = desktopSessionRef.current
    if (!session || session.root !== request.root || projectBusy || gitOperationRunningRef.current) throw new Error('Finish the current project operation before pulling Git changes.')
    if (collaborationSessionActiveRef.current) throw new Error('Leave live collaboration before pulling Git changes into this local project.')
    if (executionPlanBusyRef.current || kernelSetupBusy || formatterSetupBusy || juliaPackageBusy) throw new Error('Finish the running language operation before pulling Git changes.')
    gitOperationRunningRef.current = true
    setProjectBusy(true)
    let pulled = false
    try {
      if (!await flushDraftBeforeLeave()) throw new Error('Save the manuscript and edited file tabs before pulling Git changes.')
      if (desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) throw new Error('The active project changed. Open Git again before pulling.')
      const result = await desktopHost.gitPull(request)
      pulled = true
      const project = await desktopHost.openProject(session.root)
      if (!project.documents.some((document) => document.path === session.path)) throw new Error('The open manuscript is no longer present in the pulled project.')
      if (!await applyDesktopProject(project, false, session.path, false, true)) throw new Error('The project could not be reloaded.')
      setLocalImageRefreshRevision((revision) => revision + 1)
      fileWorkspaceRef.current?.reloadFiles()
      return result
    } catch (error) {
      if (pulled) throw new Error(`Pull completed, but the project could not be fully refreshed: ${readableError(error)} Reload the project before making further Git changes.`)
      throw error
    } finally {
      gitOperationRunningRef.current = false
      setProjectBusy(false)
    }
  }

  const beginCreateDesktopProject = async () => {
    if (liveDocumentSwitchBlocked()) return
    if (!desktopHost.available || projectBusy) return
    setProjectBusy(true)
    try {
      const parent = await desktopHost.pickProjectFolder('Choose where to create the new project')
      if (!parent) return
      const remembered = readAuthorBank(localStorage, authorScope)
      const ownProfile = publicationProfileRef.current
      const localName = defaultPublicationName()
      const firstAuthor = remembered.authors.find(author => author.name === localName)
      refreshAuthorBank(value => value + 1)
      setNewProjectParent(parent)
      setNewProjectName('')
      setNewProjectAuthorSelection(ownProfile ? 'profile' : firstAuthor?.id ?? 'new')
      setNewProjectAuthor(ownProfile ? publicationAuthorDraft(ownProfile) : firstAuthor
        ? { ...publicationAuthorDraft(firstAuthor), id: firstAuthor.id }
        : publicationAuthorDraft({ name: localName }))
      setNewProjectAiEnabled(false)
      setNewProjectProblem('')
      setProjectMenuOpen(false)
      setCreateProjectOpen(true)
    } catch (error) {
      setToast(normaliseHostFailure(error).message)
    } finally {
      setProjectBusy(false)
    }
  }

  const confirmCreateDesktopProject = async () => {
    const name = newProjectName.trim()
    if (!name || !newProjectParent || !newProjectAuthor.name.trim() || projectBusy) return
    setProjectBusy(true)
    try {
      const firstAuthor = normalizeAuthorProfile(newProjectAuthor)
      const nextBank = rememberAuthors(readAuthorBank(localStorage, authorScope), [{
        ...firstAuthor,
        ...(['new', 'profile'].includes(newProjectAuthorSelection) ? {} : { id: newProjectAuthorSelection }),
      }])
      saveAuthorBank(localStorage, nextBank, authorScope)
      refreshAuthorBank(value => value + 1)
      const project = newProjectAiEnabled
        ? await desktopHost.createProject(newProjectParent, name, firstAuthor, true)
        : await desktopHost.createProject(newProjectParent, name, firstAuthor)
      if (!await applyDesktopProject(project)) return
      setCreateProjectOpen(false)
      setNewProjectProblem('')
      if (newProjectAiEnabled) {
        setToast('Project created · assistant access is allowed for this project')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : normaliseHostFailure(error).message
      setNewProjectProblem(message)
      setToast(message)
    } finally {
      setProjectBusy(false)
    }
  }

  const loadAgentIntegrationStatus = async () => {
    if (!desktopSession || agentIntegrationBusy) return
    setAgentIntegrationBusy(true)
    setAgentIntegrationProblem('')
    try {
      const [status, trust, connections] = await Promise.all([
        desktopHost.agentIntegrationStatus(desktopSession.root),
        executionTrust.executionTrustStatus(desktopSession.root),
        desktopHost.assistantConnectionsStatus(),
      ])
      setAgentIntegrationStatus(status)
      setAgentIntegrationTrust(trust)
      setAssistantConnectionsStatus(connections)
    } catch (error) {
      setAgentIntegrationProblem(normaliseHostFailure(error).message)
    } finally {
      setAgentIntegrationBusy(false)
    }
  }

  const openAgentIntegration = () => {
    if (!desktopSession) return
    setProjectMenuOpen(false)
    setAgentIntegrationOpen(true)
    setAgentIntegrationStatus(undefined)
    setAgentIntegrationTrust(undefined)
    setAgentIntegrationProblem('')
    void loadAgentIntegrationStatus()
  }

  const enableAgentIntegration = async () => {
    if (!desktopSession || agentIntegrationBusy) return
    setAgentIntegrationBusy(true)
    setAgentIntegrationProblem('')
    try {
      await desktopHost.initializeAiIntegration(desktopSession.root)
      const [status, trust] = await Promise.all([
        desktopHost.agentIntegrationStatus(desktopSession.root),
        executionTrust.executionTrustStatus(desktopSession.root),
      ])
      setAgentIntegrationStatus(status)
      setAgentIntegrationTrust(trust)
      setDismissedAiPromptRoot(desktopSession.root)
      setToast('Assistant access is now allowed for this project')
    } catch (error) {
      setAgentIntegrationProblem(normaliseHostFailure(error).message)
    } finally {
      setAgentIntegrationBusy(false)
    }
  }

  const disableAgentIntegration = async () => {
    if (!desktopSession || agentIntegrationBusy) return
    setAgentIntegrationBusy(true)
    setAgentIntegrationProblem('')
    try {
      await desktopHost.disableAiIntegration(desktopSession.root)
      const status = await desktopHost.agentIntegrationStatus(desktopSession.root)
      setAgentIntegrationStatus(status)
      setToast('Assistant access is off for this project')
    } catch (error) {
      setAgentIntegrationProblem(normaliseHostFailure(error).message)
    } finally {
      setAgentIntegrationBusy(false)
    }
  }

  const openAssistantConnections = () => {
    setProjectMenuOpen(false)
    setSettingsOpen(false)
    setAssistantConnectionsOpen(true)
  }

  const copyAgentCommand = async (command: string, label: string) => {
    const copied = await copyPlainText(command)
    setToast(copied ? `Copied ${label}` : command)
  }

  const beginLocalExecutionCopy = () => {
    if (liveDocumentSwitchBlocked()) return
    if (!desktopHost.available) return
    setLocalExecutionCopyName(projectName.trim() || 'DraftMatter project')
    setLocalExecutionCopyProblem('')
    setExecutionWorkspaceOpen(false)
    setLocalExecutionCopyOpen(true)
  }

  const populateLocalExecutionCopy = async (project: ProjectSnapshot) => {
    const mainPath = resolveMainDocument(project)
    const document = mainPath && project.documents.find((entry) => entry.path === mainPath)
    if (!mainPath || !document) throw new Error('The new local project did not contain a manuscript.')
    let source = manuscriptSourceRef.current
    if (libraryRecords.length) {
      const bibliographyPath = DEFAULT_ACQUISITION_BIBLIOGRAPHY
      source = rewriteBibliographyReference(source, canonicalBibliographyPath(mainPath))
      const citedKeys = [...new Set(structuredCitationClusters(source).flatMap((cluster) => cluster.items.map((item) => item.citekey)))]
      const lock = buildCitationLock(libraryRecords.filter((record) => record.source !== 'sample'))
      const cache = createCitationCache(libraryRecords, citedKeys).cache
      await desktopHost.acquireCitations({
        root: project.root,
        documentPath: mainPath,
        documentContent: source,
        expectedDocumentHash: document.hash,
        bibliographyPath,
        expectedBibliographyHash: null,
        bibliographyRecords: JSON.parse(referenceJson(libraryRecords)),
        migrationSources: [],
        lockContent: serializeCitationLock(lock),
        expectedLockHash: null,
        cacheContent: serializeCitationCache(cache),
        expectedCacheHash: null,
      })
    } else {
      await desktopHost.saveDocument({
        root: project.root,
        path: mainPath,
        content: source,
        expectedHash: document.hash,
      })
    }
    if (builtInProject) {
      const encoder = new TextEncoder()
      await desktopHost.seedProjectFiles(project.root, completeExampleProjectFiles.map((file) => ({
        path: file.path,
        bytes: [...encoder.encode(file.content)],
      })))
      for (const { manifest } of exampleRuns(builtInProject)) {
        await desktopHost.saveExecutionManifest({
          root: project.root, cellId: manifest.cellId,
          content: serializeExecutionManifest(manifest), expectedHash: null,
        })
      }
    }
    const copiedImages = [...new Map([...browserProjectImages, ...sharedResources.images].map((image) => [image.path, image])).values()]
      .filter((image) => !builtInProject || !completeExampleProjectFiles.some((file) => file.path === image.path))
    if (copiedImages.length) {
      await desktopHost.seedProjectFiles(project.root, copiedImages.map((image) => ({ path: image.path, bytes: [...base64ToBytes(image.base64)] })))
    }
    if (activeCollaborationLaunch) {
      await desktopHost.setCollaborationLink(project.root, {
        schemaVersion: 1,
        serviceUrl: activeCollaborationLaunch.serviceUrl,
        workspaceId: activeCollaborationLaunch.workspaceId,
        projectId: activeCollaborationLaunch.projectId,
      })
    }
    return desktopHost.openProject(project.root)
  }

  const createLocalExecutionCopy = async (temporary: boolean, requestedName = localExecutionCopyName) => {
    const name = requestedName.trim()
    if (!desktopHost.available || !name || projectBusy) return
    setProjectBusy(true)
    setLocalExecutionCopyProblem('')
    try {
      const project = temporary
        ? await desktopHost.createTemporaryProject(name)
        : await (async () => {
          const parent = await desktopHost.pickProjectFolder('Choose where to save the local project copy')
          if (!parent) return null
          return desktopHost.createProject(parent, name)
        })()
      if (!project) return
      const populated = await populateLocalExecutionCopy(project)
      if (builtInProject && !temporary) {
        const marker = crypto.randomUUID()
        await desktopHost.seedProjectFiles(project.root, [{path: '.draftmatter-example-origin.json', bytes: [...new TextEncoder().encode(JSON.stringify({example: builtInProject, marker}))]}])
        localStorage.setItem('draftmatter.example-copy.' + builtInProject, JSON.stringify({root: project.root, marker}))
      }
      if (!await applyDesktopProject(populated, false, undefined, !temporary)) return
      setLocalExecutionCopyOpen(false)
      setToast(temporary
        ? 'Opened a temporary local copy · trust the project when you are ready to run code'
        : 'Local project copy created · trust the project when you are ready to run code')
    } catch (error) {
      const message = error instanceof Error ? error.message : normaliseHostFailure(error).message
      setLocalExecutionCopyProblem(message)
    } finally {
      setProjectBusy(false)
    }
  }

  const exampleCopyStarted = useRef(false)
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (!desktopHost.available || initialExperience !== 'complete-example' || params.get('copy') !== '1' ||
        !builtInProject || !initialExperienceOpenedRef.current || projectBusy || exampleCopyStarted.current ||
        manuscriptSource !== workingReviewSource(inspectableExample.source)) return
    exampleCopyStarted.current = true
    params.delete('copy')
    history.replaceState(history.state, '', location.pathname + '?' + params)
    void (async () => {
      const stored = localStorage.getItem('draftmatter.example-copy.' + builtInProject)
      if (stored) {
        let project: ProjectSnapshot | undefined
        try {
          const {root, marker} = JSON.parse(stored)
          const file = await desktopHost.readProjectFilePreview(root, '.draftmatter-example-origin.json', 512)
          const origin = JSON.parse(new TextDecoder().decode(Uint8Array.from(file.bytes)))
          if (origin.example === builtInProject && origin.marker === marker) project = await desktopHost.openProject(root)
        } catch { /* The recorded folder no longer identifies this example. */ }
        if (project) {
          try { if (await applyDesktopProject(project)) setLocalExecutionCopyOpen(false) }
          catch (error) { setLocalExecutionCopyProblem(readableError(error)) }
          return
        }
      }
      setLocalExecutionCopyName(COMPLETE_EXAMPLE_PROJECT_NAME)
      setLocalExecutionCopyOpen(true)
      await createLocalExecutionCopy(false, COMPLETE_EXAMPLE_PROJECT_NAME)
    })()
  }, [builtInProject, projectBusy, manuscriptSource, initialExperience])

  const closeManuscriptPicker = () => {
    if (projectBusy) return
    setPendingProject(null)
    setOpenProblem('')
    if (awaitingDesktopLaunch) onNavigateHome?.()
  }

  const switchManuscript = async () => {
    if (!desktopSession || projectBusy || liveDocumentSwitchBlocked()) return
    setProjectBusy(true)
    setOpenProblem('')
    try {
      const project = await desktopHost.openProject(desktopSession.root)
      setPendingProject({ project, announce: true })
      setProjectMenuOpen(false)
    } catch (error) {
      setToast(normaliseHostFailure(error).message)
    } finally {
      setProjectBusy(false)
    }
  }

  const setProjectManuscript = async (path: string) => {
    const session = desktopSessionRef.current
    if (!session || projectBusy || manuscriptSelectionRunningRef.current || liveDocumentSwitchBlocked()) return
    manuscriptSelectionRunningRef.current = true
    setProjectBusy(true)
    try {
      const project = await desktopHost.openProject(session.root)
      if (desktopSessionRef.current?.root !== session.root || desktopSessionRef.current.path !== session.path) return
      if (await applyDesktopProject(project, false, path)) setToast(`Manuscript set · ${path}`)
    } catch (error) {
      setToast(normaliseHostFailure(error).message)
    } finally {
      manuscriptSelectionRunningRef.current = false
      setProjectBusy(false)
    }
  }

  const chooseMainDocument = async (path: string) => {
    if (!pendingProject || projectBusy) return
    setOpenProblem('')
    setProjectBusy(true)
    try {
      if (!await applyDesktopProject(pendingProject.project, pendingProject.announce, path)) setPendingProject(null)
    } catch (error) {
      setOpenProblem(normaliseHostFailure(error).message)
    } finally {
      setProjectBusy(false)
    }
  }

  const reloadDesktopProject = async () => {
    if (!desktopSession) return
    await openDesktopProject(desktopSession.root, true, true)
  }

  const retryDesktopSave = () => {
    if (!desktopSession || saveState === 'conflict') return
    setSaveProblem('')
    setSaveState('saving')
    setCurrentRevision(draftRevisionRef.current + 1)
  }

  const onFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file) await openPortableFile(file)
  }

  const archiveRecoverySource = async (identity: Extract<RecoveryDocumentIdentity, { kind: 'desktop' }>, source: string, options: RecoveryVersionOptions): Promise<LoadedHistoryVersion> => {
    const copy = await desktopHost.createDocumentRecovery(identity.projectRoot, identity.documentPath, source, undefined, options)
    if (copy.documentPath !== identity.documentPath || copy.source !== source || copy.kind !== options.kind || !copy.id || !copy.sourceHash) {
      throw new Error('The saved version could not be verified. Your current manuscript has been kept.')
    }
    const parsed = parsePortableDocument(copy.source, { ...initialDraft, title: identity.documentPath.split('/').at(-1) ?? filename })
    const version = archivedHistoryVersion({ ...copy, kind: options.kind as SavedDocumentVersionMetadata['kind'],
      sourceHash: copy.sourceHash, bytes: copy.bytes ?? new TextEncoder().encode(source).byteLength,
      title: parsed.draft.title }, identity)
    const loaded: LoadedHistoryVersion = { ...version, source, draft: parsed.draft } as LoadedHistoryVersion
    if (activeRecoveryIdentityRef.current && recoveryDocumentStorageKey(activeRecoveryIdentityRef.current) === recoveryDocumentStorageKey(identity)) {
      setArchivedRecoveryVersions((current) => [loaded, ...current.filter((entry) => entry.id !== loaded.id)])
    }
    return loaded
  }

  const preserveCurrentRecovery = async (preserveSnapshotId?: string, kind: 'manual' | 'before-restore' = 'manual', label?: string) => {
    const session = desktopSessionRef.current
    const identity: RecoveryDocumentIdentity | undefined = session
      ? { kind: 'desktop', projectRoot: session.root, documentPath: session.path } : recoveryDocumentIdentity
    if (!identity) throw new Error('Open a manuscript before saving a recovery version.')
    const source = manuscriptSourceRef.current
    const revision = draftRevisionRef.current
    let savedOnDisk = false
    if (identity.kind === 'desktop') {
      await archiveRecoverySource(identity, source, { kind, label })
      savedOnDisk = true
    } else if (!writeRecoverySnapshot(draftRef.current, filename, source, new Date().toISOString(), preserveSnapshotId, identity, { kind, label })) {
      throw new Error('Could not create a safety copy of the current draft. Saved versions were kept. Export the current manuscript before restoring.')
    }
    const current = desktopSessionRef.current
    const stillSameDocument = identity.kind === 'desktop'
      ? current?.root === identity.projectRoot && current.path === identity.documentPath
      : !current && activeRecoveryIdentityRef.current && recoveryDocumentStorageKey(activeRecoveryIdentityRef.current) === recoveryDocumentStorageKey(identity)
    if (!stillSameDocument || manuscriptSourceRef.current !== source || draftRevisionRef.current !== revision) {
      throw new Error('The manuscript changed while creating its safety copy. Try restoring again; your current text has been kept.')
    }
    if (savedOnDisk) setSaveProblem('')
    return { identity, savedOnDisk }
  }

  const createSnapshot = async (label?: string, reportFailure = false) => {
    if (projectBusy || recoveryActionRunningRef.current) {
      if (reportFailure) throw new Error('Another project operation is still running. Try saving the version again.')
      return
    }
    if (sourceEditing && sourceBuffer !== manuscriptSourceRef.current) {
      const message = 'Apply or cancel your source edits before saving a manuscript version.'
      setToast(message)
      if (reportFailure) throw new Error(message)
      return
    }
    recoveryActionRunningRef.current = true
    setProjectBusy(true)
    setProjectMenuOpen(false)
    try {
      const { savedOnDisk } = await preserveCurrentRecovery(undefined, 'manual', label)
      setToast(savedOnDisk ? 'Version saved in this project on disk' : 'Version saved on this device')
    } catch (error) { setToast(readableError(error)); if (reportFailure) throw error }
    finally { recoveryActionRunningRef.current = false; setProjectBusy(false) }
  }

  const nameHistoryVersion = async (snapshot: LoadedHistoryVersion, name: string) => {
    const label = name.trim()
    if (!label || label.length > 160 || /[\u0000-\u001f\u007f]/.test(label)) throw new Error('Enter a version name of 1 to 160 characters.')
    if (projectBusy || recoveryActionRunningRef.current) throw new Error('Another project operation is still running. Try naming the version again.')
    const identity = activeRecoveryIdentityRef.current
    if (!identity) throw new Error('Open a manuscript before naming a version.')
    assertRecoverySnapshotDocument(snapshot, identity)
    recoveryActionRunningRef.current = true
    setProjectBusy(true)
    try {
      if (identity.kind === 'desktop') {
        await archiveRecoverySource(identity, snapshot.source, { kind: 'manual', label,
          restoredFromId: snapshot.id, originalSavedAtMillis: Date.parse(snapshot.savedAt) })
      } else if (!writeRecoverySnapshot(snapshot.draft, snapshot.filename, snapshot.source, snapshot.savedAt,
        snapshot.id, identity, { kind: 'manual', label, restoredFromId: snapshot.id })) {
        throw new Error('The named version could not be saved. Your manuscript and existing history are unchanged.')
      }
      if (!activeRecoveryIdentityRef.current || recoveryDocumentStorageKey(activeRecoveryIdentityRef.current) !== recoveryDocumentStorageKey(identity)) {
        throw new Error('The version was kept in its original project. Reopen that manuscript to see its name.')
      }
      setToast('Named version kept · the working manuscript is unchanged')
    } finally {
      recoveryActionRunningRef.current = false
      setProjectBusy(false)
    }
  }

  const restoreSnapshot = async (snapshot: LoadedHistoryVersion) => {
    if (fileWorkspaceRef.current && !fileWorkspaceRef.current.canLeave()) return
    if (projectBusy || recoveryActionRunningRef.current) return
    try {
      const currentSession = desktopSessionRef.current
      const identity = currentSession ? { kind: 'desktop' as const, projectRoot: currentSession.root, documentPath: currentSession.path } : recoveryDocumentIdentity
      if (!identity) throw new Error('Open a manuscript before restoring a recovery version.')
      assertRecoverySnapshotDocument(snapshot, identity)
    } catch (error) {
      setToast(readableError(error))
      return
    }
    if (collaborationSessionActiveRef.current) {
      setRecoveryOpen(false)
      setCollaborationOpen(true)
      setToast('Leave online collaboration before restoring a local recovery snapshot. Use Files to resolve differences between the current local and online copies.')
      return
    }
    if (sourceEditing && sourceBuffer !== manuscriptSourceRef.current) {
      setToast('Apply or cancel your source edits before restoring a manuscript version.')
      return
    }
    recoveryActionRunningRef.current = true
    setProjectBusy(true)
    try {
      const sourceBeforeRestore = manuscriptSourceRef.current
      const revisionBeforeRestore = draftRevisionRef.current
      const { identity, savedOnDisk } = await preserveCurrentRecovery(snapshot.id, 'before-restore')
      assertRecoverySnapshotDocument(snapshot, identity)
      if (identity.kind === 'desktop' && !snapshot.archiveId) {
        await archiveRecoverySource(identity, snapshot.source, { kind: 'origin', restoredFromId: snapshot.id,
          originalSavedAtMillis: Date.parse(snapshot.savedAt) })
      }
      if (manuscriptSourceRef.current !== sourceBeforeRestore || draftRevisionRef.current !== revisionBeforeRestore
        || !activeRecoveryIdentityRef.current || recoveryDocumentStorageKey(activeRecoveryIdentityRef.current) !== recoveryDocumentStorageKey(identity)) {
        throw new Error('The manuscript changed while preserving its versions. Your current text has been kept; try restoring again.')
      }
      replaceBuiltInProject(null)
      const restoredSource = workingReviewSource(snapshot.source)
      const restoredDraft = restoredSource === snapshot.source ? snapshot.draft : parsePortableDocument(restoredSource, snapshot.draft).draft
      initialBrowserAuthorApplied.current = true
      replaceManuscriptSource(restoredSource)
      setStructuredMode(true)
      commitDraftHistory(restoredDraft)
      if (identity.kind === 'desktop') {
        setCurrentRevision(draftRevisionRef.current + 1)
        if (!desktopSaveBlockedRef.current) setSaveState('saving')
      } else {
        setSaveState('saving')
      }
      setDiagnostics([{ code: 'recovery-restored', level: 'info', message: `Recovered the local version saved ${new Date(snapshot.savedAt).toLocaleString()}.` }])
      let versionProblem = ''
      if (identity.kind === 'desktop') {
        try { await archiveRecoverySource(identity, restoredSource, { kind: 'restored', restoredFromId: snapshot.id }) }
        catch (error) { versionProblem = `The draft was restored, but its new saved-version entry could not be recorded: ${readableError(error)}` }
      } else if (!writeRecoverySnapshot(restoredDraft, filename, restoredSource, new Date().toISOString(), snapshot.id, identity,
        { kind: 'restored', restoredFromId: snapshot.id })) {
        versionProblem = 'The draft was restored. Its original version and your previous draft are preserved, but local storage could not record another version.'
      }
      setRecoveryOpen(false)
      setToast(versionProblem || (savedOnDisk ? 'Version restored · the original and previous draft remain saved' : 'Recovered local manuscript version · previous versions kept'))
    } catch (error) {
      setToast(`Could not restore this version: ${readableError(error)}`)
    } finally {
      recoveryActionRunningRef.current = false
      setProjectBusy(false)
    }
  }

  const openCitationPicker = (intent: 'insert' | 'edit' = 'insert') => {
    structuredEditorRef.current?.captureTextSelection()
    setInsertMenuOpen(false)
    setCommandOpen(false)
    const editingStructuredCitation = structuredMode && intent === 'edit' && structuredCitationSelection
    setNarrativeCitation(Boolean((editingStructuredCitation ? editingStructuredCitation.items : structuredMode ? [] : citationItemsForDraft(draft))[0]?.narrative))
    setCitationPickerTarget(editingStructuredCitation ? 'structured-citation' : structuredMode ? 'structured-selection' : 'legacy-cluster')
    setCitationPickerItems(editingStructuredCitation ? editingStructuredCitation.items : structuredMode ? [] : citationItemsForDraft(draft))
    setCitationActiveIndex(0)
    setCitationQuery('')
    setCitationOpen(false)
    setCitationSearchOpen(true)
  }

  const openProjectChecks = () => {
    setProjectMenuOpen(false)
    setProjectChecksOpen(true)
  }

  const closeProjectChecks = () => {
    setProjectChecksOpen(false)
    window.setTimeout(() => projectChecksTriggerRef.current?.focus(), 0)
  }

  const runProjectCheckAction = (action: ProjectCheckAction) => {
    setProjectChecksOpen(false)
    if (action === 'source') openSourceInspector()
    else if (action === 'citations') {
      openCitationPicker()
    } else if (action === 'computation') setExecutionWorkspaceOpen(true)
    else setExportOpen(true)
  }

  const showCitationIntake = (payload: string, intakeFilename = 'pasted-citations.txt') => {
    const preview = previewCitationIntake(payload, citations, intakeFilename)
    setCitationIntakeText(payload)
    setCitationIntakePreview(preview)
    setCitationIntakeSelected(preview.records.filter((item) => item.selectedByDefault).map((item) => item.id))
    setCitationOpen(false)
    setCommandOpen(false)
    setCitationSearchOpen(true)
  }

  const dismissCitationIntake = () => {
    setCitationIntakePreview(null)
    setCitationIntakeSelected([])
    setCitationIntakeText('')
  }

  const acceptCitationIntake = () => {
    if (!citationIntakePreview) return
    const selected = citationIntakePreview.records.filter((item) => citationIntakeSelected.includes(item.id)).map((item) => item.record)
    if (!selected.length) {
      setToast('Select at least one valid record from the preview')
      return
    }
    const assignment = assignCollisionSafeCitekeys(selected, localPickerRecords)
    const accepted = assignment.records
    setStagedCitationRecords((current) => mergeCitationRecords(current, accepted))
    setCitationPickerItems((current) => [
      ...current,
      ...accepted.filter((record) => !current.some((item) => item.citekey === record.citekey)).map((record) => ({ citekey: record.citekey })),
    ])
    const renameNotice = assignment.renamed.length
      ? ` · ${assignment.renamed.map(({ from, to }) => `@${from} → @${to}`).join(', ')}`
      : ''
    setToast(`${accepted.length} imported record${accepted.length === 1 ? '' : 's'} staged for this citation${renameNotice}`)
    dismissCitationIntake()
  }

  const onCitationDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setCitationDropActive(false)
    const file = event.dataTransfer.files?.[0]
    if (file) {
      if (!/\.(bib|bibtex|biblatex|json|ris|enw|txt)$/i.test(file.name)) {
        setToast('Drop a BibTeX, CSL JSON, RIS, EndNote, or plain-text citation file')
        return
      }
      if (file.size > CITATION_INTAKE_MAX_BYTES) {
        setToast(`Citation intake accepts files up to ${CITATION_INTAKE_MAX_BYTES / 1024 / 1024} MB`)
        return
      }
      showCitationIntake(await file.text(), file.name)
      return
    }
    const payload = event.dataTransfer.getData('text/plain')
    if (payload.trim()) showCitationIntake(payload)
  }

  const openScholarHandoff = async () => {
    const query = citationQuery.trim()
    if (!query) {
      setToast('Enter an author, title, year, or DOI before opening Google Scholar')
      return
    }
    if (!desktopHost.available) {
      setToast('Google Scholar handoff is available in the desktop app')
      return
    }
    try {
      await desktopHost.openScholarSearch(query)
      setScholarHelpOpen(true)
      setToast('Google Scholar opened in your default browser')
    } catch (error) {
      setToast(normaliseHostFailure(error).message)
    }
  }

  const openCitationRecordLink = async (request: CitationLinkRequest) => {
    try {
      if (desktopHost.available) {
        await desktopHost.openCitationLink(request.kind, request.value)
      } else {
        const opened = window.open(citationLinkUrl(request), '_blank', 'noopener,noreferrer')
        if (!opened) throw new Error('The browser blocked the citation link. Allow pop-ups and try again.')
      }
      setToast(request.kind === 'zotero-item' || request.kind === 'zotero-attachment' ? 'Opening the cited item in Zotero' : 'Opening citation source')
    } catch (error) {
      setToast(desktopHost.available ? normaliseHostFailure(error).message : readableError(error))
    }
  }

  const refreshZoteroResults = () => {
    if (!desktopHost.available) {
      setToast('Zotero refresh is available in the desktop app')
      return
    }
    setZoteroRefreshRevision((current) => current + 1)
    setToast('Refreshing Zotero results…')
  }

  const resolveCitationDoi = async () => {
    const preview = citationIntakePreview
    if (!preview?.doi || doiLookupState === 'resolving') return
    if (!desktopHost.available) {
      setToast('DOI metadata lookup is available in the desktop app · the original DOI is still retained')
      return
    }
    setDoiLookupState('resolving')
    const result = await crossrefSessionRef.current!.search(preview.doi)
    if (result.stale) {
      setDoiLookupState('idle')
      return
    }
    setCrossrefDiagnostics(result.diagnostics)
    const candidate = result.candidates[0]
    if (!candidate) {
      setToast('Crossref could not resolve this DOI · the original DOI is still retained')
      setDoiLookupState('idle')
      return
    }
    const record = crossrefCandidateToCitationRecord(candidate, localPickerRecords)
    const duplicates = crossrefDuplicateCitekeys(candidate, localPickerRecords)
    const selectedByDefault = duplicates.length === 0
    setCitationIntakePreview({
      ...preview,
      diagnostics: result.diagnostics,
      records: [{
        id: `crossref:${candidate.doi}`,
        record,
        duplicateCitekeys: duplicates,
        selectedByDefault,
        diagnostics: candidate.incompleteFields.length ? [{
          code: `crossref-incomplete-${record.citekey}`,
          level: 'warning',
          message: `Crossref metadata is missing ${candidate.incompleteFields.join(', ')}.`,
        }] : [],
      }],
    })
    setCitationIntakeSelected(selectedByDefault ? [`crossref:${candidate.doi}`] : [])
    setDoiLookupState('idle')
    setToast('DOI metadata resolved · review it before staging')
  }

  const toggleCitationPickerRecord = (record: CitationRecord) => {
    if (!citations.some(source => source.citekey === record.citekey)) {
      setStagedCitationRecords(current => mergeCitationRecords(current, [record]))
    }
    setCitationPickerItems((current) => current.some((item) => item.citekey === record.citekey)
      ? current.filter((item) => item.citekey !== record.citekey)
      : [...current, { citekey: record.citekey }])
  }

  // Single-record acquisition, bulk import and migration use the same guarded
  // document + CSL JSON + lock + cache transaction on desktop.
  const writeDesktopLibrary = async (
    currentSession: DesktopSession, documentContent: string, nextCitations: CitationRecord[],
    bibliographyRecords: Record<string, unknown>[], expectedBibliographyHash: string | null,
    resolutionDiagnostics: DocumentDiagnostic[], migrationSources?: MigrationPreview['migrationSources'],
  ) => {
    const original = manuscriptSourceRef.current
    const bibliographySize = serializeSyncReferences(nextCitations.filter(record => record.availability !== 'cached')).length
    const nextLock = buildCitationLock(nextCitations.filter((record) => record.source !== 'sample'), citationLockRef.current)
    const lockContent = serializeCitationLock(nextLock)
    const citedKeys = [...new Set(structuredCitationClusters(documentContent).flatMap(cluster => cluster.items.map(item => item.citekey)))]
    const nextCacheResult = createCitationCache(nextCitations, citedKeys, citationCacheRef.current)
    const cacheContent = serializeCitationCache(nextCacheResult.cache)
    const result = await desktopHost.acquireCitations({
      root: currentSession.root,
      documentPath: currentSession.path,
      documentContent,
      expectedDocumentHash: currentSession.hash,
      bibliographyPath: DEFAULT_ACQUISITION_BIBLIOGRAPHY,
      expectedBibliographyHash,
      bibliographyRecords,
      migrationSources,
      lockContent,
      expectedLockHash: citationLockHashRef.current,
      cacheContent,
      expectedCacheHash: citationCacheHashRef.current,
    })

    if (currentSession.root !== desktopSessionRef.current?.root || currentSession.path !== desktopSessionRef.current.path
      || original !== manuscriptSourceRef.current) {
      throw new Error('The local copy was saved while the manuscript changed. Reopen it to review both versions.')
    }
    const savedDraft = parsePortableDocument(documentContent, initialDraft)
    replaceManuscriptSource(documentContent)
    commitDraftHistory(savedDraft.draft)
    setDiagnostics(savedDraft.diagnostics)
    resetDraftRevision()
    replaceDesktopSession({ ...currentSession, hash: result.documentHash, savedRevision: 0 })
    bibliographyHashesRef.current = new Map([[result.bibliographyPath, result.bibliographyHash]])
    setDesktopProject(previous => {
      if (!previous || previous.root !== currentSession.root) return previous
      return {
        ...previous, config: { ...previous.config, citationBibliography: result.bibliographyPath },
        bibliographies: [
          ...previous.bibliographies.filter(entry => entry.path !== result.bibliographyPath),
          { path: result.bibliographyPath, kind: 'bibliography', hash: result.bibliographyHash, bytes: bibliographySize, modifiedMs: Date.now() },
        ],
      }
    })
    citationBibliographyRef.current = { path: result.bibliographyPath, hash: result.bibliographyHash }
    citationLockRef.current = nextLock
    citationLockHashRef.current = result.lockHash
    citationLockSavedContentRef.current = lockContent
    citationLockLoadDiagnosticsRef.current = []
    citationLockSaveBlockedRef.current = false
    citationCacheRef.current = nextCacheResult.cache
    citationCacheHashRef.current = result.cacheHash
    citationCacheSavedContentRef.current = cacheContent
    citationCacheSaveBlockedRef.current = false
    setBibliographyDiagnostics([])
    setCitations(nextCitations)
    setCitationLockHostDiagnostics([])
    setCitationCacheDiagnostics([...resolutionDiagnostics, ...nextCacheResult.diagnostics])
    return result
  }

  const saveLibrary = async (incoming: CitationRecord[], migration?: MigrationPreview, sync = false) => {
    if (!canEditManuscript || citationAcquisitionRunningRef.current || sourceEditing) {
      throw new Error('Finish editing the manuscript before updating the bibliography.')
    }
    const session = desktopSessionRef.current
    const original = manuscriptSourceRef.current
    const binding = figureCollaborationBindingRef.current
    const online = collaborationSessionActiveRef.current
    const link = desktopProject?.config.collaboration
    if (migration && (!session || session.path !== migration.manuscript || session.root !== migration.root
      || original !== migration.original || migration.shared !== referenceJson(sharedResources.citations))) {
      throw new Error('The project changed. Review the bibliography again.')
    }
    if (!migration && requiresMigration) throw new Error('Convert the project bibliography first.')
    if (online && !binding?.publishPortableSource) throw new Error('Reconnect to the online paper before importing references.')
    const content = migration?.source ?? canonicalCitationSource(original, session?.path)
    const next = migration?.records ?? combineBibliographies(libraryRecords, incoming).records
    if (!session || (online && !migration)) {
      // The room is the live source. Selective sync materializes references.json
      // on disk and handles a concurrent local edit using its saved baseline.
      if (online && binding) {
        combineBibliographies(readProjectResources(binding.document).citations, incoming)
        publishProjectResources(binding.document, { images: [], citations: incoming })
        applySharedProjectResources(readProjectResources(binding.document))
      } else {
        // A bulk import must not report success when the browser quota has
        // rejected the only persisted copy of the newly imported records.
        try { manuscriptStorage.setItem(CITATIONS_KEY, referenceJson(next)) }
        catch { throw new Error('The browser could not save this library. Free some storage or import it on desktop.') }
        setCitations(next)
      }
      if (content !== original) updateStructuredManuscript(binding?.publishPortableSource?.(content) ?? content)
      setToast('References imported')
      return
    }

    const stillCurrent = () => original === manuscriptSourceRef.current && session.root === desktopSessionRef.current?.root
      && session.path === desktopSessionRef.current.path && binding === figureCollaborationBindingRef.current
      && online === collaborationSessionActiveRef.current && (!online || manuscriptEditAllowedRef.current)
      && (!migration || !binding || referenceJson(readProjectResources(binding.document).citations) === migration.shared)
    if (migration && link && selectiveSync.active && (!selectiveSync.snapshot || selectiveSync.snapshot.busy || selectiveSync.snapshot.stale
      || selectiveSync.snapshot.rows.some(row => row.tracked && [session.path, DEFAULT_ACQUISITION_BIBLIOGRAPHY].includes(row.path)
        && ['conflict', 'error', 'too-large'].includes(row.state)))) {
      throw new Error('Check synchronization in Files before converting the bibliography.')
    }
    if (migration && sync && online && binding) {
      const stage = new Y.Doc()
      try { publishProjectResources(stage, { images: readProjectResources(binding.document).images, citations: next }) }
      finally { stage.destroy() }
    }
    citationAcquisitionRunningRef.current = true
    setMigratingLibrary(Boolean(migration))
    try {
      await desktopSaveQueueRef.current
      await citationLockSaveQueueRef.current
      const current = desktopSessionRef.current
      if (!current || desktopSaveBlockedRef.current || !stillCurrent()) throw new Error('Reopen the current manuscript before changing its bibliography.')
      if (migration && link) {
        const { serviceUrl, workspaceId, projectId } = link
        const local = await desktopHost.readDocument(session.root, session.path)
        if (online && (local.hash !== current.hash || workingReviewSource(local.content) !== original)) {
          throw new Error('The local and online manuscripts differ. Synchronize them in Files before converting.')
        }
        // Exclude the originals and the new file before committing any data.
        // Opt in only after a successful conversion, never after a stale preview.
        await retireBibliographySyncPaths(session.root, { serviceUrl, workspaceId, projectId }, library.legacy, false)
        if (!stillCurrent()) throw new Error('The paper changed. Review the bibliography again.')
      }
      const result = await writeDesktopLibrary(current, content, next, migration?.additions ?? JSON.parse(referenceJson(incoming)),
        migration ? migration.hash : citationBibliographyRef.current.hash, [], migration?.migrationSources ?? [])
      setSaveProblem('')
      setSaveState('saved')
      if (migration && link) {
        const { serviceUrl, workspaceId, projectId } = link
        const baseline = collaborationBaselineRef.current
        if (baseline) collaborationBaselineRef.current = baseline.then(value => ({ ...value, bibliographyHash: result.bibliographyHash }))
        if (online && binding && binding === figureCollaborationBindingRef.current && manuscriptEditAllowedRef.current) {
          if (migration.shared !== referenceJson(readProjectResources(binding.document).citations)) {
            throw new Error('Converted locally. The online references changed during conversion. Review the copies in Files.')
          }
          if (sync) publishProjectResources(binding.document, { images: [], citations: next })
          applyCollaborativeSource(binding.publishPortableSource!(content) ?? content)
        }
        if (sync) await retireBibliographySyncPaths(session.root, { serviceUrl, workspaceId, projectId }, library.legacy, true)
      }
      setToast(migration ? 'Bibliography converted · original files kept' : 'References imported')
    } finally {
      citationAcquisitionRunningRef.current = false
      setMigratingLibrary(false)
    }
  }

  const confirmCitationPicker = async () => {
    if (!canEditManuscript) {
      setToast('Your collaboration role cannot change manuscript citations')
      return
    }
    if (!citationPickerItems.length || citationAcquisitionState === 'saving') {
      setToast('Select at least one source for the citation')
      return
    }
    const selectedItems = citationPickerItems.map((item) => ({
      ...item, narrative: narrativeCitation, suppressAuthor: narrativeCitation ? false : item.suppressAuthor,
    }))
    const selectedAcquisitions = transientAcquisitionRecords.filter((record) => selectedItems.some((item) => item.citekey === record.citekey))
    const session = desktopSessionRef.current
    if (requiresMigration && selectedAcquisitions.length) {
      setCitationSearchOpen(false)
      setLibraryOpen(true)
      return
    }
    const structuredCitationLabel = formatCitationCluster(mergeCitationRecords(citations, selectedAcquisitions), selectedItems)
    if (!session || collaborationSessionActiveRef.current || !selectedAcquisitions.length) {
      const needsLibrary = selectedAcquisitions.length && citationPickerTarget !== 'legacy-cluster'
      if (needsLibrary) {
        try { canonicalCitationSource(manuscriptSourceRef.current, session?.path) }
        catch (error) { setToast(readableError(error)); return }
      }
      if (collaborationSessionActiveRef.current && collaborativeEditorBinding) {
        const selected = mergeCitationRecords(citations, selectedAcquisitions).filter((record) => selectedItems.some((item) => item.citekey === record.citekey))
        try { publishProjectResources(collaborativeEditorBinding.document, { images: [], citations: selected }) }
        catch (error) { setToast(`Citation could not be shared · ${readableError(error)}`); return }
      }
      if (selectedAcquisitions.length) setCitations((current) => mergeCitationRecords(current, selectedAcquisitions))
      if (citationPickerTarget === 'structured-selection') {
        if (!structuredEditorRef.current?.insertCitation(selectedItems, structuredCitationLabel)) {
          setToast('Place the cursor in the manuscript before inserting a citation')
          return
        }
      } else if (citationPickerTarget === 'structured-citation') {
        if (!structuredCitationSelection || !structuredEditorRef.current?.replaceCitation(structuredCitationSelection.id, selectedItems, structuredCitationLabel)) {
          setToast('That citation is no longer present in the manuscript')
          return
        }
        setStructuredCitationSelection({ ...structuredCitationSelection, items: selectedItems })
      } else {
        updateDraft(applyDraftCitationTransaction(draft, selectedItems))
      }
      if (needsLibrary) {
        const source = manuscriptSourceRef.current
        const updated = canonicalCitationSource(source, session?.path)
        if (updated !== source) updateStructuredManuscript(collaborativeEditorBinding?.publishPortableSource?.(updated) ?? updated)
      }
      setCitationSearchOpen(false)
      setCitationQuery('')
      setCitationEditKey(selectedItems[0].citekey)
      setToast(`${selectedItems.length} source${selectedItems.length === 1 ? '' : 's'} in citation`)
      return
    }

    setCitationAcquisitionState('saving')
    citationAcquisitionRunningRef.current = true
    setSaveState('saving')
    try {
      await desktopSaveQueueRef.current
      await citationLockSaveQueueRef.current
      const currentSession = desktopSessionRef.current
      if (!currentSession || currentSession.root !== session.root || currentSession.path !== session.path) {
        throw new Error('The active project changed before citation acquisition could start.')
      }
      const target = citationBibliographyRef.current
      const resolutionDiagnostics: DocumentDiagnostic[] = []
      const canonicalRecords = await Promise.all(selectedAcquisitions.map(async (record) => {
        if (!record.doi || record.provenance?.origin === 'manual-import') return persistedAcquisitionRecord(record, target.path)
        try {
          return canonicalizeAcquisitionRecord(record, await desktopHost.resolveDoiCsl(record.doi), target.path)
        } catch (error) {
          resolutionDiagnostics.push({
            code: `citation-doi-resolution-${record.citekey}`,
            level: 'info',
            message: `Canonical DOI metadata was unavailable for @${record.citekey}; the reviewed provider metadata was retained. ${readableError(error)}`,
          })
          return persistedAcquisitionRecord(record, target.path)
        }
      }))
      const nextCitations = mergeCitationRecords(citations, canonicalRecords)
      const nextDraft: DraftState = citationPickerTarget !== 'legacy-cluster'
        ? draft
        : { ...draft, ...applyDraftCitationTransaction(draft, selectedItems) }
      const citationLabel = formatCitationCluster(nextCitations, selectedItems)
      const structuredSource = citationPickerTarget === 'structured-selection'
        ? structuredEditorRef.current?.citationSource(selectedItems, citationLabel)
        : citationPickerTarget === 'structured-citation' && structuredCitationSelection
          ? structuredEditorRef.current?.citationReplacementSource(structuredCitationSelection.id, selectedItems, citationLabel)
          : null
      if (citationPickerTarget !== 'legacy-cluster' && !structuredSource) {
        throw new Error('Place the cursor in the manuscript before inserting a citation.')
      }
      const documentContent = canonicalCitationSource(structuredSource ?? reviewedProjection(nextDraft), currentSession.path)
      const result = await writeDesktopLibrary(currentSession, documentContent, nextCitations,
        canonicalRecords.map(record => citationRecordToAcquisitionCsl(record, target.path)), target.hash, resolutionDiagnostics)
      setStructuredMode(citationPickerTarget !== 'legacy-cluster' || structuredMode)
      if (citationPickerTarget === 'structured-citation' && structuredCitationSelection) {
        setStructuredCitationSelection({ ...structuredCitationSelection, items: selectedItems })
      }
      setCitationSearchOpen(false)
      setCitationQuery('')
      setCitationEditKey(selectedItems[0].citekey)
      setSaveProblem('')
      setSaveState('saved')
      setToast(`${result.acquired ? `${result.acquired} portable record${result.acquired === 1 ? '' : 's'} acquired` : 'Citation already acquired'} · ${selectedItems.length} source${selectedItems.length === 1 ? '' : 's'} in citation`)
    } catch (error) {
      const failure = normaliseHostFailure(error)
      if (failure.kind === 'conflict') {
        desktopSaveBlockedRef.current = true
        setSaveState('conflict')
      } else {
        setSaveState('error')
      }
      setSaveProblem(failure.message)
      setToast(`Citation was not inserted · ${failure.message}`)
    } finally {
      citationAcquisitionRunningRef.current = false
      setCitationAcquisitionState('idle')
    }
  }

  const openCitationDetails = () => {
    setStructuredCitationSelection(null)
    setCitationEditKey(draftCitationItems[0]?.citekey ?? '')
    setCitationOpen(true)
  }

  const openStructuredCitationDetails = (id: string, items: CitationItem[], anchor: HTMLElement) => {
    setValueSelection(undefined)
    setStructuredCitationSelection({ id, items, anchor })
    setCitationEditKey(items[0]?.citekey ?? '')
    setCitationOpen(true)
  }

  const updateCitationItems = (items: CitationItem[]) => {
    if (!canEditManuscript) return
    if (structuredMode && structuredCitationSelection) {
      const rendered = formatCitationCluster(citations, items)
      if (structuredEditorRef.current?.replaceCitation(structuredCitationSelection.id, items, rendered)) {
        setStructuredCitationSelection({ ...structuredCitationSelection, items })
      }
      return
    }
    updateDraft(applyDraftCitationTransaction(draft, items))
  }

  const updateCitationItem = (citekey: string, patch: Partial<CitationItem>) =>
    updateCitationItems(detailCitationItems.map(item => item.citekey === citekey ? { ...item, ...patch } : item))

  const citationFormControl = <CitationFormSelect narrative={Boolean(detailCitationItems[0]?.narrative)}
    legacy={detailCitationItems.some(item => item.suppressAuthor)} disabled={!canEditManuscript}
    onChange={narrative => updateCitationItems(detailCitationItems.map(item => ({ ...item, narrative, suppressAuthor: false })))} />

  const removeCitationItem = (citekey: string) => {
    if (!canEditManuscript) return
    const items = detailCitationItems.filter((item) => item.citekey !== citekey)
    if (!items.length) {
      setToast('A citation cluster needs at least one source')
      return
    }
    if (structuredMode && structuredCitationSelection) {
      const rendered = formatCitationCluster(citations, items)
      if (structuredEditorRef.current?.replaceCitation(structuredCitationSelection.id, items, rendered)) {
        setStructuredCitationSelection({ ...structuredCitationSelection, items })
      }
    } else {
      updateDraft(applyDraftCitationTransaction(draft, items))
    }
    setCitationEditKey(items[0].citekey)
  }

  const onBibliographySelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    if (!/\.(bib|bibtex|biblatex|json|ris|enw)$/i.test(file.name)) {
      setToast('Choose a BibTeX, CSL JSON, RIS, or EndNote bibliography')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setToast('Bibliography files larger than 10 MB are not indexed')
      return
    }
    setProjectMenuOpen(false)
    if (!citationSearchOpen) openCitationPicker()
    showCitationIntake(await file.text(), file.name)
  }

  const updateCitationPreferences = (style: CitationStyleId, locale: CitationLocale) => {
    if (!canEditManuscript) return
    setCitationStyle(style)
    setCitationLocale(locale)
    const root = desktopSessionRef.current?.root
    if (!root || !desktopHost.available) return
    void desktopHost.setCitationPreferences(root, style, locale).then(() => {
      if (desktopSessionRef.current?.root === root) setCitationPreferenceDiagnostics([])
    }).catch((error) => {
      if (desktopSessionRef.current?.root !== root) return
      setCitationPreferenceDiagnostics([{
        code: 'citation-preferences-save',
        level: 'warning',
        message: `${normaliseHostFailure(error).message} The current citation format remains active for this session.`,
      }])
    })
  }

  const changeCitationStyle = (style: CitationStyleId) => updateCitationPreferences(style, citationLocale)
  const changeCitationLocale = (locale: CitationLocale) => updateCitationPreferences(citationStyle, locale)

  useEffect(() => {
    if (!desktopHost.available || builtInProject || collaborationLaunch || desktopProjectLaunch || initialExperience || reopenAttemptedRef.current) return
    reopenAttemptedRef.current = true
    const root = localStorage.getItem(LAST_PROJECT_ROOT_KEY)
    if (root) void openDesktopProject(root, false)
  }, [])

  const syncPreviewFiles = async () => {
    const binding = figureCollaborationBindingRef.current
    if (!binding) return []
    const resources = readProjectResources(binding.document)
    return [
      ...resources.images.map((image) => ({ path: image.path, bytes: base64ToBytes(image.base64) })),
      ...(resources.citations.length ? [{ path: DEFAULT_ACQUISITION_BIBLIOGRAPHY, bytes: serializeSyncReferences(resources.citations) }] : []),
    ]
  }
  const syncLocalApplied = async (path: string, result?: { hash: string }) => {
    const session = desktopSessionRef.current
    if (!session) return
    const binding = figureCollaborationBindingRef.current
    const isCurrent = () => desktopSessionRef.current?.root === session.root
      && desktopSessionRef.current.path === session.path && figureCollaborationBindingRef.current === binding
    const [verified] = await desktopHost.inspectProjectSyncFiles(session.root, [path])
    if (!isCurrent() || result && verified?.hash !== result.hash) return
    const synchronizedHash = result?.hash ?? verified?.hash
    if (path !== session.path && synchronizedHash) fileWorkspaceRef.current?.refreshSyncedFile(path, synchronizedHash)
    if (path === session.path) {
      const document = await desktopHost.readDocument(session.root, session.path)
      if (!isCurrent()) return
      if (result && await projectAssetHash(new TextEncoder().encode(document.content)) !== result.hash) return
      if (!isCurrent() || desktopSessionRef.current?.hash !== session.hash) return
      const matchesLive = document.content === manuscriptSourceRef.current
      replaceDesktopSession({ ...session, hash: document.hash, savedRevision: matchesLive ? draftRevisionRef.current : session.savedRevision })
      desktopSaveBlockedRef.current = false
      setSaveProblem('')
      if (matchesLive) { setSaveState('saved'); setLocalSyncSource(manuscriptSourceRef.current) }
    }
    // Owner checkpoints retain their independent expected-hash guard after an automatic file update.
    const baseline = collaborationBaselineRef.current
    const previous = await baseline
    const canUpdateBaseline = () => isCurrent() && collaborationBaselineRef.current === baseline
    if (canUpdateBaseline() && previous?.root === session.root) {
      if (/\.(?:png|jpe?g|gif|webp|svg|tiff?|pdf|eps)$/i.test(path)) {
        try {
          const [file] = await desktopHost.inspectProjectSyncFiles(session.root, [path])
          if (canUpdateBaseline() && file?.hash === synchronizedHash) collaborationBaselineRef.current = Promise.resolve({ ...previous, assets: { ...previous.assets, [path]: file?.hash ?? null } })
        } catch { /* The next guarded checkpoint reports an unavailable asset. */ }
      } else if (path === DEFAULT_ACQUISITION_BIBLIOGRAPHY && verified?.exists && verified.bytes <= 10 * 1024 * 1024) {
        const bibliography = await desktopHost.readBibliography(session.root, path)
        if (await projectAssetHash(new TextEncoder().encode(bibliography.content)) !== synchronizedHash || !canUpdateBaseline()) return
        citationBibliographyRef.current = { path, hash: bibliography.hash }
        collaborationBaselineRef.current = Promise.resolve({ ...previous, bibliographyHash: bibliography.hash })
      }
    }
  }
  const defaultSyncReferences = () => syncReferences(manuscriptSourceRef.current, desktopSessionRef.current?.path ?? '')
  const selectiveSync = useProjectSynchronization({
    project: desktopProject,
    manuscriptPath: desktopSession?.path,
    service: collaborationFileService,
    connected: !migratingLibrary && collaborationStatus === 'connected' && Boolean(collaborativeEditorBinding),
    defaultFigurePaths: () => defaultSyncReferences().figurePaths,
    defaultBibliographyPaths: () => defaultSyncReferences().bibliographyPaths,
    getPreviews: syncPreviewFiles,
    canonicalizePreview: canonicalizeSyncPreview,
    getManuscript: () => {
      const session = desktopSessionRef.current
      const binding = figureCollaborationBindingRef.current
      if (!session || !binding?.publishPortableSource) return undefined
      // Compare the actual manuscript bytes. A bibliography conversion is an explicit edit.
      return {
        path: session.path,
        read: async () => new TextEncoder().encode(manuscriptSourceRef.current),
        write: async (bytes: Uint8Array, expectedVersionId: string) => {
          const observed = manuscriptSourceRef.current
          const token = await projectSyncLiveTextVersion(new TextEncoder().encode(observed))
          if (expectedVersionId !== token || observed !== manuscriptSourceRef.current || session.root !== desktopSessionRef.current?.root || session.path !== desktopSessionRef.current?.path || binding !== figureCollaborationBindingRef.current || !manuscriptEditAllowedRef.current) throw new Error('The online manuscript changed. Refresh the conflict before choosing a version.')
          const requested = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
          const published = binding.publishPortableSource!(requested) ?? requested
          applyCollaborativeSource(published)
          const actual = new TextEncoder().encode(manuscriptSourceRef.current)
          return { versionId: await projectSyncLiveTextVersion(actual), bytes: actual }
        },
      }
    },
    publishPreview: async (path, bytes, expectedHash) => {
      if (path.startsWith('sync-conflicts/') || /\.conflict-(?:local|online)-[a-f0-9]+(?:\.|$)/i.test(path)) return
      const binding = figureCollaborationBindingRef.current
      const session = desktopSessionRef.current
      if (!binding || !manuscriptEditAllowedRef.current) throw new Error('Reconnect with editing access before sharing updated previews.')
      const proposedPreview = path === DEFAULT_ACQUISITION_BIBLIOGRAPHY ? await canonicalizeSyncPreview(path, bytes) : undefined
      const observed = (await syncPreviewFiles()).find((file) => file.path === path)
      const observedHash = observed ? await projectAssetHash(observed.bytes) : null
      const stillCurrent = (await syncPreviewFiles()).find((file) => file.path === path)
      if (!manuscriptEditAllowedRef.current || session?.root !== desktopSessionRef.current?.root || session?.path !== desktopSessionRef.current?.path || observedHash !== expectedHash || binding !== figureCollaborationBindingRef.current || (observed ? !stillCurrent || observed.bytes.length !== stillCurrent.bytes.length || !observed.bytes.every((value, index) => value === stillCurrent.bytes[index]) : Boolean(stillCurrent))) throw new Error('The shared preview or editing access changed during synchronization. Both copies are preserved; refresh before resolving it.')
      if (path === DEFAULT_ACQUISITION_BIBLIOGRAPHY) {
        const parsed = parseBibliographyFile(path, new TextDecoder('utf-8', { fatal: true }).decode(bytes), 'project-file')
        if (parsed.diagnostics.some((diagnostic) => diagnostic.level === 'error')) throw new Error('The reference file needs repair before its metadata can be shared.')
        const stage = new Y.Doc()
        try { publishProjectResources(stage, { images: readProjectResources(binding.document).images, citations: parsed.records }) } finally { stage.destroy() }
        const keep = new Set(parsed.records.map((record) => `citation:${record.citekey}`))
        binding.document.transact(() => {
          const map = binding.document.getMap(PROJECT_RESOURCES_ROOT)
          for (const key of map.keys()) if (key.startsWith('citation:') && !keep.has(key)) map.delete(key)
          publishProjectResources(binding.document, { images: [], citations: parsed.records })
        }, 'draftmatter-synchronized-references')
      } else if (projectFigureType(path)) {
        if (bytes.byteLength > MAX_SHARED_IMAGE_BYTES) {
          if (observed) throw new Error('The file version is preserved online, but this figure exceeds the 2 MB preview limit. Reduce it before updating the manuscript preview.')
          return
        }
        publishProjectResources(binding.document, { images: [sharedImage(path, bytes)], citations: [] })
      }
      applySharedProjectResources(readProjectResources(binding.document))
      return proposedPreview
    },
    onLocalApplied: syncLocalApplied,
  })
  const synchronizationProblems = selectiveSync.snapshot?.rows.filter((row) => row.tracked && ['conflict', 'local-missing', 'remote-missing', 'error', 'too-large'].includes(row.state)).length ?? 0
  const syncState = selectiveSync.snapshot
  const linkedStatus = !desktopProject?.config.collaboration ? undefined
    : collaborationStatus !== 'connected' ? collaborationStatus === 'connecting' ? 'Checking online copy…' : 'Offline'
    : syncState?.paused ? 'Live editing on · File sync paused'
    : syncState?.rows.some(row => row.tracked && ['conflict', 'local-missing', 'remote-missing'].includes(row.state)) ? 'Resolve conflict'
    : synchronizationProblems || syncState?.error ? 'Sync needs attention'
    : !syncState?.lastCheckedAt || syncState.stale || syncState.busy || syncState.rows.some(row => row.tracked && row.state !== 'current') ? 'Checking online copy…'
    : 'Up to date'


  const commandEntries: CommandPaletteEntry[] = [
    {
      id: 'find-document', label: 'Find in document', description: 'Search manuscript text with Command F or Control F',
      keywords: 'find search document text next previous', icon: <span className="command-icon"><Icon name="search" size={17} /></span>,
      action: () => { setCommandOpen(false); openDocumentFind() },
    },
    {
      id: 'recovery-history', label: 'History', description: 'Browse local recovery snapshots and restore an earlier version',
      keywords: 'history recovery snapshot version restore', icon: <span className="command-icon"><Icon name="history" size={17} /></span>,
      action: () => { setCommandOpen(false); setRecoveryOpen(true) },
    },
    {
      id: 'project-files', label: 'Browse project files', description: 'Find figures, data, and files available locally or online', keywords: 'files folder image figure data shared online local sync',
      icon: <span className="command-icon"><Icon name="folder" size={17} /></span>, action: () => { setCommandOpen(false); openProjectFiles() },
    },
    {
      id: 'export', label: 'Export manuscript', description: 'Download a Word document, PDF, web page, or project copy', keywords: 'publish download print docx pdf html',
      icon: <span className="command-icon"><Icon name="download" size={17} /></span>, action: () => { setCommandOpen(false); setExportOpen(true) },
    },
    ...(onOpenLearn ? [{
      id: 'learn', label: 'Learn DraftMatter', description: 'Get help with writing, figures, references, and collaboration', keywords: 'help guide tutorial',
      icon: <span className="command-icon"><Icon name="info" size={17} /></span>, action: () => { setCommandOpen(false); void leaveEditor(onOpenLearn) },
    }] : []),
    {
      id: 'focus-mode',
      label: focusMode ? 'Leave focus mode' : 'Enter focus mode',
      description: focusMode ? 'Restore navigation and project controls' : 'Show only the manuscript and essential writing tools',
      keywords: 'focus zen concentrate distraction writing',
      icon: <span className="command-icon"><Icon name="focus" size={17} /></span>,
      action: () => {
        setCommandOpen(false)
        if (focusMode) setFocusMode(false)
        else enterFocusMode()
      },
    },
    {
      id: 'citation',
      label: 'Insert citation',
      description: 'Search Zotero and project bibliography',
      keywords: 'reference source cite bibliography zotero crossref',
      icon: <span className="command-icon">@</span>,
      shortcut: '⌘ ⇧ C',
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); openCitationPicker() },
    },
    {
      id: 'comment',
      label: 'Add comment',
      description: 'Attach a note to selected text',
      keywords: 'review feedback thread note',
      icon: <span className="command-icon"><Icon name="message" size={17} /></span>,
      disabled: !canCommentReview,
      action: () => {
        setCommandOpen(false)
        if (structuredReviewSelection) addCommentToSelection(structuredReviewSelection)
        else setToast('Select some manuscript text to add a comment')
      },
    },
    {
      id: 'authors',
      label: 'Manage manuscript authors',
      description: 'Edit names, ORCID identifiers, and affiliations',
      keywords: 'author coauthor metadata yaml publication byline',
      icon: <span className="command-icon"><Icon name="users" size={17} /></span>,
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); openPublicationAuthors() },
    },
    {
      id: 'section',
      label: 'Add section',
      description: 'Insert a heading and update the outline',
      keywords: 'heading h2 structure outline',
      icon: <span className="command-icon">H2</span>,
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); addStructuredSection() },
    },
    {
      id: 'inline-equation',
      label: 'Insert inline equation',
      description: 'Place a rendered equation in the sentence',
      keywords: 'math latex tex formula',
      icon: <span className="command-icon">∑</span>,
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); openInsertBlock('equation-inline') },
    },
    {
      id: 'display-equation',
      label: 'Insert display equation',
      description: 'Add a centered equation that can be referenced',
      keywords: 'math latex tex formula block',
      icon: <span className="command-icon">∫</span>,
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); openInsertBlock('equation-display') },
    },
    {
      id: 'cross-reference',
      label: 'Insert cross-reference',
      description: 'Link a figure, table, equation, or section',
      keywords: 'xref link target figure table equation section',
      icon: <span className="command-icon">§</span>,
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); openInsertBlock('cross-reference') },
    },
    {
      id: 'footnote',
      label: 'Insert footnote',
      description: 'Add a reference here and its definition below',
      keywords: 'note reference definition',
      icon: <span className="command-icon">¹</span>,
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); openInsertBlock('footnote') },
    },
    {
      id: 'table',
      label: 'Insert table',
      description: 'Create an editable table with an optional caption',
      keywords: 'rows columns data grid caption',
      icon: <span className="command-icon"><Icon name="table" size={17} /></span>,
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); openInsertBlock('table') },
    },
    {
      id: 'figure',
      label: 'Insert figure',
      description: 'Add an image, description, and caption',
      keywords: 'image picture graphic caption',
      icon: <span className="command-icon"><Icon name="image" size={17} /></span>,
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); openInsertBlock('figure') },
    },
    {
      id: 'published-value',
      label: 'Insert computed value',
      description: 'Place a retained statistic or model result in the sentence',
      keywords: 'statistic result value inline reproducible number',
      icon: <span className="command-icon">123</span>,
      disabled: !canEditManuscript,
      action: () => { setCommandOpen(false); openInsertBlock('published-value') },
    },
    {
      id: 'setup-cell',
      label: setupCell ? 'Edit shared setup' : 'Add shared setup',
      description: desktopSession
        ? setupCell ? 'Open the project’s single setup cell' : 'Add the project’s single setup cell in Code & computation'
        : 'View-only in the browser · open the project in DraftMatter desktop to change setup',
      keywords: 'setup imports packages data state kernel reproducible',
      icon: <span className="command-icon">⚙</span>,
      disabled: !canEditManuscript || !desktopSession,
      action: () => { setCommandOpen(false); openInsertBlock('setup-cell') },
    },
    {
      id: 'values-cell',
      label: 'Create a value calculation',
      description: desktopSession ? 'Compute inline manuscript values from project-only code' : 'View-only in the browser · desktop project required',
      keywords: 'values statistic publish scalar code computation',
      icon: <span className="command-icon">123</span>,
      disabled: !canEditManuscript || !desktopSession,
      action: () => { setCommandOpen(false); openInsertBlock('values-cell') },
    },
    {
      id: 'figure-cell',
      label: 'Add reproducible figure',
      description: desktopSession ? 'Generate a figure from optional project code' : 'Optional computation · desktop project required',
      keywords: 'execute python r julia source figure',
      icon: <span className="command-icon"><Icon name="code" size={17} /></span>,
      disabled: !canEditManuscript || !desktopSession,
      action: () => { setCommandOpen(false); openInsertBlock('figure-cell') },
    },
    {
      id: 'table-cell',
      label: 'Add reproducible table',
      description: desktopSession ? 'Generate a table from optional project code' : 'Optional computation · desktop project required',
      keywords: 'execute python r julia source table dataframe data frame',
      icon: <span className="command-icon"><Icon name="table" size={17} /></span>,
      disabled: !canEditManuscript || !desktopSession,
      action: () => { setCommandOpen(false); openInsertBlock('table-cell') },
    },
    {
      id: 'run-cell',
      label: 'Run code cell',
      description: desktopSession ? 'Execute the current cell explicitly' : 'Desktop project required · unavailable to browser collaborators',
      keywords: 'execute play python r julia',
      icon: <span className="command-icon"><Icon name="play" size={17} /></span>,
      shortcut: '⌘ ↵',
      disabled: !desktopSession,
      action: () => { setCommandOpen(false); runCell() },
    },
    {
      id: 'source',
      label: 'View manuscript source',
      description: 'Advanced: inspect the underlying document',
      keywords: 'markdown qmd original final projection raw',
      icon: <span className="command-icon"><Icon name="code" size={17} /></span>,
      action: () => { setCommandOpen(false); openSourceInspector() },
    },
  ]
  const normalizedCommandQuery = commandQuery.trim().toLocaleLowerCase()
  const filteredCommandEntries = normalizedCommandQuery
    ? commandEntries.filter((entry) => `${entry.label} ${entry.description} ${entry.keywords ?? ''}`.toLocaleLowerCase().includes(normalizedCommandQuery))
    : commandEntries
  const resolvedCommandActiveIndex = Math.min(commandActiveIndex, Math.max(0, filteredCommandEntries.length - 1))
  const runCommandEntry = (entry: CommandPaletteEntry | undefined) => {
    if (!entry || entry.disabled) return
    entry.action()
  }
  const legacyOutlineItems = [
    { id: 'title', title: draft.title, level: 1 },
    { id: 'abstract', title: 'Abstract', level: 2, detail: `${countWords(draft.abstract)}w` },
    { id: 'introduction', title: 'Introduction', level: 2, detail: `${countWords(draft.introduction)}w` },
    { id: 'methods', title: 'Methods', level: 2, detail: `${countWords(draft.methods)}w` },
    { id: 'code-cell', title: 'Canopy response', level: 3, detail: 'Fig. 1' },
    { id: 'results', title: 'Results', level: 2, detail: `${countWords(draft.resultsLead)}w` },
    { id: 'conclusion', title: 'Conclusion', level: 2, detail: `${countWords(draft.conclusion)}w` },
    { id: 'references', title: 'References', level: 2, detail: String(renderedBibliography.length) },
  ]
  const normalizedOutlineQuery = outlineQuery.trim().toLocaleLowerCase()
  const outlineMatches = (item: { title: string; level: number }) => item.level <= outlineMaxDepth
    && (!normalizedOutlineQuery || item.title.toLocaleLowerCase().includes(normalizedOutlineQuery))
  const visibleStructuredOutline = structuredOutline.filter(outlineMatches)
  const visibleLegacyOutline = legacyOutlineItems.filter(outlineMatches)
  const outlineCount = structuredMode ? structuredOutline.length : legacyOutlineItems.length
  const visibleOutlineCount = structuredMode ? visibleStructuredOutline.length : visibleLegacyOutline.length
  const outlineFiltered = Boolean(normalizedOutlineQuery) || outlineMaxDepth < 6
  const codeWorkspaceState = !desktopSession
    ? executionBoundaryKind === 'template'
      ? 'Template'
      : executionBoundaryKind === 'shared-desktop'
        ? 'Local copy required to run'
        : canEditCellSource ? 'Edit shared code' : 'View only'
    : executableCells.length === 0
      ? 'Choose a language'
      : executionSummaryStatus === 'current'
        ? 'Ready'
        : executionSummaryStatus === 'running'
          ? 'Running'
          : 'Needs run'
  const collaborationConnectionPending = collaborationSessionActive && collaborationStatus !== 'connected'
  const documentSaveLabel = collaborationConnectionPending
    ? collaborationStatus === 'connecting' ? 'Connecting to collaboration…' : 'Collaboration offline · check connection'
    : collaborationUncheckpointed
    ? 'Live changes · checkpoint needed'
    : saveState === 'saving'
      ? desktopSession ? 'Saving to project…' : 'Saving locally…'
      : saveState === 'conflict'
        ? 'External change detected'
        : saveState === 'error'
          ? 'Save paused'
          : desktopSession ? 'Saved to project' : collaborationSessionActive ? 'Online collaboration connected' : 'Saved locally in this browser'
  const runAllButton = desktopSession && executableCells.length > 0 && (
    <button type="button" title={RUN_ALL_CELLS_DESCRIPTION}
      disabled={executionPlanBusy || !canEditManuscript} onClick={() => void requestExecution({ kind: 'clean-all' })}>
      <Icon name="play" size={13} />Run all cells
    </button>
  )
  const currentRunEvidence = !executionPlanBusy && cleanRunCertification && verifiedRun?.source === manuscriptSource
    && verifiedRun.id === cleanRunCertification.cleanRunId ? verifiedRun : undefined
  const runAllFeedback = (lastRunAll || currentRunEvidence) && <div className="run-all-feedback" role="status">
    {lastRunAll && <span>Last run · {runAllSummaryText(lastRunAll)}</span>}
    {lastRunAll?.problemCellId && <button type="button" onClick={() => {
      setExportOpen(false)
      revealPanelManagedCell(lastRunAll.problemCellId!)
    }}>Go to cell {lastRunAll.problemCellId}</button>}
    {currentRunEvidence && <span>{currentRunEvidence.problem ?? 'All results are up to date.'}</span>}
  </div>
  const renderManagedEditor = (cell: ExecutableCell, inline = false, inOutput = false) => (
    <ManagedCodeCellEditor key={cell.id} cell={cell} inline={inline} focusOnOpen={inline && !inOutput} initiallyOpen={cell.role === 'setup' || drawerSourceId === cell.id}
      readOnly={!canEditCellSource}
      readOnlyMessage={!desktopSession ? executionBoundaryKind === 'template' ? 'Template source · make a project copy to edit' : sharedManuscript ? 'Shared source · read only' : 'Portable source · view only in browser' : undefined}
      sourceNoteHref={resultDesktopHref ?? undefined}
      sourceNote={!inOutput && !desktopSession && (inline || sharedManuscript) ? DESKTOP_RESULT_NOTE : undefined}
      onSave={(id, next, previous) => savePanelManagedCell(id, next, previous, inline)}
      onRun={desktopSession && canEditCellSource ? async (id, savedSource) => {
        const projection = cleanExecutionProjection(manuscriptSourceRef.current)
        if (!projection.ok || !extractExecutableCells(projection.source).cells.some((candidate) => candidate.id === id && candidate.source === savedSource)) {
          setToast('The calculation changed. Review its saved source before running.')
          return
        }
        await requestExecution({ kind: 'cell', cellId: id, expectedSource: savedSource })
      } : undefined}
      runDisabled={executionPlanBusy}
      formatOnSave={Boolean(desktopSession && (cell.language === 'julia'
        ? juliaEnvironment?.packages.some((entry) => entry.name === 'JuliaFormatter') !== false
        : formatterStatuses[cell.language]?.available !== false))}
      onFormat={desktopSession && canEditCellSource ? (id, code, automatic) => formatCodeCell(id, cell.language, code, automatic) : undefined}
    />
  )

  const renderExecutionCellRow = (cell: ExecutableCell) => {
    const index = executableCells.findIndex((candidate) => candidate.id === cell.id)
    const state = executionCellStates.find((candidate) => candidate.cellId === cell.id)
    const view = executionViews.find((candidate) => candidate.cellId === cell.id)
    const status = executionActiveCell === cell.id ? 'running' : state?.status ?? 'never-run'
    const result = executionResults[cell.id]
    const managed = isPanelManagedCell(cell)
    return (
      <div className={`execution-cell-row ${managed ? 'panel-managed' : 'manuscript-cell'} ${view?.tone === 'warning' ? 'warning' : ''}`} data-cell-id={cell.id} key={cell.id}>
        <div className="execution-cell-summary">
          <span className="execution-language">{runtimeName(cell.language)}</span>
          <span className="execution-cell-kind">{cell.role === 'setup' ? 'Setup' : cell.role === 'values' ? 'Computed values' : 'Manuscript'}</span>
          <strong>{cell.id}</strong>
          <em className={`cell-status ${status}`}><i />{cellStatusLabel(status)}</em>
          <small>{desktopSession ? state?.reason ?? view?.message ?? 'Ready for an explicit run.' : executionBoundaryKind === 'template' ? 'Make a project copy to establish a new execution state.' : executionBoundaryKind === 'shared-desktop' ? 'Create a local project copy to establish desktop execution state.' : 'Execution status is available in a local DraftMatter desktop project.'}</small>
        </div>
        <div className="execution-cell-actions">
          {!managed && drawerSourceId !== cell.id && <button type="button" onClick={() => revealPanelManagedCell(cell.id)}>{canEditCellSource ? 'Edit source' : 'View source'}</button>}
          {desktopSession ? <>
            {index > 0 && <button className="subtle" onClick={() => void requestExecution({ kind: 'above', cellId: cell.id })} disabled={executionPlanBusy || !canEditManuscript}>Run above</button>}
            {executionActiveCell === cell.id
              ? <button onClick={() => void interruptExecution(cell.language)}><Icon name="close" size={13} /> Interrupt</button>
              : <button className="run-button" onClick={() => void requestExecution({ kind: 'cell', cellId: cell.id })} disabled={executionPlanBusy || !canEditManuscript}><Icon name="play" size={13} /> Run</button>}
          </> : <span className="execution-cell-view-only"><Icon name="eye" size={13} /> {executionBoundaryKind === 'template' ? 'Template · copy to run' : executionBoundaryKind === 'shared-desktop' ? 'Local copy required' : executionBoundaryKind === 'shared-browser' ? 'Run on desktop' : 'Browser view only'}</span>}
        </div>
        {(managed || drawerSourceId === cell.id) && renderManagedEditor(cell)}
        {view?.provenance.length ? <p className="execution-cell-provenance">{view.provenance.join(' · ')}</p> : null}
        {result && (
          <div className="structured-live-result" aria-label={`Latest execution result for ${cell.id}`}>
            <ExecutionOutputView result={result} artifactUrl={(path) => desktopSession ? projectArtifactUrl(desktopSession.root, path) : path} />
          </div>
        )}
      </div>
    )
  }

  const manuscriptPicker = pendingProject && (
    <div className="modal-backdrop manuscript-picker-backdrop" onMouseDown={closeManuscriptPicker}>
      <div className="manuscript-picker-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="Choose main manuscript">
        <div className="create-project-head">
          <span className="project-file-icon"><Icon name="document" size={18} /></span>
          <div><span className="eyebrow">Project manuscript</span><h2>Choose the document to open</h2><p>Choose the manuscript for {pendingProject.project.config.name}. DraftMatter will open it next time.</p></div>
          <button className="icon-button" disabled={projectBusy} autoFocus onClick={closeManuscriptPicker} aria-label="Close manuscript chooser"><Icon name="close" /></button>
        </div>
        <div className="manuscript-choice-list">
          {pendingProject.project.documents.map((document) => (
            <button key={document.path} onClick={() => void chooseMainDocument(document.path)} disabled={projectBusy || (desktopSession?.root === pendingProject.project.root && desktopSession.path === document.path)}>
              <span className="project-file-icon"><Icon name="document" size={16} /></span>
              <span><strong>{document.path}</strong><small>{Math.max(1, Math.round(document.bytes / 1024))} KB · modified {new Date(document.modifiedMs).toLocaleString()}</small></span>
              {desktopSession?.root === pendingProject.project.root && desktopSession.path === document.path ? <span>Active</span> : <Icon name="arrowRight" size={15} />}
            </button>
          ))}
        </div>
        {projectBusy && <p role="status">Opening manuscript…</p>}
        {openProblem && <p className="create-project-problem" role="alert">{openProblem}</p>}
        <div className="manuscript-picker-footer"><Icon name="folder" size={14} /><span title={pendingProject.project.root}>{pendingProject.project.root}</span></div>
      </div>
    </div>
  )

  if (awaitingDesktopLaunch) {
    if (manuscriptPicker) return manuscriptPicker
    if (!openProblem) return <PaperLoading />
    return <main className="home-route-status"><section><h1>Could not open manuscript</h1><p role="alert">{openProblem}</p><button onClick={onNavigateHome}>Return to Home</button></section></main>
  }

  return (
    <>
    {manuscriptPicker}
    <div inert={projectBusy || Boolean(pendingProject)} className={`app-shell ${decisionTarget ? 'reviewing-decision' : ''} ${focusMode ? 'focus-mode' : ''} ${demoMode ? 'browser-demo-shell' : ''} ${isPhone ? 'phone-layout' : ''} ${phoneReading ? 'phone-reading' : ''}`}>
      {demoMode && !isPhone && <BrowserDemoNotice onStartTour={exampleTourOpen ? undefined : () => setExampleTourOpen(true)} />}
      <svg className="app-sketch-defs" aria-hidden="true">
        <defs>
          <filter id="app-pencil-wobble" x="-8%" y="-8%" width="116%" height="116%" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency=".013 .2" numOctaves="1" seed="23" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale=".48" xChannelSelector="R" yChannelSelector="G" />
          </filter>
          <filter id="app-pencil-wobble-deep" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency=".011 .12" numOctaves="2" seed="31" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale=".9" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
      <header className="topbar">
        <div className="brand-block">
          <button className="icon-button panel-toggle" aria-label={leftPanelOpen ? 'Hide navigation panel' : 'Show navigation panel'} aria-pressed={leftPanelOpen} onClick={() => setLeftPanelOpen((open) => !open)}>
            <Icon name="panelLeft" />
          </button>
          <div className={`wordmark ${onNavigateHome ? 'wordmark-action' : ''}`} aria-label="DraftMatter home" role={onNavigateHome ? 'button' : undefined} tabIndex={onNavigateHome ? 0 : undefined} onClick={() => void leaveEditor(onNavigateHome)} onKeyDown={onNavigateHome ? (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              void leaveEditor(onNavigateHome)
            }
          } : undefined}>
            <span className="brand-mark" aria-hidden="true"><img src="/draftmatter-pencil-mark.svg" alt="" /></span>
            <span>DraftMatter</span>
          </div>
          <span className="topbar-divider" />
          <div className="project-switcher-wrap">
            <button className={`project-switcher ${projectMenuOpen ? 'active' : ''}`} onClick={() => setProjectMenuOpen((open) => !open)} aria-expanded={projectMenuOpen}>
              <span className={`project-dot ${collaborationUncheckpointed || collaborationConnectionPending ? 'checkpoint-needed' : saveState}`} title={documentSaveLabel} />
              <span className="project-switcher-name" title={desktopSession?.path}>{projectName}{desktopSession && <small>{filename}</small>}{linkedStatus && <span className="topbar-sync-status">{linkedStatus}</span>}</span>
              <Icon name="chevronDown" size={14} />
            </button>
            <span className="document-state visually-hidden" aria-live="polite">{documentSaveLabel}</span>
            <dialog ref={projectWindowDialog} aria-labelledby="project-window-title">
              <h2 id="project-window-title">Open another project</h2>
              <p>Where would you like to browse your papers?</p>
              <button onClick={() => { projectWindowDialog.current?.close(); void leaveEditor(onNavigateHome) }}>This window</button>
              <button onClick={async () => {
                try {
                  if (isTauri()) await invoke('open_project_library_window')
                  else window.open('/', '_blank', 'noopener,noreferrer')
                  projectWindowDialog.current?.close()
                } catch { setProjectWindowError('Could not open a new window. Try again or choose this window.') }
              }}>New window</button>
              <button onClick={() => projectWindowDialog.current?.close()}>Cancel</button>
              {projectWindowError && <p role="alert">{projectWindowError}</p>}
            </dialog>
            {projectMenuOpen && (
              <div className="project-menu popover">
                {isPhone && demoMode && <>
                  <button onClick={() => { setProjectMenuOpen(false); setExampleTourOpen(true) }}><Icon name="spark"/><span>Start guided tour</span></button>
                  <button onClick={() => location.assign('/demo')}><Icon name="undo"/><span>Reset example</span></button>
                </>}
                <div className="project-menu-current">
                  <span className="project-file-icon"><Icon name="document" size={17} /></span>
                  <span><strong>{desktopSession?.path ?? filename}</strong><small title={desktopSession?.root}>{desktopSession
                    ? 'Project folder · saved on disk'
                    : builtInProject
                      ? 'Built-in example · copy before execution'
                      : sharedManuscript
                        ? desktopHost.available ? 'Shared online manuscript · local project not created' : 'Shared online manuscript'
                        : 'Portable manuscript · saved in this browser'}</small></span>
                </div>
                <div className="project-menu-actions">
                  {onNavigateHome && <button onClick={() => {
                    setProjectMenuOpen(false)
                    setProjectWindowError('')
                    projectWindowDialog.current?.showModal()
                  }}><Icon name="folder" size={16} /><span><strong>Open another project…</strong><small>Browse your papers</small></span></button>}
                  {desktopHost.available ? (
                    <>
                      <button onClick={() => void openDesktopProject()} disabled={projectBusy}><Icon name="folder" size={16} /><span><strong>{projectBusy ? 'Opening project…' : 'Open project folder…'}</strong><small>Manuscript, figures, tables, and references</small></span></button>
                      <button onClick={() => void beginCreateDesktopProject()} disabled={projectBusy}><Icon name="plus" size={16} /><span><strong>Create project…</strong><small>Create a named folder in a location you choose</small></span></button>
                    </>
                  ) : (
                    <button onClick={() => fileInputRef.current?.click()}><Icon name="document" size={16} /><span><strong>Open manuscript…</strong><small>DraftMatter manuscript, up to 5 MB</small></span></button>
                  )}
                  <button onClick={() => { setProjectMenuOpen(false); openProjectFiles() }}><Icon name="folder" size={16} /><span><strong>Browse project files</strong><small>Figures, data, local and online copies</small></span></button>
                  {desktopSession && <button aria-label="Open Git" onClick={() => { setProjectMenuOpen(false); setGitPanelOpen(true); setLeftPanelOpen(true) }}>
                    <Icon name="branch" size={16} /><span><strong>Git</strong><small>{currentGit?.repository ? 'Local commits and remote synchronization' : 'Set up Git or inspect local version control'}</small></span>
                  </button>}
                  <button aria-label="Enter focus mode" onClick={() => { setProjectMenuOpen(false); enterFocusMode() }}><Icon name="focus" size={16} /><span><strong>Enter focus mode</strong><small>Keep only the paper and writing tools</small></span></button>
                  {onOpenLearn && <button aria-label="Learn DraftMatter" onClick={() => { setProjectMenuOpen(false); void leaveEditor(onOpenLearn) }}><Icon name="info" size={16} /><span><strong>Learn DraftMatter</strong><small>Writing, figures, references, and collaboration</small></span></button>}
                  <button className="project-menu-example" onClick={() => void openCompleteExample()} disabled={projectBusy}><Icon name="spark" size={16} /><span><strong>Open complete example</strong><small>Citations, review, figures, tables, Python, R, and Julia</small></span></button>
                  {desktopProject && collaborationSession && <button onClick={() => { setProjectMenuOpen(false); desktopProject.config.collaboration ? setCollaborationOpen(true) : setStartCollaborationOpen(true) }}><Icon name="users" size={16} /><span><strong>{desktopProject.config.collaboration ? collaborationRole === 'owner' ? 'Invite collaborators' : 'Collaboration details' : 'Sync online'}</strong><small>{desktopProject.config.collaboration ? `${desktopProject.config.collaboration.workspaceId} · ${desktopProject.config.collaboration.projectId}` : 'Link this local manuscript to an online workspace'}</small></span></button>}
                  <button aria-label="Bibliography" onClick={() => { setProjectMenuOpen(false); setLibraryOpen(true) }}><Icon name="book" size={16} /><span><strong>Bibliography…</strong><small>Import or export · {libraryRecords.length} references</small></span></button>
                  <button onClick={() => void createSnapshot()}><Icon name="clock" size={16} /><span><strong>Save recovery snapshot</strong><small>Keep a private safety copy on this device</small></span></button>
                  <button aria-label="Open local recovery history" onClick={() => { setRecoveryOpen(true); setProjectMenuOpen(false) }}><Icon name="history" size={16} /><span><strong>Recovery history</strong><small>{recoveries.length ? `${recoveries.length} local version${recoveries.length === 1 ? '' : 's'}` : 'No local versions yet'}</small></span><span className="menu-count">{recoveries.length}</span></button>
                  {desktopHost.available && <button onClick={openAssistantConnections}><Icon name="spark" size={16} /><span><strong>Connect AI assistants…</strong><small>Device-wide setup for Codex, Claude, Copilot, and Vibe</small></span></button>}
                  {desktopSession && <button onClick={openAgentIntegration}><Icon name="code" size={16} /><span><strong>AI for this project…</strong><small>Project enablement, execution trust, and request-scoped network access</small></span></button>}
                  <button onClick={() => download('reviewed')}><Icon name="download" size={16} /><span><strong>Download portable source</strong><small>Save {filename} to this computer</small></span></button>
                </div>
                <ProjectDiagnostics diagnostics={allDiagnostics} onViewAll={openProjectChecks} />
              </div>
            )}
          </div>
        </div>

        <button className="command-button writing-command" onClick={() => setCommandOpen(true)} aria-label="Open command menu" title={`Find a tool or action (${commandUsesMetaKey ? 'Command' : 'Control'} P)`}>
          <Icon name="search" size={17} />
          <span className="writing-command-label">Find a tool or action…</span>
          <span className="shortcut">{commandUsesMetaKey ? <><Icon name="command" size={12} />P</> : 'Ctrl+P'}</span>
        </button>

        {isPhone && manuscriptFileActive && <div className="phone-reading-tools">
          <PhoneTextSize />
          {canEditManuscript && !structuredReviewProjection && <button type="button" className="phone-edit" onClick={() => {
            if (phoneEditing) {
              structuredEditorRef.current?.flushReviewEdits()
              setInsertMenuOpen(false)
              setPhoneCaretAnchor(undefined)
            }
            setPhoneEditing(!phoneEditing)
          }}><Icon name={phoneReading ? 'review' : 'check'} size={16}/>{phoneReading ? 'Edit' : 'Done'}</button>}
        </div>}
        <div className="topbar-actions">
          {openInDesktopHref && <DesktopHandoff href={openInDesktopHref} />}
          <div className="topbar-primary-workspaces">
            {structuredMode && <button
              data-tooltip={`Code & computation · ${codeWorkspaceState}`} className={`topbar-code-workspace compact-tool ${executionWorkspaceOpen ? 'active' : ''} ${desktopSession ? '' : 'browser-view-only'}`.trim()}
              aria-label={desktopSession ? 'Open Code and computation' : executionBoundaryKind === 'template' ? 'Open example code and project copy options' : executionBoundaryKind === 'shared-desktop' ? 'Open shared code and local project copy options' : executionBoundaryKind === 'shared-browser' ? 'Open shared code and desktop instructions' : 'Open browser view-only code and desktop instructions'}
              aria-expanded={executionWorkspaceOpen}
              onClick={() => setExecutionWorkspaceOpen(true)}
              title={desktopSession ? 'Open Code & computation' : executionBoundaryKind === 'template' ? 'Example code · make a project copy to execute' : sharedManuscript ? 'Shared code · run in a local desktop project' : 'Code is view-only in the browser · open for desktop instructions'}
            >
              <Icon name="code" size={15} />
              <span className="visually-hidden">Code &amp; computation · {codeWorkspaceState}</span>
            </button>}
            {structuredMode && desktopSession && manuscriptFileActive && executableCells.length > 0 && (
              <RunCellsControl languages={new Set(executableCells.map((cell) => cell.language))}
                disabled={executionPlanBusy || projectSetupRunningRef.current || !canEditManuscript}
                onRun={(scope) => void requestExecution(scope === 'all' ? { kind: 'clean-all' } : { kind: 'language', language: scope })} />
            )}

            <button disabled={demoMode} data-tooltip={demoMode ? 'Sign in from your papers to collaborate' : desktopProject && !desktopProject.config.collaboration ? 'Sync online' : collaborationRole === 'owner' ? 'Invite collaborators' : 'Online collaboration'} className={`collaboration-toggle compact-tool ${collaborationStatus}`} onClick={() => desktopProject && collaborationSession && !desktopProject.config.collaboration ? setStartCollaborationOpen(true) : setCollaborationOpen(true)} aria-label={desktopProject && collaborationSession && !desktopProject.config.collaboration ? 'Sync online' : 'Open online collaboration'}>
              <Icon name={desktopProject && !desktopProject.config.collaboration ? 'update' : 'users'} size={16} />
              <i />
            </button>
          </div>
          <div className="topbar-completion-actions">
            <div className="review-controls" role="group" aria-label="Review">
              {/* Editor blur can add decision buttons, so let the click land before moving focus. */}
              <button type="button" className={`review-options-trigger ${suggestionMode ? 'is-tracking' : ''}`}
                ref={reviewOptionsTriggerRef} aria-label="Review options" aria-haspopup="dialog" aria-expanded={reviewOptionsOpen}
                aria-controls={reviewOptionsOpen ? reviewOptionsId : undefined} aria-describedby={reviewTrackingStatusId}
                data-tooltip={reviewOptionsOpen ? undefined : `Review options · Track changes ${suggestionMode ? 'on' : 'off'}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => reviewOptionsOpen ? closeReviewOptions() : setReviewOptionsOpen(true)}>
                <Icon name="review" size={16} /><span className="review-trigger-label">Review</span><Icon name="chevronDown" size={12} />
                <span className="review-tracking-indicator" aria-hidden="true" />
              </button>
              <span id={reviewTrackingStatusId} className="visually-hidden">Track changes {suggestionMode ? 'on' : 'off'}</span>
              {reviewOptionsOpen && <div id={reviewOptionsId} ref={reviewOptionsRef}
                className="review-display-options-popover popover" role="dialog" aria-label="Review options">
                <div className="review-display-options-heading">
                  <button type="button" className="review-track-toggle" role="switch" aria-checked={suggestionMode}
                    disabled={!canSuggestReview || !structuredMode} onClick={toggleTrackChanges}>
                    <span>Track changes</span><span className="review-toggle-track" aria-hidden="true" />
                  </button>
                  <button type="button" className="icon-button" aria-label="Close review options" onClick={closeReviewOptions}><Icon name="close" size={14} /></button>
                </div>
                <strong className="review-display-view-heading">Manuscript view</strong>
                <div className="tracked-changes-display-options" role="group" aria-label="Manuscript view">
                  {MANUSCRIPT_VIEWS.map(({ mode, label, icon, title }) => (
                    <button key={mode} type="button" title={title} aria-pressed={markupView === mode} onClick={() => setTrackedChangesDisplay(mode)}>
                      <Icon name={icon} size={14} /><span>{label}</span>
                    </button>
                  ))}
                </div>
                <label>
                  <span>Filter changes and comments by author</span>
                  <select value={reviewAuthorFilter} onChange={(event) => {
                    const author = reviewAuthorOptions.find(({ id }) => id === event.target.value)
                    setSelectedReviewAuthor(author && { id: author.id, name: author.name })
                  }}>
                    <option value="all">All authors</option>
                    {reviewAuthorOptions.map((author) => <option key={author.id} value={author.id}>{author.name}</option>)}
                  </select>
                </label>
              </div>}
              {manuscriptFileActive && canDecideReview && !sourceEditing && pendingReviewChanges.length > 0 && (
                <div className="sequential-review-actions" role="group" aria-label="Review tracked changes">
                  <button type="button" className="accept-change" aria-label="Accept and go to next change"
                    aria-description={decisionTarget ? undefined : "First click highlights the suggestion without deciding."}
                    data-tooltip={decisionTarget ? "Accept and go to next change" : "Show next suggestion from cursor"} onClick={() => reviewFromToolbar('accepted')}>
                    <Icon name="check" size={16} />
                  </button>
                  <button type="button" className="reject-change" aria-label="Reject and go to next change"
                    aria-description={decisionTarget ? undefined : "First click highlights the suggestion without deciding."}
                    data-tooltip={decisionTarget ? "Reject and go to next change" : "Show next suggestion from cursor"} onClick={() => reviewFromToolbar('rejected')}>
                    <Icon name="x" size={16} />
                  </button>
                </div>
              )}
            </div>
            <div className="export-wrap">
            <button className="icon-button compact-tool export-trigger" aria-label="Export" aria-expanded={exportOpen} data-tooltip="Export manuscript" onClick={() => setExportOpen((open) => !open)}>
              <Icon name="download" size={17} />
            </button>
            {exportOpen && (
              <div className="popover export-menu">
                <span className="export-menu-heading">Publish</span>
                {runAllButton}
                {runAllFeedback}
                <label className="export-freshness-policy"><input type="checkbox" checked={requireFreshPublication} onChange={(event) => setRequireFreshPublication(event.target.checked)} /><span><strong>Require current computed results</strong><small>Block publication when a computed value, figure, or table is missing or stale</small></span></label>
                {publishedPdfUrl(publicationMetadata.preprintDoi) && <a href={publishedPdfUrl(publicationMetadata.preprintDoi)} target="_blank" rel="noreferrer">Open published PDF</a>}
                {(import.meta.env.VITE_DM_ZENODO_SANDBOX || (!demoMode && collaborationSession?.state === 'ready')) && canEditManuscript && <button onClick={() => void exportPublication('zenodo')}><span><strong>Publish to Zenodo…</strong><small>{import.meta.env.VITE_DM_ZENODO_SANDBOX ? 'Sandbox test deposit' : 'Publish a public preprint'}</small></span><Icon name="arrowRight" /></button>}
                <button onClick={openSubmissionPreparation}><span><strong>Journal submission…</strong><small>Check and package manuscript files</small></span><Icon name="arrowRight" /></button>
                <button onClick={() => exportPublication('html')}><span><strong>Web page</strong><small>Clean, styled, and self-contained</small></span><Icon name="arrowRight" /></button>
                <button onClick={() => exportPublication('pdf')}><span><strong>PDF</strong><small>Print-ready manuscript</small></span><Icon name="arrowRight" /></button>
                <button onClick={exportDocx}><span><strong>Word document</strong><small>Clean editable manuscript</small></span><Icon name="arrowRight" /></button>
                <span className="export-menu-heading">Share and archive</span>
                <button onClick={() => download('final')}><span><strong>Manuscript copy</strong><small>Resolved text without review notes</small></span><Icon name="arrowRight" /></button>
                <button onClick={() => download('report')}><span><strong>Review report</strong><small>Separate summary of comments and decisions</small></span><Icon name="arrowRight" /></button>
                <details className="export-advanced"><summary>Advanced options</summary><div>
                  <button onClick={() => download('original')}><span><strong>Original text</strong><small>Accepted text before open suggestions</small></span><Icon name="arrowRight" /></button>
                  <button onClick={() => download('reviewed')}><span><strong>Project source</strong><small>Complete editable manuscript and review data</small></span><Icon name="arrowRight" /></button>
                  <button onClick={openExternalExport}><span><strong>Other renderers…</strong><small>Use an optional system publishing tool</small></span><Icon name="arrowRight" /></button>
                </div></details>
              </div>
            )}
            </div>
          </div>
          <Avatar initials={currentAuthorInitials} label={activeReviewAuthor.name} />

        </div>
      </header>
      {sandboxPaper && (import.meta.env.VITE_DM_ZENODO_SANDBOX || collaborationSession?.client) && <ZenodoSandboxDialog client={import.meta.env.VITE_DM_ZENODO_SANDBOX ? undefined : collaborationSession?.client ?? undefined} paper={sandboxPaper} review={() => {
        setSandboxPaper(undefined)
        setSelectedReviewAuthor(undefined)
        setTrackedChangesDisplay('all')
        const first = sandboxPaper.pending[0]
        selectReviewAnchor(first.anchorId, first.id)
        requestAnimationFrame(() => structuredEditorRef.current?.scrollToReviewAnchor(first.anchorId))
      }} onPublished={doi => {
        if (!manuscriptEditAllowedRef.current) return
        const source = storePreprintDoi(manuscriptSourceRef.current, doi)
        updateStructuredManuscript(collaborativeEditorBinding?.publishPortableSource?.(source) ?? source)
      }} close={() => setSandboxPaper(undefined)} />}
      {desktopSession && (saveState === 'conflict' || saveState === 'error') && (
        <div className={`save-alert ${saveState}`} role="alert">
          <Icon name={saveState === 'conflict' ? 'branch' : 'clock'} size={17} />
          <span>
            <strong>{saveState === 'conflict' ? 'The manuscript changed outside DraftMatter.' : 'DraftMatter could not save to the project.'}</strong>
            <small>{saveProblem || 'Your current edits remain available in the local recovery journal.'}</small>
          </span>
          {saveState === 'conflict' ? (
            <button onClick={() => void reloadDesktopProject()}>Reload disk version</button>
          ) : (
            <button onClick={retryDesktopSave}>Try again</button>
          )}
          <button onClick={() => download('reviewed')}>Download my copy</button>
        </div>
      )}
      {desktopSession
        && agentIntegrationStatus
        && !agentIntegrationStatus.projectEnabled
        && assistantConnectionsStatus?.clients.some((client) => client.connected)
        && dismissedAiPromptRoot !== desktopSession.root
        && (
          <div className="ai-project-enable-prompt" role="status">
            <Icon name="spark" size={17} />
            <span><strong>Want help from your connected assistant?</strong><small>Allow access to this project. Running code and online searches will still ask first.</small></span>
            <button className="primary-button" onClick={openAgentIntegration}>Allow access…</button>
            <button className="icon-button" onClick={() => setDismissedAiPromptRoot(desktopSession.root)} aria-label="Dismiss AI project enablement prompt"><Icon name="close" size={14} /></button>
          </div>
        )}
      <input ref={fileInputRef} className="visually-hidden" type="file" accept=".md,.qmd,text/markdown" onChange={onFileSelected} aria-label="Open portable manuscript" />
      <input ref={bibliographyInputRef} className="visually-hidden" type="file" accept=".bib,.bibtex,.biblatex,.json,.ris,.enw,application/json,text/plain" onChange={onBibliographySelected} aria-label="Attach bibliography" />

      <div className="workspace">
        {focusMode && <button ref={focusModeExit} className="focus-mode-exit" onClick={() => setFocusMode(false)} aria-label="Leave focus mode"><Icon name="focus" size={15} /> Leave focus</button>}
        <nav className="app-rail" aria-label="Workspace navigation">
          <div className="rail-items">
            <button className={leftPanelOpen && !findOpen && !gitPanelOpen && projectFilesOpen ? 'active' : ''} onClick={() => toggleNavigationPanel(true)} data-label="Files" aria-label="Files" aria-pressed={leftPanelOpen && !findOpen && !gitPanelOpen && projectFilesOpen} aria-controls={leftPanelOpen ? "project-navigation-panel" : undefined}><Icon name="folder" />{(synchronizationProblems > 0 || selectiveSync.snapshot?.error) && <span className="rail-notice" aria-label="File synchronization needs attention">{synchronizationProblems || '!'}</span>}</button>
            <button className={leftPanelOpen && !findOpen && !gitPanelOpen && !projectFilesOpen ? 'active' : ''} onClick={() => toggleNavigationPanel(false)} data-label="Outline" aria-label="Outline" aria-pressed={leftPanelOpen && !findOpen && !gitPanelOpen && !projectFilesOpen} aria-controls={leftPanelOpen ? "project-navigation-panel" : undefined}><Icon name="document" /></button>
            <button className={recoveryOpen ? 'active' : ''} onClick={() => setRecoveryOpen(true)} data-label="History" aria-label="History" aria-haspopup="dialog" aria-expanded={recoveryOpen}><Icon name="history" /></button>
            {desktopSession && <button className={leftPanelOpen && gitPanelOpen ? 'active' : ''} onClick={() => { setFindOpen(false); setLeftPanelOpen(findOpen || !leftPanelOpen || !gitPanelOpen); setGitPanelOpen(true) }} data-label="Git" aria-label="Git" aria-pressed={leftPanelOpen && gitPanelOpen} aria-controls={leftPanelOpen && gitPanelOpen ? 'project-navigation-panel' : undefined}><Icon name="branch" /></button>}
            <button className={findOpen ? 'active' : ''} onClick={openDocumentFind} data-label="Find in document" aria-label="Find in document" aria-pressed={findOpen} title={`Find in document (${commandUsesMetaKey ? '⌘F' : 'Ctrl+F'})`}><Icon name="search" /></button>
            <button ref={focusModeEntry} onClick={enterFocusMode} data-label="Focus mode" aria-label="Enter focus mode"><Icon name="focus" /></button>
          </div>
          <div className="rail-footer-actions">
            {desktopSession && !kernelConsoleOpen && (
              <button
                className={`rail-terminal-button ${kernelConsoleDirty ? 'dirty' : ''}`}
                data-status={terminalLauncherStatus}
                data-label={`Terminal · ${terminalLauncherStatusLabel}`}
                onClick={() => openKernelTerminal(setupActivity && !kernelCellFailure ? undefined : terminalLauncherLanguage)}
                aria-label={`Open shared kernel terminal, ${terminalLauncherStatusLabel}${kernelConsoleDirty ? ', interactive state present' : ''}`}
                title={setupActivity?.title}
              >
                <Icon name="code" size={17} />
                <span className="terminal-status-indicator" aria-hidden="true" />
                {kernelConsoleDirty && <i title="Interactive state present" />}
              </button>
            )}
            <DesktopUpdateButton />
            <button data-label="Settings" aria-label="Settings" onClick={openSettings} aria-haspopup="dialog" aria-expanded={settingsOpen}><Icon name="settings" /></button>
          </div>
        </nav>

        {isPhone && leftPanelOpen && <button type="button" className="phone-dismiss-panel" aria-label="Close navigation" onClick={() => {
          if (findOpen) closeDocumentFind()
          setLeftPanelOpen(false)
        }} />}
        {leftPanelOpen && findOpen ? <aside id="project-navigation-panel" className="left-panel find-sidebar" aria-label="Manuscript search"><h2>Search</h2>
          <ManuscriptFind query={findQuery} result={findResult} focusRequest={findFocusRequest}
            settings={findSettings} onSettingsChange={(settings) => { setFindSettings(settings); setFindReplacementMessage('') }}
            replacement={findReplacement} onReplacementChange={(replacement) => { setFindReplacement(replacement); setFindReplacementMessage('') }}
            onQueryChange={(query) => { setFindQuery(query); setFindReplacementMessage('') }}
            onReplace={() => replaceDocumentMatch()} onReplaceAll={() => replaceDocumentMatch(true)}
            canReplace={canEditManuscript && structuredMode && !structuredReviewProjection && !suggestionMode}
            disabledReason={suggestionMode ? 'Turn off Track Changes to replace text; search remains available.' : structuredReviewProjection ? 'Return to a markup view to replace text.' : undefined}
            replacementMessage={findReplacementMessage}
            onSelectMatch={index => structuredEditorRef.current?.selectFindMatch(index)}
            onNext={() => structuredEditorRef.current?.findNext(1)}
            onPrevious={() => structuredEditorRef.current?.findNext(-1)} onClose={closeDocumentFind} />
        </aside> : leftPanelOpen && gitPanelOpen && desktopSession ? <GitHistoryPanel
          refreshToken={gitInitializationRevision}
          key={desktopSession!.root}
          root={desktopSession!.root} manuscriptPath={desktopSession!.path}
          onNotice={setToast} onClose={() => setLeftPanelOpen(false)}
          onInitialize={initializeProjectGit} initializationBusy={projectBusy}
          onBeforeCommit={prepareGitCommit} onPull={pullProjectGit}
          onRepositoryChange={(status) => { if (desktopSessionRef.current?.root === desktopSession!.root) { gitDetectionRequestRef.current++; setGitRepository({ root: desktopSession!.root, status }) } }}
        /> : leftPanelOpen && (
          <aside id="project-navigation-panel" className={`left-panel ${projectFilesOpen ? 'files-sidebar' : 'outline-sidebar'}`} aria-label={projectFilesOpen ? 'Project files' : 'Manuscript outline'}>
            {projectFilesOpen ? (
          <ProjectFilesWorkspace
            layout="sidebar"
            project={desktopProject}
            currentManuscriptPath={desktopSession?.path ?? filename}
            designatedManuscriptPath={desktopProject?.config.mainDocument ?? filename}
            manuscriptSelectionBusy={projectBusy}
            source={manuscriptSource}
            browserImages={browserProjectImages}
            sharedImages={sharedResources.images}
            builtInFiles={builtInProject ? [...completeExampleProjectFiles, { path: 'references.json', content: completeExampleReferences }] : []}
            location={desktopSession ? 'local' : collaborationSessionActive ? 'online' : builtInProject ? 'example' : 'browser'}
            projectName={projectName}
            collaborationFileContext={collaborationFileService}
            synchronization={selectiveSync}
            synchronizationPanel={selectiveSync.active ? <SelectiveSyncPanel model={selectiveSync} onPrivateCopy={() => void downloadProjectCopy()} /> : desktopProject ? <div className="selective-sync-disconnected"><strong>Keep selected files in sync</strong><p>Review who can access your manuscript and choose which files to sync before connecting.</p><button onClick={() => { setProjectFilesOpen(false); if (!desktopProject.config.collaboration && collaborationSession) setStartCollaborationOpen(true); else setCollaborationOpen(true) }}>{desktopProject.config.collaboration ? 'Reconnect' : 'Sync online'}</button></div> : undefined}
            onClose={() => setLeftPanelOpen(false)}
            onInsertFigure={canEditManuscript ? (path) => { void insertProjectFigure(path) } : undefined}
            onOpenFile={(path, options) => { fileWorkspaceRef.current?.openFile(path, options); if (window.innerWidth <= 640) setLeftPanelOpen(false) }}
            onSetManuscript={desktopProject ? (path) => void setProjectManuscript(path) : undefined}
          />
            ) : (<>
            <div className="panel-heading-row">
              <div>
                <span className="eyebrow">Manuscript</span>
                <h2>Outline</h2>
              </div>
              <div className="outline-options-wrap">
                <button
                  className="icon-button subtle"
                  aria-label="Outline options"
                  aria-controls="outline-options"
                  aria-expanded={outlineOptionsOpen}
                  aria-haspopup="dialog"
                  onClick={() => setOutlineOptionsOpen((open) => !open)}
                ><Icon name="more" /></button>
                {outlineOptionsOpen && (
                  <div className="outline-options-popover" id="outline-options" role="dialog" aria-label="Outline display options">
                    <label className="outline-search">
                      <span className="visually-hidden">Search outline</span>
                      <Icon name="search" size={14} />
                      <input
                        autoFocus
                        aria-label="Search outline"
                        placeholder="Find a heading"
                        value={outlineQuery}
                        onChange={(event) => setOutlineQuery(event.currentTarget.value)}
                      />
                    </label>
                    <label className="outline-depth">
                      <span>Heading depth</span>
                      <select aria-label="Heading depth" value={outlineMaxDepth} onChange={(event) => setOutlineMaxDepth(Number(event.currentTarget.value))}>
                        <option value={6}>All heading levels</option>
                        <option value={1}>Heading 1 only</option>
                        <option value={2}>Through heading 2</option>
                        <option value={3}>Through heading 3</option>
                        <option value={4}>Through heading 4</option>
                        <option value={5}>Through heading 5</option>
                      </select>
                    </label>
                    <div className="outline-filter-summary" aria-live="polite">
                      <span>{visibleOutlineCount} of {outlineCount} items</span>
                      <button
                        disabled={!outlineFiltered}
                        onClick={() => { setOutlineQuery(''); setOutlineMaxDepth(6) }}
                      >Reset</button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="outline-tree" ref={outlineTreeRef}>
              <ManuscriptOutlineTree<ManuscriptOutlineItem>
                items={structuredMode ? structuredOutline : legacyOutlineItems}
                activeId={activeOutlineId}
                query={outlineQuery}
                maxDepth={outlineMaxDepth}
                onSelect={(item) => {
                  setOutlineOptionsOpen(false)
                  if (isPhone) setLeftPanelOpen(false)
                  setActiveOutlineId(item.id)
                  if (structuredMode) structuredEditorRef.current?.scrollToNode(item.id)
                  else scrollTo(item.id)
                }}
              />
              <button className="add-section" onClick={() => { setOutlineOptionsOpen(false); addStructuredSection() }} disabled={!canEditManuscript}><Icon name="plus" size={15} /> Add section</button>
            </div>

            <div className="left-panel-spacer" />

            <div className="project-health project-health-compact">
              <button
                className="project-health-checks"
                type="button"
                ref={projectChecksTriggerRef}
                onClick={openProjectChecks}
                aria-haspopup="dialog"
                aria-expanded={projectChecksOpen}
                aria-label={`Project checks, ${prioritizedDiagnostics.length ? `${prioritizedDiagnostics.length} check${prioritizedDiagnostics.length === 1 ? '' : 's'}, highest severity ${prioritizedDiagnostics[0].level}` : 'no project issues detected'}`}
              >
                <span><Icon name="spark" size={15} /><i className={`health-dot ${prioritizedDiagnostics.some((item) => item.level !== 'info') ? 'warning' : 'okay'}`} /> Project checks</span>
                <small>{prioritizedDiagnostics.length ? `${prioritizedDiagnostics.length} check${prioritizedDiagnostics.length === 1 ? '' : 's'} · ${prioritizedDiagnostics[0].level}` : 'No issues'}</small>
                <Icon name="arrowRight" size={13} />
              </button>
            </div>

            <div className="panel-footer">
              <span>{words} words</span>
              <button onClick={openSourceInspector}><Icon name="code" size={15} /> View source</button>
            </div>
            </>)}
          </aside>
        )}

        <ProjectDocumentWorkspace
          workspaceRef={fileWorkspaceRef}
          onManuscriptActiveChange={setManuscriptFileActive}
          scope={desktopProject?.root ?? `${builtInProject ?? browserAssetScope}:${activeCollaborationLaunch?.serviceUrl ?? ''}:${activeCollaborationLaunch?.workspaceId ?? ''}:${activeCollaborationLaunch?.projectId ?? ''}`}
          root={desktopProject?.root}
          manuscriptPath={desktopSession?.path ?? filename}
          context={collaborationFileService}
          images={browserProjectImages}
          sharedImages={sharedResources.images}
          bundledFiles={builtInProject ? [...completeExampleProjectFiles, { path: 'references.json', content: completeExampleReferences }] : []}
          onNotice={setToast}
          onInsertFigure={canEditManuscript ? async (path, bytes, online) => {
            fileWorkspaceRef.current?.showManuscript()
            if (online) {
              const [figure] = await importFigureFiles([new File([bytes.slice().buffer], path.split('/').at(-1) ?? 'figure')])
              if (figure) runStructuredCommand((editor) => editor.insertFigure(figure.source, figure.alt), 'Insert figure')
            } else await insertProjectFigure(path)
          } : undefined}
        >
        <main className="editor-area" ref={editorAreaRef}>


          {!phoneReading && <FloatingWritingToolbar expanded={insertMenuOpen || linkDialogOpen || exampleTourOpen} openOnTouch={!focusMode}
            panelOpen={leftPanelOpen && !focusMode}>
            <label className="style-select">
              <span className="visually-hidden">Block style</span>
              <select
                aria-label="Block style"
                value=""
                onChange={(event) => applyBlockStyle(event.target.value)}
                disabled={!canEditManuscript}
              >
                <option value="" disabled>Text style</option>
                <option value="paragraph">Body text</option>
                <optgroup label="Headings">
                  <option value="heading-1">Heading 1</option>
                  <option value="heading-2">Heading 2</option>
                  <option value="heading-3">Heading 3</option>
                  <option value="heading-4">Heading 4</option>
                  <option value="heading-5">Heading 5</option>
                  <option value="heading-6">Heading 6</option>
                </optgroup>
                <optgroup label="Blocks">
                  <option value="bullets">Bullet list</option>
                  <option value="numbering">Numbered list</option>
                  <option value="quote">Block quote</option>
                </optgroup>
              </select>
              <Icon name="chevronDown" size={13} />
            </label>
            <span className="toolbar-divider" />
            <button aria-label="Bold" onClick={() => runStructuredCommand((editor) => editor.toggleBold(), 'Bold')} disabled={!canEditManuscript}><strong>B</strong></button>
            <button aria-label="Italic" onClick={() => runStructuredCommand((editor) => editor.toggleItalic(), 'Italic')} disabled={!canEditManuscript}><em>I</em></button>
            <button aria-label="Add link" title="Add link (⌘K / Ctrl+K)" aria-keyshortcuts="Meta+K Control+K" aria-haspopup="dialog" aria-expanded={linkDialogOpen} onClick={addStructuredLink} disabled={!canEditManuscript}><Icon name="link" size={16} /></button>
            <span className="toolbar-divider" />
            <button className="toolbar-cite-button" aria-label="Insert citation" aria-haspopup="dialog" title={`Insert citation from Zotero or project references (${commandUsesMetaKey ? '⌘' : 'Ctrl'}⇧C)`} onClick={() => openCitationPicker()} disabled={!canEditManuscript}><Icon name="quote" size={15} /><span>Cite</span></button>
            <div className="toolbar-insert-wrap">
              <button className="toolbar-insert-button" aria-label="Insert" aria-expanded={insertMenuOpen} onClick={() => setInsertMenuOpen((open) => !open)} disabled={!canEditManuscript}><Icon name="plus" size={15} /><span>Insert</span><Icon name="chevronDown" size={12} /></button>
              {insertMenuOpen && <div className="toolbar-insert-menu popover">
                <button onClick={() => { setInsertMenuOpen(false); openInsertBlock('figure') }}><Icon name="image" size={15} /><span><strong>Figure</strong><small>Image and caption</small></span></button>
                <button onClick={() => { setInsertMenuOpen(false); openInsertBlock('table') }}><Icon name="table" size={15} /><span><strong>Table</strong><small>Editable rows and columns</small></span></button>
                <button onClick={() => { setInsertMenuOpen(false); openInsertBlock('equation-inline') }}><span className="toolbar-symbol" aria-hidden="true">∑</span><span><strong>Equation</strong><small>Inline or display mathematics</small></span></button>
                <button onClick={() => { setInsertMenuOpen(false); openInsertBlock('cross-reference') }}><Icon name="link" size={15} /><span><strong>Cross-reference</strong><small>Figure, table, equation, or section</small></span></button>
                <div className="toolbar-reproducibility-heading">Reproducibility</div>
                <button onClick={() => { setInsertMenuOpen(false); openInsertBlock('published-value') }}><span className="toolbar-symbol" aria-hidden="true">123</span><span><strong>Computed value</strong><small>Statistic or model result in text</small></span></button>
                <button disabled={!desktopSession} title={!desktopSession ? 'Open this project in DraftMatter Desktop to add a computation.' : undefined} onClick={() => { setInsertMenuOpen(false); openInsertBlock('figure-cell') }}><Icon name="spark" size={15} /><span><strong>Reproducible figure</strong><small>{desktopSession ? 'Visible code block and retained figure' : 'DraftMatter desktop required'}</small></span></button>
                <button disabled={!desktopSession} title={!desktopSession ? 'Open this project in DraftMatter Desktop to add a computation.' : undefined} onClick={() => { setInsertMenuOpen(false); openInsertBlock('table-cell') }}><Icon name="spark" size={15} /><span><strong>Reproducible table</strong><small>{desktopSession ? 'Visible code block and retained table' : 'DraftMatter desktop required'}</small></span></button>
              </div>}
            </div>
            <span className="toolbar-divider" />
            <button aria-label="Undo" onClick={() => structuredMode ? structuredEditorRef.current?.undo() : undoDraft()} disabled={!canEditManuscript || (!structuredMode && !canUndo)}><Icon name="undo" size={16} /></button>
            <button aria-label="Redo" onClick={() => structuredMode ? structuredEditorRef.current?.redo() : redoDraft()} disabled={!canEditManuscript || (!structuredMode && !canRedo)}><Icon name="redo" size={16} /></button>
          </FloatingWritingToolbar>}

          {structuredMode ? (
          <article className="manuscript structured-manuscript" aria-label="Editable manuscript">
            {structuredReviewProjection && (
              <div className={`structured-review-preview ${structuredReviewProjection.ok ? '' : 'blocked'}`} role={structuredReviewProjection.ok ? 'status' : 'alert'}>
                <Icon name={structuredReviewProjection.ok ? 'eye' : 'branch'} size={15} />
                <span><strong>{markupView === 'original' ? 'Original preview' : structuredReviewProjection.ok ? 'Final preview' : 'Final preview needs a decision'}</strong><small>{structuredReviewProjection.ok ? 'Read-only clean projection; return to a markup view to keep editing.' : `${structuredReviewProjection.conflicts.length} overlapping review conflict${structuredReviewProjection.conflicts.length === 1 ? '' : 's'} must be resolved or selected first.`}</small></span>
              </div>
            )}
            {isPhone && demoMode && <div className="phone-example-notice">
              <span>Example · Edits clear on reload</span>
              <button onClick={() => setExampleTourOpen(true)}>Guided tour</button>
            </div>}
            <div className="paper-meta-row">
              {desktopSession ? <div className="active-manuscript">
                <strong title={desktopSession.path}>{desktopSession.path}</strong>
                <button type="button" onClick={() => void switchManuscript()} disabled={projectBusy} aria-haspopup="dialog">Switch manuscript…</button>
              </div> : <div className="paper-meta">RESEARCH MANUSCRIPT</div>}
              <button
                className="publication-authors-trigger"
                onClick={openPublicationAuthors}
                disabled={!canEditManuscript}
                aria-label={`Manage manuscript authors${publicationAuthors.length ? `, ${publicationAuthors.length} listed` : ''}`}
                title={publicationAuthors.length ? publicationAuthors.join(' · ') : 'Add portable publication authors'}
              >
                <Icon name="users" size={13} />
                {publicationAuthors.length ? `${publicationAuthors.length} author${publicationAuthors.length === 1 ? '' : 's'}` : 'Add authors'}
              </button>
            </div>
            {requiresMigration && canEditManuscript && (
              <button className="library-convert" onClick={() => setLibraryOpen(true)}><Icon name="book" size={15} /> Convert bibliography…</button>
            )}
            {!desktopSession && executableCells.length > 0 && (
              <section className={`browser-execution-banner ${executionBoundaryKind}`} role="note" aria-label={executionBoundaryKind === 'template' ? 'Example execution requires a project copy' : 'Code execution unavailable in the current document'}>
                <span className="browser-execution-banner-icon"><Icon name={executionBoundaryKind === 'template' ? 'spark' : 'eye'} size={17} /></span>
                {executionBoundaryKind === 'template' ? <span>
                  <strong>{demoMode ? 'Precomputed example' : 'Template example'}</strong><small>{demoMode ? demoEdited ? 'The desktop app opens the original example or your existing local copy. Download a ZIP to keep the edits in this tab.' : 'Edit freely here. Open the example on desktop to run the code.' : 'Make a project copy to edit or run code.'}</small>
                </span> : executionBoundaryKind === 'shared-desktop' ? <span>
                  <strong>Local copy required</strong><small>Create a project copy before running code.</small>
                </span> : executionBoundaryKind === 'shared-browser' ? <span>
                  <strong>Code runs in DraftMatter desktop</strong><small>Open a local copy to refresh computed values.</small>
                </span> : <span>
                  <strong>Desktop project required</strong><small>Open this manuscript locally to run its code.</small>
                </span>}
                {executionBoundaryKind === 'template'
                  ? desktopHost.available
                    ? <button type="button" onClick={beginLocalExecutionCopy}>Make project copy</button>
                    : <div className="example-transfer">
                        <a href={exampleDesktopUrl}>Open example in desktop app</a>
                        {demoEdited && <button type="button" onClick={() => download('reviewed')}>Download edited project (.zip)</button>}
                      </div>
                  : executionBoundaryKind === 'shared-desktop'
                    ? <button type="button" onClick={beginLocalExecutionCopy}>Create local copy</button>
                    : executionBoundaryKind === 'shared-browser' && openInDesktopHref
                      ? <a href={openInDesktopHref}>Open in desktop</a>
                      : <button type="button" onClick={() => setExecutionWorkspaceOpen(true)}>Desktop instructions</button>}
              </section>
            )}
            {!structuredDocument.content.content.some((node) => node.type.name === 'heading' && node.attrs.level === 1) && (
              <>
                <ManuscriptTextEditor as="h1" value={draft.title} onChange={(title) => updateManuscriptText('title', title)} ariaLabel="Manuscript title" className="paper-title" readOnly={!canEditManuscript || phoneReading} />
                <PublicationBylineView byline={publicationByline} />
              </>
            )}
            <ReviewableManuscriptEditor
              key={desktopSession ? JSON.stringify([desktopSession.root, desktopSession.path]) : 'portable'}
              ref={structuredEditorRef}
              source={manuscriptSource}
              previewSource={structuredReviewProjection ? structuredEditorSource : undefined}
              onChange={updateStructuredManuscript}
              resultDesktopHref={resultDesktopHref ?? undefined}
              publicationByline={publicationByline}
              onDiagnostics={setDiagnostics}
              onOutlineChange={setStructuredOutline}
              onSearchChange={setFindResult}
              searchRegions={documentSearchRegions}
              onInspectRaw={openSourceInspector}
              onCitationContextMenu={canEditManuscript ? (id, item, point) => {
                setCitationOpen(false)
                setReviewContextMenu({ citation: { id, item }, ...point })
              } : undefined}
              onCitationSelect={openStructuredCitationDetails}
              onComputedValueSelect={(name, anchor, action) => {
                const resolved = computedValueSource(name, executableCellParse, retainedPublishedValueParse)
                setCitationOpen(false)
                if (action === 'source' && resolved.cell) revealPanelManagedCell(resolved.cell.id)
                else setValueSelection({ name, anchor, cellId: resolved.cell?.id })
              }}
              onReviewSelectionChange={setStructuredReviewSelection}
              mobileReview={isPhone}
              onReviewCaretAnchorChange={setPhoneCaretAnchor}
              onReviewContextMenu={openReviewContextMenu}
              onReviewAnchorSelect={selectReviewAnchor}
              onCommandRequest={() => setCommandOpen(true)}
              onLinkRequest={addStructuredLink}
              suggestionMode={canSuggestReview && suggestionMode && markupView !== 'original' && markupView !== 'final'}
              suggestionAuthor={activeReviewAuthor}
              onSuggestionCapture={(message) => setToast(message)}
              onCopyReference={copyPortableReference}
              renderOutputSource={(cellId) => {
                const cell = executableCells.find(candidate => candidate.id === cellId)
                return cell ? renderManagedEditor(cell, true, true) : null
              }}
              onImportFigures={importFigureFiles}
              onFigureImportError={setToast}
              assetResolutionRevision={assetResolutionRevision}
              citationLabels={structuredCitationLabels}
              codeCellStatuses={cellStatuses}
              codeCellActionsEnabled={Boolean(desktopSession) && canEditManuscript && !executionPlanBusy}
              codeCellBrowserViewOnly={!desktopSession}
              codeCellViewOnlyLabel={executionBoundaryKind === 'template' ? 'Example · copy to run' : executionBoundaryKind === 'shared-desktop' ? 'Local copy required' : executionBoundaryKind === 'shared-browser' ? 'Online · view only' : 'Browser view only'}
              codeCellViewOnlySummary={executionBoundaryKind === 'template' ? 'Template code is inspectable here · Make a project copy to edit or run it' : executionBoundaryKind === 'shared-desktop' ? 'Create a local project copy to edit or run this code' : executionBoundaryKind === 'shared-browser' ? 'Code is inspectable online · Open a local desktop copy to run it' : 'Code is view-only in this browser · Open the project in DraftMatter desktop to run it'}
              codeCellUnavailableActionLabel={executionBoundaryKind === 'template' ? 'Copy required' : executionBoundaryKind === 'shared-desktop' ? 'Local copy required' : executionBoundaryKind === 'shared-browser' ? 'Desktop required' : 'Desktop required'}
              codeCellRunAboveEnabled={codeCellRunAboveEnabled}
              onRunCodeCell={(cellId) => void requestExecution({ kind: 'cell', cellId })}
              onRunCodeCellAbove={(cellId) => void requestExecution({ kind: 'above', cellId })}
              onInterruptCodeCell={(language) => void interruptExecution(language)}
              onFormatCodeCell={formatCodeCell}
              markupView={markupView}
              reviewAuthorId={reviewAuthorFilter === 'all' ? undefined : reviewAuthorFilter}
              activeReviewId={rightPanelOpen && !focusMode ? activeReviewId : undefined}
              activeReviewAnchorId={rightPanelOpen && !focusMode ? activeReviewAnchorId : undefined}
              collaboration={collaborativeEditorBinding}
              canInitializeSharedManuscript={canEditManuscript}
              readOnly={!canEditManuscript || phoneReading}
              resolveAssetUrl={(path) => {
                const normalized = normalizeProjectRelativePath(path)
                if (projectFigureType(path) === 'application/pdf') {
                  if (!normalized || (!desktopSession && !projectPdfs?.has(normalized))) {
                    return { problem: 'This PDF is unavailable in this copy. Check the figure path and the files shared with the manuscript.' }
                  }
                  const location = sharedResources.images.some((image) => image.path === normalized) ? 'online' : 'local'
                  return {
                    url: localFigureImages.urls[normalized],
                    problem: localFigureImages.problems[normalized],
                    openPdf: () => fileWorkspaceRef.current?.openFile(normalized, { location }),
                  }
                }
                const image = sharedResources.images.find((item) => item.path === path) ?? browserProjectImages.find((item) => item.path === path)
                if (image) return `data:${image.mimeType};base64,${image.base64}`
                if (desktopSession) return localFigureImages.urls[normalized ?? ''] ?? 'data:,'
                return builtInProject
                  ? completeExampleAssetUrls[path] ?? path
                  : path === 'figures/generated/fig-canopy.svg' ? '/fixtures/canopy-response.svg' : path
              }}
            />
            {valueSelection && inspectedValue && (
              <div className="popover structured-citation-detail computed-value-detail" role="dialog" aria-label={`Computed value ${valueSelection.name}`} ref={valuePanelRef}>
                <header>
                  <div className="computed-value-heading">
                    <strong>{valueSelection.name}</strong>
                    <small>{inspectedCell && `${runtimeName(inspectedCell.language)} · `}{inspectedCount} {inspectedCount === 1 ? 'occurrence' : 'occurrences'}</small>
                  </div>
                  {inspectedCell && <button type="button" className="icon-button subtle" aria-label="Go to source" title="Go to source" onClick={() => revealPanelManagedCell(inspectedCell.id)}><Icon name="code" size={15} /></button>}
                  <button type="button" className="icon-button subtle" aria-label="Close computed value" title="Close" onClick={() => { setValueSelection(undefined); valueSelection.anchor.focus({ preventScroll: true }) }}><Icon name="close" size={14} /></button>
                </header>
                {inspectedCell ? renderManagedEditor(inspectedCell, true) : <p role="status">{inspectedValue.message}</p>}
              </div>
            )}
            {citationOpen && structuredCitationSelection && (
              <div className="citation-detail popover structured-citation-detail" ref={structuredCitationDetailRef}>
                <div className="citation-detail-top">
                  <span className={`source-icon ${activeCitationBadge.className}`}>{activeCitationBadge.label}</span>
                  <div><strong>Citation cluster · {detailCitationItems.length} source{detailCitationItems.length === 1 ? '' : 's'}</strong><p><CitationLabel label={detailCitationLabel} /></p></div>
                  <button className="icon-button subtle" onClick={() => setCitationOpen(false)} aria-label="Close citation details"><Icon name="close" size={15} /></button>
                </div>
                <div className="citation-cluster-list" aria-label="Works in citation">
                  {detailCitationItems.map((item) => {
                    const record = citations.find((candidate) => candidate.citekey === item.citekey)
                    return (
                      <div className={item.citekey === activeCitationItem?.citekey ? 'active' : ''} key={item.citekey}>
                        <button onClick={() => setCitationEditKey(item.citekey)}><strong>{record?.title ?? item.citekey}</strong><small>@{item.citekey}{record?.availability === 'cached' ? ' · cached copy' : ''}</small></button>
                        <button onClick={() => removeCitationItem(item.citekey)} aria-label={`Remove ${item.citekey} from citation`} disabled={!canEditManuscript}><Icon name="close" size={13} /></button>
                      </div>
                    )
                  })}
                </div>
                {activeCitationItem && <CitationRecordInspector record={activeCitationRecord} citekey={activeCitationItem.citekey} attachments={citationAttachments} attachmentState={citationAttachmentState} onOpenLink={(request) => void openCitationRecordLink(request)} />}
                {activeCitationItem && (
                  <div className="citation-modifiers">
                    <label><span>Prefix</span><input onKeyDown={formatCitationInput} aria-keyshortcuts="Control+i Meta+i Control+b Meta+b" value={activeCitationItem.prefix ?? ''} onChange={(event) => updateCitationItem(activeCitationItem.citekey, { prefix: event.target.value })} placeholder="e.g. see" readOnly={!canEditManuscript} /></label>
                    <label><span>Locator</span><input value={activeCitationItem.locator ?? ''} onChange={(event) => updateCitationItem(activeCitationItem.citekey, { locator: event.target.value })} placeholder="e.g. p. 18" readOnly={!canEditManuscript} /></label>
                    <label className="citation-suffix"><span>Suffix</span><input onKeyDown={formatCitationInput} aria-keyshortcuts="Control+i Meta+i Control+b Meta+b" value={activeCitationItem.suffix ?? ''} onChange={(event) => updateCitationItem(activeCitationItem.citekey, { suffix: event.target.value })} placeholder="e.g. emphasis added" readOnly={!canEditManuscript} /></label>
                    {citationFormControl}
                  </div>
                )}
                <CitationFormattingControls style={citationStyle} locale={citationLocale} onStyleChange={changeCitationStyle} onLocaleChange={changeCitationLocale} compact disabled={!canEditManuscript} />
                <div className="citation-actions"><button onClick={() => setCitationOpen(false)}>Done</button><button onClick={() => openCitationPicker('edit')} disabled={!canEditManuscript}>Add or remove sources</button></div>
              </div>
            )}
            {renderedBibliography.length > 0 && (
              <section id="references" className="bibliography-section" aria-labelledby="references-heading">
                <div className="bibliography-heading">
                  <div><span className="eyebrow">Live CSL bibliography</span><h2 id="references-heading">References</h2></div>
                  <CitationFormattingControls style={citationStyle} locale={citationLocale} onStyleChange={changeCitationStyle} onLocaleChange={changeCitationLocale} disabled={!canEditManuscript} />
                </div>
                {bibliographyEntries}
              </section>
            )}
            <button className="end-insert" onClick={() => setCommandOpen(true)}><Icon name="plus" size={15} /> Add block or type /</button>
          </article>
          ) : (
          <article className="manuscript" aria-label="Editable manuscript">
            <div className="paper-meta">RESEARCH MANUSCRIPT</div>
            <ManuscriptTextEditor as="h1" value={draft.title} onChange={(title) => updateManuscriptText('title', title)} ariaLabel="Manuscript title" className="paper-title" readOnly={!canEditManuscript} />
            <div className="authors" aria-label="Publication authors">
              {publicationAuthors.map((author, index) => <span key={`${author}-${index}`}><Avatar initials={authorInitials(author)} tone={index % 2 ? 'blue' : 'sage'} small label={author} /> {author}</span>)}
              <button onClick={openPublicationAuthors} disabled={!canEditManuscript}><Icon name={publicationAuthors.length ? 'users' : 'plus'} size={13} /> {publicationAuthors.length ? 'Manage authors' : 'Add author'}</button>
            </div>

            <section id="abstract" className="abstract-block">
              <h2>Abstract</h2>
              <ManuscriptTextEditor value={draft.abstract} onChange={(abstract) => updateManuscriptText('abstract', abstract)} ariaLabel="Abstract" readOnly={!canEditManuscript} />
            </section>

            <section id="introduction">
              <h2><span>1</span> Introduction</h2>
              <p className="editable" role="textbox" aria-label="Introduction" aria-multiline="true" contentEditable={canEditManuscript} aria-readonly={!canEditManuscript} suppressContentEditableWarning spellCheck onBlur={(event) => { if (canEditManuscript) updateManuscriptText('introduction', event.currentTarget.innerText.replace(/\s*\(Vezy.*$/, '').trim()) }}>
                {draft.introduction}{' '}
                <CitationChip onClick={openCitationDetails} label={citationLabel} />
              </p>
              {citationOpen && (
                <div className="citation-detail popover">
                  <div className="citation-detail-top">
                    <span className={`source-icon ${activeCitationBadge.className}`}>{activeCitationBadge.label}</span>
                    <div><strong>Citation cluster · {draftCitationItems.length} source{draftCitationItems.length === 1 ? '' : 's'}</strong><p><CitationLabel label={citationLabel} /></p></div>
                    <button className="icon-button subtle" onClick={() => setCitationOpen(false)} aria-label="Close citation details"><Icon name="close" size={15} /></button>
                  </div>
                  <div className="citation-cluster-list" aria-label="Works in citation">
                    {draftCitationItems.map((item) => {
                      const record = citations.find((candidate) => candidate.citekey === item.citekey)
                      return (
                        <div className={item.citekey === activeCitationItem?.citekey ? 'active' : ''} key={item.citekey}>
                          <button onClick={() => setCitationEditKey(item.citekey)}><strong>{record?.title ?? item.citekey}</strong><small>@{item.citekey}{record?.availability === 'cached' ? ' · cached copy' : ''}</small></button>
                          <button onClick={() => removeCitationItem(item.citekey)} aria-label={`Remove ${item.citekey} from citation`} disabled={!canEditManuscript}><Icon name="close" size={13} /></button>
                        </div>
                      )
                    })}
                  </div>
                  {activeCitationItem && <CitationRecordInspector record={activeCitationRecord} citekey={activeCitationItem.citekey} attachments={citationAttachments} attachmentState={citationAttachmentState} onOpenLink={(request) => void openCitationRecordLink(request)} />}
                  {activeCitationItem && (
                    <div className="citation-modifiers">
                      <label><span>Prefix</span><input onKeyDown={formatCitationInput} aria-keyshortcuts="Control+i Meta+i Control+b Meta+b" value={activeCitationItem.prefix ?? ''} onChange={(event) => updateCitationItem(activeCitationItem.citekey, { prefix: event.target.value })} placeholder="e.g. see" readOnly={!canEditManuscript} /></label>
                      <label><span>Locator</span><input value={activeCitationItem.locator ?? ''} onChange={(event) => updateCitationItem(activeCitationItem.citekey, { locator: event.target.value })} placeholder="e.g. p. 18" readOnly={!canEditManuscript} /></label>
                      <label className="citation-suffix"><span>Suffix</span><input onKeyDown={formatCitationInput} aria-keyshortcuts="Control+i Meta+i Control+b Meta+b" value={activeCitationItem.suffix ?? ''} onChange={(event) => updateCitationItem(activeCitationItem.citekey, { suffix: event.target.value })} placeholder="e.g. emphasis added" readOnly={!canEditManuscript} /></label>
                      {citationFormControl}
                    </div>
                  )}
                  <CitationFormattingControls style={citationStyle} locale={citationLocale} onStyleChange={changeCitationStyle} onLocaleChange={changeCitationLocale} compact disabled={!canEditManuscript} />
                  <div className="citation-actions"><button onClick={() => setCitationOpen(false)}>Done</button><button onClick={() => openCitationPicker('edit')} disabled={!canEditManuscript}>Add or remove sources</button></div>
                </div>
              )}
              <p>
                {SAMPLE_INTRODUCTION_CONTINUATION}
              </p>
            </section>

            <section id="methods">
              <h2><span>2</span> Methods</h2>
              <ManuscriptTextEditor value={draft.methods} onChange={(methods) => updateManuscriptText('methods', methods)} ariaLabel="Methods" readOnly={!canEditManuscript} />

              <div className={`code-cell ${draft.cellStatus}`} id="code-cell">
                <div className="code-cell-header">
                  <div className="code-cell-label"><span className="python-mark">Py</span><strong>Canopy response over time</strong><span className={`cell-status ${draft.cellStatus}`}><i />{cellStatusLabel(draft.cellStatus)}</span></div>
                  <div className="code-cell-actions">
                    {draft.cellStatus === 'running'
                      ? <button className="run-button interrupt" onClick={() => void interruptExecution()}><Icon name="close" size={13} /> Interrupt</button>
                      : <button className="run-button" onClick={() => void runCell()} disabled={!desktopSession || runtimeDiscoveryState === 'discovering'} title={!desktopSession ? 'Execution is available only in a trusted desktop project.' : undefined}><Icon name="play" size={14} /> {runtimeDiscoveryState === 'discovering' ? 'Checking…' : 'Run'}</button>}
                    <button className="icon-button subtle" onClick={() => void discoverExecutionEnvironments(true)} aria-label="Execution environments and options" disabled={!desktopSession} title={!desktopSession ? 'Browser collaborators can inspect code and retained output but cannot run it.' : undefined}><Icon name="more" /></button>
                  </div>
                </div>
                <div className="code-editor-wrap">
                  <div className="line-numbers">{draft.code.split('\n').map((_, index) => <span key={index}>{index + 1}<br /></span>)}</div>
                  <textarea
                    aria-label="Python code"
                    value={draft.code}
                    onChange={(event) => updateDraft(applyDraftCodeTransaction(draft, event.target.value))}
                    readOnly={!canEditManuscript}
                    spellCheck={false}
                  />
                </div>
                <figure className="cell-output">
                  {executionResult && <ExecutionOutputView
                    result={executionResult}
                    artifactUrl={(path) => desktopSession ? projectArtifactUrl(desktopSession.root, path) : path}
                  />}
                  {(!executionResult || executionResult.status !== 'succeeded') && (desktopSession && executionView?.retained?.artifactPaths[0]
                    ? <RetainedArtifactImage root={desktopSession.root} path={executionView.retained.artifactPaths[0]} loading={draft.cellStatus === 'running'} />
                    : <div className={`chart-wrap ${draft.cellStatus === 'running' ? 'loading' : ''}`}>
                    <svg viewBox="0 0 620 250" role="img" aria-label="Line chart comparing control and drought canopy response over twelve weeks">
                      <g className="grid-lines">
                        <path d="M50 30H590M50 80H590M50 130H590M50 180H590M50 230H590" />
                        <path d="M50 30V230M140 30V230M230 30V230M320 30V230M410 30V230M500 30V230M590 30V230" />
                      </g>
                      <g className="axis-labels">
                        <text x="48" y="247">0</text><text x="134" y="247">2</text><text x="224" y="247">4</text><text x="314" y="247">6</text><text x="404" y="247">8</text><text x="492" y="247">10</text><text x="580" y="247">12</text>
                        <text x="10" y="35">100</text><text x="17" y="85">75</text><text x="17" y="135">50</text><text x="17" y="185">25</text><text x="25" y="233">0</text>
                      </g>
                      <path className="chart-line control" d="M50 230L140 214L230 188L320 152L410 114L500 78L590 48" />
                      <path className="chart-line drought" d="M50 230L140 216L230 192L320 164L410 136L500 110L590 86" />
                      <g className="chart-points control-points"><circle cx="50" cy="230" r="3"/><circle cx="140" cy="214" r="3"/><circle cx="230" cy="188" r="3"/><circle cx="320" cy="152" r="3"/><circle cx="410" cy="114" r="3"/><circle cx="500" cy="78" r="3"/><circle cx="590" cy="48" r="3"/></g>
                      <g className="chart-points drought-points"><circle cx="50" cy="230" r="3"/><circle cx="140" cy="216" r="3"/><circle cx="230" cy="192" r="3"/><circle cx="320" cy="164" r="3"/><circle cx="410" cy="136" r="3"/><circle cx="500" cy="110" r="3"/><circle cx="590" cy="86" r="3"/></g>
                    </svg>
                    <div className="chart-legend"><span><i className="legend-control" /> Well-watered</span><span><i className="legend-drought" /> Drought</span></div>
                  </div>)}
                  {executionProblem && <div className="execution-inline-problem" role="alert">{executionProblem}</div>}
                  <figcaption><strong>Figure 1.</strong> Normalized canopy area across twelve weeks. Uncertainty is not shown. <button onClick={() => void copyPortableReference('fig-canopy-result')} aria-label="Copy figure reference @fig-canopy-result"><Icon name="link" size={13} /> fig-canopy-result</button></figcaption>
                </figure>
                {executionView
                  ? <RuntimeProvenance view={executionView} />
                  : <div className="runtime-provenance warning">No explicit executable cell is present in the portable source.</div>}
              </div>
            </section>

            <section id="results">
              <h2><span>3</span> Results</h2>
              <ManuscriptTextEditor value={draft.resultsLead} onChange={(resultsLead) => updateManuscriptText('resultsLead', resultsLead)} ariaLabel="Results lead" readOnly={!canEditManuscript} />
              <p className={`reviewed-sentence markup-${markupView}`}>
                The drought treatment{' '}
                {markupView === 'original' ? (
                  <span data-review-anchor={demoAliceChange?.anchorId}>did not substantially alter leaf expansion</span>
                ) : markupView === 'final' ? (
                  <span data-review-anchor={demoAliceChange?.anchorId}>{activeReplacement}</span>
                ) : markupView === 'simple' ? (
                  <span className="simple-change" data-review-anchor={demoAliceChange?.anchorId} onClick={showReviewPanel}>{activeReplacement}</span>
                ) : (
                  <>
                    <span className="deletion" data-review-anchor={demoAliceChange?.anchorId} onClick={showReviewPanel}>did not substantially alter leaf expansion</span>{' '}
                    <span className="insertion" data-review-anchor={demoAliceChange?.anchorId} onClick={showReviewPanel}>{activeReplacement}</span>
                  </>
                )}
                , while root allocation <mark data-review-anchor={demoCommentThread?.anchorId} onClick={showReviewPanel}>increased modestly</mark> <button className="citation-inline" onClick={() => setCitationOpen(true)}>{resultsCitationLabel}</button>.
                <button className="comment-anchor" onClick={showReviewPanel} aria-label="Open comment">1</button>
              </p>
              <p>
                Treatment effects were consistent across harvest cohorts, although individual trajectories varied during rewatering. The executable figure above remains attached to its code, environment, and generated artifact.
              </p>
            </section>

            <section id="conclusion">
              <h2><span>4</span> Conclusion</h2>
              <ManuscriptTextEditor value={draft.conclusion} onChange={(conclusion) => updateManuscriptText('conclusion', conclusion)} ariaLabel="Conclusion" readOnly={!canEditManuscript} />
            </section>

            <section id="references" className="bibliography-section" aria-labelledby="references-heading">
              <div className="bibliography-heading">
                <div><span className="eyebrow">Live CSL bibliography</span><h2 id="references-heading">References</h2></div>
                <CitationFormattingControls style={citationStyle} locale={citationLocale} onStyleChange={changeCitationStyle} onLocaleChange={changeCitationLocale} disabled={!canEditManuscript} />
              </div>
              <div className="bibliography-status" aria-live="polite">
                <i className={cslState} />
                {cslState === 'loading' ? 'Formatting citations and references…' : cslState === 'error' ? 'Using readable fallback citations' : `${citationStyleOptions.find((option) => option.id === citationStyle)?.label} · ${citationLocaleOptions.find((option) => option.id === citationLocale)?.label}`}
              </div>
              {renderedBibliography.length ? bibliographyEntries : cslState === 'ready' ? (
                <p className="bibliography-empty">Cited works will appear here.</p>
              ) : null}
            </section>

            <button className="end-insert" onClick={() => setCommandOpen(true)}><Icon name="plus" size={15} /> Add block or type /</button>
          </article>
          )}

          <div className="editor-statusbar">
            <span><Icon name="document" size={14} /> {manuscriptMetrics.headings} heading{manuscriptMetrics.headings === 1 ? '' : 's'}</span>
            <span>{words} word{words === 1 ? '' : 's'} · {manuscriptMetrics.readingMinutes} min read</span>
            <span><Icon name="clock" size={14} /> Autosave on</span>
          </div>
        </main>
        </ProjectDocumentWorkspace>

        {structuredMode && executionWorkspaceOpen && (
          <div className="code-workspace-backdrop" onMouseDown={() => setExecutionWorkspaceOpen(false)}>
            <aside className="code-workspace-drawer" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="code-workspace-title">
              <header className="code-workspace-drawer-head">
                <span className="execution-shield"><Icon name="code" size={19} /></span>
                <div><span className="eyebrow">{desktopSession
                  ? 'Project tools'
                  : executionBoundaryKind === 'template'
                    ? 'Example template'
                    : executionBoundaryKind === 'shared-desktop'
                      ? 'Local project required'
                      : executionBoundaryKind === 'shared-browser'
                        ? 'Online collaboration'
                        : 'Browser boundary'}</span><h2 id="code-workspace-title">Code &amp; computation</h2><p>{desktopSession
                  ? <>{executableCells.length ? `${executableCells.length} cell${executableCells.length === 1 ? '' : 's'} · ${cellStatusLabel(executionSummaryStatus)} ·` : 'Set up a language or add a computation.'} Check a language environment, then add an optional shared setup or inspect your calculations.</>
                  : executionBoundaryKind === 'template'
                    ? <>{executableCells.length} example code cell{executableCells.length === 1 ? '' : 's'} · retained outputs are view-only until you make a project copy.</>
                    : sharedManuscript
                      ? <>{executableCells.length} shared code cell{executableCells.length === 1 ? '' : 's'} · {canEditCellSource ? 'edit source here' : 'view source here'} and run it in a local desktop project.</>
                      : <>{executableCells.length ? `${executableCells.length} portable code cell${executableCells.length === 1 ? '' : 's'} · view only.` : 'No portable code cells.'} Execution requires a local DraftMatter desktop project.</>}
                </p></div>
                <button className="icon-button" onClick={() => setExecutionWorkspaceOpen(false)} aria-label="Close Code and computation"><Icon name="close" /></button>
              </header>
              {!desktopSession && <section className={`execution-browser-boundary ${executionBoundaryKind}`} role="note" aria-label="How to enable code execution">
                <div className="execution-browser-boundary-heading">
                  <span><Icon name={executionBoundaryKind === 'template' ? 'spark' : 'eye'} size={18} /></span>
                  {executionBoundaryKind === 'template' ? <div>
                    <strong>Make your own project copy to run this example</strong>
                    <small>This built-in article is a reusable template, not an online project. Its code and retained outputs are available for inspection, but execution stays disabled so the template remains a known reference state.</small>
                  </div> : executionBoundaryKind === 'shared-desktop' ? <div>
                    <strong>This shared manuscript needs a local project copy</strong>
                    <small>DraftMatter desktop is already open. Choose a permanent folder or a temporary working copy, then trust that local project when you first run code. The online manuscript remains available for writing, comments, and review.</small>
                  </div> : executionBoundaryKind === 'shared-browser' ? <div>
                    <strong>Run code from a local DraftMatter desktop project</strong>
                    <small>Project editors can save changes to shared code. A collaborator using a trusted desktop copy can run code and update retained outputs for everyone online.</small>
                  </div> : <div>
                    <strong>Open this portable manuscript as a DraftMatter desktop project</strong>
                    <small>The browser can edit and review the document, but it cannot start a terminal, package manager, or language runtime. Create or open a local desktop project before trusting and running its code.</small>
                  </div>}
                </div>
                <div className="execution-browser-steps">
                  {executionBoundaryKind === 'template' ? <>
                    <strong>Your copy keeps the full example manuscript, data, figures, and references</strong>
                    {desktopHost.available
                      ? <button className="execution-browser-primary-action" onClick={beginLocalExecutionCopy}>Make project copy…</button>
                      : <><a className="execution-browser-primary-action" href={exampleDesktopUrl}>Open example in desktop app</a><button onClick={() => download('reviewed')}>Download project source</button><p className="execution-browser-transfer"><Icon name="download" size={13} /> The ZIP includes this tab’s manuscript, references, figures and data. The desktop link opens the original example or your existing local copy.</p></>}
                  </> : executionBoundaryKind === 'shared-desktop' ? <>
                    <strong>Choose how to keep the local execution copy</strong>
                    <button className="execution-browser-primary-action" onClick={beginLocalExecutionCopy}>Create local project…</button>
                  </> : executionBoundaryKind === 'shared-browser' ? <>
                    <strong>Continue in the desktop app to choose a saved or temporary local copy</strong>
                    {openInDesktopHref && <a className="execution-browser-primary-action" href={openInDesktopHref}>Open in DraftMatter desktop</a>}
                  </> : <>
                    <strong>To run code or refresh computed values</strong>
                    <ol>
                      <li><span>1</span><p>Install or open <strong>DraftMatter desktop</strong>.</p></li>
                      <li><span>2</span><p>Use the project menu and choose <strong>Open project folder…</strong></p></li>
                      <li><span>3</span><p>Select the folder containing this manuscript, then complete the one-time trust and language setup when prompted.</p></li>
                    </ol>
                    <p className="execution-browser-transfer"><Icon name="download" size={13} /> First use <strong>Export → Download portable source</strong> if the manuscript exists only in this browser.</p>
                  </>}
                </div>
              </section>}
              {setupCells.length > 1 && (
                <div className="duplicate-setup-warning" role="alert">
                  <span><strong>{setupCells.length} legacy setup cells found</strong><small>New documents allow one setup cell. Combine these {runtimeName(setupCells[0].language)} sources without losing their code.</small></span>
                  {desktopSession && <button onClick={consolidateSetupCells} disabled={!canEditManuscript}>Combine setups</button>}
                </div>
              )}
              <div className="code-workspace-scroll">
                {desktopSession ? <ComputationSetupPanel
                  runtimes={(['python', 'r', 'julia'] as const).map((language) => {
                    const runtime = runtimeInventory?.executables[language]
                    const kernel = selectedKernelForLanguage(language)
                    const checked = checkedEnvironmentLanguages.includes(language)
                    return { language, label: runtimeName(language),
                      status: !checked ? 'not-checked' : kernel ? 'ready' : runtime?.health === 'available' ? 'available' : runtime?.health ?? 'not-checked',
                      detail: checked ? kernel?.displayName ?? runtime?.version ?? runtime?.message : undefined }
                  })}
                  discovering={runtimeDiscoveryState === 'discovering'}
                  checkingLanguage={checkingEnvironmentLanguage}
                  preparing={projectSetupRunningRef.current}
                  trusted={projectExecutionTrust?.trusted}
                  projectTrust={<div className={`computation-project-trust ${projectExecutionTrust?.trusted ? 'trusted' : ''}`} role="group" aria-label="Project execution trust">
                    <span><strong>{projectExecutionTrust?.trusted ? 'Project trusted' : 'Project trust'}</strong><small>{projectExecutionTrust?.trusted ? 'Language checks, installation, and execution are enabled for this project.' : 'Code can access your files and the network. Trust only projects whose code you have reviewed.'}</small></span>
                    {projectExecutionTrust?.trusted ? <button type="button" onClick={() => void forgetCurrentProjectTrust()} disabled={kernelSetupBusy || formatterSetupBusy || juliaPackageBusy}>Forget project trust</button> : <button type="button" onClick={() => void requestProjectExecutionTrust()} disabled={executionTrustBusy}>Trust this project</button>}
                  </div>}
                  onOpenDocumentation={onOpenLanguages}
                  expandedLanguage={expandedEnvironmentLanguage}
                  onToggleLanguage={(language) => { setSelectedEnvironmentLanguage(language); setExpandedEnvironmentLanguage((current) => current === language ? undefined : language) }}
                  onCheckLanguage={(language) => void checkExecutionLanguage(language)}
                  languageOptions={Object.fromEntries((['python', 'r', 'julia'] as const).map((language) => {
                    const runtime = runtimeInventory?.executables[language]
                    const kernel = selectedKernelForLanguage(language)
                    const checked = checkedEnvironmentLanguages.includes(language)
                    const executable = runtimeExecutableForKernelSetup(kernel, selectedEnvironmentPaths[language], runtime)
                    const formatter = language === 'julia' ? undefined : formatterStatuses[language]
                    return [language, <LanguageEnvironmentOptions
                      key={language} language={language} label={runtimeName(language)} checked={checked}
                      kernels={runtimeInventory ? healthyKernelsFor(runtimeInventory, language) : []}
                      selectedKernel={checked ? kernel : undefined}
                      unavailableKernelName={checked && selectedKernelNames[language] && !kernel ? selectedKernelNames[language] : undefined}
                      environmentPath={selectedEnvironmentPaths[language]}
                      setupAvailable={checked && Boolean(executable)}
                      busy={runtimeDiscoveryState === 'discovering'}
                      setupBusy={kernelSetupBusy}
                      formatterBusy={language === 'julia' ? juliaPackageBusy : formatterSetupBusy}
                      formatterAvailable={language === 'julia' ? juliaEnvironment?.packages.some((entry) => entry.name === 'JuliaFormatter') : formatter?.available}
                      formatterVersion={formatter?.version}
                      installationGuidance={checked && !executable && runtime?.health === 'missing' ? runtimeInstallationGuidance(language) : undefined}
                      problem={language === 'julia' ? juliaPackageProblem : undefined}
                      onSelectKernel={(name) => void selectExecutionKernel(language, name)}
                      installations={checked ? runtime?.installations : undefined}
                      onSetup={path => void requestKernelIntegrationSetup(language, path)}
                      onInstallFormatter={() => language === 'julia' ? void requestJuliaFormatterSetup() : void requestCodeFormatterSetup(language)}
                      onRestart={() => void restartExecution(language)}
                      onTerminate={() => void terminateExecution(language)}
                      onManagePackages={language === 'julia' && checked ? () => void openJuliaPackages() : undefined}
                    />]
                  }))}
                  onPrepareEnvironments={executableCells.length ? () => void ensureProjectLanguageSetup([...new Set(executableCells.map((cell) => cell.language))]) : undefined}
                  onCreateSetup={canEditManuscript ? () => openInsertBlock('setup-cell') : undefined}
                  setupSource={setupCells.length ? setupCells.map(renderExecutionCellRow) : undefined}
                  computedValueSource={panelManagedCells.some((cell) => cell.role === 'values') ? panelManagedCells.filter((cell) => cell.role === 'values').map(renderExecutionCellRow) : undefined}
                  manuscriptSource={manuscriptCodeCells.length ? manuscriptCodeCells.map(renderExecutionCellRow) : undefined}
                  runControls={executableCells.length ? <>
                    {[...new Set(executableCells.map((cell) => cell.language))].map((language) => <button key={language} onClick={() => void requestExecution({ kind: 'language', language })} disabled={executionPlanBusy || !canEditManuscript}><Icon name="play" size={12} />Run {runtimeName(language)}</button>)}
                    {runAllButton}
                  </> : undefined}
                  notices={executionProblem ? <p className="computation-language-problem" role="alert">{executionProblem}</p> : undefined}
                /> : (
                <div className="execution-cell-list">
                  {exampleTourOpen && <p className="tour-setup-note"><strong>Shared setup</strong> · In a local project, a setup cell can load packages and data before the calculations for its language run.</p>}
                  {panelManagedCells.length > 0 && <div className="execution-cell-group"><strong>Project code</strong><small>{canEditCellSource ? 'Source changes are shared with every collaborator.' : 'Open a cell to read its setup or computed value source.'}</small></div>}
                  {panelManagedCells.map(renderExecutionCellRow)}
                  {manuscriptCodeCells.length > 0 && <div className="execution-cell-group"><strong>Manuscript code blocks</strong><small>Figure, table, and other code blocks appear in the manuscript.</small></div>}
                  {manuscriptCodeCells.map(renderExecutionCellRow)}
                  {executableCells.length === 0 && <div className="execution-cell-empty"><strong>No computations yet</strong><small>{desktopSession ? 'Choose Insert → Computed value, Reproducible figure, or Reproducible table to add a calculation. Shared setup is optional.' : 'Code authoring and execution become available when this manuscript is opened as a DraftMatter desktop project.'}</small></div>}
                </div>
                )}
                {runAllFeedback}
              </div>
              <footer className="code-workspace-footer"><span><Icon name={desktopSession ? 'document' : 'eye'} size={13} /> {desktopSession ? 'Source is saved in the portable project document' : executionBoundaryKind === 'template' ? 'Built-in example · execution requires your own project copy' : sharedManuscript ? 'Shared manuscript · run code in DraftMatter Desktop' : 'Portable code and retained outputs · view only in browser'}</span><button onClick={() => setExecutionWorkspaceOpen(false)}>Done</button></footer>
            </aside>
          </div>
        )}

          <ReviewMargin editorRef={editorAreaRef} display={markupView} manuscriptActive={manuscriptFileActive}
            mobile={isPhone ? {
              reading: phoneReading,
              itemId: phoneReviewId,
              onSelect: id => {
                setPhoneReviewId(id)
                setFocusedThreadId(id)
                selectReviewItem(id)
              },
              onClose: closePhoneReview,
            } : undefined}
            visible={!structuredReviewProjection && !focusMode && rightPanelOpen && (isPhone || reviewQueue.length > 0 || commentComposerOpen)}>
            <button className="icon-button review-margin-close" onClick={() => setRightPanelOpen(false)} aria-label="Hide comments"><Icon name="close" size={15} /></button>
            <AlignedReviewRail editorRef={editorAreaRef} navigation={railNavigation?.id === (commentComposerOpen ? 'new-comment' : activeReviewId) ? railNavigation : undefined}>

              {!isPhone && demoReviewAvailable && (reviewAuthorFilter === 'all' || reviewAuthorFilter === 'dm-a01' || reviewAuthorFilter === 'dm-a02') && <>
              <div className="conflict-card" data-review-balloon="dm-c01" data-review-balloon-anchor={demoAliceChange?.anchorId}>
                <div className="conflict-heading"><Icon name="branch" size={16} /><span>{reviewAuthorFilter === 'all' ? '2 overlapping alternatives' : 'Filtered alternative'}</span><small>{reviewAuthorFilter === 'all' ? 'Compare one at a time' : 'Author filter active'}</small></div>

                {(reviewAuthorFilter === 'all' || reviewAuthorFilter === 'dm-a01') &&
                <button id="review-item-dm-c01" className={`proposal-option ${reviewProposal === 'alice' && activeReviewId !== 'dm-comment-01' ? 'selected' : ''}`} onClick={() => { selectReviewItem('dm-c01'); updateDraft({ activeProposal: 'alice' }) }}>
                  <Avatar initials="AM" tone="blue" small />
                  <span className="proposal-author"><strong>Alice Martin</strong><small><ReviewTimestamp value={demoAliceChange?.updatedAt ?? demoAliceChange?.createdAt} verb={demoAliceChange?.updatedAt ? 'Updated' : 'Created'} fallback="Portable suggestion" /></small></span>
                  <StatusPill status={draft.aliceStatus} />
                  <span className="proposal-copy"><del>did not substantially alter leaf expansion</del><ins>reduced leaf area by 18%</ins></span>
                </button>}

                {(reviewAuthorFilter === 'all' || reviewAuthorFilter === 'dm-a02') &&
                <button id="review-item-dm-c02" className={`proposal-option ${reviewProposal === 'marcus' && activeReviewId !== 'dm-comment-01' ? 'selected' : ''}`} onClick={() => { selectReviewItem('dm-c02'); updateDraft({ activeProposal: 'marcus' }) }}>
                  <Avatar initials="MC" tone="clay" small />
                  <span className="proposal-author"><strong>Marcus Chen</strong><small><ReviewTimestamp value={demoMarcusChange?.updatedAt ?? demoMarcusChange?.createdAt} verb={demoMarcusChange?.updatedAt ? 'Updated' : 'Created'} fallback="Portable suggestion" /></small></span>
                  <StatusPill status={draft.marcusStatus} />
                  <span className="proposal-copy"><del>did not substantially alter leaf expansion</del><ins>lowered leaf expansion during the treatment period</ins></span>
                </button>}

                <div className="proposal-rationale">
                  “{reviewProposal === 'alice' ? 'State the measured effect directly.' : 'Keep the interpretation conservative until the model comparison is final.'}”
                </div>

                {reviewProposalStatus === 'open' && canDecideReview ? (
                  <div className="review-actions"><button className="accept" onClick={() => decideSuggestion(reviewProposal === 'alice' ? 'dm-c01' : 'dm-c02', 'accepted')}><Icon name="check" size={15} /> Accept</button><button className="reject" onClick={() => decideSuggestion(reviewProposal === 'alice' ? 'dm-c01' : 'dm-c02', 'rejected')}><Icon name="x" size={15} /> Reject</button></div>
                ) : reviewProposalStatus !== 'open' ? (
                  <div className="decision-note"><Icon name={reviewProposalStatus === 'accepted' ? 'check' : reviewProposalStatus === 'rejected' ? 'x' : 'branch'} size={15} /> This proposal is {reviewProposalStatus === 'needs-rebase' ? 'preserved and needs rebase' : reviewProposalStatus}.</div>
                ) : null}
              </div>

              </>}

              <PortableReviewItems
                source={manuscriptSource}
                excludeIds={!isPhone && demoReviewAvailable ? ['dm-c01', 'dm-c02'] : []}
                authorId={reviewAuthorFilter === 'all' ? undefined : reviewAuthorFilter}
                focusedThreadId={focusedThreadId}
                activeId={activeReviewId}
                navigationItems={reviewQueue}
                localAuthor={activeReviewAuthor}
                onActiveIdChange={setActiveReviewId}
                onNavigateToItem={(item) => {
                  if (markupView === 'original' || markupView === 'final') return
                  requestAnimationFrame(() => structuredEditorRef.current?.scrollToReviewAnchor(item.anchorId))
                }}
                selectedTarget={isPhone && commentComposerOpen ? phoneCommentTarget.current : structuredMode ? structuredReviewSelection : null}
                openCommentRequest={openCommentRequest}
                composerAnchorTop={composerAnchorTop}
                showFooter={hasReviewChanges}
                onComposeChange={setCommentComposerOpen}
                collaborativeReview={collaborativeEditorBinding?.review}
                onApply={applyPortableReviewSource}
                onDecide={decideSuggestion}
                canComment={canCommentReview}
                canSuggest={canSuggestReview}
                canDecide={canDecideReview}
              />
            </AlignedReviewRail>
          </ReviewMargin>
      </div>

      {isPhone && !focusMode && <PhoneTools
        key={JSON.stringify(recoveryDocumentIdentity)}
        canComment={canCommentReview && manuscriptFileActive && !structuredReviewProjection}
        hasSelection={Boolean(structuredReviewSelection && !structuredReviewProjection && canCommentReview)}
        hasThread={Boolean(!phoneReading && phoneCaretAnchor && manuscriptFileActive && !structuredReviewProjection)}
        count={reviewQueue.filter(item => item.status === 'open').length}
        demo={demoMode}
        outline={outlineVisible}
        onOutline={() => toggleNavigationPanel(false)}
        onFiles={() => toggleNavigationPanel(true)}
        onComment={addPhoneComment}
        onThread={() => { if (phoneCaretAnchor) selectReviewAnchor(phoneCaretAnchor) }}
        onReview={() => {
          if (structuredReviewProjection) setMarkupView('all')
          setLeftPanelOpen(false)
          setPhoneReviewId(undefined)
          showReviewPanel()
        }}
        onSearch={openDocumentFind}
        onHistory={() => setRecoveryOpen(true)}
        onFocus={enterFocusMode}
        onSettings={openSettings}
        onShare={() => setCollaborationOpen(true)}
        onCode={() => setExecutionWorkspaceOpen(true)}
        onExport={() => setExportOpen(true)}
        onReviewOptions={() => setReviewOptionsOpen(true)}
        onCommands={() => setCommandOpen(true)}
        onTour={() => setExampleTourOpen(true)}
      />}
      <SelectionCommentButton
        editorRef={editorAreaRef}
        selection={structuredReviewSelection}
        enabled={!isPhone && manuscriptFileActive && structuredMode && canCommentReview && !commentComposerOpen && !focusMode && !reviewContextMenu}
        onAddComment={addCommentToSelection}
      />

      {reviewContextMenu && (
        <div
          className="editor-review-context-menu"
          role="menu"
          aria-label={'citation' in reviewContextMenu ? 'Citation form' : 'Review selection'}
          style={{
            left: Math.min(reviewContextMenu.x, Math.max(12, globalThis.innerWidth - 190)),
            top: Math.min(reviewContextMenu.y, Math.max(12, globalThis.innerHeight - ('citation' in reviewContextMenu ? 70 : 345))),
          }}
          onMouseDown={(event) => event.preventDefault()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {'citation' in reviewContextMenu ? (
            <button type="button" role="menuitem" autoFocus onClick={() => {
              const { id, item } = reviewContextMenu.citation
              const items = [{ ...item, narrative: !item.narrative, suppressAuthor: false }]
              if (canEditManuscript) structuredEditorRef.current?.replaceCitation(id, items, formatCitationCluster(citations, items))
              setReviewContextMenu(undefined)
            }}>
              Switch to {reviewContextMenu.citation.item.narrative ? 'parenthetical' : 'narrative'}
            </button>
          ) : reviewContextMenu.blockId ? (['cut', 'copy'] as const).map(action => (
            <button type="button" role="menuitem" key={action} disabled={action === 'cut' && !canEditManuscript}
              onClick={async () => {
                setReviewContextMenu(undefined)
                if (!await structuredEditorRef.current?.clipboardAction(action, reviewContextMenu.blockId)) setToast('Could not copy the block to the clipboard.')
              }}>{action === 'cut' ? 'Cut' : 'Copy'}</button>
          )) : <>
            {(['undo', 'redo'] as const).map(action => <button key={action} type="button" role="menuitem" disabled={!canEditManuscript}
              onClick={() => { setReviewContextMenu(undefined); structuredEditorRef.current?.[action]() }}>
              <Icon name={action} size={15} />{action === 'undo' ? 'Undo' : 'Redo'}
            </button>)}
            <hr />
            {(['cut', 'copy', 'paste'] as const).map(action => <button key={action} type="button" role="menuitem"
              disabled={(action !== 'copy' && !canEditManuscript) || (action !== 'paste' && !reviewContextMenu.hasSelection)}
              onClick={async () => {
                setReviewContextMenu(undefined)
                if (!await structuredEditorRef.current?.clipboardAction(action)) {
                  const key = { cut: 'X', copy: 'C', paste: 'V' }[action]
                  setToast(`Use ${commandUsesMetaKey ? '⌘' : 'Ctrl+'}${key} to ${action} in the manuscript.`)
                }
              }}>{action[0].toUpperCase() + action.slice(1)}</button>)}
            <hr />
            {(['Bold', 'Italic'] as const).map(label => <button key={label} type="button" role="menuitem" disabled={!canEditManuscript}
              onClick={() => {
                setReviewContextMenu(undefined)
                runStructuredCommand(editor => label === 'Bold' ? editor.toggleBold() : editor.toggleItalic(), label)
              }}>{label === 'Bold' ? <b>Bold</b> : <i>Italic</i>}</button>)}
            {canCommentReview && reviewContextMenu.selection && <button type="button" role="menuitem" onClick={addCommentFromContextMenu}>
              <Icon name="message" size={15} />Add comment
            </button>}
          </>}
        </div>
      )}

      {submissionExportSource && (
        <SubmissionPackageDialog
          source={submissionExportSource}
          baseName={filename}
          citations={submissionReferences?.records ?? citations}
          citationLabels={submissionReferences?.citationLabels ?? publicationCitationLabels}
          bibliography={submissionReferences?.bibliography ?? renderedBibliography}
          loadProjectAssets={async (paths) => (submissionReferences?.assets ?? []).filter((asset) => paths.includes(asset.path))}
          onClose={() => setSubmissionExportSource(undefined)}
          onExport={(file) => {
            setSubmissionExportSource(undefined)
            queueFileExport(file)
          }}
        />
      )}

      {(libraryOpen || convertBeforeSync) && (
        <BibliographyDialog
          project={desktopProject} manuscript={desktopSession?.path ?? filename} source={manuscriptSource}
          records={libraryRecords} shared={sharedResources.citations} legacy={library.legacy} problem={library.error}
          editable={canEditManuscript} online={collaborationSessionActive}
          onSave={saveLibrary} onExport={queueFileExport}
          onClose={converted => { setLibraryOpen(false); if (convertBeforeSync && !converted) setStartCollaborationOpen(false) }}
        />
      )}
      {pendingFileExport && (
        <ExportFileDialog
          file={pendingFileExport}
          desktop={desktopHost.available}
          busy={fileExportBusy}
          problem={fileExportProblem}
          onClose={() => { if (!fileExportBusy) setPendingFileExport(undefined) }}
          onSave={(name) => void savePendingFileExport(name)}
        />
      )}

      {insertBlockKind && (
        <InsertBlockDialog
          key={insertBlockKind}
          kind={insertBlockKind}
          onClose={() => setInsertBlockKind(undefined)}
          onInsert={insertStructuredRequest}
          publishedValues={retainedPublishedValues}
          onCreateComputation={desktopSession && canEditManuscript ? () => openInsertBlock('values-cell') : undefined}
          semanticObjects={semanticObjects}
          onImportFigure={async (file) => (await importFigureFiles([file]))[0]}
          availableFigures={[...new Set([...browserProjectImages.map((image) => image.path), ...sharedResources.images.map((image) => image.path), ...(builtInProject ? completeExampleProjectFiles.filter((file) => file.path.startsWith('figures/')).map((file) => file.path) : [])])].map((path) => ({ path }))}
        />
      )}

      {linkDialogOpen && (
        <LinkDialog
          onClose={() => setLinkDialogOpen(false)}
          onInsert={insertStructuredLink}
        />
      )}

      {settingsOpen && (
        <div className="modal-backdrop execution-dialog-backdrop" onMouseDown={() => setSettingsOpen(false)}>
          <form className="user-settings-dialog" onMouseDown={(event) => event.stopPropagation()} onSubmit={commitSettings} role="dialog" aria-modal="true" aria-labelledby="user-settings-title">
            <div className="execution-dialog-head">
              <span className="execution-shield"><Icon name="users" size={19} /></span>
              <div><span className="eyebrow">Local profile</span><h2 id="user-settings-title">Review identity</h2><p>This name appears on new comments, suggestions and decisions in local papers.</p></div>
              <button className="icon-button" type="button" onClick={() => setSettingsOpen(false)} aria-label="Close settings"><Icon name="close" /></button>
            </div>
            <div className="user-settings-body">
              {onOpenAccountSettings && <section className="settings-ai-connections">
                <span><Icon name="users" size={17} /><span><strong>Author profile</strong><small>Save your publication name, ORCID and affiliations for new papers.</small></span></span>
                <button type="button" onClick={() => { setSettingsOpen(false); onOpenAccountSettings() }}>Author profile &amp; affiliations…</button>
              </section>}
              <label><span>Display name</span><input autoFocus value={settingsName} onChange={(event) => setSettingsName(event.target.value)} maxLength={240} autoComplete="name" /></label>
              <div className="user-settings-identity"><Avatar initials={authorInitials(settingsName)} label={settingsName.trim() || 'Review author'} /><span><strong>Current portable author ID</strong><code>{userSettings.author.id}</code></span></div>
              <p>Changing the name creates a new portable author identity. Existing comments and decisions keep their original attribution.</p>
              {collaborationSession?.profile && (
                <p>
                  In shared papers, your comments and tracked changes are signed as <strong>{collaborationSession.profile.displayName?.trim() || collaborationSession.profile.email || collaborationSession.profile.userId}</strong>.
                  {collaborationSession.orcidAccountUrl && <> <a href={collaborationSession.orcidAccountUrl} target="_blank" rel="noopener noreferrer">Manage your ORCID iD</a></>}
                </p>
              )}
              {desktopHost.available && (
                <section className="settings-ai-connections">
                  <span><Icon name="spark" size={17} /><span><strong>AI assistants</strong><small>Manage device-wide DraftMatter connections independently of project access.</small></span></span>
                  <button type="button" onClick={openAssistantConnections}>Connect AI assistants…</button>
                </section>
              )}
              {settingsProblem && <div className="user-settings-problem" role="alert">{settingsProblem}</div>}
            </div>
            <div className="execution-dialog-actions"><button type="button" onClick={() => setSettingsOpen(false)}>Cancel</button><button className="primary-button" type="submit" disabled={!settingsName.trim()}>Save identity</button></div>
          </form>
        </div>
      )}

      <AssistantConnectionsDialog
        open={assistantConnectionsOpen}
        onClose={() => {
          setAssistantConnectionsOpen(false)
          if (desktopSession) {
            void desktopHost.assistantConnectionsStatus()
              .then(setAssistantConnectionsStatus)
              .catch(() => undefined)
          }
        }}
        onOpenLearn={onOpenAiLearn || onOpenLearn ? () => void leaveEditor(onOpenAiLearn ?? onOpenLearn) : undefined}
      />

      {publicationAuthorsOpen && (
        <div className="modal-backdrop execution-dialog-backdrop" onMouseDown={() => setPublicationAuthorsOpen(false)}>
          <div className="publication-authors-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="publication-authors-title">
            <form onSubmit={commitPublicationAuthors}>
            <div className="execution-dialog-head">
              <span className="execution-shield"><Icon name="users" size={19} /></span>
              <div><span className="eyebrow">Publication details</span><h2 id="publication-authors-title">Manuscript authors</h2><p>These details appear with the manuscript and in exported files.</p></div>
              <button className="icon-button" type="button" onClick={() => setPublicationAuthorsOpen(false)} aria-label="Close manuscript authors"><Icon name="close" /></button>
            </div>
            <div className="publication-authors-body">
              {authorScope && authorIdentity === publicationProfile.identityKey && publicationProfile.profile && <section className="remembered-author-bank" aria-label="Your author profile">
                <div><span><strong>Your author profile</strong><small>{publicationProfile.profile.name}{publicationProfile.profile.affiliations?.length ? ` · ${publicationProfile.profile.affiliations.join('; ')}` : ' · No affiliations saved'}</small></span>
                  <button type="button" onClick={useMyPublicationProfile}>Use my profile</button></div>
                <p>Add or update your entry below, then choose Save authors to apply it to this paper.</p>
              </section>}
              {publicationProfile.loading && <p role="status">Loading your author profile…</p>}
              {collaborationSession?.client && <AuthorDirectorySearch onAdd={author => addRememberedAuthorToManuscript({id: author.id, ...author.details})} />}
              {authorScope && <section className="remembered-author-bank" aria-labelledby="remembered-authors-title">
                <div><span><strong id="remembered-authors-title">Remembered authors</strong><small>Add a saved profile to this manuscript, or remove profiles you no longer need.</small></span><span>{authorBank.authors.length}</span></div>
                {authorBank.authors.length ? <div className="remembered-author-list">
                  {authorBank.authors.map((author) => (
                    <div className="remembered-author-row" key={author.id}>
                      <button type="button" onClick={() => addRememberedAuthorToManuscript(author)} aria-label={`Add ${author.name} to manuscript`}>
                        <Avatar initials={authorInitials(author.name)} small label={author.name} />
                        <span><strong>{author.name}</strong><small>{author.affiliations[0] || author.orcid || 'Saved author profile'}</small></span>
                        <Icon name="plus" size={13} />
                      </button>
                      <button type="button" className="remembered-author-remove" onClick={() => removeRememberedAuthor(author.id)} aria-label={`Forget ${author.name}`} title="Remove from remembered authors"><Icon name="x" size={13} /></button>
                    </div>
                  ))}
                </div> : <p>No saved authors yet. Saving authors remembers them on this device {authorScope === 'device' ? 'for anyone writing locally' : 'for this account only'}.</p>}
              </section>}
              <div className="publication-author-list">
                {publicationAuthorNames.map((author, index) => (
                  <div className="publication-author-row" key={author.id}>
                    <div className="publication-author-card-head"><Avatar initials={authorInitials(author.name)} tone={index % 2 ? 'blue' : 'sage'} small label={author.name.trim() || `Author ${index + 1}`} /><strong>Author {index + 1}</strong><button type="button" className="publication-author-remove" onClick={() => removePublicationAuthor(index)} aria-label={`Remove author ${index + 1}`}><Icon name="x" size={14} /></button></div>
                    <div className="publication-author-fields">
                      <label><span>Full name</span><input autoFocus={index === 0} value={author.name} onChange={(event) => updatePublicationAuthorName(index, event.target.value)} maxLength={240} autoComplete="name" aria-label={`Author ${index + 1} name`} /></label>
                      <label><span>ORCID</span><input value={author.orcid} onChange={(event) => updatePublicationAuthorOrcid(index, event.target.value)} placeholder="0000-0000-0000-0000" inputMode="text" autoComplete="off" spellCheck={false} aria-label={`Author ${index + 1} ORCID`} /></label>
                      <label className="publication-author-affiliations"><span>Affiliations</span><textarea value={author.affiliations.join('\n')} onChange={(event) => updatePublicationAuthorAffiliations(index, event.target.value)} rows={Math.max(2, author.affiliations.length)} placeholder={'One affiliation per line'} aria-label={`Author ${index + 1} affiliations`} /></label>
                    </div>
                  </div>
                ))}
              </div>
              <button type="button" className="publication-author-add" onClick={() => setPublicationAuthorNames((current) => [...current, publicationAuthorDraft()])} disabled={publicationAuthorNames.length >= 100}><Icon name="plus" size={14} /> Add another author</button>
              {publicationAuthorsProblem && <div className="user-settings-problem" role="alert">{publicationAuthorsProblem}</div>}
              <p>Names, ORCID identifiers, and affiliations are kept with this manuscript. Saved profiles stay on this device; advanced metadata remains unchanged.</p>
            </div>
            <div className="execution-dialog-actions"><button type="button" onClick={() => setPublicationAuthorsOpen(false)}>Cancel</button><button className="primary-button" type="submit">Save authors</button></div>
            </form>
          </div>
        </div>
      )}

      {executionTrustOpen && (
        <div className="modal-backdrop execution-dialog-backdrop" onMouseDown={cancelExecutionTrust}>
          <div className="execution-trust-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="execution-trust-title">
            <div className="execution-dialog-head">
              <span className="execution-shield"><Icon name="code" size={19} /></span>
              <div><span className="eyebrow">Local project trust</span><h2 id="execution-trust-title">{executionTrustPurpose === 'trust' ? 'Trust this project?' : executionTrustPurpose === 'project-setup' ? pendingExecutionCommandRef.current ? 'Prepare computation and run?' : 'Trust and prepare this project?' : executionTrustPurpose === 'packages' ? 'Manage this project’s Julia packages?' : executionTrustPurpose === 'format' ? 'Format this project’s code?' : executionTrustPurpose === 'formatter-setup' ? `Install the ${formatterSetupLanguage === 'python' ? 'Ruff' : 'styler'} formatter?` : executionTrustPurpose === 'console' ? 'Run code in the shared kernel terminal?' : executionTrustPurpose === 'kernel-setup' ? `Set up ${runtimeName(kernelSetupLanguage ?? selectedEnvironmentLanguage)} integration?` : 'Run this project’s code?'}</h2></div>
              <button className="icon-button" onClick={cancelExecutionTrust} disabled={executionTrustBusy} aria-label="Close execution trust dialog"><Icon name="close" /></button>
            </div>
            <div className="execution-trust-body">
              <p>{executionTrustWarning || 'Project code can read and change files and use the network with your user permissions. Local execution is not a sandbox.'}</p>
              <div className="execution-project-root"><Icon name="folder" size={15} /><span>{desktopSession?.root}</span></div>
              <p className="execution-trust-note">Trust applies to this project folder on this device, including later edits by collaborators. Manuscript cells run only when you ask. You can forget trust from Code & computation.</p>
            </div>
            <div className="execution-dialog-actions">
              <button onClick={cancelExecutionTrust} disabled={executionTrustBusy}>Cancel</button>
              <button className="primary-button" onClick={() => void confirmExecutionTrust()} disabled={executionTrustBusy}>{executionTrustBusy ? 'Trusting…' : executionTrustPurpose === 'project-setup' ? pendingExecutionCommandRef.current ? 'Trust project, prepare and run' : 'Trust project and continue' : executionTrustPurpose === 'run' || executionTrustPurpose === 'console' ? 'Trust project and run' : executionTrustPurpose === 'kernel-setup' ? 'Trust project and set up' : 'Trust project'}</button>
            </div>
          </div>
        </div>
      )}

      {juliaPackagesOpen && (
        <div className="modal-backdrop execution-dialog-backdrop" onMouseDown={() => { if (!juliaPackageBusy) setJuliaPackagesOpen(false) }}>
          <div className="julia-packages-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="julia-packages-title">
            <div className="execution-dialog-head">
              <span className="execution-shield julia"><Icon name="code" size={19} /></span>
              <div><span className="eyebrow">Project environment</span><h2 id="julia-packages-title">Julia packages</h2><p>Add and remove direct dependencies with Julia’s package manager. The open project is activated automatically for package changes, formatting, and execution.</p></div>
              <button className="icon-button" onClick={() => setJuliaPackagesOpen(false)} disabled={juliaPackageBusy} aria-label="Close Julia packages"><Icon name="close" /></button>
            </div>
            <div className="julia-package-files" aria-label="Julia environment files">
              <span className={juliaEnvironment?.projectFile ? 'available' : ''}><Icon name={juliaEnvironment?.projectFile ? 'check' : 'document'} size={13} /> Project.toml</span>
              <span className={juliaEnvironment?.manifestFile ? 'available' : ''}><Icon name={juliaEnvironment?.manifestFile ? 'check' : 'document'} size={13} /> Manifest.toml</span>
              <small>{juliaEnvironment?.projectFile && juliaEnvironment.manifestFile ? 'Ready in the project root' : 'Created automatically when the first package is added'}</small>
            </div>
            <form className="julia-package-add" onSubmit={(event) => { event.preventDefault(); if (juliaPackageName.trim()) void mutateJuliaPackage('add', juliaPackageName.trim()) }}>
              <label><span>Package name</span><input value={juliaPackageName} onChange={(event) => setJuliaPackageName(event.target.value)} placeholder="DataFrames" spellCheck={false} autoComplete="off" aria-label="Julia package name" /></label>
              <button className="primary-button" type="submit" disabled={juliaPackageBusy || !/^[A-Za-z][A-Za-z0-9_]*$/.test(juliaPackageName.trim())}>{juliaPackageBusy ? 'Working…' : 'Add package'}</button>
            </form>
            {juliaEnvironment && !juliaEnvironment.packages.some((packageItem) => packageItem.name === 'JuliaFormatter') && (
              <div className="julia-formatter-callout"><span><strong>Format Julia cells automatically</strong><small>Add JuliaFormatter to format Julia source after edits. ⌘/Ctrl + Shift + F still runs an immediate pass.</small></span><button onClick={() => void mutateJuliaPackage('add', 'JuliaFormatter')} disabled={juliaPackageBusy}>Add JuliaFormatter</button></div>
            )}
            {juliaPackageProblem && <div className="execution-environment-help" role="alert">{juliaPackageProblem}</div>}
            <div className="julia-package-list" aria-label="Direct Julia dependencies">
              {juliaPackageBusy && !juliaEnvironment && <p>Reading the Julia environment…</p>}
              {!juliaPackageBusy && juliaEnvironment && juliaEnvironment.packages.length === 0 && <p>No direct dependencies yet. Add a package to create the project environment.</p>}
              {juliaEnvironment?.packages.map((packageItem) => (
                <div key={packageItem.name}>
                  <span><strong>{packageItem.name}</strong><small>{packageItem.version ?? 'version managed by Julia'} · {packageItem.kind}</small></span>
                  <button onClick={() => void mutateJuliaPackage('remove', packageItem.name)} disabled={juliaPackageBusy} aria-label={`Remove Julia package ${packageItem.name}`}>Remove</button>
                </div>
              ))}
            </div>
            <div className="execution-dialog-actions"><button onClick={() => void loadJuliaPackagesTrusted()} disabled={juliaPackageBusy || !desktopSession}>Refresh</button><span /><button className="primary-button" onClick={() => setJuliaPackagesOpen(false)} disabled={juliaPackageBusy}>Done</button></div>
          </div>
        </div>
      )}

      {externalExportSource && desktopSession && (
        <ExternalExportDialog
          root={desktopSession.root}
          source={externalExportSource}
          baseName={filename.replace(/\.(qmd|md)$/i, '')}
          onClose={() => setExternalExportSource(undefined)}
          onNotice={setToast}
        />
      )}



      {gitInitializationReview && <GitInitializationDialog
        root={gitInitializationReview.root}
        files={gitInitializationReview.plan.entries.map((entry) => ({
          path: entry.path, bytes: entry.bytes, detail: entry.reason,
          category: entry.suggested ? 'infrastructure' as const : 'project' as const,
          required: entry.path === '.gitignore',
          suggested: entry.suggested || gitInitializationReview.suggestedPaths.includes(entry.path),
        }))}
        ignoreNotice={gitInitializationReview.plan.existingIgnore
          ? gitInitializationReview.plan.ignoreWillChange ? 'Your existing .gitignore rules are preserved. DraftMatter adds a block excluding local caches, recovery and synchronization state; your own rules retain precedence.' : 'Your existing .gitignore is preserved. Its exclusions also apply to this first commit.'
          : 'A .gitignore excluding local caches, recovery and synchronization state will be included in this first commit.'}
        ignoreContent={gitInitializationReview.plan.ignoreContent}
        discoveryNotice={gitInitializationReview.discoveryNotice}
        unavailablePaths={gitInitializationReview.suggestedPaths.filter((path) => !gitInitializationReview.plan.entries.some((entry) => entry.path === path))}
        truncated={gitInitializationReview.plan.truncated}
        onConfirm={confirmGitInitialization}
        onClose={() => setGitInitializationReview(undefined)}
      />}

      {!demoMode && <CollaborationDialog
        open={collaborationOpen}
        source={manuscriptSource}
        loadResources={loadSharedProjectResources}
        onResources={applySharedProjectResources}
        localSyncSource={localSyncSource}
        onFileServiceChange={setCollaborationFileService}
        onOpenProjectFiles={() => { setCollaborationOpen(false); openProjectFiles() }}
        onSaveGuardChange={(guard) => { collaborationSaveGuardRef.current = guard }}
        launch={activeCollaborationLaunch}
        onClose={() => setCollaborationOpen(false)}
        onConnected={() => { setCollaborationOpen(false); setStartCollaborationOpen(false) }}
        onKeepLocalSeparate={() => void keepLocalProjectSeparate()}
        onRemoteSource={applyCollaborativeSource}
        onStatus={updateCollaborationStatus}
        onSessionStateChange={updateCollaborationSessionState}
        onRoleChange={updateCollaborationRole}
        onEditorBindingChange={setCollaborativeEditorBinding}
        onRequestOpen={() => setCollaborationOpen(true)}
        prepareCheckpointSource={(source) => prepareCollaborationCheckpointSource(source, sharedResources.citations, canonicalBibliographyPath(desktopSession?.path ?? 'paper.md'))}
        onCheckpoint={checkpointCollaboration}
        onCheckpointStateChange={setCollaborationUncheckpointed}
        checkpointMode={desktopSession ? 'working-tree' : 'download'}
        checkpointTarget={desktopSession?.path ?? filename}
        canUseBrowserSignIn
        localAuthor={userSettings.author}
      />}

      {collaborationSession && desktopProject && (
        <StartCollaborationDialog
          open={startCollaborationOpen && !convertBeforeSync}
          project={desktopProject}
          source={manuscriptSource}
          onClose={() => setStartCollaborationOpen(false)}
          onLinked={acceptStartedCollaboration}
          onUnlinked={(project) => {
            setDesktopProject(project)
            rememberLocalProject(localStorage, project)
            setLinkedCollaborationLaunch(null)
          }}
        />
      )}

      {localExecutionCopyOpen && (
        <div className="modal-backdrop execution-dialog-backdrop" onMouseDown={() => { if (!projectBusy) setLocalExecutionCopyOpen(false) }}>
          <div className="local-execution-copy-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="local-execution-copy-title">
            <div className="execution-dialog-head">
              <span className="execution-shield"><Icon name="folder" size={19} /></span>
              <div>
                <span className="eyebrow">{builtInProject ? 'Copy the example' : 'Local execution'}</span>
                <h2 id="local-execution-copy-title">Create a local project copy</h2>
                <p>{builtInProject
                  ? 'DraftMatter will copy the complete manuscript, references, data, and retained figures. The built-in template stays unchanged.'
                  : 'The shared manuscript remains online for collaboration. Its code runs only from a local project that you explicitly trust.'}</p>
              </div>
              <button className="icon-button" type="button" onClick={() => setLocalExecutionCopyOpen(false)} disabled={projectBusy} aria-label="Close local project copy dialog"><Icon name="close" /></button>
            </div>
            <label className="local-execution-copy-name"><span>Local project name</span><input autoFocus maxLength={240} value={localExecutionCopyName} onChange={(event) => setLocalExecutionCopyName(event.target.value)} /></label>
            <div className="local-execution-copy-options">
              <button type="button" onClick={() => void createLocalExecutionCopy(false)} disabled={!localExecutionCopyName.trim() || projectBusy}>
                <span className="local-copy-option-icon"><Icon name="folder" size={17} /></span>
                <span><strong>Choose where to save it…</strong><small>Create a normal project folder that stays on this computer.</small></span>
                <Icon name="arrowRight" size={14} />
              </button>
              <button type="button" onClick={() => void createLocalExecutionCopy(true)} disabled={!localExecutionCopyName.trim() || projectBusy}>
                <span className="local-copy-option-icon temporary"><Icon name="clock" size={17} /></span>
                <span><strong>Use a temporary working copy</strong><small>Open it now without choosing a folder. The operating system may remove it later.</small></span>
                <Icon name="arrowRight" size={14} />
              </button>
            </div>
            <p className="local-execution-copy-trust"><Icon name="code" size={14} /> Creating a copy never runs code. DraftMatter asks you to trust the local project when you first execute or configure a language.</p>
            {localExecutionCopyProblem && <div className="create-project-problem" role="alert">{localExecutionCopyProblem}</div>}
            <div className="execution-dialog-actions"><button type="button" onClick={() => setLocalExecutionCopyOpen(false)} disabled={projectBusy}>Cancel</button></div>
          </div>
        </div>
      )}

      {createProjectOpen && (
        <div className="modal-backdrop create-project-backdrop" onMouseDown={() => setCreateProjectOpen(false)}>
          <form className="create-project-dialog" onMouseDown={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void confirmCreateDesktopProject() }} role="dialog" aria-modal="true" aria-labelledby="create-project-title">
            <div className="create-project-head">
              <span className="project-file-icon"><Icon name="folder" size={18} /></span>
              <div><span className="eyebrow">New local project</span><h2 id="create-project-title">Name this research project</h2><p>DraftMatter will create a new folder based on the project name, then add <strong>paper.qmd</strong> and private recovery metadata inside it.</p></div>
              <button className="icon-button" type="button" onClick={() => setCreateProjectOpen(false)} aria-label="Close create project dialog"><Icon name="close" /></button>
            </div>
            <label className="create-project-field"><span>Project name</span><input autoFocus maxLength={240} value={newProjectName} onChange={(event) => setNewProjectName(event.target.value)} placeholder="My research project" /></label>
            <section className="create-project-author" aria-labelledby="create-project-author-title">
              <div><strong id="create-project-author-title">First author</strong><small>This profile is written into the manuscript and remembered for future papers.</small></div>
              {(publicationProfile.profile || authorBank.authors.length > 0) && <label><span>Saved profile</span><select value={newProjectAuthorSelection} onChange={(event) => {
                const selection = event.target.value
                setNewProjectAuthorSelection(selection)
                const remembered = authorBank.authors.find((author) => author.id === selection)
                setNewProjectAuthor(selection === 'profile' && publicationProfile.profile ? publicationAuthorDraft(publicationProfile.profile) : remembered
                  ? { ...publicationAuthorDraft(remembered), id: remembered.id }
                  : publicationAuthorDraft({ name: defaultPublicationName() }))
              }} aria-label="First author saved profile">
                {publicationProfile.profile && <option value="profile">My author profile · {publicationProfile.profile.name}</option>}
                {authorBank.authors.map((author) => <option value={author.id} key={author.id}>{author.name}</option>)}
                <option value="new">Enter a new author…</option>
              </select></label>}
              <div className="create-project-author-fields">
                <label><span>Full name</span><input value={newProjectAuthor.name} onChange={(event) => setNewProjectAuthor((current) => ({ ...current, name: event.target.value }))} maxLength={240} autoComplete="name" /></label>
                <label><span>ORCID <em>optional</em></span><input value={newProjectAuthor.orcid} onChange={(event) => setNewProjectAuthor((current) => ({ ...current, orcid: event.target.value }))} placeholder="0000-0000-0000-0000" autoComplete="off" spellCheck={false} /></label>
                <label><span>Affiliations <em>optional · one per line</em></span><textarea value={newProjectAuthor.affiliations.join('\n')} onChange={(event) => setNewProjectAuthor((current) => ({ ...current, affiliations: event.target.value.split(/\r\n|\r|\n/).map((value) => value.trim()).filter(Boolean) }))} rows={2} placeholder="Research institute or university" /></label>
              </div>
            </section>
            <label className="create-project-ai-option">
              <input
                type="checkbox"
                checked={newProjectAiEnabled}
                onChange={(event) => setNewProjectAiEnabled(event.target.checked)}
              />
            <span>
                <strong>Allow assistant access</strong>
                <small>A connected assistant can help with this project. Running code and searching online sources still require separate approval.</small>
              </span>
            </label>
            <div className="create-project-location"><Icon name="folder" size={15} /><span title={newProjectParent}>New project folder inside: {newProjectParent}</span></div>
            {newProjectProblem && <div className="create-project-problem" role="alert">{newProjectProblem}</div>}
            <div className="create-project-actions"><button type="button" onClick={() => setCreateProjectOpen(false)}>Cancel</button><button className="primary-button" type="submit" disabled={!newProjectName.trim() || !newProjectAuthor.name.trim() || projectBusy}>{projectBusy ? 'Creating…' : 'Create project'}</button></div>
          </form>
        </div>
      )}

      {agentIntegrationOpen && (
        <div className="modal-backdrop execution-dialog-backdrop" onMouseDown={() => setAgentIntegrationOpen(false)}>
          <div className="agent-integration-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="agent-integration-title">
            <div className="execution-dialog-head">
              <span className="execution-shield"><Icon name="code" size={19} /></span>
              <div><span className="eyebrow">This project only</span><h2 id="agent-integration-title">Assistant access</h2><p>Choose whether a connected assistant may work with this project. Running code and searching online sources still require separate approval.</p></div>
              <button className="icon-button" onClick={() => setAgentIntegrationOpen(false)} aria-label="Close AI integration status"><Icon name="close" /></button>
            </div>
            <div className="agent-integration-body">
              {agentIntegrationBusy && !agentIntegrationStatus && <p className="agent-integration-loading">Checking this project…</p>}
              {agentIntegrationStatus && (
                <>
                  <div className="agent-state-grid" aria-label="Independent AI integration states">
                    <section data-state={assistantConnectionsStatus?.clients.some((client) => client.connected) ? 'on' : 'off'}>
                      <Icon name="command" size={17} />
                      <span><strong>Assistant app</strong><small>{assistantConnectionsStatus?.clients.some((client) => client.connected)
                        ? assistantConnectionsStatus.clients.filter((client) => client.connected).map((client) => client.name).join(', ')
                        : 'Not connected yet'}</small></span>
                      <button onClick={openAssistantConnections}>{assistantConnectionsStatus?.clients.some((client) => client.connected) ? 'Manage' : 'Connect'}</button>
                    </section>
                    <section data-state={agentIntegrationStatus.projectEnabled ? 'on' : 'off'}>
                      <Icon name="folder" size={17} />
                      <span><strong>This project</strong><small>{agentIntegrationStatus.projectEnabled ? 'Assistant access allowed' : 'Assistant access off'}</small></span>
                    </section>
                    <section data-state={agentIntegrationTrust?.trusted ? 'on' : 'off'}>
                      <Icon name="play" size={17} />
                      <span><strong>Run project code</strong><small>{agentIntegrationTrust?.trusted ? 'Allowed for this DraftMatter session' : 'Ask first'}</small></span>
                    </section>
                    <section data-state="request">
                      <Icon name="book" size={17} />
                      <span><strong>Search online sources</strong><small>Ask each time</small></span>
                    </section>
                  </div>
                  <section className="agent-integration-clients">
                    <strong>{agentIntegrationStatus.projectEnabled ? 'Assistant access is on' : 'Assistant access is off'}</strong>
                    <p>{agentIntegrationStatus.projectEnabled
                      ? 'A connected assistant may read this project and propose changes through DraftMatter. Your manuscript remains local, and sensitive actions still ask first.'
                      : 'Connected assistants cannot open this project through DraftMatter until you allow access.'}</p>
                  </section>
                  <details className="agent-integration-commands">
                    <summary>Connection details</summary>
                    <div className="agent-integration-grid">
                      <section>
                        <strong>Project connection</strong>
                        <ul>
                          <li data-ready={agentIntegrationStatus.instructionsReady}>Assistant guidance <span>{agentIntegrationStatus.instructionsReady ? 'Current' : 'Will add'}</span></li>
                          <li data-ready={agentIntegrationStatus.manifestReady}>Project permission <span>{agentIntegrationStatus.manifestReady ? 'Current' : 'Will add'}</span></li>
                          <li data-ready={agentIntegrationStatus.portableSkillReady}>Portable fallback <span>{agentIntegrationStatus.portableSkillReady ? agentIntegrationStatus.portableSkillFallback ? 'Current' : 'Not needed' : 'Will add'}</span></li>
                        </ul>
                      </section>
                      <section>
                        <strong>Separate approvals</strong>
                        <ul>
                          <li data-ready={Boolean(agentIntegrationTrust?.trusted)}>Run code <span>{agentIntegrationTrust?.trusted ? 'This session' : 'Ask first'}</span></li>
                          <li data-ready={false}>Assistant tool calls <span>Controlled by assistant</span></li>
                          <li data-ready={false}>Online references <span>Ask each time</span></li>
                        </ul>
                      </section>
                    </div>
                    <details>
                      <summary>Advanced troubleshooting</summary>
                      {[['Check connection', agentIntegrationStatus.doctorCommand], ['Refresh project connection', agentIntegrationStatus.repairCommand]].map(([label, command]) => (
                        <div key={label}><span><small>{label}</small><code>{command}</code></span><button onClick={() => void copyAgentCommand(command, label)}>Copy</button></div>
                      ))}
                    </details>
                  </details>
                </>
              )}
              {agentIntegrationProblem && <div className="user-settings-problem" role="alert">{agentIntegrationProblem}</div>}
            </div>
            <div className="execution-dialog-actions">
              <button onClick={() => void loadAgentIntegrationStatus()} disabled={agentIntegrationBusy}>Refresh</button>
              <span />
              {agentIntegrationStatus?.projectEnabled
                ? <button onClick={() => void disableAgentIntegration()} disabled={agentIntegrationBusy}>{agentIntegrationBusy ? 'Turning off…' : 'Turn off assistant access'}</button>
                : <button className="primary-button" onClick={() => void enableAgentIntegration()} disabled={agentIntegrationBusy}>{agentIntegrationBusy ? 'Allowing…' : 'Allow assistant access'}</button>}
              <button onClick={() => setAgentIntegrationOpen(false)}>Done</button>
            </div>
          </div>
        </div>
      )}

      {citationSearchOpen && (
        <div className="modal-backdrop citation-backdrop" onMouseDown={() => { if (citationAcquisitionState === 'idle') setCitationSearchOpen(false) }}>
          <div
            className={`citation-picker ${citationDropActive ? 'drop-active' : ''}`}
            onMouseDown={(event) => event.stopPropagation()}
            onDragEnter={(event) => { event.preventDefault(); setCitationDropActive(true) }}
            onDragOver={(event) => { event.preventDefault(); setCitationDropActive(true) }}
            onDragLeave={(event) => { if (event.currentTarget === event.target) setCitationDropActive(false) }}
            onDrop={(event) => void onCitationDrop(event)}
            role="dialog"
            aria-modal="true"
            aria-label="Insert citation"
            onKeyDown={event => {
              if (event.key !== 'Tab') return
              const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
                'input:not(:disabled), textarea:not(:disabled), button:not(:disabled), select:not(:disabled), summary, a[href]',
              )).filter(el => el.tabIndex >= 0 && el.getClientRects().length)
              const first = controls[0], last = controls.at(-1)
              if (event.shiftKey ? event.target === first : event.target === last) {
                event.preventDefault()
                ;(event.shiftKey ? last : first)?.focus()
              }
            }}
          >
            <div className="picker-search"><Icon name="search" /><input
              autoFocus
              value={citationQuery}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => { setCitationQuery(event.target.value); setCitationActiveIndex(0) }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault()
                  confirmCitationPicker()
                } else if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setCitationActiveIndex((current) => Math.min(Math.max(0, pickerResults.length - 1), current + 1))
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setCitationActiveIndex((current) => Math.max(0, current - 1))
                } else if (event.key === 'Enter' && pickerResults[citationActiveIndex]) {
                  event.preventDefault()
                  const record = pickerResults[citationActiveIndex]
                  toggleCitationPickerRecord(record)
                }
              }}
              placeholder="Search authors, titles, years, or DOI…"
              aria-label="Search citation sources"
              aria-activedescendant={pickerResults[citationActiveIndex] ? `citation-result-${pickerResults[citationActiveIndex].citekey}` : undefined}
            /><button className="picker-close" aria-label="Close citation search" disabled={citationAcquisitionState === 'saving'} onClick={() => setCitationSearchOpen(false)}><Icon name="close" size={16} /></button></div>
            {desktopHost.available && <div className="citation-search-scope">
              <span id="citation-search-scope">Searching locally · Search Crossref to send your query online.</span>
              <button type="button" className="search-crossref" aria-describedby="citation-search-scope"
                onClick={() => void searchCrossref()} disabled={citationQuery.trim().length < 2 || crossrefState === 'searching' || doiLookupState === 'resolving'}>
                {crossrefState === 'searching' ? 'Searching…' : 'Search Crossref'}
              </button>
            </div>}
            <div className="picker-body">
              {citationResults.length > 0 && <div className="citation-source-group"><span>{desktopHost.available ? 'Local, project & Zotero' : 'Project sources'}</span><small>{citationResults.length}</small></div>}
              {citationResults.map((record) => {
                const isCited = citationPickerItems.some((item) => item.citekey === record.citekey)
                const isActive = citationResults[citationActiveIndex]?.citekey === record.citekey
                const badge = citationSourceBadge(record)
                return (
                  <button
                    id={`citation-result-${record.citekey}`}
                    className={`source-result ${isCited ? 'selected' : ''} ${isActive ? 'active' : ''}`}
                    key={record.citekey}
                    onClick={() => toggleCitationPickerRecord(record)}
                    onMouseEnter={() => setCitationActiveIndex(citationResults.indexOf(record))}
                    aria-pressed={isCited}
                  >
                    <span className={`source-icon ${badge.className}`}>{badge.label}</span>
                    <span><strong>{record.title}</strong><small>{pickerAuthorLabel(record) || record.citekey}{record.year ? ` · ${record.year}` : ''}{record.container ? ` · ${record.container}` : ''}</small><em>{record.doi ?? `@${record.citekey}`}{record.availability === 'cached' ? ' · cached copy' : ''}</em></span>
                    {isCited ? <Icon name="check" /> : <Icon name="plus" />}
                  </button>
                )
              })}
              {(crossrefState === 'searching' || crossrefRecords.length > 0) && <div className="citation-source-group crossref"><span>Crossref scholarly search</span><small>{crossrefState === 'searching' ? 'Searching…' : crossrefRecords.length}</small></div>}
              {crossrefRecords.map((record, index) => {
                const isCited = citationPickerItems.some((item) => item.citekey === record.citekey)
                const resultIndex = citationResults.length + index
                const isActive = pickerResults[citationActiveIndex]?.citekey === record.citekey
                const duplicates = crossrefDuplicateCitekeys(crossrefPickerResults[index].candidate, localPickerRecords)
                return (
                  <button
                    id={`citation-result-${record.citekey}`}
                    className={`source-result crossref-result ${isCited ? 'selected' : ''} ${isActive ? 'active' : ''}`}
                    key={`${record.doi}-${record.citekey}`}
                    onClick={() => toggleCitationPickerRecord(record)}
                    onMouseEnter={() => setCitationActiveIndex(resultIndex)}
                    aria-pressed={isCited}
                  >
                    <span className="source-icon crossref">X</span>
                    <span><strong>{record.title}</strong><small>{pickerAuthorLabel(record) || 'Unknown creator'}{record.year ? ` · ${record.year}` : ''}{record.container ? ` · ${record.container}` : ''}</small><em>{record.doi}{duplicates.length ? ` · possible duplicate of ${duplicates.map((key) => `@${key}`).join(', ')}` : ''}</em></span>
                    {isCited ? <Icon name="check" /> : <Icon name="plus" />}
                  </button>
                )
              })}
              {!pickerResults.length && crossrefState !== 'searching' && <div className="citation-empty"><Icon name="search" size={21} /><strong>No matching sources</strong><p>Try fewer terms or import a bibliography file.</p></div>}
              {zoteroState === 'unavailable' && <small>Zotero unavailable · cached sources shown</small>}
              {crossrefState === 'unavailable' && <small role="status">Crossref unavailable</small>}
              {crossrefState === 'available' && zoteroResultQuery === citationQuery && !crossrefRecords.length && <small role="status">No additional matches on Crossref</small>}
              <details className="citation-import-options"><summary>Import a DOI or bibliography file</summary>
              <div className="citation-intake-box">
                <div className="citation-intake-heading"><span><Icon name="download" size={13} /><strong>Paste or drop a citation</strong></span><button onClick={() => bibliographyInputRef.current?.click()}>Choose file…</button></div>
                <textarea
                  value={citationIntakeText}
                  onChange={(event) => setCitationIntakeText(event.target.value)}
                  onPaste={(event) => {
                    const payload = event.clipboardData.getData('text/plain')
                    if (!payload.trim()) return
                    event.preventDefault()
                    showCitationIntake(payload)
                  }}
                  placeholder="Paste DOI, BibTeX, RIS/EndNote, or CSL JSON — or drop a citation file"
                  aria-label="Paste DOI, BibTeX, RIS/EndNote, or CSL JSON"
                />
                <div className="citation-intake-actions"><span>Preview only · nothing is imported yet</span><button onClick={() => showCitationIntake(citationIntakeText)} disabled={!citationIntakeText.trim()}>Preview</button></div>
              </div>
              </details>
              {citationIntakePreview && (
                <div className="citation-intake-preview" aria-label="Citation import preview">
                  <div className="citation-preview-head">
                    <span><strong>{citationIntakePreview.format === 'csl-json' ? 'CSL JSON' : citationIntakePreview.format === 'endnote' ? 'EndNote' : citationIntakePreview.format.toUpperCase()} preview</strong><small>{citationIntakePreview.filename} · original payload retained</small></span>
                    <button onClick={dismissCitationIntake} aria-label="Dismiss citation preview"><Icon name="close" size={14} /></button>
                  </div>
                  {citationIntakePreview.diagnostics.length > 0 && <div className="citation-preview-diagnostics">{citationIntakePreview.diagnostics.map((diagnostic) => <p className={diagnostic.level} key={diagnostic.code}><i />{diagnostic.message}</p>)}</div>}
                  {citationIntakePreview.doi && (
                    <div className="citation-doi-preview"><span className="source-icon">D</span><span><strong>{citationIntakePreview.doi}</strong><small>{citationIntakePreview.records.length ? 'Metadata resolved through Crossref; review the record below.' : 'Look up this DOI to request metadata from Crossref.'}</small></span><button onClick={() => void resolveCitationDoi()} disabled={doiLookupState === 'resolving' || crossrefState === 'searching'}>{doiLookupState === 'resolving' ? 'Resolving…' : citationIntakePreview.records.length ? 'Resolve again' : 'Look up on Crossref'}</button></div>
                  )}
                  {citationIntakePreview.records.length > 0 && (
                    <>
                      <div className="citation-preview-select"><span>{citationIntakeSelected.length} of {citationIntakePreview.records.length} selected</span><button onClick={() => setCitationIntakeSelected(citationIntakePreview.records.map((item) => item.id))}>Select all</button><button onClick={() => setCitationIntakeSelected([])}>None</button></div>
                      <div className="citation-preview-records">{citationIntakePreview.records.map((item) => (
                        <label key={item.id} className={item.duplicateCitekeys.length ? 'duplicate' : ''}>
                          <input type="checkbox" checked={citationIntakeSelected.includes(item.id)} onChange={(event) => setCitationIntakeSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />
                          <span><strong>{item.record.title}</strong><small>{item.record.authors.join(' · ') || 'Unknown creator'}{item.record.year ? ` · ${item.record.year}` : ''} · @{item.record.citekey}</small>{item.duplicateCitekeys.length > 0 && <em>Possible duplicate of {item.duplicateCitekeys.map((key) => `@${key}`).join(', ')} · an explicit selection receives a collision-safe key</em>}{item.diagnostics.map((diagnostic) => <em key={diagnostic.code}>{diagnostic.message}</em>)}</span>
                        </label>
                      ))}</div>
                      <div className="citation-preview-footer"><details><summary>Original payload</summary><pre>{citationIntakePreview.originalPayload.slice(0, 10000)}{citationIntakePreview.originalPayload.length > 10000 ? '\n…preview truncated; full payload retained in memory' : ''}</pre></details><button onClick={acceptCitationIntake} disabled={!citationIntakeSelected.length}>Stage selected · {citationIntakeSelected.length}</button></div>
                    </>
                  )}
                </div>
              )}
              <div className="scholar-handoff">
                <button onClick={() => void openScholarHandoff()} disabled={!citationQuery.trim()}>Search Google Scholar <Icon name="arrowRight" size={12} /></button>
              </div>
              {scholarHelpOpen && (
                <div className="scholar-return" role="status">
                  <span><strong>Bring the record back</strong><small>In Scholar choose <b>Cite</b> → <b>BibTeX</b> or <b>EndNote</b>, then paste or drop the export above. If you saved it with Zotero Connector, refresh the local results.</small></span>
                  <button onClick={refreshZoteroResults}>Refresh Zotero results</button>
                  <button className="icon-button" onClick={() => setScholarHelpOpen(false)} aria-label="Dismiss Google Scholar return instructions"><Icon name="close" size={12} /></button>
                </div>
              )}
            </div>
            {citationPickerItems.length > 0 && <div className="citation-picked" aria-label="Selected references"><strong>Selected</strong>
              {citationPickerItems.map(item => <span key={item.citekey}>{localPickerRecords.find(record => record.citekey === item.citekey)?.title ?? item.citekey}
                <button aria-label={`Remove ${item.citekey} from selection`} onClick={() => setCitationPickerItems(items => items.filter(other => other.citekey !== item.citekey))}>×</button></span>)}
            </div>}
            <div className="picker-footer">
              <CitationFormSelect narrative={narrativeCitation} onChange={setNarrativeCitation} disabled={!canEditManuscript} />


              <button className="confirm-citation" onClick={() => void confirmCitationPicker()} disabled={!canEditManuscript || !citationPickerItems.length || citationAcquisitionState === 'saving'}>{citationAcquisitionState === 'saving' ? 'Saving portable citation…' : canEditManuscript ? `Insert selected · ${citationPickerItems.length}` : 'Read-only citation browser'}</button>
            </div>
          </div>
        </div>
      )}

      {projectChecksOpen && (
        <ProjectChecksDialog diagnostics={allDiagnostics} onClose={closeProjectChecks} onAction={runProjectCheckAction} />
      )}

      {recoveryOpen && <RecoveryHistory
        key={tourHistory ? 'tour-history' : (recoveryDocumentIdentity ? recoveryDocumentStorageKey(recoveryDocumentIdentity) : 'unopened')}
        initialSelection={tourHistory === 'preview' || tourHistory === 'changes' ? tourVersion : undefined}
        initialView={tourHistory === 'changes' ? 'changes' : 'preview'}
        snapshots={tourVersion ? [tourVersion, ...recoveries] : recoveries} documentPath={recoveryDocumentIdentity?.documentPath ?? filename}
        currentSource={manuscriptSource} currentTitle={draft.title} loading={diskRecoveryLoading}
        problem={diskRecoveryProblem} legacyNotice={hasUnassignedRecoveryVersions} busy={projectBusy}
        loadSnapshot={loadHistorySnapshot}
        onClose={() => setRecoveryOpen(false)} onRestore={(snapshot) => void restoreSnapshot(snapshot)}
        onSaveVersion={() => void createSnapshot()}
        onSaveNamedVersion={(label) => createSnapshot(label, true)}
        onTagVersion={nameHistoryVersion} />}

      {sourceOpen && (
        <div className="source-drawer-backdrop" onMouseDown={closeSourceInspector}>
          <div className="source-drawer" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="Portable source inspector">
            <div className="source-drawer-head"><div><span className="eyebrow">Portable source</span><h2>{sourceEditing ? 'Edit reviewed source' : 'Projection inspector'}</h2></div><button className="icon-button" onClick={closeSourceInspector} aria-label="Close source inspector"><Icon name="close" /></button></div>
            <div className="source-tabs" role="tablist" aria-label="Source projection">
              <button role="tab" aria-selected={sourceTab === 'reviewed'} className={sourceTab === 'reviewed' ? 'active' : ''} onClick={() => setSourceTab('reviewed')} disabled={sourceEditing}>Reviewed .{filename.split('.').at(-1)}</button>
              <button role="tab" aria-selected={sourceTab === 'final'} className={sourceTab === 'final' ? 'active' : ''} onClick={() => setSourceTab('final')} disabled={sourceEditing}>Clean final</button>
              <button role="tab" aria-selected={sourceTab === 'original'} className={sourceTab === 'original' ? 'active' : ''} onClick={() => setSourceTab('original')} disabled={sourceEditing}>Original</button>
            </div>
            <div className={`projection-note${sourceBlocked ? ' blocked' : ''}`} role={sourceBlocked ? 'alert' : undefined}>
              <Icon name={sourceBlocked || sourceTab === 'reviewed' ? 'branch' : 'check'} size={16} />
              <span>{sourceEditing ? 'Editing is explicit and reversible. Unsupported blocks remain portable.' : sourceBlocked ? sourceDiagnostics[0]?.message : sourceTab === 'reviewed' ? 'Portable source includes stable anchors and review records.' : 'Clean projection contains no DraftMatter review structures.'}</span>
              {sourceTab === 'reviewed' && !sourceEditing && canEditManuscript && <button onClick={startSourceEditing}><Icon name="code" size={13} /> Edit source</button>}
            </div>
            {sourceEditing ? (
              <textarea className="source-editor" value={sourceBuffer} onChange={(event) => setSourceBuffer(event.target.value)} spellCheck={false} aria-label="Reviewed portable source" />
            ) : (
              <pre>{source}</pre>
            )}
            <div className="source-drawer-footer">
              <span>{displayedSource.split('\n').length} lines · UTF-8{sourceEditing ? ' · edit mode' : ''}</span>
              {sourceEditing ? (
                <div className="source-editor-actions"><button className="secondary" onClick={cancelSourceEditing}>Cancel</button><button onClick={applySourceEditing} disabled={!sourceBuffer.trim()}><Icon name="check" size={15} /> Apply source</button></div>
              ) : (
                <button onClick={() => download(sourceTab)} disabled={sourceBlocked}><Icon name="download" size={15} /> {sourceBlocked ? 'Resolve review first' : 'Download projection'}</button>
              )}
            </div>
          </div>
        </div>
      )}

      {commandOpen && (
        <div className="modal-backdrop command-backdrop" onMouseDown={() => setCommandOpen(false)}>
          <div className="command-menu" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="Command menu">
            <div className="picker-search">
              <Icon name="search" />
              <input
                autoFocus
                value={commandQuery}
                onChange={(event) => { setCommandQuery(event.target.value); setCommandActiveIndex(0) }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    if (filteredCommandEntries.length) setCommandActiveIndex((current) => (current + 1) % filteredCommandEntries.length)
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault()
                    if (filteredCommandEntries.length) setCommandActiveIndex((current) => (current - 1 + filteredCommandEntries.length) % filteredCommandEntries.length)
                  } else if (event.key === 'Enter') {
                    event.preventDefault()
                    runCommandEntry(filteredCommandEntries[resolvedCommandActiveIndex])
                  }
                }}
                placeholder="Search commands…"
                aria-label="Search commands"
                aria-controls="command-results"
                aria-activedescendant={filteredCommandEntries.length ? `command-${filteredCommandEntries[resolvedCommandActiveIndex].id}` : undefined}
              />
              <kbd>esc</kbd>
            </div>
            <span className="command-group-title" aria-live="polite">{normalizedCommandQuery ? `${filteredCommandEntries.length} result${filteredCommandEntries.length === 1 ? '' : 's'}` : 'Suggested'}</span>
            <div className="command-results" id="command-results">
              {filteredCommandEntries.map((entry, index) => (
                <button
                  id={`command-${entry.id}`}
                  className={index === resolvedCommandActiveIndex ? 'active' : ''}
                  key={entry.id}
                  onClick={() => runCommandEntry(entry)}
                  onMouseEnter={() => setCommandActiveIndex(index)}
                  disabled={entry.disabled}
                >
                  {entry.icon}
                  <span><strong>{entry.label}</strong><small>{entry.description}</small></span>
                  {entry.shortcut && <kbd>{entry.shortcut}</kbd>}
                </button>
              ))}
              {!filteredCommandEntries.length && (
                <div className="command-empty" role="status"><Icon name="search" size={18} /><strong>No matching commands</strong><small>Try “citation”, “table”, “review”, or “source”.</small></div>
              )}
            </div>
          </div>
        </div>
      )}

      {desktopSession && (
        <div hidden={!kernelConsoleOpen}>
          <KernelConsole
            key={desktopSession.root}
            languages={kernelConsoleLanguages}
            projectLabel={desktopSession.root.split(/[\\/]/).filter(Boolean).at(-1) ?? 'project'}
            preferredLanguage={kernelConsolePreferredLanguage}
            preferredLanguageEpoch={kernelConsolePreferredLanguageEpoch}
            statuses={kernelConsoleStatuses}
            restartEpochs={kernelConsoleRestartEpochs}
            projectActivity={setupActivity}
            cellFailure={kernelCellFailure}
            onStatusChange={updateKernelConsoleStatus}
            onDirtyChange={setKernelConsoleDirty}
            onExecute={executeConsole}
            onInterrupt={async (language) => { await interruptExecution(language) }}
            onRestart={async (language) => { await restartExecution(language) }}
            onPromoteSetup={(language, code) => {
              if (setupCell) {
                if (setupCell.language !== language) {
                  revealPanelManagedCell(setupCell.id)
                  setToast(`The single setup cell already uses ${runtimeName(setupCell.language)}`)
                  return
                }
                const nextSource = [setupCell.source.trim(), code.trim()].filter(Boolean).join('\n\n# Added from the shared terminal\n')
                if (savePanelManagedCell(setupCell.id, nextSource)) {
                  revealPanelManagedCell(setupCell.id)
                  setToast(`${runtimeName(language)} terminal code added to the existing setup`)
                }
                return
              }
              const inserted = runStructuredCommand((editor) => editor.insertSetupCell(language, code), 'Add shared setup')
              if (inserted) {
                setExecutionWorkspaceOpen(true)
                setToast(`${runtimeName(language)} setup added to Code & computation from the terminal`)
              }
            }}
            onClose={() => setKernelConsoleOpen(false)}
          />
        </div>
      )}

      {exampleTourOpen && <ExampleTour key={browserAssetScope} browserDemo={demoMode} projectFiles={[...completeExampleProjectFiles, { path: 'references.json', content: completeExampleReferences }]}
        manuscript={manuscriptSource} renderPublication={async () => {
        const projection = projectCurrentManuscriptSource(manuscriptSource, draft, structuredMode, 'final')
        if (!projection.ok) throw new Error('Resolve overlapping suggestions before previewing the preprint.')
        const [assets, formatted] = await Promise.all([readPublicationAssets(projection.source), preparePublicationCitations(projection.source, citations, citationStyle, citationLocale)])
        return renderNativeHtmlExport(projection.source, { title: draft.title, ...formatted, assets, requireAssets: true, passive: true, lineNumbers: true })
      }} onPanel={(panel) => {
        setReviewOptionsOpen(panel === 'tracking')
        if (panel === 'suggestion') setTrackedChangesDisplay('all')
        const historyStep = panel === 'history' || panel === 'preview' || panel === 'changes'
        setExportOpen(panel === 'export')
        setTourHistory(historyStep ? panel : undefined)
        setRecoveryOpen(historyStep)
        setFocusMode(panel === 'focus')
        if (panel === 'find' && !findQuery) setFindQuery('reproducible')
        const table = document.querySelector<HTMLElement>('.structured-manuscript-editor [data-output-kind="table"][data-cell-id="cell-python-table"]')
        const inspector = table?.querySelector<HTMLElement>('.structured-output-editor')
        if (table && inspector) {
          const editing = panel === 'table-edit' || panel === 'table-source'
          if (editing && inspector.hidden) table.querySelector<HTMLButtonElement>('.structured-output-edit')?.click()
          if (!editing && !inspector.hidden) inspector.querySelector<HTMLButtonElement>('.structured-output-actions button')?.click()
          const source = inspector.querySelector<HTMLDetailsElement>('.semantic-object-provenance')
          if (source) source.open = panel === 'table-source'
          const reference = table.querySelector<HTMLButtonElement>('.object-reference-trigger')
          if (reference && (reference.getAttribute('aria-expanded') === 'true') !== (panel === 'table-reference')) reference.click()
        }
        setInsertMenuOpen(panel === 'insert')
        setFindOpen(panel === 'find')
        setExecutionWorkspaceOpen(['copy', 'setup', 'blocks', 'source'].includes(panel ?? ''))
        setDrawerSourceId(panel === 'source' ? 'cell-python-table' : undefined)
        if (panel === 'source') revealPanelManagedCell('cell-python-table')
        if (panel === 'files' || panel === 'find') {
          tourFilePanel.current ??= { open: leftPanelOpen, files: projectFilesOpen, git: gitPanelOpen }
          setGitPanelOpen(false)
          setProjectFilesOpen(true)
          setLeftPanelOpen(true)
        } else if (tourFilePanel.current) {
          const previous = tourFilePanel.current
          tourFilePanel.current = null
          setLeftPanelOpen(previous.open)
          setProjectFilesOpen(previous.files)
          setGitPanelOpen(previous.git)
        }
      }} onClose={() => setExampleTourOpen(false)} />}

      {toast && <div className="toast" role="status"><Icon name="check" size={16} /> {toast}</div>}


    </div>
    </>
  )
}

export default App
