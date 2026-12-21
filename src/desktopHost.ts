import { invoke, isTauri } from '@tauri-apps/api/core'
import { basename, dirname } from '@tauri-apps/api/path'
import { open, type OpenDialogOptions } from '@tauri-apps/plugin-dialog'
import { CrossrefTransportError, type CrossrefRequest, type CrossrefWork } from './crossref'
import type { JupyterKernelInventory, RuntimeExecutableProbe, RuntimeLanguage } from './runtimeDiscovery'
import { EXECUTION_TRUST_ACKNOWLEDGEMENT, type ExecutionTrustStatus } from './executionTrust'
import type { KernelHostExecutionRequest } from './kernelExecutionTransport'
import type { RawKernelExecution } from './kernelExecution'
import type { ExecutionLanguage } from './executionCells'
import type { CitationLinkKind } from './citationLinks'

export interface ProjectConfig {
  schemaVersion: number
  name: string
  mainDocument: string
  citationStyle: 'draftmatter-author-date' | 'draftmatter-numeric'
  citationLocale: 'en-US' | 'fr-FR'
  citationBibliography?: string
  execution?: ProjectExecutionPreferences
  collaboration?: ProjectCollaborationLink
  otherManuscriptLinks?: Record<string, ProjectCollaborationLink>
}

export interface ProjectCollaborationLink {
  schemaVersion: 1
  serviceUrl: string
  workspaceId: string
  projectId: string
  lastCheckpointHash?: string
}

export interface ProjectExecutionLanguagePreferences {
  kernel?: string
  environment?: string
}

export interface ProjectExecutionPreferences {
  python: ProjectExecutionLanguagePreferences
  r: ProjectExecutionLanguagePreferences
  julia: ProjectExecutionLanguagePreferences
}

export interface KernelIntegrationSetupResult {
  language: RuntimeLanguage
  kernelName?: string
  inventory: JupyterKernelInventory
}

export interface ProjectEntry {
  path: string
  kind: 'manuscript' | 'bibliography'
  bytes: number
  modifiedMs: number
  hash: string
}

export interface ProjectSnapshot {
  root: string
  config: ProjectConfig
  documents: ProjectEntry[]
  bibliographies: ProjectEntry[]
}

export interface DocumentRecoverySnapshot {
  id: string
  documentPath: string
  source: string
  savedAtMillis: number
  kind?: 'autosave' | 'manual' | 'before-restore' | 'restored' | 'origin'
  label?: string
  restoredFromId?: string
  originalSavedAtMillis?: number
  sourceHash?: string
  bytes?: number
}

export interface RecoveryVersionOptions {
  kind: 'autosave' | 'manual' | 'before-restore' | 'restored' | 'origin'
  label?: string
  restoredFromId?: string
  originalSavedAtMillis?: number
}

export interface SavedDocumentVersionMetadata extends Omit<DocumentRecoverySnapshot, 'source'> {
  kind: Exclude<RecoveryVersionOptions['kind'], 'autosave'>
  title?: string
  sourceHash: string
  bytes: number
}

export interface NewProjectAuthor {
  name: string
  orcid?: string
  affiliations: string[]
}

export interface AgentIntegrationInitialization {
  schemaVersion: 2
  protocolVersion: string
  projectEnabled: boolean
  portableSkillFallback: boolean
  files: string[]
  nextSteps: string[]
}

export interface AgentIntegrationStatus {
  schemaVersion: 2
  protocolVersion: string
  projectEnabled: boolean
  instructionsReady: boolean
  portableSkillReady: boolean
  portableSkillFallback: boolean
  manifestReady: boolean
  installedSkillVersion?: number
  localAdapters: string[]
  repairCommand: string
  doctorCommand: string
  notes: string[]
}

export type AssistantClientId = 'codex' | 'claude' | 'copilot' | 'vibe'
export type AssistantConnectionOperation = 'install' | 'update' | 'repair' | 'remove'

export interface AssistantConnectionStatus {
  client: AssistantClientId
  name: string
  detected: boolean
  executable?: string
  connected: boolean
  mcpInstalled: boolean
  mcpCurrent: boolean
  skillInstalled: boolean
  skillCurrent: boolean
  registrationScope: 'user'
  registrationMethod: 'codex-plugin' | 'global-config'
  projectLocalRequired: boolean
  recommendedAction: AssistantConnectionOperation | 'none'
  configPath: string
  skillPath: string
  notes: string[]
}

export interface AssistantConnectionsStatus {
  ok: boolean
  scope: 'device'
  clients: AssistantConnectionStatus[]
}

export interface AssistantConnectionPlan {
  ok: boolean
  scope: 'device'
  applied: boolean
  results: Array<{
    ok: boolean
    operation: AssistantConnectionOperation
    client: AssistantClientId
    applied: boolean
    statusBefore: AssistantConnectionStatus
    statusAfter?: AssistantConnectionStatus
    changes: Array<{
      path: string
      action: 'create' | 'update' | 'delete' | 'unchanged' | 'conflict'
      kind: 'mcp-registration' | 'skill' | 'plugin' | 'receipt'
      message: string
    }>
    conflicts: Array<{
      path: string
      action: 'conflict'
      kind: 'mcp-registration' | 'skill' | 'plugin' | 'receipt'
      message: string
    }>
    guarantees: string[]
    advancedCommand: string
  }>
}

export interface DocumentSnapshot {
  path: string
  content: string
  hash: string
  modifiedMs: number
}

export interface ProjectAsset {
  path: string
  bytes: number[]
  mediaType: string
}

export interface ProjectSeedFile {
  path: string
  bytes: number[]
}

export interface ProjectFileInventory {
  files: Array<{ path: string; bytes: number; modifiedMs: number }>
  truncated: boolean
}

export interface ProjectFilePreview {
  path: string
  bytes: number[]
  size: number
  modifiedMs: number
  /** A SHA-256 fingerprint exists only when the entire file was read. */
  hash: string | null
  truncated: boolean
}

export interface ProjectSyncScope {
  serviceUrl: string
  workspaceId: string
  projectId: string
}

export interface ProjectSyncBaseline {
  localHash: string | null
  remoteVersionId: string | null
}

export interface ProjectSyncState {
  schemaVersion: 1
  scope: ProjectSyncScope
  trackedPaths: string[]
  excludedPaths: string[]
  paused: boolean
  baselines: Record<string, ProjectSyncBaseline>
}

export interface ProjectSyncStateSnapshot {
  state: ProjectSyncState
  revision: string | null
}

export interface SaveProjectSyncStateRequest {
  root: string
  scope: ProjectSyncScope
  state: ProjectSyncState
  expectedRevision: string | null
}

export interface ProjectSyncFileSnapshot {
  path: string
  exists: boolean
  bytes: number
  hash: string | null
  modifiedMs: number | null
  tooLarge: boolean
  partHashes?: string[]
}

export interface ProjectSyncFileBytes {
  path: string
  bytes: number[]
  hash: string
}

export interface ApplyProjectSyncFileRequest {
  root: string
  path: string
  bytes: number[]
  expectedHash: string | null
}

export interface ApplyProjectSyncFileResult {
  path: string
  bytes: number
  hash: string
  recoveryPath: string | null
}

export interface SaveDocumentRequest {
  root: string
  path: string
  content: string
  expectedHash: string | null
}

export interface SaveDocumentResult {
  path: string
  hash: string
  bytes: number
  recoveryPath: string | null
}

/** Binary figure fingerprints match the native SHA-256 checkpoint guard. */
export async function projectAssetHash(bytes: readonly number[] | Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes))
  return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export interface SaveCollaborationCheckpointRequest {
  root: string
  documentPath: string
  documentContent: string
  expectedDocumentHash: string
  assets: Array<{ path: string; bytes: number[]; expectedHash: string | null }>
  bibliography?: { path: string; content: string; expectedHash: string | null }
}

export interface SaveCollaborationCheckpointResult {
  documentHash: string
  assetHashes: Record<string, string>
  bibliographyHash?: string
}

export interface ProjectFileDownloadSpec {
  cacheKey: string
  filename: string
  size: number
  chunkSize: number
  parts: Array<{ partNumber: number; size: number; sha256: string }>
}
export interface ProjectFileDownloadProgress {
  completedParts: number[]
  completedBytes: number
  totalBytes: number
}
export interface ProjectFileDownloadStarted extends ProjectFileDownloadProgress { operationId: string }
export interface ProjectFileDownloadOperation { cacheKey: string; operationId: string }

export interface SaveExportFileRequest {
  suggestedName: string
  bytes: number[]
}

export interface SaveExportFileResult {
  path: string
  bytes: number
}

export interface SaveCitationLockRequest {
  root: string
  content: string
  expectedHash: string | null
}

export interface SaveExecutionManifestRequest {
  root: string
  cellId: string
  content: string
  expectedHash: string | null
}

export interface JuliaPackage {
  name: string
  version?: string
  kind: 'package' | 'stdlib'
}

export interface JuliaEnvironment {
  packages: JuliaPackage[]
  projectFile: boolean
  manifestFile: boolean
}

export interface JuliaPackageRequest {
  root: string
  name: string
}

export interface JuliaFormatRequest {
  root: string
  code: string
}

export interface JuliaFormatResult {
  code: string
  changed: boolean
}

export interface CodeFormatterRequest {
  root: string
  language: Exclude<ExecutionLanguage, 'julia'>
  executable?: string
}

export interface CodeFormatRequest extends CodeFormatterRequest {
  code: string
}

export interface CodeFormatterStatus {
  language: Exclude<ExecutionLanguage, 'julia'>
  package: string
  available: boolean
  version?: string
}

export interface CodeFormatResult {
  code: string
  changed: boolean
}

export type GitChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'untracked' | 'conflicted'

export interface GitStatusEntry {
  path: string
  originalPath?: string
  kind: GitChangeKind
  indexStatus: string
  worktreeStatus: string
  staged: boolean
  unstaged: boolean
  conflicted: boolean
  binary: boolean
}

export interface GitRepositoryStatus {
  gitAvailable: boolean
  gitVersion?: string
  repository: boolean
  repositoryRoot?: string
  projectPrefix: string
  branch?: string
  detached: boolean
  upstream?: string
  ahead: number
  behind: number
  entries: GitStatusEntry[]
}

export interface GitInitializeResult {
  repositoryRoot: string
  createdIgnore: boolean
  status: GitRepositoryStatus
  initialCommit?: GitCommitResult | null
}

export interface GitInitializationEntry {
  path: string
  bytes: number
  modifiedMs: number
  suggested: boolean
  reason: string
}

export interface GitInitializationPlan {
  repositoryRoot: string
  entries: GitInitializationEntry[]
  originalIgnoreContent: string | null
  ignoreContent: string
  ignoreWillChange: boolean
  existingIgnore: boolean
  truncated: boolean
  repositoryExists: boolean
  hasCommits: boolean
}

export interface GitInitializeOptions {
  paths: string[]
  message: string
  expectedIgnore: string | null
  expectedFiles?: Array<{ path: string; bytes: number; modifiedMs: number }>
}

export interface GitDiffRequest {
  root: string
  path: string
  staged: boolean
}

export interface GitDiffResult {
  path: string
  staged: boolean
  text: string
  binary: boolean
  truncated: boolean
}

export interface GitHistoryEntry {
  hash: string
  shortHash: string
  authoredAt: string
  author: string
  message: string
}

export interface GitCheckpointDiffRequest {
  root: string
  hash: string
}

export interface GitCheckpointDiffResult {
  hash: string
  text: string
  truncated: boolean
  files: string[]
}

export interface GitRestoreCheckpointRequest {
  root: string
  hash: string
  paths: string[]
}

export interface GitStageRequest {
  root: string
  paths: string[]
}

export interface GitCommitRequest {
  root: string
  message: string
}

export interface GitCheckpointRequest extends GitCommitRequest {
  paths: string[]
}

export interface GitCommitResult {
  hash: string
  shortHash: string
  message: string
  files: string[]
}

export interface GitBranch {
  name: string
  current: boolean
}

export interface GitBranchStatus {
  current?: string
  detached: boolean
  branches: GitBranch[]
  remotes: string[]
}

export interface GitBranchRequest {
  root: string
  name: string
}

export interface GitRemoteRequest {
  root: string
  remote?: string
  branch?: string
}

export interface GitRemoteConfiguration {
  name: string
  url: string
  pushUrl?: string
}

export interface GitSetRemoteRequest {
  root: string
  name: string
  url: string
  expectedUrl: string | null
}

export interface GitCloneRequest {
  url: string
  parent: string
  folderName: string
}

export interface GitCloneResult {
  root: string
}

export interface GitRemoteResult {
  action: 'fetch' | 'pull' | 'push'
  summary: string
  status: GitRepositoryStatus
}

export type ExternalExportAdapter = 'pandoc' | 'quarto'
export type ExternalExportFormat = 'html' | 'docx' | 'pdf'

export interface ExternalToolProbe {
  adapter: ExternalExportAdapter
  available: boolean
  version?: string
  executable?: string
  message: string
}

export interface ExternalExportTools {
  pandoc: ExternalToolProbe
  quarto: ExternalToolProbe
}

export interface ExternalExportRequest {
  root: string
  adapter: ExternalExportAdapter
  format: ExternalExportFormat
  source: string
  outputName: string
}

export interface ExternalExportResult {
  adapter: ExternalExportAdapter
  format: ExternalExportFormat
  path: string
  bytes: number
  message: string
}

export interface AcquireCitationsRequest {
  root: string
  documentPath: string
  documentContent: string
  expectedDocumentHash: string
  bibliographyPath: string
  expectedBibliographyHash: string | null
  bibliographyRecords: Array<Record<string, unknown>>
  /** Original files to check again under the project lock when converting a library. */
  migrationSources?: Array<{ path: string; hash: string }>
  lockContent: string
  expectedLockHash: string | null
  cacheContent: string
  expectedCacheHash: string | null
}

export interface AcquireCitationsResult {
  documentHash: string
  bibliographyHash: string
  lockHash: string
  cacheHash: string
  bibliographyPath: string
  acquired: number
  unchanged: number
}

export interface ZoteroStatus {
  available: boolean
  zoteroVersion?: string
  apiVersion?: string
  schemaVersion?: string
  message?: string
}

export interface ZoteroCreator {
  creatorType: string
  firstName?: string
  lastName?: string
  name?: string
}

export interface ZoteroItem {
  itemKey: string
  version: number
  itemType: string
  title: string
  creators: ZoteroCreator[]
  date?: string
  publicationTitle?: string
  doi?: string
  url?: string
  extra?: string
  citationKey?: string
}

export interface ZoteroSearchResult {
  items: ZoteroItem[]
  libraryVersion?: string
  apiVersion?: string
  schemaVersion?: string
}

export interface ZoteroAttachment {
  itemKey: string
  title: string
  filename?: string
  contentType?: string
}

export interface CrossrefSearchResponse {
  works: CrossrefWork[]
}

export type DocumentStatus =
  | { kind: 'current'; hash: string; modifiedMs: number }
  | { kind: 'modified'; hash: string; modifiedMs: number }
  | { kind: 'renamed'; path: string; hash: string; modifiedMs: number }
  | { kind: 'deleted' }

export interface HostFailure {
  kind: 'invalidPath' | 'notFound' | 'unsupportedFile' | 'conflict' | 'io' | 'invalidProject' | 'integration' | 'unknown'
  message: string
}

type InvokeBridge = <T>(command: string, args?: Record<string, unknown>) => Promise<T>
type SinglePathPicker = (options: OpenDialogOptions & { multiple: false }) => Promise<string | null>

function staleDesktopHostFailure(message: string): HostFailure | undefined {
  const match = message.match(/command\s+([a-z][a-z0-9_]*)\s+not found/i)
  if (!match) return undefined
  return {
    kind: 'integration',
    message: `The running DraftMatter desktop host does not provide ${match[1]}. Fully quit and restart DraftMatter (or restart npm run desktop:dev); a frontend reload is not enough.`,
  }
}

export function normaliseHostFailure(error: unknown): HostFailure {
  if (typeof error === 'object' && error !== null && 'kind' in error && 'message' in error) {
    const value = error as { kind: unknown; message: unknown }
    const message = typeof value.message === 'string' ? value.message : 'The desktop host returned an unreadable error.'
    const staleHost = staleDesktopHostFailure(message)
    if (staleHost) return staleHost
    return {
      kind: typeof value.kind === 'string' ? value.kind as HostFailure['kind'] : 'unknown',
      message,
    }
  }
  const message = error instanceof Error ? error.message : String(error)
  return staleDesktopHostFailure(message) ?? { kind: 'unknown', message }
}

export function normaliseCrossrefFailure(error: unknown) {
  if (error instanceof CrossrefTransportError) return error
  if (typeof error === 'object' && error !== null && 'kind' in error && 'message' in error) {
    const value = error as { kind: unknown; message: unknown; retryAfterMs?: unknown }
    const kind = value.kind === 'offline' || value.kind === 'rate-limit' || value.kind === 'http' || value.kind === 'invalid-response'
      ? value.kind
      : 'invalid-response'
    return new CrossrefTransportError(
      kind,
      typeof value.message === 'string' ? value.message : 'Crossref returned an unreadable error.',
      typeof value.retryAfterMs === 'number' ? value.retryAfterMs : undefined,
    )
  }
  return new CrossrefTransportError('offline', error instanceof Error ? error.message : String(error))
}

function abortError() {
  return new DOMException('Crossref search was superseded.', 'AbortError')
}

export function resolveMainDocument(project: ProjectSnapshot, selectedPath?: string) {
  const paths = new Set(project.documents.map((entry) => entry.path))
  if (selectedPath !== undefined) return paths.has(selectedPath) ? selectedPath : null
  if (paths.has(project.config.mainDocument)) return project.config.mainDocument
  if (project.documents.length === 1) return project.documents[0].path
  return null
}

export function createDesktopHost(
  invokeBridge: InvokeBridge = invoke,
  pickPath: SinglePathPicker = open,
  available = isTauri(),
  invokeBinary: typeof invoke = invoke,
) {
  const executionUnavailable = () => Promise.reject<never>({
    kind: 'integration',
    message: 'Local code execution is unavailable in browser collaboration sessions.',
  } satisfies HostFailure)
  const gitUnavailable = () => Promise.reject<never>({
    kind: 'integration',
    message: 'Local Git is unavailable in browser collaboration sessions.',
  } satisfies HostFailure)
  const externalExportUnavailable = () => Promise.reject<never>({
    kind: 'integration',
    message: 'External desktop renderers are unavailable in browser collaboration sessions.',
  } satisfies HostFailure)
  const projectDownloadUnavailable = () => Promise.reject<never>({
    kind: 'integration',
    message: 'Private local download storage is available only in the desktop app.',
  } satisfies HostFailure)
  const agentIntegrationUnavailable = () => Promise.reject<never>({
    kind: 'integration',
    message: 'Local AI integration is available only in a desktop project.',
  } satisfies HostFailure)
  return {
    available,
    async pickProjectFolder(title = 'Choose a DraftMatter project folder') {
      if (!available) return null
      return pickPath({ directory: true, multiple: false, title })
    },
    async pickManuscript() {
      if (!available) return null
      const file = await pickPath({
        title: 'Open existing paper',
        directory: false,
        multiple: false,
        filters: [{ name: 'Markdown and Quarto manuscripts', extensions: ['md', 'qmd'] }],
        fileAccessMode: 'scoped',
      })
      if (!file) return null
      const [root, path] = await Promise.all([dirname(file), basename(file)])
      return { root, path }
    },
    openProject(root: string) {
      return invokeBridge<ProjectSnapshot>('open_project', { root })
    },
    createProject(parent: string, name: string, firstAuthor?: NewProjectAuthor, enableAi?: boolean) {
      return invokeBridge<ProjectSnapshot>('create_project', {
        parent,
        name,
        ...(firstAuthor ? { firstAuthor } : {}),
        ...(enableAi ? { enableAi: true } : {}),
      })
    },
    initializeAiIntegration(root: string) {
      return available
        ? invokeBridge<AgentIntegrationInitialization>('initialize_ai_integration', { root })
        : agentIntegrationUnavailable()
    },
    agentIntegrationStatus(root: string) {
      return available
        ? invokeBridge<AgentIntegrationStatus>('agent_integration_status', { root })
        : agentIntegrationUnavailable()
    },
    disableAiIntegration(root: string) {
      return available
        ? invokeBridge<AgentIntegrationInitialization>('disable_ai_integration', { root })
        : agentIntegrationUnavailable()
    },
    assistantConnectionsStatus() {
      return available
        ? invokeBridge<AssistantConnectionsStatus>('assistant_connections_status')
        : agentIntegrationUnavailable()
    },
    assistantConnectionAction(client: AssistantClientId, operation: AssistantConnectionOperation, apply: boolean) {
      return available
        ? invokeBridge<AssistantConnectionPlan>('assistant_connection_action', { client, operation, apply })
        : agentIntegrationUnavailable()
    },
    createTemporaryProject(name: string) {
      return invokeBridge<ProjectSnapshot>('create_temporary_project', { name })
    },
    readDocument(root: string, path: string) {
      return invokeBridge<DocumentSnapshot>('read_document', { root, path })
    },
    readBibliography(root: string, path: string) {
      return invokeBridge<DocumentSnapshot>('read_bibliography', { root, path })
    },
    readProjectAssets(root: string, paths: string[]) {
      return invokeBridge<ProjectAsset[]>('read_project_assets', { root, paths })
    },
    listProjectFiles(root: string) {
      return invokeBridge<ProjectFileInventory>('list_project_files', { root })
    },
    readProjectFilePreview(root: string, path: string, maxBytes = 262144) {
      return invokeBridge<ProjectFilePreview>('read_project_file_preview', { root, path, maxBytes })
    },
    saveProjectFileText(request: { root: string; path: string; content: string; expectedHash: string }) {
      const bytes = new TextEncoder().encode(request.content)
      if (bytes.byteLength > 1024 * 1024) return Promise.reject(new Error('Text editing supports complete files up to 1 MiB.'))
      if (!/^sha256:[a-f0-9]{64}$/.test(request.expectedHash)) return Promise.reject(new Error('Reopen the complete file before saving its text.'))
      return invokeBridge<ApplyProjectSyncFileResult>('apply_project_sync_file', { request: { root: request.root, path: request.path, bytes: [...bytes], expectedHash: request.expectedHash } })
    },
    readProjectSyncState(root: string, scope: ProjectSyncScope) {
      return invokeBridge<ProjectSyncStateSnapshot>('read_project_sync_state', { root, scope })
    },
    saveProjectSyncState(request: SaveProjectSyncStateRequest) {
      return invokeBridge<ProjectSyncStateSnapshot>('save_project_sync_state', { request })
    },
    inspectProjectSyncFiles(root: string, paths: string[]) {
      return invokeBridge<ProjectSyncFileSnapshot[]>('inspect_project_sync_files', { root, paths })
    },
    async readProjectSyncPart(root: string, path: string, size: number, modifiedMs: number, partNumber: number, sha256: string) {
      return new Uint8Array(await invokeBridge<ArrayBuffer>('read_project_sync_part', { root, path, size, modifiedMs, partNumber, sha256 }))
    },
    applyProjectSyncDownload(request: { root: string; path: string; expectedHash: string | null; operation: ProjectFileDownloadOperation; spec: ProjectFileDownloadSpec }) {
      return invokeBridge<ApplyProjectSyncFileResult>('apply_project_sync_download', { request })
    },
    copyProjectSyncFile(root: string, path: string, expectedHash: string, destination: string) {
      return invokeBridge<ApplyProjectSyncFileResult>('copy_project_sync_file', { root, path, expectedHash, destination })
    },
    readProjectSyncFile(root: string, path: string, expectedHash: string) {
      return invokeBridge<ProjectSyncFileBytes>('read_project_sync_file', { root, path, expectedHash })
    },
    applyProjectSyncFile(request: ApplyProjectSyncFileRequest) {
      return invokeBridge<ApplyProjectSyncFileResult>('apply_project_sync_file', { request })
    },
    seedProjectFiles(root: string, files: ProjectSeedFile[]) {
      return invokeBridge<string[]>('seed_project_files', { root, files })
    },
    readCitationLock(root: string) {
      return invokeBridge<DocumentSnapshot | null>('read_citation_lock', { root })
    },
    readCitationCache(root: string) {
      return invokeBridge<DocumentSnapshot | null>('read_citation_cache', { root })
    },
    saveCitationCache(request: SaveCitationLockRequest) {
      return invokeBridge<DocumentSnapshot>('save_citation_cache', { request })
    },
    saveCitationLock(request: SaveCitationLockRequest) {
      return invokeBridge<DocumentSnapshot>('save_citation_lock', { request })
    },
    saveDocument(request: SaveDocumentRequest) {
      return invokeBridge<SaveDocumentResult>('save_document', { request })
    },
    saveCollaborationCheckpoint(request: SaveCollaborationCheckpointRequest) {
      return available
        ? invokeBridge<SaveCollaborationCheckpointResult>('save_collaboration_checkpoint', { request })
        : Promise.reject<never>({ kind: 'integration', message: 'Local collaboration checkpoints require the desktop application.' } satisfies HostFailure)
    },
    beginProjectFileDownload(request: ProjectFileDownloadSpec) {
      return available ? invokeBridge<ProjectFileDownloadStarted>('begin_project_file_download', { request }) : projectDownloadUnavailable()
    },
    writeProjectFileDownloadBytes(operation: ProjectFileDownloadOperation, partNumber: number, bytes: Uint8Array) {
      return available ? invokeBinary<void>('write_project_file_download_bytes', bytes, {
        headers: { 'x-download-key': operation.cacheKey, 'x-download-operation': operation.operationId, 'x-download-part': String(partNumber) },
      }) : projectDownloadUnavailable()
    },
    writeProjectFileDownloadPart(request: ProjectFileDownloadOperation & { partNumber: number; bytes: number[] }) {
      return available ? invokeBridge<void>('write_project_file_download_part', { request }) : projectDownloadUnavailable()
    },
    projectFileDownloadStatus(request: ProjectFileDownloadOperation) {
      return available ? invokeBridge<ProjectFileDownloadProgress>('project_file_download_status', { request }) : projectDownloadUnavailable()
    },
    saveProjectFileDownload(request: ProjectFileDownloadOperation) {
      return available ? invokeBridge<SaveExportFileResult | null>('save_project_file_download', { request }) : projectDownloadUnavailable()
    },
    cancelProjectFileDownload(operationId: string) {
      return available ? invokeBridge<void>('cancel_project_file_download', { operationId }) : projectDownloadUnavailable()
    },
    saveExportFile(request: SaveExportFileRequest) {
      return available
        ? invokeBridge<SaveExportFileResult | null>('save_export_file', { request })
        : externalExportUnavailable()
    },
    acquireCitations(request: AcquireCitationsRequest) {
      return invokeBridge<AcquireCitationsResult>('acquire_citations', { request })
    },
    documentStatus(root: string, path: string, expectedHash: string) {
      return invokeBridge<DocumentStatus>('document_status', { root, path, expectedHash })
    },
    listDocumentRecoveries(root: string, path: string) {
      return available ? invokeBridge<DocumentRecoverySnapshot[]>('list_document_recoveries', { root, path }) : Promise.resolve([])
    },
    createDocumentRecovery(root: string, path: string, content: string, preserveRecoveryId?: string, options?: RecoveryVersionOptions) {
      return available ? invokeBridge<DocumentRecoverySnapshot>('create_document_recovery', { root, path, content, ...(preserveRecoveryId ? { preserveRecoveryId } : {}), ...(options ? { options } : {}) }) : Promise.reject(new Error('Native manuscript recovery is available only in the desktop app.'))
    },
    listSavedDocumentVersions(root: string, path: string) {
      return available ? invokeBridge<SavedDocumentVersionMetadata[]>('list_saved_document_versions', { root, path }) : Promise.resolve([])
    },
    readSavedDocumentVersion(root: string, path: string, id: string) {
      return available ? invokeBridge<DocumentRecoverySnapshot>('read_saved_document_version', { root, path, id }) : Promise.reject(new Error('Saved manuscript versions are available only in the desktop app.'))
    },
    setMainDocument(root: string, path: string, renamedFrom?: string) {
      return invokeBridge<ProjectSnapshot>('set_main_document', { root, path, ...(renamedFrom ? { renamedFrom } : {}) })
    },
    setCitationPreferences(root: string, style: ProjectConfig['citationStyle'], locale: ProjectConfig['citationLocale']) {
      return invokeBridge<ProjectSnapshot>('set_citation_preferences', { root, style, locale })
    },
    setExecutionPreferences(root: string, preferences: ProjectExecutionPreferences) {
      return invokeBridge<ProjectSnapshot>('set_execution_preferences', { root, preferences })
    },
    setCollaborationLink(root: string, link: ProjectCollaborationLink | null) {
      return invokeBridge<ProjectSnapshot>('set_collaboration_link', { root, link })
    },
    zoteroStatus() {
      return invokeBridge<ZoteroStatus>('zotero_status')
    },
    searchZotero(query: string, limit = 25) {
      return invokeBridge<ZoteroSearchResult>('zotero_search', { query, limit })
    },
    zoteroItemAttachments(itemKey: string) {
      return invokeBridge<ZoteroAttachment[]>('zotero_item_attachments', { itemKey })
    },
    async searchCrossref(request: CrossrefRequest, signal?: AbortSignal) {
      if (signal?.aborted) throw abortError()
      const hostRequest = request.kind === 'doi'
        ? { doi: request.doi }
        : {
          bibliographic: request.bibliographic,
          author: request.author,
          title: request.title,
          fromPublicationDate: request.fromPublicationDate,
          untilPublicationDate: request.untilPublicationDate,
        }
      try {
        const response = await invokeBridge<CrossrefSearchResponse>('crossref_search', { request: hostRequest })
        if (signal?.aborted) throw abortError()
        return response.works
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error
        throw normaliseCrossrefFailure(error)
      }
    },
    async resolveDoiCsl(doi: string) {
      try {
        return await invokeBridge<Record<string, unknown>>('resolve_doi_csl', { doi })
      } catch (error) {
        throw normaliseCrossrefFailure(error)
      }
    },
    openScholarSearch(query: string) {
      return invokeBridge<void>('open_scholar_search', { query })
    },
    openCitationLink(kind: CitationLinkKind, value: string) {
      return invokeBridge<void>('open_citation_link', { kind, value })
    },
    probeRuntime(language: RuntimeLanguage) {
      return invokeBridge<RuntimeExecutableProbe>('probe_runtime_executable', { language })
    },
    discoverJupyterKernels() {
      return invokeBridge<JupyterKernelInventory>('discover_jupyter_kernels')
    },
    setupKernelIntegration(root: string, language: RuntimeLanguage, environment?: string, taskId?: string) {
      return available
        ? invokeBridge<KernelIntegrationSetupResult>('setup_kernel_integration', { root, language, ...(environment ? { environment } : {}), ...(taskId ? { taskId } : {}) })
        : executionUnavailable()
    },
    executionTrustStatus(root: string) {
      return available
        ? invokeBridge<ExecutionTrustStatus>('execution_trust_status', { root })
        : executionUnavailable()
    },
    trustProjectForSession(root: string, acknowledgement: typeof EXECUTION_TRUST_ACKNOWLEDGEMENT) {
      return available
        ? invokeBridge<ExecutionTrustStatus>('trust_project_for_session', { root, acknowledgement })
        : executionUnavailable()
    },
    revokeProjectTrust(root: string) {
      return available
        ? invokeBridge<ExecutionTrustStatus>('revoke_project_trust', { root })
        : executionUnavailable()
    },
    fingerprintExecutionInputs(root: string, paths: string[]) {
      return available
        ? invokeBridge<Array<{ path: string; hash: string }>>('fingerprint_execution_inputs', { root, paths })
        : executionUnavailable()
    },
    inspectExecutionArtifacts(root: string, paths: string[]) {
      return available
        ? invokeBridge<Array<{ path: string; hash?: string }>>('inspect_execution_artifacts', { root, paths })
        : executionUnavailable()
    },
    executeKernel(request: KernelHostExecutionRequest) {
      return available
        ? invokeBridge<RawKernelExecution>('execute_kernel', { request })
        : executionUnavailable()
    },
    interruptKernel(language: ExecutionLanguage) {
      return available
        ? invokeBridge<boolean>('interrupt_kernel', { language })
        : executionUnavailable()
    },
    restartKernel(language: ExecutionLanguage) {
      return available
        ? invokeBridge<boolean>('restart_kernel', { language })
        : executionUnavailable()
    },
    terminateKernel(language: ExecutionLanguage) {
      return available
        ? invokeBridge<boolean>('terminate_kernel', { language })
        : executionUnavailable()
    },
    readExecutionManifests(root: string) {
      return invokeBridge<DocumentSnapshot[]>('read_execution_manifests', { root })
    },
    saveExecutionManifest(request: SaveExecutionManifestRequest) {
      return invokeBridge<DocumentSnapshot>('save_execution_manifest', { request })
    },
    listJuliaPackages(root: string, taskId?: string) {
      return available
        ? invokeBridge<JuliaEnvironment>('list_julia_packages', { root, ...(taskId ? { taskId } : {}) })
        : executionUnavailable()
    },
    addJuliaPackage(request: JuliaPackageRequest, taskId?: string) {
      return available
        ? invokeBridge<JuliaEnvironment>('add_julia_package', { request, ...(taskId ? { taskId } : {}) })
        : executionUnavailable()
    },
    removeJuliaPackage(request: JuliaPackageRequest, taskId?: string) {
      return available
        ? invokeBridge<JuliaEnvironment>('remove_julia_package', { request, ...(taskId ? { taskId } : {}) })
        : executionUnavailable()
    },
    formatJuliaCode(request: JuliaFormatRequest) {
      return available
        ? invokeBridge<JuliaFormatResult>('format_julia_code', { request })
        : executionUnavailable()
    },
    probeCodeFormatter(request: CodeFormatterRequest) {
      return available
        ? invokeBridge<CodeFormatterStatus>('probe_code_formatter', { request })
        : executionUnavailable()
    },
    installCodeFormatter(request: CodeFormatterRequest, taskId?: string) {
      return available
        ? invokeBridge<CodeFormatterStatus>('install_code_formatter', { request, ...(taskId ? { taskId } : {}) })
        : executionUnavailable()
    },
    formatCode(request: CodeFormatRequest) {
      return available
        ? invokeBridge<CodeFormatResult>('format_code', { request })
        : executionUnavailable()
    },
    gitStatus(root: string) {
      return available
        ? invokeBridge<GitRepositoryStatus>('git_status', { root })
        : gitUnavailable()
    },
    gitInitializationPlan(root: string) {
      return available
        ? invokeBridge<GitInitializationPlan>('git_initialization_plan', { root })
        : gitUnavailable()
    },
    gitInitialize(root: string, options?: GitInitializeOptions) {
      return available
        ? invokeBridge<GitInitializeResult>('git_initialize', { root, ...options })
        : gitUnavailable()
    },
    gitRemotes(root: string) {
      return available
        ? invokeBridge<GitRemoteConfiguration[]>('git_remotes', { root })
        : gitUnavailable()
    },
    gitSetRemote(request: GitSetRemoteRequest) {
      return available
        ? invokeBridge<GitRemoteConfiguration[]>('git_set_remote', { request })
        : gitUnavailable()
    },
    gitClone(request: GitCloneRequest) {
      return available
        ? invokeBridge<GitCloneResult>('git_clone', { request })
        : gitUnavailable()
    },
    gitDiff(request: GitDiffRequest) {
      return available
        ? invokeBridge<GitDiffResult>('git_diff', { request })
        : gitUnavailable()
    },
    gitHistory(root: string) {
      return available
        ? invokeBridge<GitHistoryEntry[]>('git_history', { root })
        : gitUnavailable()
    },
    gitCheckpointDiff(request: GitCheckpointDiffRequest) {
      return available
        ? invokeBridge<GitCheckpointDiffResult>('git_checkpoint_diff', { request })
        : gitUnavailable()
    },
    gitRestoreCheckpoint(request: GitRestoreCheckpointRequest) {
      return available
        ? invokeBridge<GitRepositoryStatus>('git_restore_checkpoint', { request })
        : gitUnavailable()
    },
    gitStage(request: GitStageRequest) {
      return available
        ? invokeBridge<GitRepositoryStatus>('git_stage', { request })
        : gitUnavailable()
    },
    gitCreateCommit(request: GitCommitRequest) {
      return available
        ? invokeBridge<GitCommitResult>('git_create_commit', { request })
        : gitUnavailable()
    },
    gitCreateCheckpoint(request: GitCheckpointRequest) {
      return available
        ? invokeBridge<GitCommitResult>('git_create_checkpoint', { request })
        : gitUnavailable()
    },
    gitBranches(root: string) {
      return available
        ? invokeBridge<GitBranchStatus>('git_branches', { root })
        : gitUnavailable()
    },
    gitCreateBranch(request: GitBranchRequest) {
      return available
        ? invokeBridge<GitBranchStatus>('git_create_branch', { request })
        : gitUnavailable()
    },
    gitSwitchBranch(request: GitBranchRequest) {
      return available
        ? invokeBridge<GitBranchStatus>('git_switch_branch', { request })
        : gitUnavailable()
    },
    gitFetch(request: GitRemoteRequest) {
      return available
        ? invokeBridge<GitRemoteResult>('git_fetch', { request })
        : gitUnavailable()
    },
    gitPull(request: GitRemoteRequest) {
      return available
        ? invokeBridge<GitRemoteResult>('git_pull', { request })
        : gitUnavailable()
    },
    gitPush(request: GitRemoteRequest) {
      return available
        ? invokeBridge<GitRemoteResult>('git_push', { request })
        : gitUnavailable()
    },
    probeExternalExportTools() {
      return available
        ? invokeBridge<ExternalExportTools>('probe_external_export_tools')
        : externalExportUnavailable()
    },
    renderExternalExport(request: ExternalExportRequest) {
      return available
        ? invokeBridge<ExternalExportResult>('render_external_export', { request })
        : externalExportUnavailable()
    },
    renderExternalExportToFile(request: ExternalExportRequest) {
      return available
        ? invokeBridge<ExternalExportResult | null>('render_external_export_to_file', { request })
        : externalExportUnavailable()
    },
  }
}

export const desktopHost = createDesktopHost()
