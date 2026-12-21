use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::ffi::OsStr;
use std::fmt::{Display, Formatter};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

mod desktop_update;
mod code_formatting;
mod collaboration_checkpoint;
mod agent_host;
mod agent_integration;
mod assistant_connections;
mod execution_artifacts;
mod execution_manifests;
mod project_transactions;
mod project_file_download;
mod project_inventory;
mod project_file_preview;
mod project_sync;
mod execution_trust;
mod recovery_archive;
pub use recovery_archive::{RecoveryEventOptions, SavedDocumentVersionMetadata};
mod export_adapter;
mod git_adapter;
mod oidc_desktop;
mod julia_tools;
mod jupyter_execution;
mod jupyter_publishing;
use code_formatting::{
    format_code_impl, install_code_formatter_with_progress_impl, probe_code_formatter_impl,
    CodeFormatRequest, CodeFormatResult, CodeFormatterRequest, CodeFormatterStatus,
};
use agent_integration::{
    agent_integration_status_impl, disable_ai_integration_impl, initialize_ai_integration_impl,
    AgentIntegrationInitialization, AgentIntegrationStatus,
};
use assistant_connections::{
    assistant_connection_action_impl, assistant_connections_status_impl,
};
#[cfg(test)]
use agent_integration::initialize_ai_integration_with_failure_impl;
use execution_artifacts::{
    fingerprint_execution_inputs_impl, inspect_execution_artifacts_impl,
    ExecutionArtifactFingerprint, ExecutionInput,
};
use execution_manifests::{
    read_execution_manifests_impl, save_execution_manifest_impl, SaveExecutionManifestRequest,
};
mod runtime;
pub use agent_host::run_agent_host;
use execution_trust::{
    execution_trust_status_impl, revoke_project_trust_impl, trust_project_for_session_impl,
    ExecutionTrustStatus, ExecutionTrustStore,
};
use export_adapter::{
    external_export_extension, probe_external_export_tools_impl, render_external_export_impl,
    render_external_export_to_path_impl, ExternalExportRequest, ExternalExportResult,
    ExternalExportTools,
};
use git_adapter::{
    git_branches_impl, git_checkpoint_diff_impl, git_create_branch_impl,
    git_create_checkpoint_impl, git_create_commit_impl, git_diff_impl, git_fetch_impl,
    git_history_impl, git_initialize_impl, git_initialization_plan_impl, git_initialize_with_commit_impl, git_pull_impl, git_push_impl,
    git_restore_checkpoint_impl, git_stage_impl, git_status_impl, git_switch_branch_impl,
    git_remotes_impl, git_set_remote_impl, git_clone_impl,
    GitBranchRequest, GitBranchStatus, GitCheckpointDiffRequest, GitCheckpointDiffResult,
    GitCheckpointRequest, GitCommitRequest, GitCommitResult, GitDiffRequest, GitDiffResult,
    GitHistoryEntry, GitInitializeResult, GitInitializationPlan, GitInitializeRequest, GitInitializationExpectedFile, GitRemoteRequest, GitRemoteResult, GitRepositoryStatus,
    GitRestoreCheckpointRequest, GitStageRequest, GitRemoteConfiguration, GitSetRemoteRequest,
    GitCloneRequest, GitCloneResult,
};
use julia_tools::{
    add_julia_package_with_progress_impl, format_julia_code_impl,
    list_julia_packages_with_progress_impl, remove_julia_package_with_progress_impl,
    JuliaEnvironment, JuliaFormatRequest, JuliaFormatResult, JuliaPackageRequest,
};
use jupyter_execution::{
    execute_kernel_impl, interrupt_kernel_impl, restart_kernel_impl, terminate_kernel_impl,
    KernelExecutionRequest, KernelExecutionResult, KernelProcessRegistry,
};
use runtime::{
    discover_jupyter_kernels_impl, probe_runtime_executable_impl,
    setup_kernel_integration_with_progress_impl, JupyterKernelInventory,
    KernelIntegrationSetupResult, RuntimeExecutableProbe, RuntimeLanguage,
};

pub(crate) type TaskProgressReporter = Arc<dyn Fn(&str, &str) + Send + Sync>;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskProgressEvent {
    task_id: String,
    stream: String,
    message: String,
}

fn task_progress_reporter(
    app: tauri::AppHandle,
    task_id: Option<String>,
) -> Option<TaskProgressReporter> {
    task_id.map(|task_id| {
        Arc::new(move |stream: &str, message: &str| {
            let _ = app.emit(
                "draftmatter-task-progress",
                TaskProgressEvent {
                    task_id: task_id.clone(),
                    stream: stream.to_string(),
                    message: message.to_string(),
                },
            );
        }) as TaskProgressReporter
    })
}

fn runtime_name_for_progress(language: RuntimeLanguage) -> &'static str {
    match language {
        RuntimeLanguage::Python => "Python",
        RuntimeLanguage::R => "R",
        RuntimeLanguage::Julia => "Julia",
    }
}

const PROJECT_SCHEMA: u32 = 1;
const MAX_RECOVERY_FILES: usize = 100;
const KEEP_RECENT_RECOVERIES: usize = 8;
const MAX_RECOVERY_SOURCE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_RECOVERY_DIRECTORY_ENTRIES: usize = 4096;
const MAX_BIBLIOGRAPHY_BYTES: u64 = 10 * 1024 * 1024;
const MAX_CITATION_LOCK_BYTES: u64 = 4 * 1024 * 1024;
const MAX_ZOTERO_RESPONSE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_CROSSREF_RESPONSE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_GENERATED_EXPORT_BYTES: usize = 128 * 1024 * 1024;
const MAX_PROJECT_ASSET_BYTES: u64 = 32 * 1024 * 1024;
const MAX_PROJECT_ASSETS_BYTES: u64 = 96 * 1024 * 1024;
const ZOTERO_PORT: u16 = 23119;
const CROSSREF_WORKS_URL: &str = "https://api.crossref.org/works";
const DOI_RESOLVER_URL: &str = "https://doi.org";
const CROSSREF_USER_AGENT: &str = "DraftMatter/0.1 (desktop scholarly search)";
const CROSSREF_MAILTO: Option<&str> = option_env!("DRAFTMATTER_CROSSREF_MAILTO");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectConfig {
    pub schema_version: u32,
    pub name: String,
    #[serde(default)]
    pub main_document: String,
    #[serde(default = "default_citation_style")]
    pub citation_style: String,
    #[serde(default = "default_citation_locale")]
    pub citation_locale: String,
    #[serde(default)]
    pub citation_bibliography: Option<String>,
    #[serde(default)]
    pub execution: ProjectExecutionPreferences,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collaboration: Option<ProjectCollaborationLink>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub other_manuscript_links: BTreeMap<String, ProjectCollaborationLink>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectCollaborationLink {
    pub schema_version: u32,
    pub service_url: String,
    pub workspace_id: String,
    pub project_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_checkpoint_hash: Option<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct NewProjectAuthor {
    name: String,
    #[serde(default)]
    orcid: Option<String>,
    #[serde(default)]
    affiliations: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[serde(deny_unknown_fields)]
pub struct ProjectExecutionLanguagePreferences {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kernel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environment: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectExecutionPreferences {
    #[serde(default)]
    pub python: ProjectExecutionLanguagePreferences,
    #[serde(default)]
    pub r: ProjectExecutionLanguagePreferences,
    #[serde(default)]
    pub julia: ProjectExecutionLanguagePreferences,
}

fn default_citation_style() -> String {
    "draftmatter-author-date".to_string()
}

fn default_citation_locale() -> String {
    "en-US".to_string()
}

fn validate_citation_preferences(style: &str, locale: &str) -> Result<(), HostError> {
    if !matches!(style, "draftmatter-author-date" | "draftmatter-numeric") {
        return Err(HostError::InvalidProject(format!(
            "Unsupported citation style: {style}."
        )));
    }
    if !matches!(locale, "en-US" | "fr-FR") {
        return Err(HostError::InvalidProject(format!(
            "Unsupported citation locale: {locale}."
        )));
    }
    Ok(())
}

fn valid_collaboration_id(value: &str) -> bool {
    let mut characters = value.chars();
    characters
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic())
        && value.len() <= 128
        && characters.all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '_' | '-' | '.' | ':')
        })
}

fn validate_collaboration_link(link: &ProjectCollaborationLink) -> Result<(), HostError> {
    if link.schema_version != 1 {
        return Err(HostError::InvalidProject(
            "Unsupported collaboration link schema.".to_string(),
        ));
    }
    if !valid_collaboration_id(&link.workspace_id) || !valid_collaboration_id(&link.project_id) {
        return Err(HostError::InvalidProject(
            "Collaboration workspace and project IDs must be portable identifiers.".to_string(),
        ));
    }
    let url = link.service_url.trim();
    let secure = url.starts_with("https://");
    let loopback = url.starts_with("http://localhost")
        || url.starts_with("http://127.0.0.1")
        || url.starts_with("http://[::1]");
    if url.len() > 2_048
        || (!secure && !loopback)
        || url.contains('@')
        || url.contains('?')
        || url.contains('#')
        || url
            .chars()
            .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(HostError::InvalidProject(
            "Collaboration service links require a safe HTTPS URL, except for localhost development."
                .to_string(),
        ));
    }
    if link.last_checkpoint_hash.as_ref().is_some_and(|hash| {
        hash.len() != 64 || !hash.chars().all(|character| character.is_ascii_hexdigit())
    }) {
        return Err(HostError::InvalidProject(
            "The collaboration checkpoint hash is invalid.".to_string(),
        ));
    }
    Ok(())
}

fn validate_execution_preferences(
    preferences: &ProjectExecutionPreferences,
) -> Result<(), HostError> {
    for kernel in [
        preferences.python.kernel.as_deref(),
        preferences.r.kernel.as_deref(),
        preferences.julia.kernel.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        if kernel.is_empty()
            || kernel.len() > 128
            || !kernel
                .chars()
                .all(|character| character.is_ascii_alphanumeric() || "._-".contains(character))
        {
            return Err(HostError::InvalidProject(
                "Jupyter kernel names may contain only ASCII letters, numbers, dots, dashes, and underscores."
                    .to_string(),
            ));
        }
    }
    for environment in [
        preferences.python.environment.as_deref(),
        preferences.r.environment.as_deref(),
        preferences.julia.environment.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        if environment.is_empty()
            || environment.len() > 1024
            || environment.chars().any(char::is_control)
        {
            return Err(HostError::InvalidProject(
                "Execution environment identifiers must be non-empty text without control characters."
                    .to_string(),
            ));
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEntry {
    pub path: String,
    pub kind: ProjectEntryKind,
    pub bytes: u64,
    pub modified_ms: u64,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ProjectEntryKind {
    Manuscript,
    Bibliography,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSnapshot {
    pub root: String,
    pub config: ProjectConfig,
    pub documents: Vec<ProjectEntry>,
    pub bibliographies: Vec<ProjectEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSnapshot {
    pub path: String,
    pub content: String,
    pub hash: String,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAsset {
    pub path: String,
    pub bytes: Vec<u8>,
    pub media_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSeedFile {
    pub path: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentRequest {
    pub root: String,
    pub path: String,
    pub content: String,
    pub expected_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentResult {
    pub path: String,
    pub hash: String,
    pub bytes: u64,
    pub recovery_path: Option<String>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentRecoverySnapshot {
    pub id: String,
    pub document_path: String,
    pub source: String,
    pub saved_at_millis: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restored_from_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_saved_at_millis: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bytes: Option<u64>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoveryDocumentIdentity {
    schema_version: u8,
    document_path: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoveryRestoreProtection {
    schema_version: u8,
    recovery_id: String,
    #[serde(default)]
    current_recovery_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SaveExportFileRequest {
    pub suggested_name: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SaveExportFileResult {
    pub path: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SaveCitationLockRequest {
    pub root: String,
    pub content: String,
    pub expected_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BibliographyMigrationSource {
    pub path: String,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcquireCitationsRequest {
    pub root: String,
    pub document_path: String,
    pub document_content: String,
    pub expected_document_hash: String,
    pub bibliography_path: String,
    pub expected_bibliography_hash: Option<String>,
    pub bibliography_records: Vec<serde_json::Value>,
    pub migration_sources: Option<Vec<BibliographyMigrationSource>>,
    pub lock_content: String,
    pub expected_lock_hash: Option<String>,
    pub cache_content: String,
    pub expected_cache_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcquireCitationsResult {
    pub document_hash: String,
    pub bibliography_hash: String,
    pub lock_hash: String,
    pub cache_hash: String,
    pub bibliography_path: String,
    pub acquired: usize,
    pub unchanged: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ZoteroStatus {
    pub available: bool,
    pub zotero_version: Option<String>,
    pub api_version: Option<String>,
    pub schema_version: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ZoteroCreator {
    pub creator_type: String,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ZoteroItem {
    pub item_key: String,
    pub version: u64,
    pub item_type: String,
    pub title: String,
    pub creators: Vec<ZoteroCreator>,
    pub date: Option<String>,
    pub publication_title: Option<String>,
    pub doi: Option<String>,
    pub url: Option<String>,
    pub extra: Option<String>,
    pub citation_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ZoteroSearchResult {
    pub items: Vec<ZoteroItem>,
    pub library_version: Option<String>,
    pub api_version: Option<String>,
    pub schema_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ZoteroAttachment {
    pub item_key: String,
    pub title: String,
    pub filename: Option<String>,
    pub content_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CrossrefSearchRequest {
    pub doi: Option<String>,
    pub bibliographic: Option<String>,
    pub author: Option<String>,
    pub title: Option<String>,
    pub from_publication_date: Option<String>,
    pub until_publication_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CrossrefAuthor {
    pub family: String,
    pub given: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CrossrefWork {
    pub doi: String,
    pub title: String,
    pub authors: Vec<CrossrefAuthor>,
    pub year: Option<u64>,
    pub container: Option<String>,
    #[serde(rename = "type")]
    pub work_type: String,
    pub url: Option<String>,
    pub provider_score: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CrossrefSearchResponse {
    pub works: Vec<CrossrefWork>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CrossrefCommandError {
    pub kind: String,
    pub message: String,
    pub retry_after_ms: Option<u64>,
}

impl Display for CrossrefCommandError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for CrossrefCommandError {}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DocumentStatus {
    Current {
        hash: String,
        modified_ms: u64,
    },
    Modified {
        hash: String,
        modified_ms: u64,
    },
    Renamed {
        path: String,
        hash: String,
        modified_ms: u64,
    },
    Deleted,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum HostError {
    InvalidPath(String),
    NotFound(String),
    UnsupportedFile(String),
    Conflict(String),
    Io(String),
    InvalidProject(String),
    Integration(String),
}

impl Display for HostError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidPath(message)
            | Self::NotFound(message)
            | Self::UnsupportedFile(message)
            | Self::Conflict(message)
            | Self::Io(message)
            | Self::InvalidProject(message)
            | Self::Integration(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for HostError {}

impl From<std::io::Error> for HostError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error.to_string())
    }
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn source_hash(bytes: &[u8]) -> String {
    let mut hash = 0xcbf29ce484222325_u64;
    update_source_hash(&mut hash, bytes);
    format!("fnv1a:{hash:016x}")
}

fn update_source_hash(hash: &mut u64, bytes: &[u8]) {
    for byte in bytes {
        *hash ^= u64::from(*byte);
        *hash = hash.wrapping_mul(0x100000001b3);
    }
}

fn safe_relative(raw: &str) -> Result<PathBuf, HostError> {
    let path = Path::new(raw);
    if raw.is_empty() || path.is_absolute() {
        return Err(HostError::InvalidPath(format!(
            "Expected a relative project path, received {raw:?}."
        )));
    }
    let mut safe = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => safe.push(part),
            _ => {
                return Err(HostError::InvalidPath(format!(
                    "Project paths cannot contain traversal or platform prefixes: {raw:?}."
                )))
            }
        }
    }
    Ok(safe)
}

fn canonical_root(raw: &str) -> Result<PathBuf, HostError> {
    let root = fs::canonicalize(raw)
        .map_err(|_| HostError::NotFound(format!("The project folder does not exist: {raw}")))?;
    if !root.is_dir() {
        return Err(HostError::InvalidProject(format!(
            "The project root is not a folder: {}",
            root.display()
        )));
    }
    Ok(root)
}

fn contained_path(root: &Path, relative: &str) -> Result<PathBuf, HostError> {
    let relative = safe_relative(relative)?;
    checked_path(root, &relative, !relative.starts_with(".draftmatter"))
}

// Check every existing component, including dangling links and ancestors of new
// files. Recovery metadata must never alias another directory, even inside root.
fn checked_path(
    root: &Path,
    relative: &Path,
    allow_internal_links: bool,
) -> Result<PathBuf, HostError> {
    checked_path_with_metadata(root, relative, allow_internal_links, |path| fs::symlink_metadata(path))
}

fn checked_path_with_metadata(
    root: &Path,
    relative: &Path,
    allow_internal_links: bool,
    metadata_for: impl Fn(&Path) -> std::io::Result<fs::Metadata>,
) -> Result<PathBuf, HostError> {
    let mut path = root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(name) = component else {
            return Err(HostError::InvalidPath(format!(
                "Expected a project-relative path: {}",
                relative.display()
            )));
        };
        path.push(name);
        let metadata = match metadata_for(&path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        };
        if is_link(&metadata)
            && (!allow_internal_links
                || !fs::canonicalize(&path).is_ok_and(|resolved| resolved.starts_with(root)))
        {
            return Err(HostError::InvalidPath(format!(
                "Unsafe project link: {}",
                path.display()
            )));
        }
    }
    Ok(path)
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT (includes junctions)
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn slash_path(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(value) => Some(value.to_string_lossy()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn modified_ms(metadata: &fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
        .map(|value| value.as_millis() as u64)
        .unwrap_or_default()
}

fn read_entry(root: &Path, path: &Path, kind: ProjectEntryKind) -> Result<ProjectEntry, HostError> {
    let mut file = File::open(path)?;
    let metadata = file.metadata()?;
    // Discovery needs a revision hash, not an in-memory copy of every file.
    // Keep the same FNV-1a identity used by document reads, with bounded memory.
    let mut hash = 0xcbf29ce484222325_u64;
    let mut buffer = [0; 64 * 1024];
    loop {
        let size = file.read(&mut buffer)?;
        if size == 0 {
            break;
        }
        update_source_hash(&mut hash, &buffer[..size]);
    }
    let relative = path.strip_prefix(root).map_err(|error| {
        HostError::InvalidPath(format!("Could not make a project-relative path: {error}"))
    })?;
    Ok(ProjectEntry {
        path: slash_path(relative),
        kind,
        bytes: metadata.len(),
        modified_ms: modified_ms(&metadata),
        hash: format!("fnv1a:{hash:016x}"),
    })
}

fn ignored_discovery_directory(name: &OsStr) -> bool {
    matches!(
        name.to_str(),
        Some(
            ".git"
                | ".draftmatter"
                | ".venv"
                | "venv"
                | ".tox"
                | ".nox"
                | "node_modules"
                | "target"
                | "__pycache__"
                | ".quarto"
                | "_freeze"
                | "_site"
        )
    )
}

fn discover_entries(
    root: &Path,
    directory: &Path,
    depth: usize,
    documents: &mut Vec<ProjectEntry>,
    bibliographies: &mut Vec<ProjectEntry>,
) -> Result<(), HostError> {
    if depth > 6 {
        return Ok(());
    }
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let path = entry.path();
        let name = entry.file_name();
        if is_link(&fs::symlink_metadata(&path)?)
            && !fs::canonicalize(&path)
                .is_ok_and(|target| target.starts_with(root) && target.is_file())
        {
            continue;
        }
        if path.is_dir() {
            if !ignored_discovery_directory(&name) {
                discover_entries(root, &path, depth + 1, documents, bibliographies)?;
            }
            continue;
        }
        if !path.is_file() {
            continue;
        }
        let extension = path
            .extension()
            .and_then(OsStr::to_str)
            .unwrap_or_default()
            .to_ascii_lowercase();
        match extension.as_str() {
            "md" | "qmd" => documents.push(read_entry(root, &path, ProjectEntryKind::Manuscript)?),
            _ if bibliography_extension(&path) => {
                // Large JSON datasets are project files, not supported citation
                // libraries. Avoid hashing gigabytes before opening a paper;
                // the bibliography reader already enforces this same limit.
                if fs::metadata(&path)?.len() <= MAX_BIBLIOGRAPHY_BYTES {
                    bibliographies.push(read_entry(root, &path, ProjectEntryKind::Bibliography)?)
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn default_config(root: &Path, documents: &[ProjectEntry]) -> ProjectConfig {
    let name = root
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or("Research project")
        .replace(['-', '_'], " ");
    ProjectConfig {
        schema_version: PROJECT_SCHEMA,
        name,
        main_document: match documents {
            [only] => only.path.clone(),
            _ => String::new(),
        },
        citation_style: default_citation_style(),
        citation_locale: default_citation_locale(),
        citation_bibliography: None,
        execution: ProjectExecutionPreferences::default(),
        collaboration: None,
        other_manuscript_links: BTreeMap::new(),
    }
}

fn load_config(root: &Path, documents: &[ProjectEntry]) -> Result<ProjectConfig, HostError> {
    let path = contained_path(root, ".draftmatter/project.json")?;
    if !path.exists() {
        return Ok(default_config(root, documents));
    }
    let source = fs::read_to_string(&path)?;
    let config: ProjectConfig = serde_json::from_str(&source).map_err(|error| {
        HostError::InvalidProject(format!("Invalid {}: {error}", path.display()))
    })?;
    if config.schema_version != PROJECT_SCHEMA {
        return Err(HostError::InvalidProject(format!(
            "Unsupported project schema {} in {}.",
            config.schema_version,
            path.display()
        )));
    }
    validate_citation_preferences(&config.citation_style, &config.citation_locale)?;
    validate_execution_preferences(&config.execution)?;
    for link in config.collaboration.iter().chain(config.other_manuscript_links.values()) {
        validate_collaboration_link(link)?;
    }
    Ok(config)
}

fn persist_config(root: &Path, config: &ProjectConfig) -> Result<(), HostError> {
    let _project_guard = project_guard(root)?;
    let path = contained_path(root, ".draftmatter/project.json")?;
    let content = serde_json::to_vec_pretty(config)
        .map_err(|error| HostError::InvalidProject(error.to_string()))?;
    write_atomic(&path, &content, false)
}

pub(crate) fn project_guard(root: &Path) -> Result<project_transactions::ProjectLock, HostError> {
    let guard = project_transactions::ProjectLock::acquire(root)?;
    project_transactions::recover(root)?;
    recover_citation_transactions(root)?;
    project_sync::recover(root)?;
    Ok(guard)
}

fn open_project_impl(raw_root: &str) -> Result<ProjectSnapshot, HostError> {
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let mut documents = Vec::new();
    let mut bibliographies = Vec::new();
    discover_entries(&root, &root, 0, &mut documents, &mut bibliographies)?;
    documents.sort_by(|left, right| left.path.cmp(&right.path));
    bibliographies.sort_by(|left, right| left.path.cmp(&right.path));
    let config = load_config(&root, &documents)?;
    Ok(ProjectSnapshot {
        root: root.to_string_lossy().into_owned(),
        config,
        documents,
        bibliographies,
    })
}

fn manuscript_extension(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(OsStr::to_str)
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "md" | "qmd"
    )
}

fn bibliography_extension(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(OsStr::to_str)
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "bib" | "bibtex" | "biblatex" | "json" | "ris" | "enw"
    )
}

fn read_document_impl(raw_root: &str, relative: &str) -> Result<DocumentSnapshot, HostError> {
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let path = contained_path(&root, relative)?;
    if !manuscript_extension(&path) {
        return Err(HostError::UnsupportedFile(format!(
            "Only .md and .qmd manuscripts can be read: {relative}"
        )));
    }
    let content = fs::read_to_string(&path)
        .map_err(|_| HostError::NotFound(format!("The manuscript was not found: {relative}")))?;
    let metadata = fs::metadata(&path)?;
    Ok(DocumentSnapshot {
        path: relative.to_string(),
        hash: source_hash(content.as_bytes()),
        content,
        modified_ms: modified_ms(&metadata),
    })
}

fn read_bibliography_impl(raw_root: &str, relative: &str) -> Result<DocumentSnapshot, HostError> {
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let path = contained_path(&root, relative)?;
    if !bibliography_extension(&path) {
        return Err(HostError::UnsupportedFile(format!(
            "Only .bib, .bibtex, .biblatex, .json, .ris, and .enw bibliography files can be read: {relative}"
        )));
    }
    let metadata = fs::metadata(&path)
        .map_err(|_| HostError::NotFound(format!("The bibliography was not found: {relative}")))?;
    if metadata.len() > MAX_BIBLIOGRAPHY_BYTES {
        return Err(HostError::UnsupportedFile(format!(
            "The bibliography exceeds the 10 MB project limit: {relative}"
        )));
    }
    let content = fs::read_to_string(&path).map_err(|error| {
        HostError::UnsupportedFile(format!(
            "The bibliography must be valid UTF-8 text ({relative}): {error}"
        ))
    })?;
    Ok(DocumentSnapshot {
        path: relative.to_string(),
        hash: source_hash(content.as_bytes()),
        content,
        modified_ms: modified_ms(&metadata),
    })
}

fn project_asset_media_type(path: &Path) -> Option<&'static str> {
    match path
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "tif" | "tiff" => Some("image/tiff"),
        "svg" => Some("image/svg+xml"),
        "pdf" => Some("application/pdf"),
        "eps" => Some("application/postscript"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        _ => None,
    }
}

fn read_project_assets_impl(
    raw_root: &str,
    paths: &[String],
) -> Result<Vec<ProjectAsset>, HostError> {
    if paths.len() > 128 {
        return Err(HostError::UnsupportedFile(
            "A submission package cannot include more than 128 project assets.".to_string(),
        ));
    }
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let mut total_bytes = 0_u64;
    let mut assets = Vec::with_capacity(paths.len());
    for relative in paths {
        let safe = safe_relative(relative)?;
        let requested = root.join(&safe);
        let canonical = fs::canonicalize(&requested).map_err(|_| {
            HostError::NotFound(format!("The project asset was not found: {relative}"))
        })?;
        if !canonical.starts_with(&root) {
            return Err(HostError::InvalidPath(format!(
                "Project assets cannot resolve outside the project folder: {relative}"
            )));
        }
        let media_type = project_asset_media_type(&canonical).ok_or_else(|| {
            HostError::UnsupportedFile(format!(
                "Submission assets must be PNG, JPEG, GIF, TIFF, SVG, PDF, EPS, or WebP files: {relative}"
            ))
        })?;
        let metadata = fs::metadata(&canonical)?;
        if !metadata.is_file() {
            return Err(HostError::UnsupportedFile(format!(
                "The project asset is not a file: {relative}"
            )));
        }
        if metadata.len() > MAX_PROJECT_ASSET_BYTES {
            return Err(HostError::UnsupportedFile(format!(
                "A project asset exceeds the 32 MB packaging limit: {relative}"
            )));
        }
        total_bytes = total_bytes.saturating_add(metadata.len());
        if total_bytes > MAX_PROJECT_ASSETS_BYTES {
            return Err(HostError::UnsupportedFile(
                "Project assets exceed the 96 MB packaging limit.".to_string(),
            ));
        }
        assets.push(ProjectAsset {
            path: slash_path(&safe),
            bytes: fs::read(&canonical)?,
            media_type: media_type.to_string(),
        });
    }
    Ok(assets)
}

fn seed_project_files_impl(
    raw_root: &str,
    files: &[ProjectSeedFile],
) -> Result<Vec<String>, HostError> {
    if files.len() > 128 {
        return Err(HostError::UnsupportedFile(
            "A project copy cannot seed more than 128 files.".to_string(),
        ));
    }
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let mut total_bytes = 0_u64;
    let mut written = Vec::with_capacity(files.len());
    for file in files {
        let safe = safe_relative(&file.path)?;
        if safe
            .components()
            .next()
            .is_some_and(|part| part.as_os_str() == ".draftmatter")
        {
            return Err(HostError::InvalidPath(
                "Project copy files cannot replace DraftMatter private metadata.".to_string(),
            ));
        }
        let extension = safe
            .extension()
            .and_then(OsStr::to_str)
            .unwrap_or_default()
            .to_ascii_lowercase();
        let is_readme = safe.file_name() == Some(OsStr::new("README.md"));
        let supported_asset = matches!(
            extension.as_str(),
            "csv"
                | "tsv"
                | "json"
                | "png"
                | "jpg"
                | "jpeg"
                | "gif"
                | "tif"
                | "tiff"
                | "svg"
                | "pdf"
                | "eps"
                | "webp"
        );
        let is_environment_file = safe == Path::new("Project.toml");
        if !is_readme && !supported_asset && !is_environment_file {
            return Err(HostError::UnsupportedFile(format!(
                "Project copies accept README.md, Project.toml, and supported data, bibliography, or figure formats: {}",
                file.path
            )));
        }
        let bytes = file.bytes.len() as u64;
        if bytes > MAX_PROJECT_ASSET_BYTES {
            return Err(HostError::UnsupportedFile(format!(
                "A project copy file exceeds the 32 MB limit: {}",
                file.path
            )));
        }
        total_bytes = total_bytes.saturating_add(bytes);
        if total_bytes > MAX_PROJECT_ASSETS_BYTES {
            return Err(HostError::UnsupportedFile(
                "Project copy files exceed the 96 MB limit.".to_string(),
            ));
        }
        let destination = checked_path(&root, &safe, true)?;
        if destination.exists() {
            return Err(HostError::InvalidProject(format!(
                "A project copy file already exists: {}",
                file.path
            )));
        }
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        write_atomic(&destination, &file.bytes, false)?;
        written.push(slash_path(&safe));
    }
    Ok(written)
}

fn validate_citation_cache(content: &str) -> Result<(), HostError> {
    if content.len() as u64 > MAX_CITATION_LOCK_BYTES {
        return Err(HostError::UnsupportedFile(
            "The cited-record cache exceeds the 4 MB project limit.".to_string(),
        ));
    }
    let value: serde_json::Value = serde_json::from_str(content).map_err(|error| {
        HostError::InvalidProject(format!("The cited-record cache is not valid JSON: {error}"))
    })?;
    if value
        .get("schemaVersion")
        .and_then(serde_json::Value::as_u64)
        != Some(1)
        || !value
            .get("records")
            .is_some_and(serde_json::Value::is_array)
    {
        return Err(HostError::InvalidProject(
            "The cited-record cache must use schemaVersion 1 and contain a records array."
                .to_string(),
        ));
    }
    Ok(())
}

fn read_citation_cache_impl(raw_root: &str) -> Result<Option<DocumentSnapshot>, HostError> {
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let path = contained_path(&root, ".draftmatter/cited-records.json")?;
    if !path.exists() {
        return Ok(None);
    }
    let metadata = fs::metadata(&path)?;
    if metadata.len() > MAX_CITATION_LOCK_BYTES {
        return Err(HostError::UnsupportedFile(
            "The cited-record cache exceeds the 4 MB project limit.".to_string(),
        ));
    }
    let content = fs::read_to_string(&path).map_err(|error| {
        HostError::InvalidProject(format!(
            "The cited-record cache must be valid UTF-8: {error}"
        ))
    })?;
    validate_citation_cache(&content)?;
    Ok(Some(DocumentSnapshot {
        path: ".draftmatter/cited-records.json".to_string(),
        hash: source_hash(content.as_bytes()),
        content,
        modified_ms: modified_ms(&metadata),
    }))
}

fn save_citation_cache_impl(
    request: SaveCitationLockRequest,
) -> Result<DocumentSnapshot, HostError> {
    validate_citation_cache(&request.content)?;
    let root = canonical_root(&request.root)?;
    let _project_guard = project_guard(&root)?;
    let relative_path = ".draftmatter/cited-records.json";
    let path = contained_path(&root, relative_path)?;
    expected_file_bytes(&path, request.expected_hash.as_deref(), relative_path)?;
    write_atomic(&path, request.content.as_bytes(), false)?;
    Ok(DocumentSnapshot {
        path: relative_path.to_string(),
        hash: source_hash(request.content.as_bytes()),
        content: request.content,
        modified_ms: modified_ms(&fs::metadata(path)?),
    })
}

fn validate_citation_lock(content: &str) -> Result<(), HostError> {
    if content.len() as u64 > MAX_CITATION_LOCK_BYTES {
        return Err(HostError::UnsupportedFile(
            "The citation lock exceeds the 4 MB project limit.".to_string(),
        ));
    }
    let value: serde_json::Value = serde_json::from_str(content).map_err(|error| {
        HostError::InvalidProject(format!("The citation lock is not valid JSON: {error}"))
    })?;
    if value
        .get("schemaVersion")
        .and_then(serde_json::Value::as_u64)
        != Some(1)
    {
        return Err(HostError::InvalidProject(
            "The citation lock must use schemaVersion 1.".to_string(),
        ));
    }
    if !value
        .get("entries")
        .is_some_and(serde_json::Value::is_array)
    {
        return Err(HostError::InvalidProject(
            "The citation lock must contain an entries array.".to_string(),
        ));
    }
    Ok(())
}

fn read_citation_lock_impl(raw_root: &str) -> Result<Option<DocumentSnapshot>, HostError> {
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let path = contained_path(&root, ".draftmatter/citations.lock.json")?;
    if !path.exists() {
        return Ok(None);
    }
    let metadata = fs::metadata(&path)?;
    if metadata.len() > MAX_CITATION_LOCK_BYTES {
        return Err(HostError::UnsupportedFile(
            "The citation lock exceeds the 4 MB project limit.".to_string(),
        ));
    }
    let content = fs::read_to_string(&path).map_err(|error| {
        HostError::InvalidProject(format!("The citation lock must be valid UTF-8: {error}"))
    })?;
    Ok(Some(DocumentSnapshot {
        path: ".draftmatter/citations.lock.json".to_string(),
        hash: source_hash(content.as_bytes()),
        content,
        modified_ms: modified_ms(&metadata),
    }))
}

fn save_citation_lock_impl(
    request: SaveCitationLockRequest,
) -> Result<DocumentSnapshot, HostError> {
    validate_citation_lock(&request.content)?;
    let root = canonical_root(&request.root)?;
    let _project_guard = project_guard(&root)?;
    let path = contained_path(&root, ".draftmatter/citations.lock.json")?;
    let previous = if path.exists() {
        fs::read(&path)?
    } else {
        Vec::new()
    };
    if let Some(expected) = request.expected_hash.as_deref() {
        let actual = source_hash(&previous);
        if actual != expected {
            return Err(HostError::Conflict(format!(
                ".draftmatter/citations.lock.json changed outside DraftMatter (expected {expected}, found {actual})."
            )));
        }
    } else if !previous.is_empty() {
        return Err(HostError::Conflict(
            ".draftmatter/citations.lock.json appeared outside DraftMatter before the first save."
                .to_string(),
        ));
    }
    write_atomic(&path, request.content.as_bytes(), false)?;
    read_citation_lock_impl(&request.root)?.ok_or_else(|| {
        HostError::Io("The citation lock disappeared after it was saved.".to_string())
    })
}

fn expected_file_bytes(
    path: &Path,
    expected_hash: Option<&str>,
    label: &str,
) -> Result<Vec<u8>, HostError> {
    let previous = if path.exists() {
        fs::read(path)?
    } else {
        Vec::new()
    };
    match expected_hash {
        Some(expected) if source_hash(&previous) != expected => Err(HostError::Conflict(format!(
            "{label} changed outside DraftMatter (expected {expected}, found {}).",
            source_hash(&previous)
        ))),
        None if !previous.is_empty() => Err(HostError::Conflict(format!(
            "{label} appeared outside DraftMatter before citation acquisition."
        ))),
        _ => Ok(previous),
    }
}

fn citation_json_id(value: &serde_json::Value) -> Result<String, HostError> {
    if !value.get("title").is_some_and(serde_json::Value::is_string) {
        return Err(HostError::InvalidProject(
            "A bibliography record has no CSL title.".to_string(),
        ));
    }
    // CSL permits numeric IDs. Compare their text forms, keeping the original
    // JSON values unchanged so a later import cannot silently shadow a key.
    let id = match value.get("id") {
        Some(serde_json::Value::String(id)) => id.clone(),
        Some(serde_json::Value::Number(n))
            if n.as_i64().is_some_and(|id| id.unsigned_abs() <= 9_007_199_254_740_991) =>
        {
            n.to_string()
        }
        _ => String::new(),
    };
    if id.is_empty()
        || id.len() > 256
        || !id.chars().all(|c| c.is_ascii_alphanumeric() || "_:.+-".contains(c))
    {
        return Err(HostError::InvalidProject(
            "A bibliography record has no safe CSL id.".to_string(),
        ));
    }
    Ok(id)
}

fn citation_json_doi(value: &serde_json::Value) -> Option<String> {
    value
        .get("DOI")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|doi| valid_doi(doi))
        .map(str::to_ascii_lowercase)
}

fn citation_json_provider(value: &serde_json::Value) -> Option<String> {
    let metadata = value.get("_draftmatter")?;
    let provider = metadata.get("provider")?.as_str()?.trim();
    let provider_id = metadata.get("providerId")?.as_str()?.trim();
    if provider.is_empty() || provider_id.is_empty() {
        None
    } else {
        Some(format!("{provider}:{provider_id}"))
    }
}

fn previous_bibliography_records(previous: &[u8]) -> Result<Vec<serde_json::Value>, HostError> {
    let previous = previous.strip_prefix(b"\xef\xbb\xbf").unwrap_or(previous);
    if previous.is_empty() {
        return Ok(Vec::new());
    }
    match serde_json::from_slice(previous).map_err(|error| {
        HostError::InvalidProject(format!("The project bibliography is invalid: {error}"))
    })? {
        serde_json::Value::Array(entries) => Ok(entries),
        single @ serde_json::Value::Object(_) => Ok(vec![single]),
        _ => Err(HostError::InvalidProject(
            "Expected a CSL JSON array or reference object.".to_string(),
        )),
    }
}

fn merge_acquired_bibliography(
    previous: &[u8],
    incoming: &[serde_json::Value],
    migration: bool,
) -> Result<(Vec<u8>, usize, usize), HostError> {
    // The intake picker limits one batch to 100. A project migration must
    // include the whole library and can be a YAML-only change.
    if !migration && (incoming.is_empty() || incoming.len() > 100) {
        return Err(HostError::InvalidProject(
            "A citation acquisition must contain between 1 and 100 records.".to_string(),
        ));
    }
    let mut records = BTreeMap::new();
    for record in previous_bibliography_records(previous)? {
        let id = citation_json_id(&record)?;
        if records.insert(id.to_ascii_lowercase(), record).is_some() {
            return Err(HostError::Conflict(format!(
                "Multiple records already use @{id} in references.json. Resolve them before continuing."
            )));
        }
    }
    let mut acquired = 0;
    let mut unchanged = 0;
    for candidate in incoming {
        let id = citation_json_id(candidate)?;
        let key = id.to_ascii_lowercase();
        if let Some(existing) = records.get(&key) {
            if migration && existing != candidate {
                return Err(HostError::Conflict(format!(
                    "Different references use @{id}. Resolve them before migrating."
                )));
            }
            unchanged += 1;
            continue;
        }
        // Existing manuscripts may intentionally cite distinct keys for one
        // DOI. Preserve them in a migration, but prevent accidental reimports.
        if !migration {
            let doi = citation_json_doi(candidate);
            let provider = citation_json_provider(candidate);
            if let Some(existing) = records.values().find(|record| {
                doi.as_ref().is_some_and(|value| citation_json_doi(record).as_ref() == Some(value))
                    || provider.as_ref().is_some_and(|value| {
                        citation_json_provider(record).as_ref() == Some(value)
                    })
            }) {
                let existing_id = citation_json_id(existing)?;
                return Err(HostError::Conflict(format!(
                    "This citation is already acquired as @{existing_id}; refresh the project before inserting it again."
                )));
            }
        }
        records.insert(key, candidate.clone());
        acquired += 1;
    }
    let records: Vec<_> = records.into_values().collect();
    let mut content = serde_json::to_vec_pretty(&records)
        .map_err(|error| HostError::InvalidProject(error.to_string()))?;
    content.push(b'\n');
    if content.len() as u64 > MAX_BIBLIOGRAPHY_BYTES {
        return Err(HostError::UnsupportedFile(
            "The acquisition bibliography exceeds the 10 MB project limit.".to_string(),
        ));
    }
    Ok((content, acquired, unchanged))
}

fn acquire_citations_impl(
    request: AcquireCitationsRequest,
) -> Result<AcquireCitationsResult, HostError> {
    acquire_citations_impl_with_fault(request, None)
}

fn acquire_citations_impl_with_fault(
    request: AcquireCitationsRequest,
    fail_after_replace: Option<usize>,
) -> Result<AcquireCitationsResult, HostError> {
    validate_citation_lock(&request.lock_content)?;
    validate_citation_cache(&request.cache_content)?;
    let root = canonical_root(&request.root)?;
    let _project_guard = project_guard(&root)?;
    let document_path = contained_path(&root, &request.document_path)?;
    if !manuscript_extension(&document_path) {
        return Err(HostError::UnsupportedFile(
            "Citation acquisition can update only a .md or .qmd manuscript.".to_string(),
        ));
    }
    if request.bibliography_path != "references.json" {
        return Err(HostError::UnsupportedFile(
            "The project bibliography must be references.json.".to_string(),
        ));
    }
    let bibliography_path = checked_path(&root, Path::new("references.json"), false)?;
    if bibliography_path.exists() && fs::metadata(&bibliography_path)?.len() > MAX_BIBLIOGRAPHY_BYTES {
        return Err(HostError::UnsupportedFile(
            "The project bibliography exceeds the 10 MB limit.".to_string(),
        ));
    }
    let previous_document = expected_file_bytes(
        &document_path,
        Some(&request.expected_document_hash),
        &request.document_path,
    )?;
    let previous_bibliography = expected_file_bytes(
        &bibliography_path,
        request.expected_bibliography_hash.as_deref(),
        &request.bibliography_path,
    )?;
    let lock_path = contained_path(&root, ".draftmatter/citations.lock.json")?;
    expected_file_bytes(
        &lock_path,
        request.expected_lock_hash.as_deref(),
        ".draftmatter/citations.lock.json",
    )?;
    let cache_path = contained_path(&root, ".draftmatter/cited-records.json")?;
    expected_file_bytes(
        &cache_path,
        request.expected_cache_hash.as_deref(),
        ".draftmatter/cited-records.json",
    )?;

    let (bibliography_content, acquired, unchanged) = merge_acquired_bibliography(
        &previous_bibliography,
        &request.bibliography_records,
        request.migration_sources.is_some(),
    )?;
    let mut documents = Vec::new();
    let mut bibliographies = Vec::new();
    discover_entries(&root, &root, 0, &mut documents, &mut bibliographies)?;
    let mut config = load_config(&root, &documents)?;
    config.citation_bibliography = Some(request.bibliography_path.clone());
    let config_content = serde_json::to_vec_pretty(&config)
        .map_err(|error| HostError::InvalidProject(error.to_string()))?;

    let changes = vec![
        (
            request.bibliography_path.clone(),
            bibliography_content.clone(),
        ),
        (
            ".draftmatter/citations.lock.json".to_string(),
            request.lock_content.as_bytes().to_vec(),
        ),
        (
            ".draftmatter/cited-records.json".to_string(),
            request.cache_content.as_bytes().to_vec(),
        ),
        (".draftmatter/project.json".to_string(), config_content),
        (
            request.document_path.clone(),
            request.document_content.as_bytes().to_vec(),
        ),
    ];
    // A changed legacy file invalidates the plan. These files are read-only
    // inputs, never targets of the citation transaction.
    if let Some(sources) = request.migration_sources {
        for source in sources {
            let path = contained_path(&root, &source.path)?;
            if !bibliography_extension(&path) || source.path.starts_with(".draftmatter/") {
                return Err(HostError::UnsupportedFile(format!(
                    "Invalid migration input: {}", source.path
                )));
            }
            if !path.is_file() || fs::metadata(&path)?.len() > MAX_BIBLIOGRAPHY_BYTES {
                return Err(HostError::Conflict(format!(
                    "{} is missing or exceeds the project bibliography limit.", source.path
                )));
            }
            expected_file_bytes(&path, Some(&source.hash), &source.path)?;
        }
    }
    apply_citation_file_transaction(&root, changes, fail_after_replace)?;
    if !previous_document.is_empty() && previous_document != request.document_content.as_bytes() {
        let _ = create_recovery(&root, &request.document_path, &previous_document);
    }
    Ok(AcquireCitationsResult {
        document_hash: source_hash(request.document_content.as_bytes()),
        bibliography_hash: source_hash(&bibliography_content),
        lock_hash: source_hash(request.lock_content.as_bytes()),
        cache_hash: source_hash(request.cache_content.as_bytes()),
        bibliography_path: request.bibliography_path,
        acquired,
        unchanged,
    })
}

fn temporary_path(path: &Path) -> Result<PathBuf, HostError> {
    let parent = path.parent().ok_or_else(|| {
        HostError::InvalidPath(format!(
            "Cannot write a file without a parent: {}",
            path.display()
        ))
    })?;
    let filename = path
        .file_name()
        .and_then(OsStr::to_str)
        .unwrap_or("document");
    Ok(parent.join(format!(
        ".{filename}.draftmatter-tmp-{}-{}",
        std::process::id(),
        now_millis()
    )))
}

fn replace_file(temp: &Path, destination: &Path) -> std::io::Result<()> {
    #[cfg(not(target_os = "windows"))]
    {
        fs::rename(temp, destination)?;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn MoveFileExW(existing: *const u16, replacement: *const u16, flags: u32) -> i32;
        }
        let existing = temp.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<_>>();
        let replacement = destination.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<_>>();
        // One atomic replacement is also required by the cross-process lock:
        // removing its old claim before publishing its new ticket is unsafe.
        if unsafe { MoveFileExW(existing.as_ptr(), replacement.as_ptr(), 0x1 | 0x8) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(())
}

fn write_atomic(path: &Path, bytes: &[u8], fail_before_replace: bool) -> Result<(), HostError> {
    write_atomic_with_replace(path, bytes, fail_before_replace, replace_file)
}

fn write_atomic_with_replace(
    path: &Path,
    bytes: &[u8],
    fail_before_replace: bool,
    replace: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
) -> Result<(), HostError> {
    let parent = path.parent().ok_or_else(|| {
        HostError::InvalidPath(format!(
            "Cannot write a file without a parent: {}",
            path.display()
        ))
    })?;
    fs::create_dir_all(parent)?;
    let temp = temporary_path(path)?;
    let result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        if fail_before_replace {
            return Err(HostError::Io(
                "Injected failure before atomic replace.".to_string(),
            ));
        }
        replace(&temp, path)?;
        #[cfg(unix)]
        File::open(parent)?.sync_all()?;
        Ok(())
    })();
    if result.is_err() && temp.exists() {
        let _ = fs::remove_file(temp);
    }
    result
}

fn generated_export_extension(name: &str) -> Result<&str, HostError> {
    let path = Path::new(name);
    if name.is_empty()
        || name.len() > 180
        || path.is_absolute()
        || path.components().count() != 1
        || path.file_name().and_then(OsStr::to_str) != Some(name)
    {
        return Err(HostError::InvalidPath(
            "Export filenames must be a single filename with no folders.".to_string(),
        ));
    }
    let extension = path.extension().and_then(OsStr::to_str).unwrap_or_default();
    if !matches!(extension, "md" | "qmd" | "html" | "docx" | "zip" | "bib" | "json" | "ris" | "enw") {
        return Err(HostError::UnsupportedFile(
            "Generated exports must use .md, .qmd, .html, .docx, .zip, .bib, .json, .ris, or .enw.".to_string(),
        ));
    }
    Ok(extension)
}

fn save_generated_export_to_path(
    path: &Path,
    expected_extension: &str,
    bytes: &[u8],
) -> Result<SaveExportFileResult, HostError> {
    if !path.is_absolute() || path.extension().and_then(OsStr::to_str) != Some(expected_extension) {
        return Err(HostError::InvalidPath(format!(
            "Choose an absolute .{expected_extension} export path."
        )));
    }
    write_atomic(path, bytes, false)?;
    Ok(SaveExportFileResult {
        path: path.to_string_lossy().to_string(),
        bytes: bytes.len() as u64,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CitationTransactionManifest {
    state: String,
    files: Vec<CitationTransactionFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CitationTransactionFile {
    target: String,
    backup: Option<String>,
}

fn rollback_citation_transaction(
    root: &Path,
    directory: &Path,
    manifest: &CitationTransactionManifest,
) -> Result<(), HostError> {
    // A journal is project-supplied input. Validate the entire rollback before
    // touching the first target, including backups and entries marked for removal.
    if manifest.files.len() > 512 { return Err(HostError::UnsupportedFile("Legacy citation recovery exceeds 512 files.".into())); }
    let mut total_backup_bytes = 0_u64;
    let mut replacements = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (index, file) in manifest.files.iter().enumerate() {
        let relative = safe_relative(&file.target)?;
        let target = checked_path(root, &relative, false)?;
        let is_metadata = matches!(
            file.target.as_str(),
            ".draftmatter/citations.lock.json"
                | ".draftmatter/cited-records.json"
                | ".draftmatter/project.json"
        );
        let is_user_file = !relative.components().any(|part| {
            let name = part.as_os_str().to_string_lossy();
            name.eq_ignore_ascii_case(".draftmatter") || name.eq_ignore_ascii_case(".git")
        }) && (manuscript_extension(&relative)
            || relative.extension() == Some(OsStr::new("json")));
        if (!is_metadata && !is_user_file) || !seen.insert(target.clone()) {
            return Err(HostError::InvalidProject(format!(
                "Invalid citation recovery target: {}",
                file.target
            )));
        }
        let bytes = if let Some(backup) = &file.backup {
            if backup != &format!("backup-{index}.bin") {
                return Err(HostError::InvalidProject(
                    "Invalid citation recovery backup name.".into(),
                ));
            }
            let backup = checked_path(directory, Path::new(backup), false)?;
            let bytes = project_transactions::recovery_bytes(&backup, 128 * 1024 * 1024 - total_backup_bytes)?
                .ok_or_else(|| HostError::NotFound("A legacy citation recovery backup is missing.".into()))?;
            total_backup_bytes += bytes.len() as u64;
            Some(bytes)
        } else {
            None
        };
        replacements.push((target, bytes));
    }
    for (target, bytes) in replacements.into_iter().rev() {
        if let Some(bytes) = bytes {
            write_atomic(&target, &bytes, false)?;
        } else if target.exists() {
            fs::remove_file(&target)?;
        }
    }
    if directory.exists() {
        fs::remove_dir_all(directory)?;
    }
    Ok(())
}

fn recover_citation_transactions(root: &Path) -> Result<(), HostError> {
    let transactions = contained_path(root, ".draftmatter/transactions")?;
    if !transactions.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(&transactions)? {
        let directory = checked_path(&transactions, Path::new(&entry?.file_name()), false)?;
        if !directory.is_dir() {
            continue;
        }
        let manifest_path = checked_path(&directory, Path::new("manifest.json"), false)?;
        if !manifest_path.exists() {
            continue;
        }
        let raw = project_transactions::recovery_bytes(&manifest_path, 1024 * 1024)?.ok_or_else(|| HostError::NotFound("The legacy recovery manifest disappeared.".into()))?;
        let value: serde_json::Value = serde_json::from_slice(&raw)
            .map_err(|error| HostError::InvalidProject(format!("Invalid legacy citation journal: {error}")))?;
        if value.get("schemaVersion").is_some() || value.get("engine").is_some() {
            continue; // Another engine owns this journal.
        }
        let manifest: CitationTransactionManifest = serde_json::from_value(value)
            .map_err(|error| HostError::InvalidProject(format!("Invalid legacy citation recovery: {error}")))?;
        match manifest.state.as_str() {
            "committed" => fs::remove_dir_all(&directory)?,
            "prepared" => rollback_citation_transaction(root, &directory, &manifest)?,
            _ => {
                return Err(HostError::InvalidProject(
                    "Unknown citation recovery state.".into(),
                ))
            }
        }
    }
    Ok(())
}

fn apply_citation_file_transaction(
    root: &Path,
    changes: Vec<(String, Vec<u8>)>,
    fail_after_replace: Option<usize>,
) -> Result<(), HostError> {
    project_transactions::apply(root, changes.into_iter().map(|(path, bytes)| (path, Some(bytes))).collect(), |count| {
        if fail_after_replace == Some(count) {
            return Err(HostError::Io(format!("Injected citation acquisition failure after {count} replacement(s).")));
        }
        Ok(())
    })
}

fn recovery_filename(relative: &str, hash: &str, timestamp: u64) -> String {
    let safe = relative.replace(['/', '\\'], "__");
    format!(
        "{}-{}-{}.bak",
        timestamp,
        hash.trim_start_matches("fnv1a:"),
        safe
    )
}

fn recovery_document_directory(root: &Path, relative: &str) -> Result<(PathBuf, String), HostError> {
    let relative = slash_path(&safe_relative(relative)?);
    let identity = format!("{:x}", Sha256::digest(relative.as_bytes()));
    Ok((contained_path(root, &format!(".draftmatter/recovery/documents/{identity}"))?, relative))
}

fn recovery_name_parts(name: &str) -> Option<(u64, &str, &str)> {
    let mut parts = name.splitn(3, '-');
    let timestamp = parts.next()?.parse::<u64>().ok()?;
    // Keep timestamps valid in the JavaScript Date used by the desktop UI.
    if timestamp == 0 || timestamp > 8_640_000_000_000_000 { return None; }
    let hash = parts.next()?;
    if hash.len() != 16 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
    Some((timestamp, hash, parts.next()?.strip_suffix(".bak")?))
}

fn recovery_regular_bytes(path: &Path, limit: u64) -> Result<Option<Vec<u8>>, HostError> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    let file = match options.open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > limit {
        return Err(HostError::UnsupportedFile("A recovery entry is not a regular file within its size limit; it was preserved.".into()));
    }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(HostError::UnsupportedFile("A recovery entry exceeds its size limit; it was preserved.".into()));
    }
    Ok(Some(bytes))
}

fn recovery_directory_entries(directory: &Path, encoded_path: &str) -> Result<Vec<(u64, String, String, PathBuf)>, HostError> {
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let mut matching = Vec::new();
    for (index, entry) in entries.enumerate() {
        if index >= MAX_RECOVERY_DIRECTORY_ENTRIES {
            return Err(HostError::UnsupportedFile("The recovery directory exceeds its entry limit; its files were preserved.".into()));
        }
        let entry = entry?;
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        };
        if !file_type.is_file() { continue; }
        let Ok(name) = entry.file_name().into_string() else { continue; };
        if let Some((timestamp, hash, path)) = recovery_name_parts(&name) {
            if path == encoded_path {
                matching.push((timestamp, hash.to_string(), name, entry.path()));
            }
        }
    }
    matching.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| right.2.cmp(&left.2)));
    Ok(matching)
}

/// Higher-priority automatic versions survive when the budget is exceeded.
/// Manual checkpoints and restore protections live outside this budget. Keep the
/// latest eight first, then give unbracketed work priority over work between two
/// explicit checkpoints. Each group retains progressively wider UTC buckets.
fn automatic_recovery_priority_ids(entries: &[(u64, String)], manual_checkpoint_times: &[u64]) -> Vec<String> {
    let mut ordered = entries.to_vec();
    ordered.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| right.1.cmp(&left.1)));
    let boundaries = manual_checkpoint_times.iter().min().zip(manual_checkpoint_times.iter().max())
        .filter(|(first, last)| first < last);
    let is_bracketed = |timestamp: u64| boundaries.is_some_and(|(first, last)| *first < timestamp && timestamp < *last);
    let mut selected = HashSet::new();
    let mut result = Vec::new();
    let mut keep = |id: &str| {
        if selected.insert(id.to_string()) { result.push(id.to_string()); }
    };
    for (_, id) in ordered.iter().take(KEEP_RECENT_RECOVERIES) { keep(id); }
    for bracketed in [false, true] {
        let group = ordered.iter().filter(|(timestamp, _)| is_bracketed(*timestamp) == bracketed).collect::<Vec<_>>();
        for (width, count) in [(5 * 60 * 1000_u64, 12_usize), (60 * 60 * 1000, 24), (24 * 60 * 60 * 1000, 56)] {
            let mut buckets = HashSet::new();
            for (timestamp, id) in &group {
                if buckets.insert(*timestamp / width) {
                    keep(id);
                    if buckets.len() >= count { break; }
                }
            }
        }
        for (_, id) in group { keep(id); }
    }
    result
}

fn recovery_archive_retention(root: &Path, relative: &str) -> Result<(Vec<u64>, HashSet<String>), HostError> {
    let root_string = root.to_str().ok_or_else(|| HostError::InvalidPath("The project path cannot be represented as UTF-8.".into()))?;
    let saved = recovery_archive::list_saved_versions(root_string, relative)?;
    let checkpoints = saved.iter().filter(|version| version.kind == "manual")
        .map(|version| version.original_saved_at_millis.unwrap_or(version.saved_at_millis)).collect();
    let protected = saved.iter().filter_map(|version| version.restored_from_id.as_deref())
        .map(|id| id.strip_prefix("disk:").unwrap_or(id).to_string()).collect();
    Ok((checkpoints, protected))
}

fn create_recovery(root: &Path, relative: &str, previous: &[u8]) -> Result<String, HostError> {
    create_recovery_at(root, relative, previous, None)
}

/// `earlier_capture_time` is used only for an old disk state when the incoming
/// source was already captured during continuous typing. It must remain before
/// that newer source in the timeline, rather than looking like another edit.
fn create_recovery_at(root: &Path, relative: &str, previous: &[u8], earlier_capture_time: Option<u64>) -> Result<String, HostError> {
    if previous.len() as u64 > MAX_RECOVERY_SOURCE_BYTES {
        return Err(HostError::UnsupportedFile("The manuscript safety copy exceeds the 5 MiB recovery limit; earlier versions were preserved.".into()));
    }
    let (directory, relative) = recovery_document_directory(root, relative)?;
    fs::create_dir_all(&directory)?;
    let identity_path = directory.join("document.json");
    if let Some(bytes) = recovery_regular_bytes(&identity_path, 16 * 1024)? {
        let identity: RecoveryDocumentIdentity = serde_json::from_slice(&bytes).map_err(|_| HostError::InvalidProject("Invalid recovery document identity; its files were preserved.".into()))?;
        if identity.schema_version != 1 || identity.document_path != relative {
            return Err(HostError::InvalidProject("The recovery directory belongs to another document; its files were preserved.".into()));
        }
    } else {
        let identity = RecoveryDocumentIdentity { schema_version: 1, document_path: relative.clone() };
        write_atomic(&identity_path, &serde_json::to_vec(&identity).map_err(|error| HostError::Io(error.to_string()))?, false)?;
    }
    let suffix = relative.replace(['/', '\\'], "__");
    let existing = recovery_directory_entries(&directory, &suffix)?;
    let hash = source_hash(previous);
    if earlier_capture_time.is_some() {
        // The old disk state may already be represented by an earlier version.
        // Reuse it without moving its date or creating a misleading new event.
        for (_, recorded_hash, _, candidate) in &existing {
            if recorded_hash == hash.trim_start_matches("fnv1a:")
                && matches!(recovery_regular_bytes(candidate, MAX_RECOVERY_SOURCE_BYTES), Ok(Some(bytes)) if bytes == previous) {
                return Ok(slash_path(candidate.strip_prefix(root).map_err(|_| HostError::InvalidPath("Recovery entry escaped its project.".into()))?));
            }
        }
    }
    if let Some((_, _, _, latest)) = existing.first() {
        if matches!(recovery_regular_bytes(latest, MAX_RECOVERY_SOURCE_BYTES), Ok(Some(bytes)) if bytes == previous) {
            return Ok(slash_path(latest.strip_prefix(root).map_err(|_| HostError::InvalidPath("Recovery entry escaped its project.".into()))?));
        }
    }
    let protection = recovery_regular_bytes(&directory.join("restore-protection.json"), 16 * 1024)?
        .map(|bytes| serde_json::from_slice::<RecoveryRestoreProtection>(&bytes).map_err(|_| HostError::InvalidProject("Invalid recovery restore protection; its files were preserved.".into())))
        .transpose()?;
    if protection.as_ref().is_some_and(|value| value.schema_version != 1) {
        return Err(HostError::InvalidProject("Unsupported recovery restore protection; its files were preserved.".into()));
    }
    // When pruning could be needed, inspect checkpoint metadata before publishing
    // anything. Invalid archives must never cause an automatic pass to discard
    // earlier versions. Small histories avoid scanning the explicit archive.
    let (manual_checkpoints, mut protected_ids) = if existing.len() >= MAX_RECOVERY_FILES {
        recovery_archive_retention(root, &relative)?
    } else { (Vec::new(), HashSet::new()) };
    if let Some(protection) = &protection {
        protected_ids.insert(protection.recovery_id.clone());
        if let Some(id) = &protection.current_recovery_id { protected_ids.insert(id.clone()); }
    }
    // Preserve capture order if the wall clock moves backwards or two saves
    // happen in the same millisecond.
    let mut timestamp = earlier_capture_time.unwrap_or_else(|| now_millis().max(existing.first().map(|entry| entry.0.saturating_add(1)).unwrap_or(0)));
    if timestamp == 0 || timestamp > 8_640_000_000_000_000 {
        return Err(HostError::UnsupportedFile("The automatic-version timestamp exceeds its supported range; earlier versions were preserved.".into()));
    }
    let path = loop {
        let candidate = directory.join(recovery_filename(&relative, &hash, timestamp));
        match fs::symlink_metadata(&candidate) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break candidate,
            Err(error) => return Err(error.into()),
            Ok(_) => {
                timestamp = if earlier_capture_time.is_some() { timestamp.saturating_sub(1) } else { timestamp.saturating_add(1) };
                if timestamp == 0 || timestamp > 8_640_000_000_000_000 {
                    return Err(HostError::UnsupportedFile("A distinct automatic-version timestamp could not be assigned; earlier versions were preserved.".into()));
                }
            }
        }
    };
    write_atomic(&path, previous, false)?;
    let committed = recovery_regular_bytes(&path, MAX_RECOVERY_SOURCE_BYTES)?
        .ok_or_else(|| HostError::NotFound("The automatic manuscript version disappeared before retention could be applied; earlier versions were preserved.".into()))?;
    if committed != previous {
        return Err(HostError::Conflict("The automatic manuscript version could not be verified; earlier versions were preserved.".into()));
    }

    let matching = recovery_directory_entries(&directory, &suffix)?;
    let automatic = matching.iter().filter_map(|(timestamp, _, _, candidate)| {
        let id = slash_path(candidate.strip_prefix(root).ok()?);
        (!protected_ids.contains(&id)).then_some((*timestamp, id))
    }).collect::<Vec<_>>();
    let priority = automatic_recovery_priority_ids(&automatic, &manual_checkpoints);
    let mut retained = priority.iter().take(MAX_RECOVERY_FILES).cloned().collect::<HashSet<_>>();
    let new_id = slash_path(path.strip_prefix(root).map_err(|_| HostError::InvalidPath("Recovery entry escaped its project.".into()))?);
    // The newly protected pre-write state must survive this save, even when its
    // historical timestamp falls outside the ordinary temporal representatives.
    if !protected_ids.contains(&new_id) && !retained.contains(&new_id) {
        if retained.len() >= MAX_RECOVERY_FILES {
            if let Some(last) = priority.iter().take(MAX_RECOVERY_FILES).last() { retained.remove(last); }
        }
        retained.insert(new_id);
    }
    for (_, hash, _, old) in matching {
        let Some(relative) = old.strip_prefix(root).ok() else { continue; };
        let id = slash_path(relative);
        if old == path || protected_ids.contains(&id) || retained.contains(&id) { continue; }
        // Preserve entries whose contents cannot be verified, including files
        // changed externally and files that exceed the recovery size bound.
        if matches!(recovery_regular_bytes(&old, MAX_RECOVERY_SOURCE_BYTES), Ok(Some(bytes)) if source_hash(&bytes).trim_start_matches("fnv1a:") == hash && std::str::from_utf8(&bytes).is_ok()) {
            let _ = fs::remove_file(old);
        }
    }
    Ok(path
        .strip_prefix(root)
        .map(slash_path)
        .unwrap_or_else(|_| path.to_string_lossy().into_owned()))
}

fn list_document_recoveries_impl(raw_root: &str, relative: &str) -> Result<Vec<DocumentRecoverySnapshot>, HostError> {
    let root = canonical_root(raw_root)?;
    let manuscript = contained_path(&root, relative)?;
    if !manuscript_extension(&manuscript) {
        return Err(HostError::UnsupportedFile("Recovery history is available only for Markdown and Quarto manuscripts.".into()));
    }
    let (directory, document_path) = recovery_document_directory(&root, relative)?;
    let encoded_path = document_path.replace(['/', '\\'], "__");
    let mut candidates = Vec::new();
    if let Some(bytes) = recovery_regular_bytes(&directory.join("document.json"), 16 * 1024)? {
        let identity: RecoveryDocumentIdentity = serde_json::from_slice(&bytes).map_err(|_| HostError::InvalidProject("Invalid recovery document identity; its files were preserved.".into()))?;
        if identity.schema_version != 1 || identity.document_path != document_path {
            return Err(HostError::InvalidProject("The recovery directory belongs to another document; its files were preserved.".into()));
        }
        candidates.extend(recovery_directory_entries(&directory, &encoded_path)?);
    }
    // Old flat backup names replaced both separators and literal '__' identically.
    // Only simple root filenames without that ambiguity can be attributed safely.
    if safe_relative(&document_path)?.components().count() == 1 && !document_path.contains("__") && !document_path.contains('\\') {
        let legacy_directory = contained_path(&root, ".draftmatter/recovery")?;
        candidates.extend(recovery_directory_entries(&legacy_directory, &document_path)?);
    }
    candidates.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| right.2.cmp(&left.2)));
    let mut snapshots = Vec::new();
    for (saved_at_millis, hash, _, path) in candidates {
        let bytes = match recovery_regular_bytes(&path, MAX_RECOVERY_SOURCE_BYTES) {
            Ok(Some(bytes)) => bytes,
            _ => continue,
        };
        if source_hash(&bytes).trim_start_matches("fnv1a:") != hash { continue; }
        let Ok(source) = String::from_utf8(bytes) else { continue; };
        if snapshots.iter().any(|snapshot: &DocumentRecoverySnapshot| snapshot.source == source) { continue; }
        snapshots.push(DocumentRecoverySnapshot {
            id: slash_path(path.strip_prefix(&root).map_err(|_| HostError::InvalidPath("Recovery entry escaped its project.".into()))?),
            document_path: document_path.clone(), source, saved_at_millis, ..Default::default()
        });
    }
    Ok(snapshots)
}

fn create_document_recovery_impl(raw_root: &str, relative: &str, content: &str, preserve_recovery_id: Option<&str>) -> Result<DocumentRecoverySnapshot, HostError> {
    if content.len() as u64 > MAX_RECOVERY_SOURCE_BYTES {
        return Err(HostError::UnsupportedFile("The manuscript safety copy exceeds the 5 MiB recovery limit; the current manuscript was not changed.".into()));
    }
    let root = canonical_root(raw_root)?;
    let manuscript = contained_path(&root, relative)?;
    if !manuscript_extension(&manuscript) {
        return Err(HostError::UnsupportedFile("A safety copy can be created only for Markdown and Quarto manuscripts.".into()));
    }
    if !manuscript.is_file() {
        return Err(HostError::NotFound("The active manuscript is no longer present in this project; keep or export the current editor copy before restoring.".into()));
    }
    let _project_guard = project_guard(&root)?;
    let (directory, document_path) = recovery_document_directory(&root, relative)?;
    if let Some(recovery_id) = preserve_recovery_id {
        if !list_document_recoveries_impl(raw_root, &document_path)?.iter().any(|entry| entry.id == recovery_id) {
            return Err(HostError::Conflict("The selected recovery version no longer belongs to this manuscript's readable history; the current manuscript was not changed.".into()));
        }
        fs::create_dir_all(&directory)?;
        let protection = RecoveryRestoreProtection { schema_version: 1, recovery_id: recovery_id.to_string(), current_recovery_id: None };
        write_atomic(&directory.join("restore-protection.json"), &serde_json::to_vec(&protection).map_err(|error| HostError::Io(error.to_string()))?, false)?;
    }
    let id = create_recovery(&root, &document_path, content.as_bytes())?;
    let recovery_path = contained_path(&root, &id)?;
    let verified = recovery_regular_bytes(&recovery_path, MAX_RECOVERY_SOURCE_BYTES)?
        .ok_or_else(|| HostError::NotFound("The manuscript safety copy disappeared before it could be verified; the current manuscript was not changed.".into()))?;
    if verified != content.as_bytes() {
        return Err(HostError::Conflict("The manuscript safety copy could not be verified; the current manuscript was not changed.".into()));
    }
    if let Some(recovery_id) = preserve_recovery_id {
        let protection = RecoveryRestoreProtection { schema_version: 1, recovery_id: recovery_id.to_string(), current_recovery_id: Some(id.clone()) };
        write_atomic(&directory.join("restore-protection.json"), &serde_json::to_vec(&protection).map_err(|error| HostError::Io(error.to_string()))?, false)?;
    }
    let saved_at_millis = recovery_path.file_name().and_then(OsStr::to_str)
        .and_then(recovery_name_parts).map(|(timestamp, _, _)| timestamp)
        .ok_or_else(|| HostError::InvalidProject("The manuscript safety copy has invalid identity metadata.".into()))?;
    Ok(DocumentRecoverySnapshot { id, document_path, source: content.to_string(), saved_at_millis, ..Default::default() })
}

fn save_document_impl(request: SaveDocumentRequest) -> Result<SaveDocumentResult, HostError> {
    save_document_impl_with_fault(request, false)
}

fn save_document_impl_with_fault(
    request: SaveDocumentRequest,
    fail_before_replace: bool,
) -> Result<SaveDocumentResult, HostError> {
    let root = canonical_root(&request.root)?;
    let _project_guard = project_guard(&root)?;
    let path = contained_path(&root, &request.path)?;
    if !manuscript_extension(&path) {
        return Err(HostError::UnsupportedFile(format!(
            "Only .md and .qmd manuscripts can be saved: {}",
            request.path
        )));
    }

    let previous = if path.exists() {
        fs::read(&path)?
    } else {
        Vec::new()
    };
    if let Some(expected) = request.expected_hash.as_deref() {
        let actual = source_hash(&previous);
        if actual != expected {
            return Err(HostError::Conflict(format!(
                "{} changed outside DraftMatter (expected {expected}, found {actual}).",
                request.path
            )));
        }
    }

    let recovery_path = if previous.is_empty() {
        None
    } else {
        // A deadline capture can already represent edits newer than the disk
        // source, even when typing continued after that checkpoint. Date the
        // pre-write copy by its disk modification time in that case, keeping the
        // old A before the pending B/C states rather than inventing a return to A.
        let earlier_capture_time = if previous != request.content.as_bytes() {
            let (directory, relative) = recovery_document_directory(&root, &request.path)?;
            let entries = recovery_directory_entries(&directory, &relative.replace(['/', '\\'], "__"))?;
            let disk_modified = fs::metadata(&path).ok().map(|metadata| modified_ms(&metadata)).filter(|time| *time > 0);
            entries.first().and_then(|(timestamp, hash, _, latest)| {
                disk_modified.filter(|modified| *modified < *timestamp).and_then(|modified| {
                    matches!(recovery_regular_bytes(latest, MAX_RECOVERY_SOURCE_BYTES), Ok(Some(bytes)) if bytes != previous && source_hash(&bytes).trim_start_matches("fnv1a:") == hash && std::str::from_utf8(&bytes).is_ok())
                        .then_some(modified)
                })
            })
        } else { None };
        Some(create_recovery_at(&root, &request.path, &previous, earlier_capture_time)?)
    };
    write_atomic(&path, request.content.as_bytes(), fail_before_replace)?;
    // A protection marker survives failed replacement. Cleanup after a committed
    // save is best-effort: extra retention must not report that the save failed.
    if let Ok((directory, _)) = recovery_document_directory(&root, &request.path) {
        let _ = fs::remove_file(directory.join("restore-protection.json"));
    }
    Ok(SaveDocumentResult {
        path: request.path,
        hash: source_hash(request.content.as_bytes()),
        bytes: request.content.len() as u64,
        recovery_path,
    })
}

fn document_status_impl(
    raw_root: &str,
    relative: &str,
    expected_hash: &str,
) -> Result<DocumentStatus, HostError> {
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let path = contained_path(&root, relative)?;
    if path.exists() {
        let document = read_document_impl(raw_root, relative)?;
        return if document.hash == expected_hash {
            Ok(DocumentStatus::Current {
                hash: document.hash,
                modified_ms: document.modified_ms,
            })
        } else {
            Ok(DocumentStatus::Modified {
                hash: document.hash,
                modified_ms: document.modified_ms,
            })
        };
    }

    let mut documents = Vec::new();
    let mut bibliographies = Vec::new();
    discover_entries(&root, &root, 0, &mut documents, &mut bibliographies)?;
    if let Some(entry) = documents
        .into_iter()
        .find(|entry| entry.hash == expected_hash)
    {
        return Ok(DocumentStatus::Renamed {
            path: entry.path,
            hash: entry.hash,
            modified_ms: entry.modified_ms,
        });
    }
    Ok(DocumentStatus::Deleted)
}

fn set_main_document_impl(
    raw_root: &str,
    relative: &str,
    renamed_from: Option<&str>,
) -> Result<ProjectSnapshot, HostError> {
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let path = contained_path(&root, relative)?;
    if !path.is_file() || !manuscript_extension(&path) {
        return Err(HostError::NotFound(format!(
            "The main manuscript was not found: {relative}"
        )));
    }
    let mut snapshot = open_project_impl(raw_root)?;
    let config = &mut snapshot.config;
    if config.main_document != relative {
        if let Some(previous) = renamed_from {
            if previous != config.main_document && !config.main_document.is_empty() {
                return Err(HostError::Conflict("The active manuscript changed before its rename could be saved.".into()));
            }
        } else {
            // A collaboration room belongs to the selected paper within the folder.
            if let Some(link) = config.collaboration.take() {
                config.other_manuscript_links.insert(config.main_document.clone(), link);
            }
            config.collaboration = config.other_manuscript_links.remove(relative);
        }
        config.main_document = relative.to_string();
    }
    persist_config(&root, config)?;
    Ok(snapshot)
}

fn set_citation_preferences_impl(
    raw_root: &str,
    style: &str,
    locale: &str,
) -> Result<ProjectSnapshot, HostError> {
    validate_citation_preferences(style, locale)?;
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let mut snapshot = open_project_impl(raw_root)?;
    snapshot.config.citation_style = style.to_string();
    snapshot.config.citation_locale = locale.to_string();
    persist_config(&root, &snapshot.config)?;
    open_project_impl(raw_root)
}

fn set_execution_preferences_impl(
    raw_root: &str,
    preferences: ProjectExecutionPreferences,
) -> Result<ProjectSnapshot, HostError> {
    validate_execution_preferences(&preferences)?;
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let mut snapshot = open_project_impl(raw_root)?;
    snapshot.config.execution = preferences;
    persist_config(&root, &snapshot.config)?;
    open_project_impl(raw_root)
}

fn set_collaboration_link_impl(
    raw_root: &str,
    link: Option<ProjectCollaborationLink>,
) -> Result<ProjectSnapshot, HostError> {
    if let Some(value) = &link {
        validate_collaboration_link(value)?;
    }
    let root = canonical_root(raw_root)?;
    let _project_guard = project_guard(&root)?;
    let mut snapshot = open_project_impl(raw_root)?;
    snapshot.config.collaboration = link;
    persist_config(&root, &snapshot.config)?;
    open_project_impl(raw_root)
}

#[derive(Debug)]
struct ZoteroHttpResponse {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl ZoteroHttpResponse {
    fn header(&self, name: &str) -> Option<String> {
        self.headers
            .iter()
            .find(|(candidate, _)| candidate.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.clone())
    }
}

#[derive(Debug, Deserialize)]
struct RawZoteroItem {
    key: String,
    #[serde(default)]
    version: u64,
    data: RawZoteroData,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RawZoteroData {
    #[serde(default)]
    item_type: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    creators: Vec<ZoteroCreator>,
    date: Option<String>,
    publication_title: Option<String>,
    #[serde(rename = "DOI")]
    doi: Option<String>,
    url: Option<String>,
    extra: Option<String>,
    citation_key: Option<String>,
    filename: Option<String>,
    content_type: Option<String>,
}

fn integration_error(message: impl Into<String>) -> HostError {
    HostError::Integration(message.into())
}

fn decode_chunked(body: &[u8]) -> Result<Vec<u8>, HostError> {
    let mut decoded = Vec::new();
    let mut cursor = 0;
    loop {
        let line_end = body[cursor..]
            .windows(2)
            .position(|window| window == b"\r\n")
            .map(|offset| cursor + offset)
            .ok_or_else(|| integration_error("Zotero returned malformed chunked data."))?;
        let size_source = std::str::from_utf8(&body[cursor..line_end])
            .map_err(|_| integration_error("Zotero returned an invalid chunk size."))?;
        let size = usize::from_str_radix(size_source.split(';').next().unwrap_or_default(), 16)
            .map_err(|_| integration_error("Zotero returned an invalid chunk size."))?;
        cursor = line_end + 2;
        if size == 0 {
            break;
        }
        if cursor + size + 2 > body.len() {
            return Err(integration_error(
                "Zotero closed an incomplete chunked response.",
            ));
        }
        decoded.extend_from_slice(&body[cursor..cursor + size]);
        cursor += size;
        if &body[cursor..cursor + 2] != b"\r\n" {
            return Err(integration_error(
                "Zotero returned malformed chunk delimiters.",
            ));
        }
        cursor += 2;
        if decoded.len() as u64 > MAX_ZOTERO_RESPONSE_BYTES {
            return Err(integration_error(
                "Zotero search results exceeded the 4 MB safety limit.",
            ));
        }
    }
    Ok(decoded)
}

fn zotero_request_at(address: SocketAddr, path: &str) -> Result<ZoteroHttpResponse, HostError> {
    if !path.starts_with("/api/") && path != "/api/" {
        return Err(integration_error(
            "Only Zotero's read-only local API routes are allowed.",
        ));
    }
    let mut stream =
        TcpStream::connect_timeout(&address, Duration::from_millis(350)).map_err(|_| {
            integration_error(
                "Zotero local API is unavailable. Open Zotero and enable its local API.",
            )
        })?;
    stream
        .set_read_timeout(Some(Duration::from_secs(2)))
        .map_err(HostError::from)?;
    stream
        .set_write_timeout(Some(Duration::from_secs(1)))
        .map_err(HostError::from)?;
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAccept: application/json\r\nZotero-API-Version: 3\r\nConnection: close\r\n\r\n",
        address.port()
    );
    stream.write_all(request.as_bytes())?;
    stream.flush()?;

    let mut bytes = Vec::new();
    stream
        .take(MAX_ZOTERO_RESPONSE_BYTES + 64 * 1024 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_ZOTERO_RESPONSE_BYTES + 64 * 1024 {
        return Err(integration_error(
            "Zotero response exceeded the 4 MB safety limit.",
        ));
    }
    let header_end = bytes
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or_else(|| integration_error("Zotero returned a malformed HTTP response."))?;
    let header_source = std::str::from_utf8(&bytes[..header_end])
        .map_err(|_| integration_error("Zotero returned invalid HTTP headers."))?;
    let mut lines = header_source.split("\r\n");
    let status = lines
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or_else(|| integration_error("Zotero returned an invalid HTTP status."))?;
    let headers = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim().to_string(), value.trim().to_string()))
        .collect::<Vec<_>>();
    let raw_body = &bytes[header_end + 4..];
    let chunked = headers.iter().any(|(name, value)| {
        name.eq_ignore_ascii_case("transfer-encoding")
            && value.to_ascii_lowercase().contains("chunked")
    });
    let body = if chunked {
        decode_chunked(raw_body)?
    } else {
        raw_body.to_vec()
    };
    if body.len() as u64 > MAX_ZOTERO_RESPONSE_BYTES {
        return Err(integration_error(
            "Zotero response exceeded the 4 MB safety limit.",
        ));
    }
    Ok(ZoteroHttpResponse {
        status,
        headers,
        body,
    })
}

fn zotero_address() -> SocketAddr {
    SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, ZOTERO_PORT))
}

fn percent_encode_query(value: &str) -> String {
    value
        .as_bytes()
        .iter()
        .map(|byte| match *byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                char::from(*byte).to_string()
            }
            other => format!("%{other:02X}"),
        })
        .collect()
}

fn scholar_search_url(query: &str) -> Result<String, HostError> {
    let query = query.trim();
    if query.is_empty() || query.len() > 512 {
        return Err(HostError::Integration(
            "Google Scholar search needs an explicit query of at most 512 bytes.".to_string(),
        ));
    }
    Ok(format!(
        "https://scholar.google.com/scholar?q={}",
        percent_encode_query(query)
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum CitationLinkKind {
    Doi,
    RecordUrl,
    ZoteroItem,
    ZoteroAttachment,
}

fn valid_zotero_item_key(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric())
}

fn citation_record_url(value: &str) -> Result<String, HostError> {
    let url = value.trim();
    if url.is_empty()
        || url.len() > 2_048
        || url
            .chars()
            .any(|character| character.is_control() || character.is_whitespace() || character == '\\')
    {
        return Err(HostError::Integration(
            "The citation source URL is not safe to open.".to_string(),
        ));
    }
    let scheme_end = url.find("://").ok_or_else(|| {
        HostError::Integration("Citation source links must use HTTP or HTTPS.".to_string())
    })?;
    let scheme = &url[..scheme_end];
    if !scheme.eq_ignore_ascii_case("https") && !scheme.eq_ignore_ascii_case("http") {
        return Err(HostError::Integration(
            "Citation source links must use HTTP or HTTPS.".to_string(),
        ));
    }
    let remainder = &url[scheme_end + 3..];
    let authority_end = remainder
        .find(|character| matches!(character, '/' | '?' | '#'))
        .unwrap_or(remainder.len());
    let authority = &remainder[..authority_end];
    if authority.is_empty()
        || authority.contains('@')
        || !authority.chars().any(|character| character.is_ascii_alphanumeric())
    {
        return Err(HostError::Integration(
            "Citation source links cannot contain embedded credentials or an empty host."
                .to_string(),
        ));
    }
    Ok(url.to_string())
}

fn citation_link_url(kind: CitationLinkKind, value: &str) -> Result<String, HostError> {
    match kind {
        CitationLinkKind::Doi => doi_csl_request_url(value).map_err(|error| {
            HostError::Integration(format!("Could not open the citation DOI: {}", error.message))
        }),
        CitationLinkKind::RecordUrl => citation_record_url(value),
        CitationLinkKind::ZoteroItem => {
            let item_key = value.trim();
            if !valid_zotero_item_key(item_key) {
                return Err(HostError::Integration(
                    "The citation does not contain a valid Zotero item identity.".to_string(),
                ));
            }
            Ok(format!("zotero://select/library/items/{item_key}"))
        }
        CitationLinkKind::ZoteroAttachment => {
            let item_key = value.trim();
            if !valid_zotero_item_key(item_key) {
                return Err(HostError::Integration(
                    "The citation does not contain a valid Zotero attachment identity."
                        .to_string(),
                ));
            }
            Ok(format!("zotero://open-pdf/library/items/{item_key}"))
        }
    }
}

fn zotero_status_impl() -> ZoteroStatus {
    zotero_status_at(zotero_address())
}

fn zotero_status_at(address: SocketAddr) -> ZoteroStatus {
    match zotero_request_at(address, "/api/") {
        Ok(response) if (200..300).contains(&response.status) => {
            let value = serde_json::from_slice::<serde_json::Value>(&response.body).ok();
            ZoteroStatus {
                available: true,
                zotero_version: value
                    .as_ref()
                    .and_then(|candidate| candidate.get("version"))
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_string),
                api_version: response.header("Zotero-API-Version"),
                schema_version: response.header("Zotero-Schema-Version"),
                message: None,
            }
        }
        Ok(response) => ZoteroStatus {
            available: false,
            zotero_version: None,
            api_version: response.header("Zotero-API-Version"),
            schema_version: response.header("Zotero-Schema-Version"),
            message: Some(format!(
                "Zotero local API returned HTTP {}.",
                response.status
            )),
        },
        Err(error) => ZoteroStatus {
            available: false,
            zotero_version: None,
            api_version: None,
            schema_version: None,
            message: Some(error.to_string()),
        },
    }
}

fn zotero_search_impl(query: &str, limit: u8) -> Result<ZoteroSearchResult, HostError> {
    zotero_search_at(zotero_address(), query, limit)
}

fn zotero_search_at(
    address: SocketAddr,
    query: &str,
    limit: u8,
) -> Result<ZoteroSearchResult, HostError> {
    let limit = limit.clamp(1, 50);
    let query = percent_encode_query(query.trim());
    let path = if query.is_empty() {
        format!("/api/users/0/items/top?limit={limit}&sort=dateModified&direction=desc")
    } else {
        format!("/api/users/0/items/top?q={query}&limit={limit}")
    };
    let response = zotero_request_at(address, &path)?;
    if !(200..300).contains(&response.status) {
        return Err(integration_error(format!(
            "Zotero search returned HTTP {}.",
            response.status
        )));
    }
    let raw = serde_json::from_slice::<Vec<RawZoteroItem>>(&response.body).map_err(|error| {
        integration_error(format!("Zotero returned unreadable item data: {error}"))
    })?;
    let items = raw
        .into_iter()
        .filter(|item| {
            !matches!(
                item.data.item_type.as_str(),
                "attachment" | "note" | "annotation"
            )
        })
        .map(|item| ZoteroItem {
            item_key: item.key,
            version: item.version,
            item_type: item.data.item_type,
            title: item.data.title,
            creators: item.data.creators,
            date: item.data.date,
            publication_title: item.data.publication_title,
            doi: item.data.doi,
            url: item.data.url,
            extra: item.data.extra,
            citation_key: item.data.citation_key,
        })
        .collect();
    Ok(ZoteroSearchResult {
        items,
        library_version: response.header("Last-Modified-Version"),
        api_version: response.header("Zotero-API-Version"),
        schema_version: response.header("Zotero-Schema-Version"),
    })
}

fn zotero_item_attachments_impl(item_key: &str) -> Result<Vec<ZoteroAttachment>, HostError> {
    zotero_item_attachments_at(zotero_address(), item_key)
}

fn zotero_item_attachments_at(
    address: SocketAddr,
    item_key: &str,
) -> Result<Vec<ZoteroAttachment>, HostError> {
    let item_key = item_key.trim();
    if !valid_zotero_item_key(item_key) {
        return Err(integration_error(
            "Zotero attachment lookup requires a valid item key.",
        ));
    }
    let path = format!(
        "/api/users/0/items/{item_key}/children?itemType=attachment&limit=25"
    );
    let response = zotero_request_at(address, &path)?;
    if !(200..300).contains(&response.status) {
        return Err(integration_error(format!(
            "Zotero attachment lookup returned HTTP {}.",
            response.status
        )));
    }
    let raw = serde_json::from_slice::<Vec<RawZoteroItem>>(&response.body).map_err(|error| {
        integration_error(format!("Zotero returned unreadable attachment data: {error}"))
    })?;
    Ok(raw
        .into_iter()
        .filter(|item| item.data.item_type == "attachment")
        .map(|item| ZoteroAttachment {
            item_key: item.key,
            title: if item.data.title.trim().is_empty() {
                item.data
                    .filename
                    .clone()
                    .unwrap_or_else(|| "Zotero attachment".to_string())
            } else {
                item.data.title
            },
            filename: item.data.filename,
            content_type: item.data.content_type,
        })
        .collect())
}

fn crossref_error(kind: &str, message: impl Into<String>) -> CrossrefCommandError {
    CrossrefCommandError {
        kind: kind.to_string(),
        message: message.into(),
        retry_after_ms: None,
    }
}

fn valid_doi(value: &str) -> bool {
    let doi = value.trim();
    let Some((registrant, suffix)) = doi.split_once('/') else {
        return false;
    };
    registrant.starts_with("10.")
        && (7..=12).contains(&registrant.len())
        && registrant[3..]
            .chars()
            .all(|character| character.is_ascii_digit())
        && !suffix.is_empty()
        && !suffix.chars().any(char::is_whitespace)
}

fn valid_crossref_date(value: &str) -> bool {
    value.len() == 10
        && value.as_bytes()[4] == b'-'
        && value.as_bytes()[7] == b'-'
        && value
            .chars()
            .enumerate()
            .all(|(index, character)| matches!(index, 4 | 7) || character.is_ascii_digit())
}

fn valid_crossref_mailto(value: &str) -> bool {
    value.len() <= 254
        && !value.chars().any(char::is_whitespace)
        && value
            .split_once('@')
            .is_some_and(|(local, domain)| !local.is_empty() && domain.contains('.'))
}

fn crossref_request_parts(
    request: &CrossrefSearchRequest,
) -> Result<(String, Vec<(&'static str, String)>), CrossrefCommandError> {
    crossref_request_parts_with_mailto(request, CROSSREF_MAILTO)
}

fn crossref_request_parts_with_mailto(
    request: &CrossrefSearchRequest,
    maintainer_email: Option<&str>,
) -> Result<(String, Vec<(&'static str, String)>), CrossrefCommandError> {
    let mailto = maintainer_email.filter(|value| valid_crossref_mailto(value));
    if let Some(doi) = request.doi.as_deref() {
        if request.bibliographic.is_some()
            || request.author.is_some()
            || request.title.is_some()
            || request.from_publication_date.is_some()
            || request.until_publication_date.is_some()
        {
            return Err(crossref_error(
                "invalid-request",
                "A DOI lookup cannot include general Crossref query fields.",
            ));
        }
        let normalized = doi
            .trim()
            .strip_prefix("https://doi.org/")
            .unwrap_or(doi.trim())
            .to_ascii_lowercase();
        if normalized.len() > 512 || !valid_doi(&normalized) {
            return Err(crossref_error("invalid-request", "The DOI is not valid."));
        }
        return Ok((
            format!("{CROSSREF_WORKS_URL}/{}", percent_encode_query(&normalized)),
            mailto
                .map(|value| vec![("mailto", value.to_string())])
                .unwrap_or_default(),
        ));
    }

    let bibliographic = request
        .bibliographic
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let author = request
        .author
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let title = request
        .title
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if bibliographic.is_none() && (author.is_none() || title.is_none()) {
        return Err(crossref_error(
            "invalid-request",
            "Crossref search needs a bibliographic query or both author and title fields.",
        ));
    }
    if bibliographic.is_some_and(|value| value.len() > 512)
        || author.is_some_and(|value| value.len() > 128)
        || title.is_some_and(|value| value.len() > 512)
    {
        return Err(crossref_error(
            "invalid-request",
            "The Crossref query exceeds the bounded field length.",
        ));
    }
    for date in [
        request.from_publication_date.as_deref(),
        request.until_publication_date.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        if !valid_crossref_date(date) {
            return Err(crossref_error(
                "invalid-request",
                "Crossref publication dates must use YYYY-MM-DD.",
            ));
        }
    }

    let mut query = vec![
        ("rows", "20".to_string()),
        (
            "select",
            "DOI,title,author,published,container-title,type,URL,score".to_string(),
        ),
    ];
    if let Some(value) = mailto {
        query.push(("mailto", value.to_string()));
    }
    if let Some(value) = bibliographic {
        query.push(("query.bibliographic", value.to_string()));
    }
    if let Some(value) = author {
        query.push(("query.author", value.to_string()));
    }
    if let Some(value) = title {
        query.push(("query.title", value.to_string()));
    }
    let dates = match (
        request.from_publication_date.as_deref(),
        request.until_publication_date.as_deref(),
    ) {
        (Some(from), Some(until)) => Some(format!("from-pub-date:{from},until-pub-date:{until}")),
        (Some(from), None) => Some(format!("from-pub-date:{from}")),
        (None, Some(until)) => Some(format!("until-pub-date:{until}")),
        (None, None) => None,
    };
    if let Some(filter) = dates {
        query.push(("filter", filter));
    }
    Ok((CROSSREF_WORKS_URL.to_string(), query))
}

fn crossref_string(value: &serde_json::Value, key: &str) -> Option<String> {
    let field = value.get(key)?;
    field
        .as_str()
        .or_else(|| field.as_array()?.first()?.as_str())
        .map(str::to_string)
}

fn crossref_work(value: &serde_json::Value) -> CrossrefWork {
    let authors = value
        .get("author")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|author| {
            let family = author.get("family")?.as_str()?.trim();
            if family.is_empty() {
                return None;
            }
            Some(CrossrefAuthor {
                family: family.to_string(),
                given: author
                    .get("given")
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_string),
            })
        })
        .collect();
    let year = value
        .get("published")
        .and_then(|published| published.get("date-parts"))
        .and_then(serde_json::Value::as_array)
        .and_then(|parts| parts.first())
        .and_then(serde_json::Value::as_array)
        .and_then(|date| date.first())
        .and_then(serde_json::Value::as_u64);
    CrossrefWork {
        doi: crossref_string(value, "DOI").unwrap_or_default(),
        title: crossref_string(value, "title").unwrap_or_else(|| "Untitled record".to_string()),
        authors,
        year,
        container: crossref_string(value, "container-title"),
        work_type: crossref_string(value, "type").unwrap_or_else(|| "article".to_string()),
        url: crossref_string(value, "URL"),
        provider_score: value.get("score").and_then(serde_json::Value::as_f64),
    }
}

fn parse_crossref_response(body: &[u8]) -> Result<CrossrefSearchResponse, CrossrefCommandError> {
    let root = serde_json::from_slice::<serde_json::Value>(body).map_err(|error| {
        crossref_error(
            "invalid-response",
            format!("Crossref returned unreadable JSON: {error}"),
        )
    })?;
    let message = root.get("message").ok_or_else(|| {
        crossref_error(
            "invalid-response",
            "Crossref response has no message object.",
        )
    })?;
    let works = if let Some(items) = message.get("items").and_then(serde_json::Value::as_array) {
        items.iter().take(20).map(crossref_work).collect()
    } else if message.is_object() {
        vec![crossref_work(message)]
    } else {
        return Err(crossref_error(
            "invalid-response",
            "Crossref response has an invalid message shape.",
        ));
    };
    Ok(CrossrefSearchResponse { works })
}

fn crossref_search_impl(
    request: CrossrefSearchRequest,
) -> Result<CrossrefSearchResponse, CrossrefCommandError> {
    let (url, query) = crossref_request_parts(&request)?;
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(4))
        .timeout_read(Duration::from_secs(8))
        .build();
    let mut http = agent
        .get(&url)
        .set("Accept", "application/json")
        .set("User-Agent", CROSSREF_USER_AGENT);
    for (name, value) in &query {
        http = http.query(name, value);
    }
    let response = http.call().map_err(|error| match error {
        ureq::Error::Status(429, response) => {
            let retry_after_ms = response
                .header("Retry-After")
                .and_then(|value| value.parse::<u64>().ok())
                .map(|seconds| seconds.saturating_mul(1_000))
                .or(Some(1_000));
            CrossrefCommandError {
                kind: "rate-limit".to_string(),
                message: "Crossref is rate-limiting requests.".to_string(),
                retry_after_ms,
            }
        }
        ureq::Error::Status(status, _) if (500..=599).contains(&status) => CrossrefCommandError {
            kind: "http".to_string(),
            message: format!("Crossref search returned HTTP {status}."),
            retry_after_ms: Some(1_000),
        },
        ureq::Error::Status(status, _) => {
            crossref_error("http", format!("Crossref search returned HTTP {status}."))
        }
        ureq::Error::Transport(_) => crossref_error(
            "offline",
            "Crossref is unavailable. Check the network connection and retry.",
        ),
    })?;
    let mut body = Vec::new();
    response
        .into_reader()
        .take(MAX_CROSSREF_RESPONSE_BYTES + 1)
        .read_to_end(&mut body)
        .map_err(|error| crossref_error("offline", format!("Crossref response failed: {error}")))?;
    if body.len() as u64 > MAX_CROSSREF_RESPONSE_BYTES {
        return Err(crossref_error(
            "invalid-response",
            "Crossref response exceeded the 4 MB safety limit.",
        ));
    }
    parse_crossref_response(&body)
}

fn doi_csl_request_url(doi: &str) -> Result<String, CrossrefCommandError> {
    let normalized = doi
        .trim()
        .strip_prefix("https://doi.org/")
        .unwrap_or(doi.trim())
        .to_ascii_lowercase();
    if normalized.len() > 512 || !valid_doi(&normalized) {
        return Err(crossref_error("invalid-request", "The DOI is not valid."));
    }
    Ok(format!(
        "{DOI_RESOLVER_URL}/{}",
        percent_encode_query(&normalized)
    ))
}

fn parse_doi_csl_response(body: &[u8]) -> Result<serde_json::Value, CrossrefCommandError> {
    let value = serde_json::from_slice::<serde_json::Value>(body).map_err(|error| {
        crossref_error(
            "invalid-response",
            format!("The DOI resolver returned unreadable CSL JSON: {error}"),
        )
    })?;
    if !value.is_object() {
        return Err(crossref_error(
            "invalid-response",
            "The DOI resolver did not return a CSL JSON object.",
        ));
    }
    Ok(value)
}

fn resolve_doi_csl_impl(doi: &str) -> Result<serde_json::Value, CrossrefCommandError> {
    let url = doi_csl_request_url(doi)?;
    let response = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(4))
        .timeout_read(Duration::from_secs(8))
        .build()
        .get(&url)
        .set("Accept", "application/vnd.citationstyles.csl+json")
        .set("User-Agent", CROSSREF_USER_AGENT)
        .call()
        .map_err(|error| match error {
            ureq::Error::Status(429, _) => CrossrefCommandError {
                kind: "rate-limit".to_string(),
                message: "The DOI resolver is rate-limiting requests.".to_string(),
                retry_after_ms: Some(1_000),
            },
            ureq::Error::Status(status, _) => crossref_error(
                "http",
                format!("DOI metadata resolution returned HTTP {status}."),
            ),
            ureq::Error::Transport(_) => crossref_error(
                "offline",
                "DOI metadata resolution is unavailable. Check the network connection and retry.",
            ),
        })?;
    let mut body = Vec::new();
    response
        .into_reader()
        .take(MAX_CROSSREF_RESPONSE_BYTES + 1)
        .read_to_end(&mut body)
        .map_err(|error| crossref_error("offline", format!("DOI metadata read failed: {error}")))?;
    if body.len() as u64 > MAX_CROSSREF_RESPONSE_BYTES {
        return Err(crossref_error(
            "invalid-response",
            "DOI metadata exceeded the 4 MB safety limit.",
        ));
    }
    parse_doi_csl_response(&body)
}

#[tauri::command]
fn open_project(root: String) -> Result<ProjectSnapshot, HostError> {
    open_project_impl(&root)
}

fn normalized_project_name(raw: &str) -> Result<String, HostError> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(HostError::InvalidProject(
            "Enter a name for the new DraftMatter project.".to_string(),
        ));
    }
    if name.chars().count() > 240 || name.chars().any(char::is_control) {
        return Err(HostError::InvalidProject(
            "Project names must be at most 240 characters and cannot contain control characters."
                .to_string(),
        ));
    }
    Ok(name.to_string())
}

fn windows_reserved_folder_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().to_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CLOCK$")
        || stem
            .strip_prefix("COM")
            .or_else(|| stem.strip_prefix("LPT"))
            .is_some_and(|suffix| {
                matches!(
                    suffix,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
}

fn portable_project_folder_name(name: &str) -> Result<String, HostError> {
    const MAX_FOLDER_BYTES: usize = 160;
    let mut folder = String::new();
    for character in name.chars() {
        let replacement = if character.is_control() || "<>:\"/\\|?*".contains(character) {
            '-'
        } else {
            character
        };
        if replacement == '-' && folder.ends_with('-') {
            continue;
        }
        if folder.len() + replacement.len_utf8() > MAX_FOLDER_BYTES {
            break;
        }
        folder.push(replacement);
    }
    let mut folder = folder
        .trim_matches(|character| matches!(character, ' ' | '.'))
        .to_string();
    if folder.is_empty() || matches!(folder.as_str(), "." | "..") {
        return Err(HostError::InvalidProject(
            "The project name cannot be converted to a portable folder name.".to_string(),
        ));
    }
    if windows_reserved_folder_name(&folder) {
        folder.push_str(" project");
    }
    Ok(folder)
}

fn normalized_new_project_author(
    mut author: NewProjectAuthor,
) -> Result<NewProjectAuthor, HostError> {
    author.name = author.name.trim().to_string();
    if author.name.is_empty()
        || author.name.chars().count() > 240
        || author.name.chars().any(char::is_control)
    {
        return Err(HostError::InvalidProject(
            "Enter a valid first-author name on one line.".into(),
        ));
    }
    author.orcid = author.orcid.and_then(|value| {
        let trimmed = value.trim().to_uppercase();
        (!trimmed.is_empty()).then_some(trimmed)
    });
    if author
        .orcid
        .as_ref()
        .is_some_and(|value| value.len() > 64 || value.chars().any(char::is_control))
    {
        return Err(HostError::InvalidProject(
            "Enter a valid ORCID identifier on one line.".into(),
        ));
    }
    let mut affiliations = Vec::new();
    for affiliation in author.affiliations {
        let affiliation = affiliation.trim().to_string();
        if !affiliation.is_empty() && !affiliations.contains(&affiliation) {
            affiliations.push(affiliation);
        }
    }
    author.affiliations = affiliations;
    if author.affiliations.len() > 20
        || author
            .affiliations
            .iter()
            .any(|value| value.chars().count() > 300 || value.chars().any(char::is_control))
    {
        return Err(HostError::InvalidProject(
            "Use at most 20 one-line affiliations for the first author.".into(),
        ));
    }
    Ok(author)
}

fn starter_author_yaml(author: Option<&NewProjectAuthor>) -> String {
    let Some(author) = author else {
        return String::new();
    };
    let mut yaml = format!(
        "author:\n  - name: {}\n",
        serde_json::to_string(&author.name).unwrap()
    );
    if let Some(orcid) = &author.orcid {
        yaml.push_str(&format!(
            "    orcid: {}\n",
            serde_json::to_string(orcid).unwrap()
        ));
    }
    if !author.affiliations.is_empty() {
        yaml.push_str("    affiliations:\n");
        for affiliation in &author.affiliations {
            yaml.push_str(&format!(
                "      - {}\n",
                serde_json::to_string(affiliation).unwrap()
            ));
        }
    }
    yaml
}

fn initialize_project_root(
    root_path: &Path,
    raw_name: &str,
    first_author: Option<&NewProjectAuthor>,
) -> Result<ProjectSnapshot, HostError> {
    let name = normalized_project_name(raw_name)?;
    let canonical = fs::canonicalize(root_path)?;
    let _project_guard = project_guard(&canonical)?;
    let main_document = "paper.qmd".to_string();
    let config = ProjectConfig {
        schema_version: PROJECT_SCHEMA,
        name,
        main_document: main_document.clone(),
        citation_style: default_citation_style(),
        citation_locale: default_citation_locale(),
        citation_bibliography: None,
        execution: ProjectExecutionPreferences::default(),
        collaboration: None,
        other_manuscript_links: BTreeMap::new(),
    };
    persist_config(&canonical, &config)?;
    let document = canonical.join(&main_document);
    if !document.exists() {
        let title = config.name.replace('\\', "\\\\").replace('"', "\\\"");
        let author = starter_author_yaml(first_author);
        let source = format!(
            "---\ntitle: \"{title}\"\n{author}format: html\n---\n\n## Abstract\n\nThis starter abstract introduces the research question, outlines the approach, and summarizes the principal finding. Replace it with a concise account of your own study.\n\n## Introduction\n\nIntroduce the topic, explain why it matters, and identify the gap your study addresses. End with the central research question or hypothesis.\n\n## Methods\n\nDescribe the study design, materials, measurements, and analysis in enough detail for another researcher to reproduce the work.\n\n## Results\n\nReport the observations that answer the research question most directly. Add figures, tables, or published values where they help readers understand the evidence.\n\n## Discussion\n\nInterpret the main findings in relation to the research question and relevant literature. Explain plausible mechanisms, limitations, and directions for future work.\n\n## Conclusion\n\nSummarize what the findings mean, note the main limitation, and close with the broader implication of the work.\n"
        );
        write_atomic(&document, source.as_bytes(), false)?;
    }
    open_project_impl(canonical.to_string_lossy().as_ref())
}

#[cfg(test)]
fn create_project_at_root(root_path: &Path, name: &str) -> Result<ProjectSnapshot, HostError> {
    if root_path.exists() && fs::read_dir(root_path)?.next().is_some() {
        return Err(HostError::InvalidProject(format!(
            "Choose an empty folder for a new DraftMatter project: {}",
            root_path.display()
        )));
    }
    fs::create_dir_all(root_path)?;
    initialize_project_root(root_path, name, None)
}

#[tauri::command]
fn create_project(
    parent: String,
    name: String,
    first_author: Option<NewProjectAuthor>,
    enable_ai: Option<bool>,
) -> Result<ProjectSnapshot, HostError> {
    let parent_path = canonical_root(&parent)?;
    let normalized_name = normalized_project_name(&name)?;
    let first_author = first_author
        .map(normalized_new_project_author)
        .transpose()?;
    let folder_name = portable_project_folder_name(&normalized_name)?;
    let root_path = parent_path.join(&folder_name);
    fs::create_dir(&root_path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            HostError::InvalidProject(format!(
                "A folder named {folder_name:?} already exists in {}. Choose another project name or location.",
                parent_path.display()
            ))
        } else {
            HostError::Io(error.to_string())
        }
    })?;
    match initialize_project_root(&root_path, &normalized_name, first_author.as_ref()).and_then(
        |snapshot| {
            if enable_ai.unwrap_or(false) {
                initialize_ai_integration_impl(root_path.to_string_lossy().as_ref())?;
            }
            Ok(snapshot)
        },
    ) {
        Ok(snapshot) => Ok(snapshot),
        Err(error) => {
            let _ = fs::remove_dir_all(&root_path);
            Err(error)
        }
    }
}

#[tauri::command]
fn initialize_ai_integration(root: String) -> Result<AgentIntegrationInitialization, HostError> {
    initialize_ai_integration_impl(&root)
}

#[tauri::command]
fn agent_integration_status(root: String) -> Result<AgentIntegrationStatus, HostError> {
    agent_integration_status_impl(&root)
}

#[tauri::command]
fn disable_ai_integration(root: String) -> Result<AgentIntegrationInitialization, HostError> {
    disable_ai_integration_impl(&root)
}

#[tauri::command]
async fn assistant_connections_status() -> Result<serde_json::Value, HostError> {
    tauri::async_runtime::spawn_blocking(assistant_connections_status_impl)
        .await
        .map_err(|error| HostError::Integration(error.to_string()))?
}

#[tauri::command]
async fn assistant_connection_action(
    client: String,
    operation: String,
    apply: bool,
) -> Result<serde_json::Value, HostError> {
    tauri::async_runtime::spawn_blocking(move || {
        assistant_connection_action_impl(&client, &operation, apply)
    })
    .await
    .map_err(|error| HostError::Integration(error.to_string()))?
}

fn create_temporary_project_in(parent: &Path, name: &str) -> Result<ProjectSnapshot, HostError> {
    let normalized_name = normalized_project_name(name)?;
    let folder_name = portable_project_folder_name(&normalized_name)?;
    fs::create_dir_all(parent)?;
    let root_path = parent.join(format!("{folder_name}-{}", Uuid::new_v4()));
    fs::create_dir(&root_path)?;
    match initialize_project_root(&root_path, &normalized_name, None) {
        Ok(snapshot) => Ok(snapshot),
        Err(error) => {
            let _ = fs::remove_dir_all(&root_path);
            Err(error)
        }
    }
}

#[tauri::command]
fn create_temporary_project(name: String) -> Result<ProjectSnapshot, HostError> {
    create_temporary_project_in(&std::env::temp_dir().join("DraftMatter"), &name)
}

#[tauri::command]
fn read_document(root: String, path: String) -> Result<DocumentSnapshot, HostError> {
    read_document_impl(&root, &path)
}

#[tauri::command]
fn read_bibliography(root: String, path: String) -> Result<DocumentSnapshot, HostError> {
    read_bibliography_impl(&root, &path)
}

#[tauri::command]
fn read_project_assets(root: String, paths: Vec<String>) -> Result<Vec<ProjectAsset>, HostError> {
    read_project_assets_impl(&root, &paths)
}

#[tauri::command]
fn list_project_files(root: String) -> Result<project_inventory::ProjectFileInventory, HostError> {
    project_inventory::list_project_files_impl(&root)
}

#[tauri::command]
fn seed_project_files(root: String, files: Vec<ProjectSeedFile>) -> Result<Vec<String>, HostError> {
    seed_project_files_impl(&root, &files)
}

#[tauri::command]
fn read_citation_lock(root: String) -> Result<Option<DocumentSnapshot>, HostError> {
    read_citation_lock_impl(&root)
}

#[tauri::command]
fn read_citation_cache(root: String) -> Result<Option<DocumentSnapshot>, HostError> {
    read_citation_cache_impl(&root)
}

#[tauri::command]
fn save_citation_cache(request: SaveCitationLockRequest) -> Result<DocumentSnapshot, HostError> {
    save_citation_cache_impl(request)
}

#[tauri::command]
fn save_citation_lock(request: SaveCitationLockRequest) -> Result<DocumentSnapshot, HostError> {
    save_citation_lock_impl(request)
}

#[tauri::command]
fn save_document(request: SaveDocumentRequest) -> Result<SaveDocumentResult, HostError> {
    save_document_impl(request)
}

#[tauri::command]
fn list_document_recoveries(root: String, path: String) -> Result<Vec<DocumentRecoverySnapshot>, HostError> {
    list_document_recoveries_impl(&root, &path)
}

#[tauri::command]
fn create_document_recovery(root: String, path: String, content: String, preserve_recovery_id: Option<String>, options: Option<RecoveryEventOptions>) -> Result<DocumentRecoverySnapshot, HostError> {
    match options.as_ref() {
        Some(options) if options.kind != "autosave" => recovery_archive::create_saved_version(&root, &path, &content, preserve_recovery_id.as_deref(), options),
        _ => create_document_recovery_impl(&root, &path, &content, preserve_recovery_id.as_deref()),
    }
}

#[tauri::command]
fn list_saved_document_versions(root: String, path: String) -> Result<Vec<SavedDocumentVersionMetadata>, HostError> {
    recovery_archive::list_saved_versions(&root, &path)
}

#[tauri::command]
fn read_saved_document_version(root: String, path: String, id: String) -> Result<DocumentRecoverySnapshot, HostError> {
    recovery_archive::read_saved_version(&root, &path, &id)
}

#[tauri::command]
async fn save_export_file(
    app: tauri::AppHandle,
    request: SaveExportFileRequest,
) -> Result<Option<SaveExportFileResult>, HostError> {
    if request.bytes.len() > MAX_GENERATED_EXPORT_BYTES {
        return Err(HostError::UnsupportedFile(
            "Generated exports cannot exceed 128 MB.".to_string(),
        ));
    }
    let extension = generated_export_extension(&request.suggested_name)?.to_string();
    let label = match extension.as_str() {
        "md" | "qmd" => "Portable manuscript",
        "html" => "HTML document",
        "docx" => "Word document",
        "zip" => "Journal submission package",
        "json" => "CSL JSON bibliography",
        "bib" => "BibTeX or BibLaTeX bibliography",
        "enw" => "EndNote tagged bibliography",
        "ris" => "RIS bibliography",
        _ => unreachable!(),
    };
    let selected = app
        .dialog()
        .file()
        .set_title("Save DraftMatter export")
        .set_file_name(&request.suggested_name)
        .add_filter(label, &[extension.as_str()])
        .blocking_save_file();
    let Some(selected) = selected else {
        return Ok(None);
    };
    let mut path = selected.into_path().map_err(|_| {
        HostError::InvalidPath(
            "The selected export destination is not a local file path.".to_string(),
        )
    })?;
    if path.extension().is_none() {
        path.set_extension(&extension);
    }
    save_generated_export_to_path(&path, &extension, &request.bytes).map(Some)
}

#[tauri::command]
fn print_publication(webview: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        webview.print().map_err(|error| error.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        webview
            .eval("window.print()")
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
fn acquire_citations(
    request: AcquireCitationsRequest,
) -> Result<AcquireCitationsResult, HostError> {
    acquire_citations_impl(request)
}

#[tauri::command]
fn document_status(
    root: String,
    path: String,
    expected_hash: String,
) -> Result<DocumentStatus, HostError> {
    document_status_impl(&root, &path, &expected_hash)
}

#[tauri::command]
fn set_main_document(
    root: String,
    path: String,
    renamed_from: Option<String>,
) -> Result<ProjectSnapshot, HostError> {
    set_main_document_impl(&root, &path, renamed_from.as_deref())
}

#[tauri::command]
fn set_citation_preferences(
    root: String,
    style: String,
    locale: String,
) -> Result<ProjectSnapshot, HostError> {
    set_citation_preferences_impl(&root, &style, &locale)
}

#[tauri::command]
fn set_execution_preferences(
    root: String,
    preferences: ProjectExecutionPreferences,
) -> Result<ProjectSnapshot, HostError> {
    set_execution_preferences_impl(&root, preferences)
}

#[tauri::command]
fn set_collaboration_link(
    root: String,
    link: Option<ProjectCollaborationLink>,
) -> Result<ProjectSnapshot, HostError> {
    set_collaboration_link_impl(&root, link)
}

#[tauri::command]
async fn zotero_status() -> Result<ZoteroStatus, HostError> {
    tauri::async_runtime::spawn_blocking(zotero_status_impl).await
        .map_err(|error| HostError::Integration(error.to_string()))
}

#[tauri::command]
async fn zotero_search(query: String, limit: Option<u8>) -> Result<ZoteroSearchResult, HostError> {
    tauri::async_runtime::spawn_blocking(move || zotero_search_impl(&query, limit.unwrap_or(25))).await
        .map_err(|error| HostError::Integration(error.to_string()))?
}

#[tauri::command]
fn zotero_item_attachments(item_key: String) -> Result<Vec<ZoteroAttachment>, HostError> {
    zotero_item_attachments_impl(&item_key)
}

#[tauri::command]
async fn crossref_search(
    request: CrossrefSearchRequest,
) -> Result<CrossrefSearchResponse, CrossrefCommandError> {
    tauri::async_runtime::spawn_blocking(move || crossref_search_impl(request)).await
        .map_err(|error| crossref_error("request", error.to_string()))?
}

#[tauri::command]
fn resolve_doi_csl(doi: String) -> Result<serde_json::Value, CrossrefCommandError> {
    resolve_doi_csl_impl(&doi)
}

#[tauri::command]
fn open_scholar_search(app: tauri::AppHandle, query: String) -> Result<(), HostError> {
    let url = scholar_search_url(&query)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| HostError::Integration(format!("Could not open Google Scholar: {error}")))
}

#[tauri::command]
fn open_citation_link(
    app: tauri::AppHandle,
    kind: CitationLinkKind,
    value: String,
) -> Result<(), HostError> {
    let url = citation_link_url(kind, &value)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| HostError::Integration(format!("Could not open the citation link: {error}")))
}

#[tauri::command]
fn probe_runtime_executable(language: RuntimeLanguage) -> RuntimeExecutableProbe {
    probe_runtime_executable_impl(language)
}

#[tauri::command]
fn discover_jupyter_kernels() -> JupyterKernelInventory {
    discover_jupyter_kernels_impl()
}

#[tauri::command]
async fn setup_kernel_integration(
    app: tauri::AppHandle,
    root: String,
    language: RuntimeLanguage,
    environment: Option<String>,
    task_id: Option<String>,
    trust: tauri::State<'_, ExecutionTrustStore>,
) -> Result<KernelIntegrationSetupResult, HostError> {
    let canonical = canonical_root(&root)?;
    execution_trust::require_execution_trust(&canonical, trust.inner())?;
    let progress = task_progress_reporter(app.clone(), task_id);
    if let Some(report) = &progress {
        report(
            "status",
            &format!(
                "Preparing the {} environment…\n",
                runtime_name_for_progress(language)
            ),
        );
    }
    let managed_tool_root = app
        .path()
        .app_data_dir()
        .map_err(|error| {
            HostError::Integration(format!(
                "DraftMatter could not locate its application-data directory: {error}"
            ))
        })?
        .join("managed-tools");
    tauri::async_runtime::spawn_blocking(move || {
        setup_kernel_integration_with_progress_impl(
            &root,
            language,
            environment.as_deref(),
            Some(&managed_tool_root),
            progress,
        )
    })
    .await
    .map_err(|error| HostError::Integration(format!("The kernel setup task failed: {error}")))?
}

#[tauri::command]
fn execution_trust_status(
    root: String,
    state: tauri::State<'_, ExecutionTrustStore>,
) -> Result<ExecutionTrustStatus, HostError> {
    execution_trust_status_impl(&root, &state)
}

#[tauri::command]
fn trust_project_for_session(
    root: String,
    acknowledgement: String,
    state: tauri::State<'_, ExecutionTrustStore>,
) -> Result<ExecutionTrustStatus, HostError> {
    trust_project_for_session_impl(&root, &acknowledgement, &state)
}

#[tauri::command]
fn revoke_project_trust(
    root: String,
    state: tauri::State<'_, ExecutionTrustStore>,
) -> Result<ExecutionTrustStatus, HostError> {
    revoke_project_trust_impl(&root, &state)
}

#[tauri::command]
fn fingerprint_execution_inputs(
    root: String,
    paths: Vec<String>,
) -> Result<Vec<ExecutionInput>, HostError> {
    fingerprint_execution_inputs_impl(&root, paths)
}

#[tauri::command]
fn inspect_execution_artifacts(
    root: String,
    paths: Vec<String>,
) -> Result<Vec<ExecutionArtifactFingerprint>, HostError> {
    inspect_execution_artifacts_impl(&root, paths)
}

#[tauri::command]
async fn execute_kernel(
    request: KernelExecutionRequest,
    trust: tauri::State<'_, ExecutionTrustStore>,
    kernels: tauri::State<'_, KernelProcessRegistry>,
) -> Result<KernelExecutionResult, HostError> {
    let trust = trust.inner().clone();
    let kernels = kernels.inner().clone();
    tauri::async_runtime::spawn_blocking(move || execute_kernel_impl(request, &trust, &kernels))
        .await
        .map_err(|error| {
            HostError::Integration(format!("The Jupyter runner task failed: {error}"))
        })?
}

#[tauri::command]
async fn interrupt_kernel(
    language: RuntimeLanguage,
    kernels: tauri::State<'_, KernelProcessRegistry>,
) -> Result<bool, HostError> {
    let kernels = kernels.inner().clone();
    tauri::async_runtime::spawn_blocking(move || interrupt_kernel_impl(language, &kernels))
        .await
        .map_err(|error| {
            HostError::Integration(format!("The Jupyter interrupt task failed: {error}"))
        })?
}

#[tauri::command]
async fn restart_kernel(
    language: RuntimeLanguage,
    kernels: tauri::State<'_, KernelProcessRegistry>,
) -> Result<bool, HostError> {
    let kernels = kernels.inner().clone();
    tauri::async_runtime::spawn_blocking(move || restart_kernel_impl(language, &kernels))
        .await
        .map_err(|error| {
            HostError::Integration(format!("The Jupyter restart task failed: {error}"))
        })?
}

#[tauri::command]
async fn terminate_kernel(
    language: RuntimeLanguage,
    kernels: tauri::State<'_, KernelProcessRegistry>,
) -> Result<bool, HostError> {
    let kernels = kernels.inner().clone();
    tauri::async_runtime::spawn_blocking(move || terminate_kernel_impl(language, &kernels))
        .await
        .map_err(|error| {
            HostError::Integration(format!("The Jupyter terminate task failed: {error}"))
        })?
}

#[tauri::command]
fn read_execution_manifests(root: String) -> Result<Vec<DocumentSnapshot>, HostError> {
    read_execution_manifests_impl(&root)
}

#[tauri::command]
fn save_execution_manifest(
    request: SaveExecutionManifestRequest,
) -> Result<DocumentSnapshot, HostError> {
    save_execution_manifest_impl(request)
}

#[tauri::command]
async fn list_julia_packages(
    app: tauri::AppHandle,
    root: String,
    task_id: Option<String>,
    trust: tauri::State<'_, ExecutionTrustStore>,
) -> Result<JuliaEnvironment, HostError> {
    let trust = trust.inner().clone();
    let progress = task_progress_reporter(app, task_id);
    tauri::async_runtime::spawn_blocking(move || {
        list_julia_packages_with_progress_impl(&root, &trust, progress)
    })
    .await
    .map_err(|error| HostError::Integration(format!("The Julia package task failed: {error}")))?
}

#[tauri::command]
async fn add_julia_package(
    app: tauri::AppHandle,
    request: JuliaPackageRequest,
    task_id: Option<String>,
    trust: tauri::State<'_, ExecutionTrustStore>,
) -> Result<JuliaEnvironment, HostError> {
    let trust = trust.inner().clone();
    let progress = task_progress_reporter(app, task_id);
    tauri::async_runtime::spawn_blocking(move || {
        add_julia_package_with_progress_impl(request, &trust, progress)
    })
    .await
    .map_err(|error| HostError::Integration(format!("The Julia package task failed: {error}")))?
}

#[tauri::command]
async fn remove_julia_package(
    app: tauri::AppHandle,
    request: JuliaPackageRequest,
    task_id: Option<String>,
    trust: tauri::State<'_, ExecutionTrustStore>,
) -> Result<JuliaEnvironment, HostError> {
    let trust = trust.inner().clone();
    let progress = task_progress_reporter(app, task_id);
    tauri::async_runtime::spawn_blocking(move || {
        remove_julia_package_with_progress_impl(request, &trust, progress)
    })
    .await
    .map_err(|error| HostError::Integration(format!("The Julia package task failed: {error}")))?
}

#[tauri::command]
async fn format_julia_code(
    request: JuliaFormatRequest,
    trust: tauri::State<'_, ExecutionTrustStore>,
) -> Result<JuliaFormatResult, HostError> {
    let trust = trust.inner().clone();
    tauri::async_runtime::spawn_blocking(move || format_julia_code_impl(request, &trust))
        .await
        .map_err(|error| {
            HostError::Integration(format!("The Julia formatter task failed: {error}"))
        })?
}

#[tauri::command]
async fn probe_code_formatter(
    request: CodeFormatterRequest,
    trust: tauri::State<'_, ExecutionTrustStore>,
) -> Result<CodeFormatterStatus, HostError> {
    let trust = trust.inner().clone();
    tauri::async_runtime::spawn_blocking(move || probe_code_formatter_impl(request, &trust))
        .await
        .map_err(|error| HostError::Integration(format!("The formatter probe failed: {error}")))?
}

#[tauri::command]
async fn install_code_formatter(
    app: tauri::AppHandle,
    request: CodeFormatterRequest,
    task_id: Option<String>,
    trust: tauri::State<'_, ExecutionTrustStore>,
) -> Result<CodeFormatterStatus, HostError> {
    let trust = trust.inner().clone();
    let progress = task_progress_reporter(app, task_id);
    tauri::async_runtime::spawn_blocking(move || {
        install_code_formatter_with_progress_impl(request, &trust, progress)
    })
    .await
    .map_err(|error| HostError::Integration(format!("The formatter setup failed: {error}")))?
}

#[tauri::command]
async fn format_code(
    request: CodeFormatRequest,
    trust: tauri::State<'_, ExecutionTrustStore>,
) -> Result<CodeFormatResult, HostError> {
    let trust = trust.inner().clone();
    tauri::async_runtime::spawn_blocking(move || format_code_impl(request, &trust))
        .await
        .map_err(|error| HostError::Integration(format!("The formatter task failed: {error}")))?
}

async fn git_task<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, HostError> + Send + 'static,
) -> Result<T, HostError> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| HostError::Integration(format!("The Git task failed: {error}")))?
}

#[tauri::command]
async fn git_status(root: String) -> Result<GitRepositoryStatus, HostError> {
    git_task(move || git_status_impl(&root)).await
}

#[tauri::command]
async fn git_initialization_plan(root: String) -> Result<GitInitializationPlan, HostError> {
    git_task(move || git_initialization_plan_impl(&root)).await
}

#[tauri::command]
async fn git_initialize(root: String, paths: Option<Vec<String>>, message: Option<String>, expected_ignore: Option<String>, expected_files: Option<Vec<GitInitializationExpectedFile>>) -> Result<GitInitializeResult, HostError> {
    git_task(move || match (paths, message) {
        (Some(paths), Some(message)) => git_initialize_with_commit_impl(GitInitializeRequest { root, paths, message, expected_ignore, expected_files }),
        (None, None) => git_initialize_impl(&root),
        _ => Err(HostError::InvalidProject("Review the selected files and first commit message before initializing Git.".into())),
    }).await
}

#[tauri::command]
async fn git_remotes(root: String) -> Result<Vec<GitRemoteConfiguration>, HostError> {
    git_task(move || git_remotes_impl(&root)).await
}

#[tauri::command]
async fn git_set_remote(request: GitSetRemoteRequest) -> Result<Vec<GitRemoteConfiguration>, HostError> {
    git_task(move || git_set_remote_impl(request)).await
}

#[tauri::command]
async fn git_clone(request: GitCloneRequest) -> Result<GitCloneResult, HostError> {
    git_task(move || git_clone_impl(request)).await
}

#[tauri::command]
async fn git_diff(request: GitDiffRequest) -> Result<GitDiffResult, HostError> {
    git_task(move || git_diff_impl(request)).await
}

#[tauri::command]
async fn git_history(root: String) -> Result<Vec<GitHistoryEntry>, HostError> {
    git_task(move || git_history_impl(&root)).await
}

#[tauri::command]
async fn git_checkpoint_diff(
    request: GitCheckpointDiffRequest,
) -> Result<GitCheckpointDiffResult, HostError> {
    git_task(move || git_checkpoint_diff_impl(request)).await
}

#[tauri::command]
async fn git_restore_checkpoint(
    request: GitRestoreCheckpointRequest,
) -> Result<GitRepositoryStatus, HostError> {
    git_task(move || git_restore_checkpoint_impl(request)).await
}

#[tauri::command]
async fn git_stage(request: GitStageRequest) -> Result<GitRepositoryStatus, HostError> {
    git_task(move || git_stage_impl(request)).await
}

#[tauri::command]
async fn git_create_commit(request: GitCommitRequest) -> Result<GitCommitResult, HostError> {
    git_task(move || git_create_commit_impl(request)).await
}

#[tauri::command]
async fn git_create_checkpoint(request: GitCheckpointRequest) -> Result<GitCommitResult, HostError> {
    git_task(move || git_create_checkpoint_impl(request)).await
}

#[tauri::command]
async fn git_branches(root: String) -> Result<GitBranchStatus, HostError> {
    git_task(move || git_branches_impl(&root)).await
}

#[tauri::command]
async fn git_create_branch(request: GitBranchRequest) -> Result<GitBranchStatus, HostError> {
    git_task(move || git_create_branch_impl(request)).await
}

#[tauri::command]
async fn git_switch_branch(request: GitBranchRequest) -> Result<GitBranchStatus, HostError> {
    git_task(move || git_switch_branch_impl(request)).await
}

#[tauri::command]
async fn git_fetch(request: GitRemoteRequest) -> Result<GitRemoteResult, HostError> {
    git_task(move || git_fetch_impl(request)).await
}

#[tauri::command]
async fn git_pull(request: GitRemoteRequest) -> Result<GitRemoteResult, HostError> {
    git_task(move || git_pull_impl(request)).await
}

#[tauri::command]
async fn git_push(request: GitRemoteRequest) -> Result<GitRemoteResult, HostError> {
    git_task(move || git_push_impl(request)).await
}

#[tauri::command]
fn probe_external_export_tools() -> ExternalExportTools {
    probe_external_export_tools_impl()
}

#[tauri::command]
fn render_external_export(
    request: ExternalExportRequest,
) -> Result<ExternalExportResult, HostError> {
    render_external_export_impl(request)
}

#[tauri::command]
async fn render_external_export_to_file(
    app: tauri::AppHandle,
    request: ExternalExportRequest,
) -> Result<Option<ExternalExportResult>, HostError> {
    let extension = external_export_extension(request.format);
    let selected = app
        .dialog()
        .file()
        .set_title("Save rendered manuscript")
        .set_file_name(&request.output_name)
        .add_filter("Rendered manuscript", &[extension])
        .blocking_save_file();
    let Some(selected) = selected else {
        return Ok(None);
    };
    let mut destination = selected.into_path().map_err(|_| {
        HostError::InvalidPath(
            "The selected export destination is not a local file path.".to_string(),
        )
    })?;
    if destination.extension().is_none() {
        destination.set_extension(extension);
    }
    render_external_export_to_path_impl(request, &destination).map(Some)
}

#[tauri::command]
async fn open_project_library_window(app: tauri::AppHandle) -> Result<(), String> {
    let mut config = app.config().app.windows.first().ok_or("Missing window configuration")?.clone();
    config.label = format!("library-{}", Uuid::new_v4());
    tauri::WebviewWindowBuilder::from_config(&app, &config)
        .and_then(|builder| builder.build())
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") { let _ = window.set_focus(); }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .setup(|_app| {
            #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                _app.deep_link().register_all()?;
            }
            Ok(())
        })
        .manage(ExecutionTrustStore::default())
        .manage(KernelProcessRegistry::default())
        .manage(project_file_download::DownloadRegistry::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(desktop_update::PendingUpdate::default())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            open_project_library_window,
            oidc_desktop::open_identity_authorization,
            oidc_desktop::open_identity_logout,
            collaboration_checkpoint::save_collaboration_checkpoint,
            open_project,
            create_project,
            initialize_ai_integration,
            agent_integration_status,
            disable_ai_integration,
            assistant_connections_status,
            assistant_connection_action,
            create_temporary_project,
            read_document,
            read_bibliography,
            read_project_assets,
            list_project_files,
            project_file_preview::read_project_file_preview,
            project_sync::read_project_sync_state,
            project_sync::save_project_sync_state,
            project_sync::inspect_project_sync_files,
            project_sync::read_project_sync_part,
            project_sync::copy_project_sync_file,
            project_file_download::apply_project_sync_download,
            project_sync::read_project_sync_file,
            project_sync::apply_project_sync_file,
            seed_project_files,
            read_citation_lock,
            read_citation_cache,
            save_citation_cache,
            save_citation_lock,
            save_document,
            list_document_recoveries,
            create_document_recovery,
            list_saved_document_versions,
            read_saved_document_version,
            save_export_file,
            project_file_download::begin_project_file_download,
            project_file_download::write_project_file_download_part,
            project_file_download::write_project_file_download_bytes,
            project_file_download::project_file_download_status,
            project_file_download::save_project_file_download,
            project_file_download::cancel_project_file_download,
            print_publication,
            desktop_update::prepare_desktop_update,
            desktop_update::install_desktop_update,
            acquire_citations,
            document_status,
            set_main_document,
            set_citation_preferences,
            set_execution_preferences,
            set_collaboration_link,
            zotero_status,
            zotero_search,
            zotero_item_attachments,
            crossref_search,
            resolve_doi_csl,
            open_scholar_search,
            open_citation_link,
            probe_runtime_executable,
            discover_jupyter_kernels,
            setup_kernel_integration,
            execution_trust_status,
            trust_project_for_session,
            revoke_project_trust,
            fingerprint_execution_inputs,
            inspect_execution_artifacts,
            execute_kernel,
            interrupt_kernel,
            restart_kernel,
            terminate_kernel,
            read_execution_manifests,
            save_execution_manifest,
            list_julia_packages,
            add_julia_package,
            remove_julia_package,
            format_julia_code,
            probe_code_formatter,
            install_code_formatter,
            format_code,
            git_status,
            git_initialization_plan,
            git_initialize,
            git_remotes,
            git_set_remote,
            git_clone,
            git_diff,
            git_history,
            git_checkpoint_diff,
            git_restore_checkpoint,
            git_stage,
            git_create_commit,
            git_create_checkpoint,
            git_branches,
            git_create_branch,
            git_switch_branch,
            git_fetch,
            git_pull,
            git_push,
            probe_external_export_tools,
            render_external_export,
            render_external_export_to_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running DraftMatter");
}

pub fn run_cli_if_requested() -> Option<i32> {
    let arguments = std::env::args().skip(1).collect::<Vec<_>>();
    let command = arguments.first()?.as_str();
    if !matches!(
        command,
        "open"
            | "render"
            | "review-report"
            | "report"
            | "agent"
            | "mcp"
            | "assistants"
            | "ai"
            | "help"
            | "--help"
            | "-h"
            | "--version"
            | "-v"
    ) {
        return None;
    }
    Some(match assistant_connections::run_bundled_cli(&arguments) {
        Ok(code) => code,
        Err(error) => {
            eprintln!("DraftMatter could not start its terminal command: {error}");
            1
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;
    use tempfile::tempdir;

    fn serve_zotero_once(
        body: &'static str,
        headers: &'static str,
    ) -> (SocketAddr, thread::JoinHandle<String>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0_u8; 4096];
            let count = stream.read(&mut request).unwrap();
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{headers}\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            String::from_utf8_lossy(&request[..count]).into_owned()
        });
        (address, handle)
    }

    fn acquisition_record(id: &str) -> serde_json::Value {
        serde_json::json!({
            "id": id,
            "type": "article-journal",
            "title": "DynACof: A process-based model",
            "author": [{"family": "Vezy", "given": "Remi"}],
            "issued": {"date-parts": [[2020]]},
            "DOI": "10.1016/j.envsoft.2019.104609",
            "_draftmatter": {
                "provider": "crossref",
                "providerId": "10.1016/j.envsoft.2019.104609"
            }
        })
    }

    fn acquisition_request(
        root: &Path,
        expected_bibliography_hash: Option<String>,
    ) -> AcquireCitationsRequest {
        let document = fs::read(root.join("paper.qmd")).unwrap();
        let lock = fs::read(root.join(".draftmatter/citations.lock.json")).unwrap();
        let cache = fs::read(root.join(".draftmatter/cited-records.json")).unwrap();
        AcquireCitationsRequest {
            root: root.to_string_lossy().into_owned(),
            document_path: "paper.qmd".to_string(),
            document_content: "---\nbibliography: references.json\n---\n\nCited [@vezy2020dynacof].\n".to_string(),
            expected_document_hash: source_hash(&document),
            bibliography_path: "references.json".to_string(),
            expected_bibliography_hash,
            bibliography_records: vec![acquisition_record("vezy2020dynacof")],
            migration_sources: None,
            lock_content: "{\"schemaVersion\":1,\"entries\":[{\"citekey\":\"vezy2020dynacof\",\"source\":{\"provider\":\"crossref\",\"doi\":\"10.1016/j.envsoft.2019.104609\"},\"aliases\":[],\"identifiers\":{\"doi\":\"10.1016/j.envsoft.2019.104609\"}}]}\n".to_string(),
            expected_lock_hash: Some(source_hash(&lock)),
            cache_content: "{\"schemaVersion\":1,\"records\":[{\"citekey\":\"vezy2020dynacof\",\"type\":\"article\",\"title\":\"DynACof: A process-based model\",\"authors\":[\"Remi Vezy\"],\"year\":\"2020\",\"doi\":\"10.1016/j.envsoft.2019.104609\",\"source\":\"crossref\"}]}\n".to_string(),
            expected_cache_hash: Some(source_hash(&cache)),
        }
    }

    fn prepare_acquisition_project(root: &Path) {
        fs::create_dir_all(root.join(".draftmatter")).unwrap();
        fs::write(
            root.join("paper.qmd"),
            "---\ntitle: Test\n---\n\nNo citation.\n",
        )
        .unwrap();
        fs::write(
            root.join(".draftmatter/citations.lock.json"),
            "{\"schemaVersion\":1,\"entries\":[]}\n",
        )
        .unwrap();
        fs::write(
            root.join(".draftmatter/cited-records.json"),
            "{\"schemaVersion\":1,\"records\":[]}\n",
        )
        .unwrap();
    }

    #[test]
    fn rejects_paths_outside_the_project() {
        assert!(matches!(
            safe_relative("../paper.qmd"),
            Err(HostError::InvalidPath(_))
        ));
        assert!(matches!(
            safe_relative("/tmp/paper.qmd"),
            Err(HostError::InvalidPath(_))
        ));
        assert_eq!(
            safe_relative("chapters/paper.qmd").unwrap(),
            PathBuf::from("chapters/paper.qmd")
        );
    }

    #[test]
    fn builds_only_bounded_crossref_routes() {
        let structured = CrossrefSearchRequest {
            author: Some("vezy".into()),
            title: Some("DynACof".into()),
            from_publication_date: Some("2020-01-01".into()),
            until_publication_date: Some("2020-12-31".into()),
            ..CrossrefSearchRequest::default()
        };
        let (url, query) = crossref_request_parts(&structured).unwrap();
        assert_eq!(url, CROSSREF_WORKS_URL);
        assert!(query.contains(&("query.author", "vezy".into())));
        assert!(query.contains(&("query.title", "DynACof".into())));
        assert!(query.contains(&(
            "filter",
            "from-pub-date:2020-01-01,until-pub-date:2020-12-31".into()
        )));
        let (_, polite_query) =
            crossref_request_parts_with_mailto(&structured, Some("maintainer@example.org"))
                .unwrap();
        assert!(polite_query.contains(&("mailto", "maintainer@example.org".into())));

        let (doi_url, doi_query) = crossref_request_parts(&CrossrefSearchRequest {
            doi: Some("10.1016/j.envsoft.2019.104609".into()),
            ..CrossrefSearchRequest::default()
        })
        .unwrap();
        assert_eq!(
            doi_url,
            "https://api.crossref.org/works/10.1016%2Fj.envsoft.2019.104609"
        );
        assert!(doi_query.is_empty());

        assert!(crossref_request_parts(&CrossrefSearchRequest {
            doi: Some("https://elsewhere.example/work".into()),
            ..CrossrefSearchRequest::default()
        })
        .is_err());
        assert!(crossref_request_parts(&CrossrefSearchRequest {
            bibliographic: Some("x".repeat(513)),
            ..CrossrefSearchRequest::default()
        })
        .is_err());
    }

    #[test]
    fn builds_only_an_explicit_google_scholar_search_url() {
        assert_eq!(
            scholar_search_url("vezy et al. 2020 DynACof").unwrap(),
            "https://scholar.google.com/scholar?q=vezy%20et%20al.%202020%20DynACof"
        );
        assert!(scholar_search_url("   ").is_err());
        assert!(scholar_search_url(&"x".repeat(513)).is_err());
    }

    #[test]
    fn opens_only_bounded_typed_citation_links() {
        assert_eq!(
            citation_link_url(
                CitationLinkKind::Doi,
                "https://doi.org/10.1016/J.ENVSOFT.2019.104609"
            )
            .unwrap(),
            "https://doi.org/10.1016%2Fj.envsoft.2019.104609"
        );
        assert_eq!(
            citation_link_url(
                CitationLinkKind::RecordUrl,
                "https://publisher.example/article?id=42"
            )
            .unwrap(),
            "https://publisher.example/article?id=42"
        );
        assert_eq!(
            citation_link_url(CitationLinkKind::ZoteroItem, "PXW99EKT").unwrap(),
            "zotero://select/library/items/PXW99EKT"
        );
        assert_eq!(
            citation_link_url(CitationLinkKind::ZoteroAttachment, "ATTACH01").unwrap(),
            "zotero://open-pdf/library/items/ATTACH01"
        );
        assert!(citation_link_url(CitationLinkKind::RecordUrl, "javascript:alert(1)").is_err());
        assert!(citation_link_url(
            CitationLinkKind::RecordUrl,
            "https://user:secret@publisher.example/article"
        )
        .is_err());
        assert!(citation_link_url(CitationLinkKind::ZoteroItem, "../PXW99EKT").is_err());
    }

    #[test]
    fn bounds_and_validates_doi_csl_content_negotiation() {
        assert_eq!(
            doi_csl_request_url("https://doi.org/10.1016/J.ENVSOFT.2019.104609").unwrap(),
            "https://doi.org/10.1016%2Fj.envsoft.2019.104609"
        );
        assert!(doi_csl_request_url("https://example.org/not-a-doi").is_err());
        assert_eq!(
            parse_doi_csl_response(br#"{"title":"DynACof","DOI":"10.1016/j.envsoft.2019.104609"}"#)
                .unwrap()["title"],
            "DynACof"
        );
        assert_eq!(
            parse_doi_csl_response(br#"[]"#).unwrap_err().kind,
            "invalid-response"
        );
    }

    #[test]
    fn citation_acquisition_is_idempotent_by_doi_and_provider_identity() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        prepare_acquisition_project(root);

        let first = acquire_citations_impl(acquisition_request(root, None)).unwrap();
        assert_eq!(first.acquired, 1);
        assert_eq!(first.unchanged, 0);
        assert!(fs::read_to_string(root.join("paper.qmd"))
            .unwrap()
            .contains("@vezy2020dynacof"));
        let bibliography = fs::read_to_string(root.join("references.json")).unwrap();
        assert_eq!(
            bibliography
                .matches("10.1016/j.envsoft.2019.104609")
                .count(),
            2
        );
        assert_eq!(
            open_project_impl(root.to_str().unwrap())
                .unwrap()
                .config
                .citation_bibliography
                .as_deref(),
            Some("references.json")
        );

        let mut repeated = acquisition_request(root, Some(first.bibliography_hash.clone()));
        repeated.expected_document_hash = first.document_hash;
        repeated.expected_lock_hash = Some(first.lock_hash);
        repeated.expected_cache_hash = Some(first.cache_hash);
        let second = acquire_citations_impl(repeated).unwrap();
        assert_eq!(second.acquired, 0);
        assert_eq!(second.unchanged, 1);
        assert_eq!(
            fs::read_to_string(root.join("references.json")).unwrap(),
            bibliography
        );

        let mut conflicting = acquisition_request(root, Some(second.bibliography_hash));
        conflicting.expected_document_hash = second.document_hash;
        conflicting.expected_lock_hash = Some(second.lock_hash);
        conflicting.expected_cache_hash = Some(second.cache_hash);
        conflicting.bibliography_records = vec![acquisition_record("anotherKey")];
        assert!(matches!(
            acquire_citations_impl(conflicting),
            Err(HostError::Conflict(_))
        ));
    }

    #[test]
    fn citation_migration_preserves_sources_and_uncited_records_across_a_large_batch() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        prepare_acquisition_project(root);
        let bib = "@article{sample, title={Original study}}";
        fs::write(root.join("library.biblatex"), bib).unwrap();
        let project = open_project_impl(root.to_str().unwrap()).unwrap();
        assert_eq!(project.bibliographies[0].path, "library.biblatex");
        let original = read_bibliography_impl(root.to_str().unwrap(), "library.biblatex").unwrap();
        let previous = br#"{"id":42,"title":"Uncited work","custom":{"keep":true}}"#;
        fs::write(root.join("references.json"), previous).unwrap();
        let mut request = acquisition_request(root, Some(source_hash(previous)));
        request.migration_sources = Some(vec![BibliographyMigrationSource {
            path: original.path,
            hash: original.hash,
        }]);
        // Distinct existing keys for the same DOI must remain addressable.
        request.bibliography_records.extend((0..100).map(|i| acquisition_record(&format!("other{i}"))));
        let result = acquire_citations_impl(request).unwrap();
        assert_eq!(result.acquired, 101);
        assert_eq!(fs::read_to_string(root.join("library.biblatex")).unwrap(), bib);
        let bytes = fs::read(root.join("references.json")).unwrap();
        let records = serde_json::from_slice::<Vec<serde_json::Value>>(&bytes).unwrap();
        assert_eq!(records.len(), 102);
        assert_eq!(records[0], serde_json::from_slice::<serde_json::Value>(previous).unwrap());
        assert_eq!(source_hash(&bytes), result.bibliography_hash);
    }

    #[test]
    fn citation_migration_checks_legacy_hashes_and_rolls_back_on_failure() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        prepare_acquisition_project(root);
        let original = "---\nbibliography: library.bib\n---\n\nCited [@vezy2020dynacof].\n";
        let bib = "@article{vezy2020dynacof, title={Original study}}";
        let previous = br#"[{"id":"other","title":"Existing work"}]"#;
        fs::write(root.join("paper.qmd"), original).unwrap();
        fs::write(root.join("references.json"), previous).unwrap();
        let mut request = acquisition_request(root, Some(source_hash(previous)));
        request.migration_sources = Some(vec![BibliographyMigrationSource {
            path: "library.bib".to_string(),
            hash: source_hash(bib.as_bytes()),
        }]);
        let changed = "@article{other, title={Added during migration}}";
        fs::write(root.join("library.bib"), changed).unwrap();
        assert!(matches!(acquire_citations_impl(request.clone()), Err(HostError::Conflict(_))));
        assert_eq!(fs::read_to_string(root.join("library.bib")).unwrap(), changed);
        assert_eq!(fs::read(root.join("references.json")).unwrap(), previous);
        assert_eq!(fs::read_to_string(root.join("paper.qmd")).unwrap(), original);
        fs::write(root.join("library.bib"), bib).unwrap();
        assert!(acquire_citations_impl_with_fault(request, Some(5)).is_err());
        assert_eq!(fs::read_to_string(root.join("library.bib")).unwrap(), bib);
        assert_eq!(fs::read(root.join("references.json")).unwrap(), previous);
        assert_eq!(fs::read_to_string(root.join("paper.qmd")).unwrap(), original);
    }

    #[test]
    fn citation_migration_rejects_conflicting_keys_but_allows_yaml_only_migrations() {
        let previous = br#"[{"id":"study","title":"First"}]"#;
        let conflict = serde_json::json!({"id":"Study","title":"Second"});
        assert!(matches!(merge_acquired_bibliography(previous, &[conflict], true), Err(HostError::Conflict(_))));
        let (bytes, acquired, _) = merge_acquired_bibliography(previous, &[], true).unwrap();
        assert_eq!(acquired, 0);
        assert_eq!(serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(),
                   serde_json::from_slice::<serde_json::Value>(previous).unwrap());
        let oversized = serde_json::json!({"id":"size","title":"X".repeat(MAX_BIBLIOGRAPHY_BYTES as usize)});
        assert!(matches!(merge_acquired_bibliography(previous, &[oversized], true), Err(HostError::UnsupportedFile(_))));
    }

    #[test]
    fn citation_acquisition_can_only_write_the_root_bibliography() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        prepare_acquisition_project(root);
        for path in ["library.json", "subfolder/references.json", "references.bib"] {
            let mut request = acquisition_request(root, None);
            request.bibliography_path = path.to_string();
            assert!(matches!(acquire_citations_impl(request), Err(HostError::UnsupportedFile(_))));
            assert!(!root.join(path).exists());
        }
    }

    #[test]
    fn every_injected_acquisition_failure_rolls_all_project_files_back() {
        for fail_after in 1..=5 {
            let temporary = tempdir().unwrap();
            let root = temporary.path();
            prepare_acquisition_project(root);
            let before_document = fs::read(root.join("paper.qmd")).unwrap();
            let before_lock = fs::read(root.join(".draftmatter/citations.lock.json")).unwrap();
            let before_cache = fs::read(root.join(".draftmatter/cited-records.json")).unwrap();

            assert!(acquire_citations_impl_with_fault(
                acquisition_request(root, None),
                Some(fail_after)
            )
            .is_err());
            assert_eq!(fs::read(root.join("paper.qmd")).unwrap(), before_document);
            assert_eq!(
                fs::read(root.join(".draftmatter/citations.lock.json")).unwrap(),
                before_lock
            );
            assert_eq!(
                fs::read(root.join(".draftmatter/cited-records.json")).unwrap(),
                before_cache
            );
            assert!(!root.join("references.json").exists());
            assert!(!root.join(".draftmatter/project.json").exists());
            assert!(fs::read_dir(root.join(".draftmatter/transactions"))
                .unwrap()
                .next()
                .is_none());
        }
    }

    #[test]
    fn project_open_preserves_an_unrecognized_transaction_directory() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        prepare_acquisition_project(root);
        let orphan = root.join(".draftmatter/transactions/unprepared");
        fs::create_dir_all(&orphan).unwrap();
        fs::write(orphan.join("backup-0.bin"), b"unused").unwrap();

        assert!(open_project_impl(root.to_str().unwrap()).is_ok());
        assert!(orphan.exists());
        assert_eq!(
            fs::read_to_string(root.join("paper.qmd")).unwrap(),
            "---\ntitle: Test\n---\n\nNo citation.\n"
        );
    }

    #[cfg(unix)]
    #[test]
    fn opening_a_project_rejects_escaping_recovery_paths_before_any_rollback() {
        use std::os::unix::fs::symlink;
        for attack in ["target", "backup", "transactions", "journal", "manifest"] {
            let project = tempdir().unwrap();
            let outside = tempdir().unwrap();
            let transactions = project.path().join(".draftmatter/transactions");
            let journal = transactions.join("citation-interrupted");
            fs::create_dir_all(project.path().join(".draftmatter")).unwrap();
            match attack {
                "transactions" => symlink(outside.path(), &transactions).unwrap(),
                "journal" => {
                    fs::create_dir(&transactions).unwrap();
                    symlink(outside.path(), &journal).unwrap();
                }
                _ => (),
            }
            fs::create_dir_all(&journal).unwrap();
            fs::write(outside.path().join("private.qmd"), "outside").unwrap();
            fs::write(project.path().join("paper.qmd"), "current").unwrap();
            let target = if attack == "target" {
                symlink(outside.path(), project.path().join("linked")).unwrap();
                "linked/private.qmd"
            } else {
                "references.json"
            };
            if attack == "backup" {
                symlink(
                    outside.path().join("private.qmd"),
                    journal.join("backup-0.bin"),
                )
                .unwrap();
            } else {
                fs::write(journal.join("backup-0.bin"), "replacement").unwrap();
            }
            if attack == "manifest" {
                symlink(
                    outside.path().join("journal.json"),
                    journal.join("manifest.json"),
                )
                .unwrap();
            }
            fs::write(journal.join("manifest.json"), serde_json::json!({
                "state": "prepared",
                "files": [{"target": target, "backup": "backup-0.bin"}, {"target": "paper.qmd", "backup": null}]
            }).to_string()).unwrap();

            assert!(
                matches!(
                    open_project_impl(project.path().to_str().unwrap()),
                    Err(HostError::InvalidPath(_))
                ),
                "{attack}"
            );
            assert_eq!(
                fs::read_to_string(outside.path().join("private.qmd")).unwrap(),
                "outside"
            );
            assert_eq!(
                fs::read_to_string(project.path().join("paper.qmd")).unwrap(),
                "current"
            );
            assert!(journal.join("manifest.json").exists());
        }
    }

    #[test]
    fn opening_a_project_recovers_a_prepared_citation_journal() {
        let project = tempdir().unwrap();
        let journal = project.path().join(".draftmatter/transactions/interrupted");
        fs::create_dir_all(&journal).unwrap();
        fs::write(project.path().join("paper.qmd"), "partial").unwrap();
        fs::write(journal.join("backup-0.bin"), "original").unwrap();
        fs::write(
            journal.join("manifest.json"),
            r#"{"state":"prepared","files":[{"target":"paper.qmd","backup":"backup-0.bin"}]}"#,
        )
        .unwrap();
        open_project_impl(project.path().to_str().unwrap()).unwrap();
        assert_eq!(
            fs::read_to_string(project.path().join("paper.qmd")).unwrap(),
            "original"
        );
        assert!(!journal.exists());
    }

    #[cfg(unix)]
    #[test]
    fn auxiliary_files_loaded_with_a_project_cannot_follow_external_links() {
        use std::os::unix::fs::symlink;
        let project = tempdir().unwrap();
        let outside = tempdir().unwrap();
        let root = project.path();
        fs::create_dir(root.join(".draftmatter")).unwrap();
        fs::write(root.join("paper.qmd"), "inside").unwrap();
        symlink(root.join("paper.qmd"), root.join("alias.qmd")).unwrap();
        symlink(outside.path(), root.join("linked")).unwrap();
        symlink(outside.path(), root.join(".agents")).unwrap();
        symlink(outside.path(), root.join(".draftmatter/outputs")).unwrap();
        let raw = root.to_str().unwrap();
        assert_eq!(
            read_document_impl(raw, "alias.qmd").unwrap().content,
            "inside"
        );
        assert!(matches!(
            read_document_impl(raw, "linked/missing.qmd"),
            Err(HostError::InvalidPath(_))
        ));
        assert!(matches!(
            read_execution_manifests_impl(raw),
            Err(HostError::InvalidPath(_))
        ));
        assert!(matches!(
            initialize_ai_integration_impl(raw),
            Err(HostError::InvalidPath(_))
        ));
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[test]
    fn normalizes_crossref_list_and_doi_responses() {
        let list = br#"{
          "message": {
            "items": [{
              "DOI": "10.1016/j.envsoft.2019.104609",
              "title": ["DynACof: a process-based model"],
              "author": [{"family":"Vezy","given":"Remi"}],
              "published": {"date-parts":[[2020,1,1]]},
              "container-title": ["Environmental Modelling & Software"],
              "type": "journal-article",
              "URL": "https://doi.org/10.1016/j.envsoft.2019.104609",
              "score": 12.5
            }]
          }
        }"#;
        let parsed = parse_crossref_response(list).unwrap();
        assert_eq!(parsed.works.len(), 1);
        assert_eq!(parsed.works[0].authors[0].family, "Vezy");
        assert_eq!(parsed.works[0].year, Some(2020));
        assert_eq!(parsed.works[0].provider_score, Some(12.5));

        let single = br#"{"message":{"DOI":"10.1000/one","title":["One"],"type":"book"}}"#;
        assert_eq!(
            parse_crossref_response(single).unwrap().works[0].title,
            "One"
        );
        assert_eq!(
            parse_crossref_response(br#"{"status":"ok"}"#)
                .unwrap_err()
                .kind,
            "invalid-response"
        );
    }

    #[test]
    fn creates_and_discovers_a_project_without_running_content() {
        let temporary = tempdir().unwrap();
        fs::write(temporary.path().join("another-download.txt"), "keep me").unwrap();
        let snapshot = create_project(
            temporary.path().to_string_lossy().into_owned(),
            "Canopy study".into(),
            Some(NewProjectAuthor {
                name: "Alice Martin".into(),
                orcid: Some("0000-0002-1825-0097".into()),
                affiliations: vec!["Plant Research Institute".into()],
            }),
            None,
        )
        .unwrap();
        let root = temporary.path().join("Canopy study");
        assert_eq!(
            snapshot.root,
            fs::canonicalize(&root).unwrap().to_string_lossy()
        );
        assert_eq!(snapshot.config.main_document, "paper.qmd");
        assert_eq!(snapshot.config.citation_style, "draftmatter-author-date");
        assert_eq!(snapshot.config.citation_locale, "en-US");
        assert_eq!(snapshot.documents.len(), 1);
        assert_eq!(snapshot.documents[0].path, "paper.qmd");
        assert!(root.join(".draftmatter/project.json").is_file());
        let starter = fs::read_to_string(root.join("paper.qmd")).unwrap();
        let section_blocks = [
            (
                "Abstract",
                "This starter abstract introduces the research question",
            ),
            (
                "Introduction",
                "Introduce the topic, explain why it matters",
            ),
            (
                "Methods",
                "Describe the study design, materials, measurements",
            ),
            (
                "Results",
                "Report the observations that answer the research question",
            ),
            (
                "Discussion",
                "Interpret the main findings in relation to the research question",
            ),
            ("Conclusion", "Summarize what the findings mean"),
        ];
        for (heading, paragraph_start) in section_blocks {
            assert!(starter.contains(&format!("## {heading}\n\n{paragraph_start}")));
        }
        assert_eq!(
            starter
                .lines()
                .filter(|line| line.starts_with("## "))
                .count(),
            6
        );
        assert!(starter.contains("author:\n  - name: \"Alice Martin\""));
        assert!(starter.contains("orcid: \"0000-0002-1825-0097\""));
        assert!(starter.contains("- \"Plant Research Institute\""));
        assert_eq!(
            fs::read_to_string(temporary.path().join("another-download.txt")).unwrap(),
            "keep me"
        );
    }

    #[test]
    fn creates_an_opt_in_ai_project_without_configuring_clients() {
        let temporary = tempdir().unwrap();
        let snapshot = create_project(
            temporary.path().to_string_lossy().into_owned(),
            "AI-assisted study".into(),
            None,
            Some(true),
        )
        .unwrap();
        let root = Path::new(&snapshot.root);
        assert!(fs::read_to_string(root.join("AGENTS.md"))
            .unwrap()
            .contains("draftmatter-authoring"));
        assert!(root
            .join(".agents/skills/draftmatter-authoring/SKILL.md")
            .is_file());
        assert_eq!(
            fs::read_to_string(root.join(".agents/skills/draftmatter-authoring/references/scientific-writing.md")).unwrap(),
            include_str!("../../integrations/skills/draftmatter-authoring/references/scientific-writing.md")
        );
        let manifest: serde_json::Value = serde_json::from_str(
            &fs::read_to_string(root.join(".draftmatter/ai-integration.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(manifest["schemaVersion"], 2);
        assert_eq!(manifest["enabled"], true);
        assert_eq!(manifest["localAdapters"], serde_json::json!([]));
        let status = serde_json::to_value(
            agent_integration_status_impl(root.to_string_lossy().as_ref()).unwrap(),
        )
        .unwrap();
        assert_eq!(status["projectEnabled"], true);
        assert_eq!(status["instructionsReady"], true);
        assert_eq!(status["portableSkillReady"], true);
        assert_eq!(status["installedSkillVersion"], 1);
        assert_eq!(status["localAdapters"], serde_json::json!([]));
        assert!(!root.join(".codex/config.toml").exists());
        assert!(!root.join(".mcp.json").exists());
        assert!(!root.join(".vibe/config.toml").exists());
    }

    #[test]
    fn migrates_existing_ai_guidance_atomically_without_project_client_state() {
        let temporary = tempdir().unwrap();
        let snapshot = create_project(
            temporary.path().to_string_lossy().into_owned(),
            "Existing instructions".into(),
            None,
            None,
        )
        .unwrap();
        let root = Path::new(&snapshot.root);
        let original_agents = "# Team instructions\n\nPreserve this exact line.\n";
        fs::write(root.join("AGENTS.md"), original_agents).unwrap();
        fs::create_dir_all(root.join(".codex")).unwrap();
        fs::write(
            root.join(".codex/config.toml"),
            "sandbox_mode = \"workspace-write\"\n\n# draftmatter-ai:start\n[mcp_servers.draftmatter]\ncommand = \"draftmatter\"\nargs = [\"mcp\", \"--stdio\", \"--project-root\", \".\"]\n# draftmatter-ai:end\n",
        )
        .unwrap();
        fs::write(
            root.join(".draftmatter/ai-integration.json"),
            format!(
                "{}\n",
                serde_json::json!({
                    "schemaVersion": 1,
                    "protocolVersion": "1.0",
                    "draftmatterVersion": "0.1.0",
                    "skill": { "name": "draftmatter-authoring", "version": 1 },
                    "configuredClients": ["codex"],
                    "files": [{
                        "path": ".codex/config.toml",
                        "owner": "managed-block",
                        "clients": ["codex"],
                        "created": true,
                        "generatedRevision": "sha256:fixture"
                    }]
                })
            ),
        )
        .unwrap();

        let failure = initialize_ai_integration_with_failure_impl(
            root.to_string_lossy().as_ref(),
            2,
        )
        .unwrap_err();
        assert!(failure.to_string().contains("rolled back"));
        assert_eq!(fs::read_to_string(root.join("AGENTS.md")).unwrap(), original_agents);
        assert!(!root.join("CLAUDE.md").exists());
        assert!(!root
            .join(".agents/skills/draftmatter-authoring/SKILL.md")
            .exists());

        initialize_ai_integration_impl(root.to_string_lossy().as_ref()).unwrap();
        let agents = fs::read_to_string(root.join("AGENTS.md")).unwrap();
        assert!(agents.starts_with(original_agents));
        assert!(agents.contains("draftmatter-authoring"));
        let manifest: serde_json::Value = serde_json::from_str(
            &fs::read_to_string(root.join(".draftmatter/ai-integration.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(manifest["schemaVersion"], 2);
        assert_eq!(manifest["localAdapters"], serde_json::json!([]));
        assert_eq!(
            fs::read_to_string(root.join(".codex/config.toml")).unwrap(),
            "sandbox_mode = \"workspace-write\"\n"
        );
    }

    #[test]
    fn preserves_unowned_project_client_configuration() {
        let temporary = tempdir().unwrap();
        let snapshot = create_project(
            temporary.path().to_string_lossy().into_owned(),
            "Manual client configuration".into(),
            None,
            None,
        )
        .unwrap();
        let root = Path::new(&snapshot.root);
        let manual = "{\n  \"note\": \"Maintained by the project team\",\n  \"mcpServers\": {\n    \"draftmatter\": {\n      \"command\": \"draftmatter\",\n      \"args\": [\"mcp\", \"--stdio\", \"--project-root\", \".\"]\n    }\n  }\n}\n";
        fs::write(root.join(".mcp.json"), manual).unwrap();

        initialize_ai_integration_impl(root.to_string_lossy().as_ref()).unwrap();

        assert_eq!(fs::read_to_string(root.join(".mcp.json")).unwrap(), manual);
    }

    #[test]
    fn creates_an_isolated_temporary_project_without_running_content() {
        let temporary = tempdir().unwrap();
        let snapshot =
            create_temporary_project_in(temporary.path(), "Shared canopy study").unwrap();
        let root = PathBuf::from(&snapshot.root);
        assert_eq!(
            root.parent().unwrap().canonicalize().unwrap(),
            temporary.path().canonicalize().unwrap()
        );
        assert!(root
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("Shared canopy study-"));
        assert_eq!(snapshot.config.name, "Shared canopy study");
        assert!(root.join("paper.qmd").is_file());
        assert!(root.join(".draftmatter/project.json").is_file());
    }

    #[test]
    fn persists_valid_citation_preferences_and_rejects_unknown_values() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("citation-preferences");
        create_project_at_root(&root, "Citations").unwrap();

        let updated =
            set_citation_preferences_impl(root.to_str().unwrap(), "draftmatter-numeric", "fr-FR")
                .unwrap();
        assert_eq!(updated.config.citation_style, "draftmatter-numeric");
        assert_eq!(updated.config.citation_locale, "fr-FR");
        assert_eq!(
            open_project_impl(root.to_str().unwrap()).unwrap().config,
            updated.config
        );

        let error = set_citation_preferences_impl(root.to_str().unwrap(), "remote-style", "fr-FR")
            .unwrap_err();
        assert!(matches!(error, HostError::InvalidProject(_)));
    }

    #[test]
    fn persists_a_versioned_collaboration_link_without_credentials() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("linked-project");
        create_project_at_root(&root, "Linked project").unwrap();
        let link = ProjectCollaborationLink {
            schema_version: 1,
            service_url: "https://collab.example.org".to_string(),
            workspace_id: "forest".to_string(),
            project_id: "canopy-paper".to_string(),
            last_checkpoint_hash: Some("a".repeat(64)),
        };

        let linked =
            set_collaboration_link_impl(root.to_str().unwrap(), Some(link.clone())).unwrap();
        assert_eq!(linked.config.collaboration, Some(link));
        let persisted = fs::read_to_string(root.join(".draftmatter/project.json")).unwrap();
        assert!(persisted.contains("\"workspaceId\": \"forest\""));
        assert!(persisted.contains("\"lastCheckpointHash\""));
        assert!(!persisted.to_ascii_lowercase().contains("token"));
        assert!(!persisted.to_ascii_lowercase().contains("secret"));

        fs::write(root.join("notes.md"), "# Notes").unwrap();
        let notes = set_main_document_impl(root.to_str().unwrap(), "notes.md", None).unwrap();
        assert!(notes.config.collaboration.is_none());
        let paper = set_main_document_impl(root.to_str().unwrap(), "paper.qmd", None).unwrap();
        assert_eq!(paper.config.collaboration, linked.config.collaboration);

        let unlinked = set_collaboration_link_impl(root.to_str().unwrap(), None).unwrap();
        assert_eq!(unlinked.config.collaboration, None);
        assert!(!fs::read_to_string(root.join(".draftmatter/project.json"))
            .unwrap()
            .contains("\"collaboration\""));

        let unsafe_link = ProjectCollaborationLink {
            schema_version: 1,
            service_url: "https://user:password@collab.example.org".to_string(),
            workspace_id: "forest".to_string(),
            project_id: "canopy-paper".to_string(),
            last_checkpoint_hash: None,
        };
        assert!(matches!(
            set_collaboration_link_impl(root.to_str().unwrap(), Some(unsafe_link)),
            Err(HostError::InvalidProject(_))
        ));
    }

    #[test]
    fn persists_valid_execution_preferences_and_rejects_unsafe_kernel_names() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("execution-preferences");
        create_project_at_root(&root, "Execution").unwrap();
        let preferences = ProjectExecutionPreferences {
            python: ProjectExecutionLanguagePreferences {
                kernel: Some("python-research-3".to_string()),
                environment: Some(".venv".to_string()),
            },
            r: ProjectExecutionLanguagePreferences {
                kernel: Some("ir-4.5".to_string()),
                environment: None,
            },
            julia: ProjectExecutionLanguagePreferences::default(),
        };

        let updated =
            set_execution_preferences_impl(root.to_str().unwrap(), preferences.clone()).unwrap();
        assert_eq!(updated.config.execution, preferences);
        assert_eq!(
            open_project_impl(root.to_str().unwrap())
                .unwrap()
                .config
                .execution,
            preferences
        );

        let before = fs::read(root.join(".draftmatter/project.json")).unwrap();
        let error = set_execution_preferences_impl(
            root.to_str().unwrap(),
            ProjectExecutionPreferences {
                python: ProjectExecutionLanguagePreferences {
                    kernel: Some("../outside".to_string()),
                    environment: None,
                },
                ..ProjectExecutionPreferences::default()
            },
        )
        .unwrap_err();
        assert!(matches!(error, HostError::InvalidProject(_)));
        assert_eq!(
            fs::read(root.join(".draftmatter/project.json")).unwrap(),
            before
        );
    }

    #[test]
    fn refuses_to_create_a_project_over_existing_files() {
        let temporary = tempdir().unwrap();
        let existing = temporary.path().join("Unsafe");
        fs::create_dir(&existing).unwrap();
        fs::write(existing.join("notes.txt"), "keep me").unwrap();
        let error = create_project(
            temporary.path().to_string_lossy().into_owned(),
            "Unsafe".into(),
            None,
            None,
        )
        .unwrap_err();
        assert!(matches!(error, HostError::InvalidProject(_)));
        assert_eq!(
            fs::read_to_string(existing.join("notes.txt")).unwrap(),
            "keep me"
        );
    }

    #[test]
    fn derives_a_portable_child_folder_without_changing_the_project_name() {
        let temporary = tempdir().unwrap();
        let snapshot = create_project(
            temporary.path().to_string_lossy().into_owned(),
            "  Canopy: water / 2026  ".into(),
            None,
            None,
        )
        .unwrap();

        assert_eq!(snapshot.config.name, "Canopy: water / 2026");
        assert_eq!(
            Path::new(&snapshot.root)
                .file_name()
                .and_then(OsStr::to_str),
            Some("Canopy- water - 2026")
        );
        assert_eq!(portable_project_folder_name("CON").unwrap(), "CON project");
        assert!(portable_project_folder_name("...").is_err());
    }

    #[test]
    fn saves_with_expected_hash_and_preserves_a_recovery() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        let before = read_document_impl(root.to_str().unwrap(), "paper.qmd").unwrap();
        let result = save_document_impl(SaveDocumentRequest {
            root: root.to_string_lossy().into_owned(),
            path: "paper.qmd".into(),
            content: "# Updated\n".into(),
            expected_hash: Some(before.hash),
        })
        .unwrap();
        assert_eq!(
            fs::read_to_string(root.join("paper.qmd")).unwrap(),
            "# Updated\n"
        );
        assert!(result.recovery_path.is_some());
        assert!(root.join(result.recovery_path.unwrap()).is_file());
    }

    #[test]
    fn reads_only_bibliography_text_inside_the_project() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        fs::write(
            root.join("references.bib"),
            "@article{vezy2024, title={Portable research}}",
        )
        .unwrap();
        fs::write(root.join("library.ris"), "TY  - JOUR\nER  -\n").unwrap();
        fs::write(root.join("export.enw"), "%0 Journal Article\n%T Portable\n").unwrap();

        let bibliography =
            read_bibliography_impl(root.to_str().unwrap(), "references.bib").unwrap();
        assert!(bibliography.content.contains("vezy2024"));
        assert!(read_bibliography_impl(root.to_str().unwrap(), "library.ris").is_ok());
        assert!(read_bibliography_impl(root.to_str().unwrap(), "export.enw").is_ok());
        let discovered = open_project_impl(root.to_str().unwrap()).unwrap();
        assert_eq!(
            discovered
                .bibliographies
                .iter()
                .map(|entry| entry.path.as_str())
                .collect::<Vec<_>>(),
            vec!["export.enw", "library.ris", "references.bib"]
        );
        assert!(matches!(
            read_bibliography_impl(root.to_str().unwrap(), "paper.qmd"),
            Err(HostError::UnsupportedFile(_))
        ));
        assert!(matches!(
            read_bibliography_impl(root.to_str().unwrap(), "../references.bib"),
            Err(HostError::InvalidPath(_))
        ));
    }

    #[test]
    fn ambiguous_manuscripts_require_a_choice_and_reopen_the_selected_path() {
        let folder = tempdir().unwrap();
        let root = folder.path();
        let raw = root.to_str().unwrap();
        let documents = [
            ("MAD_conceptual_framework.md", "# Framework"),
            ("MAD_paper.md", "# Paper"),
            ("notes.qmd", "# Notes"),
        ];
        for (path, source) in documents {
            fs::write(root.join(path), source).unwrap();
        }
        fs::write(root.join("MAD_paper.pdf"), "PDF").unwrap();
        let project = open_project_impl(raw).unwrap();
        assert_eq!(project.documents.len(), 3);
        assert!(project.config.main_document.is_empty());
        let config = root.join(".draftmatter/project.json");
        assert!(!config.exists());
        fs::write(config, r#"{"schemaVersion":1,"name":"MAD"}"#).unwrap();
        assert!(open_project_impl(raw)
            .unwrap()
            .config
            .main_document
            .is_empty());
        for (path, _) in documents {
            set_main_document_impl(raw, path, None).unwrap();
            assert_eq!(open_project_impl(raw).unwrap().config.main_document, path);
        }
        for (path, source) in documents {
            assert_eq!(fs::read_to_string(root.join(path)).unwrap(), source);
        }
    }

    #[test]
    fn discovery_hashes_match_document_hashes_across_streaming_boundaries() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        for bytes in [Vec::new(), "Unicode text é 🌱\n".repeat(20_000).into_bytes()] {
            let path = root.join("paper.md");
            fs::write(&path, &bytes).unwrap();
            let entry = read_entry(root, &path, ProjectEntryKind::Manuscript).unwrap();
            assert_eq!(entry.hash, source_hash(&bytes));
            assert_eq!(entry.bytes, bytes.len() as u64);
            assert_eq!(entry.path, "paper.md");
        }
    }

    #[test]
    fn discovery_skips_json_datasets_above_the_supported_bibliography_limit() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        fs::write(root.join("references.json"), "[]\n").unwrap();
        let data = root.join("large-dataset.json");
        File::create(&data).unwrap().set_len(MAX_BIBLIOGRAPHY_BYTES + 1).unwrap();
        let before = fs::metadata(&data).unwrap();
        let discovered = open_project_impl(root.to_str().unwrap()).unwrap();
        assert_eq!(discovered.bibliographies.iter().map(|entry| entry.path.as_str()).collect::<Vec<_>>(), vec!["references.json"]);
        assert_eq!(fs::metadata(&data).unwrap().len(), before.len());
        assert!(matches!(read_bibliography_impl(root.to_str().unwrap(), "large-dataset.json"), Err(HostError::UnsupportedFile(_))));
    }

    #[test]
    fn ignores_dependency_and_generated_directories_during_project_discovery() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        fs::write(root.join("references.json"), "[]\n").unwrap();
        fs::create_dir_all(root.join(".venv/lib/python/site-packages/package.dist-info")).unwrap();
        fs::write(
            root.join(".venv/lib/python/site-packages/package.dist-info/metadata.json"),
            "{\"name\":\"not-a-bibliography\"}\n",
        )
        .unwrap();
        fs::create_dir_all(root.join("node_modules/package")).unwrap();
        fs::write(
            root.join("node_modules/package/package.json"),
            "{\"name\":\"not-a-bibliography\"}\n",
        )
        .unwrap();
        fs::create_dir_all(root.join(".quarto/cache")).unwrap();
        fs::write(
            root.join(".quarto/cache/notebook.json"),
            "{\"cells\":[]}\n",
        )
        .unwrap();

        let discovered = open_project_impl(root.to_str().unwrap()).unwrap();

        assert_eq!(
            discovered
                .bibliographies
                .iter()
                .map(|entry| entry.path.as_str())
                .collect::<Vec<_>>(),
            vec!["references.json"]
        );
    }

    #[test]
    fn reads_only_supported_submission_assets_inside_the_project() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        fs::create_dir_all(root.join("figures")).unwrap();
        fs::write(root.join("figures/canopy.png"), b"png-fixture").unwrap();
        fs::write(root.join("figures/data.csv"), b"x,y\n1,2\n").unwrap();

        let assets =
            read_project_assets_impl(root.to_str().unwrap(), &["figures/canopy.png".to_string()])
                .unwrap();
        assert_eq!(assets.len(), 1);
        assert_eq!(assets[0].path, "figures/canopy.png");
        assert_eq!(assets[0].bytes, b"png-fixture");
        assert_eq!(assets[0].media_type, "image/png");
        assert!(matches!(
            read_project_assets_impl(root.to_str().unwrap(), &["../outside.png".to_string()]),
            Err(HostError::InvalidPath(_))
        ));
        assert!(matches!(
            read_project_assets_impl(root.to_str().unwrap(), &["figures/data.csv".to_string()]),
            Err(HostError::UnsupportedFile(_))
        ));
    }

    #[test]
    fn seeds_only_bounded_portable_files_inside_a_new_project() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        let written = seed_project_files_impl(
            root.to_str().unwrap(),
            &[
                ProjectSeedFile {
                    path: "Project.toml".into(),
                    bytes: Vec::new(),
                },
                ProjectSeedFile {
                    path: "data/canopy.csv".into(),
                    bytes: b"week,value\n1,2\n".to_vec(),
                },
                ProjectSeedFile {
                    path: "data/README.md".into(),
                    bytes: b"# Source notes".to_vec(),
                },
                ProjectSeedFile {
                    path: "figures/canopy.svg".into(),
                    bytes: b"<svg/>".to_vec(),
                },
            ],
        )
        .unwrap();
        assert_eq!(
            written,
            vec!["Project.toml", "data/canopy.csv", "data/README.md", "figures/canopy.svg"]
        );
        assert_eq!(
            fs::read(root.join("data/canopy.csv")).unwrap(),
            b"week,value\n1,2\n"
        );
        assert!(matches!(
            seed_project_files_impl(
                root.to_str().unwrap(),
                &[ProjectSeedFile {
                    path: "../outside.csv".into(),
                    bytes: Vec::new()
                }],
            ),
            Err(HostError::InvalidPath(_))
        ));
        assert!(matches!(
            seed_project_files_impl(
                root.to_str().unwrap(),
                &[ProjectSeedFile {
                    path: ".draftmatter/project.json".into(),
                    bytes: Vec::new()
                }],
            ),
            Err(HostError::InvalidPath(_))
        ));
    }

    #[test]
    fn saves_project_citation_cache_without_replacing_external_edits() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        let root = root.to_str().unwrap();
        let content = r#"{"schemaVersion":1,"records":[{"citekey":"example"}]}"#;
        let saved = save_citation_cache_impl(SaveCitationLockRequest {
            root: root.into(),
            content: content.into(),
            expected_hash: None,
        })
        .unwrap();
        assert_eq!(saved, read_citation_cache_impl(root).unwrap().unwrap());
        let next = r#"{"schemaVersion":1,"records":[]}"#;
        let rejected = save_citation_cache_impl(SaveCitationLockRequest {
            root: root.into(),
            content: next.into(),
            expected_hash: Some("sha256:stale".into()),
        });
        assert!(matches!(rejected, Err(HostError::Conflict(_))));
        assert_eq!(saved, read_citation_cache_impl(root).unwrap().unwrap());
    }

    #[test]
    fn persists_only_valid_citation_locks_atomically_and_detects_conflicts() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        assert_eq!(
            read_citation_lock_impl(root.to_str().unwrap()).unwrap(),
            None
        );

        let content = "{\n  \"schemaVersion\": 1,\n  \"entries\": []\n}\n";
        let saved = save_citation_lock_impl(SaveCitationLockRequest {
            root: root.to_string_lossy().into_owned(),
            content: content.into(),
            expected_hash: None,
        })
        .unwrap();
        assert_eq!(saved.path, ".draftmatter/citations.lock.json");
        assert_eq!(saved.content, content);

        fs::write(
            root.join(".draftmatter/citations.lock.json"),
            "{\"schemaVersion\":1,\"entries\":[{\"external\":true}]}",
        )
        .unwrap();
        let conflict = save_citation_lock_impl(SaveCitationLockRequest {
            root: root.to_string_lossy().into_owned(),
            content: content.into(),
            expected_hash: Some(saved.hash),
        })
        .unwrap_err();
        assert!(matches!(conflict, HostError::Conflict(_)));
        assert!(
            fs::read_to_string(root.join(".draftmatter/citations.lock.json"))
                .unwrap()
                .contains("external")
        );

        let invalid = save_citation_lock_impl(SaveCitationLockRequest {
            root: root.to_string_lossy().into_owned(),
            content: "{\"schemaVersion\":2,\"entries\":[]}".into(),
            expected_hash: None,
        })
        .unwrap_err();
        assert!(matches!(invalid, HostError::InvalidProject(_)));
    }

    #[test]
    fn rejects_a_save_after_an_external_change() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        let before = read_document_impl(root.to_str().unwrap(), "paper.qmd").unwrap();
        fs::write(root.join("paper.qmd"), "external edit").unwrap();
        let error = save_document_impl(SaveDocumentRequest {
            root: root.to_string_lossy().into_owned(),
            path: "paper.qmd".into(),
            content: "editor edit".into(),
            expected_hash: Some(before.hash),
        })
        .unwrap_err();
        assert!(matches!(error, HostError::Conflict(_)));
        assert_eq!(
            fs::read_to_string(root.join("paper.qmd")).unwrap(),
            "external edit"
        );
    }

    #[test]
    fn reports_external_edits_renames_and_deletions() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        let before = read_document_impl(root.to_str().unwrap(), "paper.qmd").unwrap();

        fs::write(root.join("paper.qmd"), "external edit").unwrap();
        assert!(matches!(
            document_status_impl(root.to_str().unwrap(), "paper.qmd", &before.hash).unwrap(),
            DocumentStatus::Modified { .. }
        ));

        fs::write(root.join("paper.qmd"), &before.content).unwrap();
        fs::rename(root.join("paper.qmd"), root.join("renamed.qmd")).unwrap();
        assert!(matches!(
            document_status_impl(root.to_str().unwrap(), "paper.qmd", &before.hash).unwrap(),
            DocumentStatus::Renamed { path, .. } if path == "renamed.qmd"
        ));
        let updated = set_main_document_impl(root.to_str().unwrap(), "renamed.qmd", Some("paper.qmd")).unwrap();
        assert_eq!(updated.config.main_document, "renamed.qmd");

        fs::remove_file(root.join("renamed.qmd")).unwrap();
        assert_eq!(
            document_status_impl(root.to_str().unwrap(), "paper.qmd", &before.hash).unwrap(),
            DocumentStatus::Deleted
        );
    }

    #[test]
    fn interrupted_atomic_write_keeps_the_previous_document() {
        let temporary = tempdir().unwrap();
        let path = temporary.path().join("paper.qmd");
        fs::write(&path, "valid old source").unwrap();
        let error = write_atomic(&path, b"partial new source", true).unwrap_err();
        assert!(matches!(error, HostError::Io(_)));
        assert_eq!(fs::read_to_string(&path).unwrap(), "valid old source");
        assert_eq!(fs::read_dir(temporary.path()).unwrap().count(), 1);
    }

    #[test]
    fn interrupted_save_keeps_the_document_and_a_valid_recovery() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();
        let before = read_document_impl(root.to_str().unwrap(), "paper.qmd").unwrap();

        let error = save_document_impl_with_fault(
            SaveDocumentRequest {
                root: root.to_string_lossy().into_owned(),
                path: "paper.qmd".into(),
                content: "# New source that must not be partial\n".into(),
                expected_hash: Some(before.hash.clone()),
            },
            true,
        )
        .unwrap_err();

        assert!(matches!(error, HostError::Io(_)));
        assert_eq!(
            fs::read_to_string(root.join("paper.qmd")).unwrap(),
            before.content
        );
        let recoveries = list_document_recoveries_impl(root.to_str().unwrap(), "paper.qmd").unwrap();
        assert_eq!(recoveries.len(), 1);
        assert_eq!(recoveries[0].source, before.content);
        assert!(!fs::read_dir(&root)
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| entry
                .file_name()
                .to_string_lossy()
                .contains("draftmatter-tmp")));
    }

    #[test]
    fn disk_recovery_history_is_bounded_and_every_entry_is_valid() {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("project");
        create_project_at_root(&root, "Test").unwrap();

        for revision in 0..(MAX_RECOVERY_FILES + 12) {
            let before = read_document_impl(root.to_str().unwrap(), "paper.qmd").unwrap();
            save_document_impl(SaveDocumentRequest {
                root: root.to_string_lossy().into_owned(),
                path: "paper.qmd".into(),
                content: format!("---\ntitle: \"Revision {revision}\"\n---\n"),
                expected_hash: Some(before.hash),
            })
            .unwrap();
        }

        let recoveries = list_document_recoveries_impl(root.to_str().unwrap(), "paper.qmd").unwrap();
        assert_eq!(recoveries.len(), MAX_RECOVERY_FILES);
        for recovery in recoveries {
            assert!(!recovery.source.is_empty());
            assert!(recovery.source.contains("title:"));
        }
    }

    #[test]
    fn recovery_temporal_priority_keeps_recent_work_and_minute_hour_day_representatives() {
        let day = 24 * 60 * 60 * 1000_u64;
        let hour = 60 * 60 * 1000_u64;
        let minute = 60 * 1000_u64;
        let base = 100 * day;
        let mut entries = (0..80).map(|index| (base + index * day, format!("day-{index:03}"))).collect::<Vec<_>>();
        let latest_day = base + 80 * day;
        entries.extend((0..24).map(|index| (latest_day + index * hour, format!("hour-{index:03}"))));
        let latest_hour = latest_day + 24 * hour;
        entries.extend((0..60).map(|index| (latest_hour + index * minute, format!("minute-{index:03}"))));
        let latest_minute = latest_hour + 60 * minute;
        entries.extend((0..20).map(|index| (latest_minute + index, format!("recent-{index:03}"))));
        let priority = automatic_recovery_priority_ids(&entries, &[]);
        assert_eq!(priority.len(), entries.len());
        let retained = priority.iter().take(MAX_RECOVERY_FILES).map(String::as_str).collect::<HashSet<_>>();
        assert_eq!(retained.len(), MAX_RECOVERY_FILES);
        for index in 12..20 { assert!(retained.contains(format!("recent-{index:03}").as_str())); }
        for id in ["minute-054", "minute-049", "hour-022", "hour-003", "day-078", "day-030"] {
            assert!(retained.contains(id), "Temporal representative {id} must survive a burst of recent edits");
        }
        let mut shuffled = entries.clone();
        shuffled.reverse();
        assert_eq!(automatic_recovery_priority_ids(&shuffled, &[]), priority, "Input iteration order must not change the chosen versions");
    }

    #[test]
    fn recovery_pressure_prefers_unbracketed_automatic_work_without_discarding_latest_eight() {
        let entries = (1..=150).map(|index| (index * 60_000, format!("version-{index:03}"))).collect::<Vec<_>>();
        let manual_times = [40 * 60_000, 130 * 60_000];
        let priority = automatic_recovery_priority_ids(&entries, &manual_times);
        let retained = priority.iter().take(MAX_RECOVERY_FILES).map(String::as_str).collect::<HashSet<_>>();
        for index in (1..=40).chain(130..=150) { assert!(retained.contains(format!("version-{index:03}").as_str()), "Work not enclosed by checkpoints is retained first"); }
        assert!(retained.len() == MAX_RECOVERY_FILES);
        let latest_bracketed = automatic_recovery_priority_ids(&entries, &[1, 151 * 60_000]);
        assert_eq!(latest_bracketed.iter().take(8).cloned().collect::<Vec<_>>(), (143..=150).rev().map(|index| format!("version-{index:03}")).collect::<Vec<_>>());
        let tied = vec![(10, "a".into()), (10, "z".into()), (10, "m".into())];
        assert_eq!(automatic_recovery_priority_ids(&tied, &[]), vec!["z", "m", "a"]);
    }

    #[test]
    fn unchanged_recovery_source_does_not_create_another_file_or_change_capture_time() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        let first = create_recovery(root, "paper.md", b"# Exact source\r\n").unwrap();
        for _ in 0..12 { assert_eq!(create_recovery(root, "paper.md", b"# Exact source\r\n").unwrap(), first); }
        let (directory, _) = recovery_document_directory(root, "paper.md").unwrap();
        assert_eq!(recovery_directory_entries(&directory, "paper.md").unwrap().len(), 1);
    }

    #[test]
    fn recovery_deadline_capture_remains_latest_when_the_older_disk_source_is_preserved_before_save() {
        for continued_typing in [false, true] {
        for under_pressure in [false, true] {
            for fail_before_replace in [false, true] {
                let temporary = tempdir().unwrap();
                let root = temporary.path();
                let older = "# Earlier saved disk state A\r\n";
                let newer = "# Continuously edited state B\r\n\r\nRésumé αβ.\r\n";
                let incoming = if continued_typing { format!("{newer}Continued typing creates state C.\r\n") } else { newer.to_string() };
                fs::write(root.join("paper.md"), older).unwrap();
                File::options().write(true).open(root.join("paper.md")).unwrap().set_times(
                    fs::FileTimes::new().set_modified(UNIX_EPOCH + Duration::from_millis(now_millis() - 60_000))
                ).unwrap();
                if under_pressure {
                    for index in 0..MAX_RECOVERY_FILES { create_recovery(root, "paper.md", format!("# Earlier automatic state {index}\n").as_bytes()).unwrap(); }
                }
                let captured = create_document_recovery_impl(root.to_str().unwrap(), "paper.md", newer, None).unwrap();
                let request = SaveDocumentRequest { root: root.to_string_lossy().into_owned(), path: "paper.md".into(), content: incoming.clone(), expected_hash: Some(source_hash(older.as_bytes())) };
                let result = save_document_impl_with_fault(request.clone(), fail_before_replace);
                assert_eq!(result.is_err(), fail_before_replace);
                assert_eq!(fs::read(root.join("paper.md")).unwrap(), if fail_before_replace { older.as_bytes() } else { incoming.as_bytes() });
                let versions = list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap();
                assert_eq!(versions.first().unwrap(), &captured, "Preserving disk A must not move it ahead of captured B");
                let prior = versions.iter().find(|version| version.source == older).expect("The overwritten disk state must remain recoverable");
                assert!(prior.saved_at_millis < captured.saved_at_millis);
                assert_eq!(versions.len(), if under_pressure { MAX_RECOVERY_FILES } else { 2 });
                let previous_versions = versions.clone();
                if fail_before_replace {
                    save_document_impl(request).unwrap();
                    assert_eq!(list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap(), previous_versions, "Retry reuses A rather than adding another dated copy");
                    assert_eq!(fs::read(root.join("paper.md")).unwrap(), incoming.as_bytes());
                }
            }
        }
        }
    }

    #[test]
    fn recovery_a_real_disk_return_after_a_pending_checkpoint_keeps_its_newer_order() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        let returned = "# Disk state A restored after B\n";
        let captured_source = "# Pending checkpoint B\n";
        let final_source = "# New edit C after the restored disk state\n";
        fs::write(root.join("paper.md"), "# Initial disk state\n").unwrap();
        let captured = create_document_recovery_impl(root.to_str().unwrap(), "paper.md", captured_source, None).unwrap();
        fs::write(root.join("paper.md"), returned).unwrap();
        File::options().write(true).open(root.join("paper.md")).unwrap().set_times(
            fs::FileTimes::new().set_modified(UNIX_EPOCH + Duration::from_millis(captured.saved_at_millis + 1000))
        ).unwrap();
        save_document_impl(SaveDocumentRequest { root: root.to_string_lossy().into_owned(), path: "paper.md".into(), content: final_source.into(), expected_hash: Some(source_hash(returned.as_bytes())) }).unwrap();
        let versions = list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap();
        assert_eq!(versions.first().unwrap().source, returned);
        assert!(versions.first().unwrap().saved_at_millis > captured.saved_at_millis);
        assert!(versions.iter().any(|version| version == &captured));
        assert_eq!(fs::read(root.join("paper.md")).unwrap(), final_source.as_bytes());
    }

    #[test]
    fn historical_prewrite_recovery_does_not_overwrite_an_existing_path_collision() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        let older = b"# Earlier saved disk state A\n";
        let newer = b"# Pending state B\n";
        let newest_id = create_recovery(root, "paper.md", newer).unwrap();
        let latest_time = Path::new(&newest_id).file_name().and_then(OsStr::to_str).and_then(recovery_name_parts).unwrap().0;
        let (directory, _) = recovery_document_directory(root, "paper.md").unwrap();
        let collision = directory.join(recovery_filename("paper.md", &source_hash(older), latest_time - 1));
        let externally_modified = b"# Externally modified recovery; preserve it\n";
        fs::write(&collision, externally_modified).unwrap();
        let older_id = create_recovery_at(root, "paper.md", older, Some(latest_time - 1)).unwrap();
        assert_ne!(root.join(&older_id), collision);
        assert_eq!(fs::read(collision).unwrap(), externally_modified);
        assert_eq!(fs::read(root.join(&older_id)).unwrap(), older);
        assert_eq!(list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap().first().unwrap().id, newest_id);
    }

    #[test]
    fn recovery_capture_order_survives_clock_rollback_without_overwriting_an_earlier_source() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        create_recovery(root, "paper.md", b"# Initialize\n").unwrap();
        let (directory, _) = recovery_document_directory(root, "paper.md").unwrap();
        let future = now_millis() + 60_000;
        let earlier = b"# Saved before the clock moved backwards\n";
        let older_path = directory.join(recovery_filename("paper.md", &source_hash(earlier), future));
        fs::write(&older_path, earlier).unwrap();
        let created = create_recovery(root, "paper.md", b"# Saved after the clock moved backwards\n").unwrap();
        let timestamp = Path::new(&created).file_name().and_then(OsStr::to_str).and_then(recovery_name_parts).unwrap().0;
        assert_eq!(timestamp, future + 1);
        assert_eq!(fs::read(older_path).unwrap(), earlier);
        let snapshots = list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap();
        assert_eq!(snapshots[0].id, created);
    }

    fn seed_legacy_recovery(root: &Path, relative: &str, source: &[u8], timestamp: u64) -> PathBuf {
        let directory = root.join(".draftmatter/recovery");
        fs::create_dir_all(&directory).unwrap();
        let hash = source_hash(source);
        let name = format!("{timestamp}-{}-{}.bak", hash.trim_start_matches("fnv1a:"), relative.replace(['/', '\\'], "__"));
        let path = directory.join(name);
        fs::write(&path, source).unwrap();
        path
    }

    #[test]
    fn listing_recovery_is_read_only_and_missing_history_does_not_create_metadata() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        fs::write(root.join("paper.md"), "# Current\n").unwrap();
        assert!(list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap().is_empty());
        assert!(!root.join(".draftmatter").exists());
        assert!(matches!(list_document_recoveries_impl(root.to_str().unwrap(), "../outside.md"), Err(HostError::InvalidPath(_))));
        assert!(matches!(list_document_recoveries_impl(root.to_str().unwrap(), "data.csv"), Err(HostError::UnsupportedFile(_))));
    }

    #[test]
    fn recovery_listing_keeps_projects_and_exact_legacy_filenames_separate() {
        let first = tempdir().unwrap();
        let second = tempdir().unwrap();
        seed_legacy_recovery(first.path(), "paper.md", b"# Paper from the first project\n", 1000);
        seed_legacy_recovery(first.path(), "other-paper.md", b"# A different manuscript\n", 2000);
        seed_legacy_recovery(first.path(), "README.md", b"# Readme\n", 3000);
        seed_legacy_recovery(second.path(), "paper.md", b"# Paper from the second project\n", 4000);
        let entries = list_document_recoveries_impl(first.path().to_str().unwrap(), "paper.md").unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].source, "# Paper from the first project\n");
        assert_eq!(entries[0].document_path, "paper.md");
        assert_eq!(entries[0].saved_at_millis, 1000);
        assert_eq!(list_document_recoveries_impl(second.path().to_str().unwrap(), "paper.md").unwrap()[0].source, "# Paper from the second project\n");
    }

    #[test]
    fn recovery_paths_with_ambiguous_legacy_encoding_use_independent_hashed_directories() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        seed_legacy_recovery(root, "drafts/paper.md", b"# Unattributable old backup\n", 1000);
        assert!(list_document_recoveries_impl(root.to_str().unwrap(), "drafts/paper.md").unwrap().is_empty());
        assert!(list_document_recoveries_impl(root.to_str().unwrap(), "drafts__paper.md").unwrap().is_empty());
        create_recovery(root, "drafts/paper.md", b"# Nested manuscript\n").unwrap();
        create_recovery(root, "drafts__paper.md", b"# Literal underscores\n").unwrap();
        let nested = list_document_recoveries_impl(root.to_str().unwrap(), "drafts/paper.md").unwrap();
        let flat = list_document_recoveries_impl(root.to_str().unwrap(), "drafts__paper.md").unwrap();
        assert_eq!(nested.len(), 1);
        assert_eq!(flat.len(), 1);
        assert_eq!(nested[0].source, "# Nested manuscript\n");
        assert_eq!(flat[0].source, "# Literal underscores\n");
        assert_ne!(Path::new(&nested[0].id).parent(), Path::new(&flat[0].id).parent());
    }

    #[test]
    fn recovery_retention_never_prunes_another_legacy_manuscript_with_the_same_suffix() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        let legacy_paths = (0..8).map(|index| seed_legacy_recovery(root, "other-paper.md", format!("# Other {index}\n").as_bytes(), 1000 + index)).collect::<Vec<_>>();
        for index in 0..12 { create_recovery(root, "paper.md", format!("# Paper {index}\n").as_bytes()).unwrap(); }
        assert!(legacy_paths.iter().all(|path| path.is_file()));
        assert_eq!(list_document_recoveries_impl(root.to_str().unwrap(), "other-paper.md").unwrap().len(), 8);
        assert_eq!(list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap().len(), 12);
        let (directory, _) = recovery_document_directory(root, "paper.md").unwrap();
        assert_eq!(recovery_directory_entries(&directory, "paper.md").unwrap().len(), 12);
    }

    #[test]
    fn recovery_listing_validates_content_bounds_and_preserves_invalid_entries() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        let valid = seed_legacy_recovery(root, "paper.md", b"# Valid\n", 1000);
        let tampered = seed_legacy_recovery(root, "paper.md", b"# Untampered\n", 2000);
        fs::write(&tampered, b"# Tampered\n").unwrap();
        let invalid_utf8 = seed_legacy_recovery(root, "paper.md", &[0xff, 0xfe], 3000);
        let oversized = seed_legacy_recovery(root, "paper.md", b"# Oversize\n", 4000);
        OpenOptions::new().write(true).open(&oversized).unwrap().set_len(MAX_RECOVERY_SOURCE_BYTES + 1).unwrap();
        let invalid_name = root.join(".draftmatter/recovery/not-a-backup-paper.md.bak");
        fs::write(&invalid_name, b"# Invalid name\n").unwrap();
        let entries = list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].source, "# Valid\n");
        assert!(valid.exists() && tampered.exists() && invalid_utf8.exists() && oversized.exists() && invalid_name.exists());
    }

    #[test]
    fn recovery_listing_rejects_mismatched_document_identity_without_rewriting_it() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        create_recovery(root, "paper.md", b"# Paper\n").unwrap();
        let (directory, _) = recovery_document_directory(root, "paper.md").unwrap();
        let metadata = directory.join("document.json");
        let wrong_identity = br#"{"schemaVersion":1,"documentPath":"README.md"}"#;
        fs::write(&metadata, wrong_identity).unwrap();
        assert!(matches!(list_document_recoveries_impl(root.to_str().unwrap(), "paper.md"), Err(HostError::InvalidProject(_))));
        assert!(matches!(create_recovery(root, "paper.md", b"# New\n"), Err(HostError::InvalidProject(_))));
        assert_eq!(fs::read(metadata).unwrap(), wrong_identity);
    }

    #[test]
    fn explicit_document_recovery_preserves_exact_unsaved_source_without_overwriting_the_manuscript() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        let disk_source = b"# Saved paper\n";
        let editor_source = "---\r\ntitle: \"Unsaved paper\"\r\n---\r\n\r\nRésumé αβ, exactly as typed.\r\n";
        fs::write(root.join("paper.md"), disk_source).unwrap();
        let snapshot = create_document_recovery_impl(root.to_str().unwrap(), "paper.md", editor_source, None).unwrap();
        assert_eq!(snapshot.document_path, "paper.md");
        assert_eq!(snapshot.source, editor_source);
        assert!(snapshot.saved_at_millis > 0);
        assert_eq!(fs::read(root.join(&snapshot.id)).unwrap(), editor_source.as_bytes());
        assert_eq!(fs::read(root.join("paper.md")).unwrap(), disk_source);
        assert!(list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap().contains(&snapshot));
    }

    #[test]
    fn explicit_document_recovery_rejects_invalid_requests_before_creating_private_metadata() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        fs::write(root.join("paper.md"), b"# Keep this saved paper\n").unwrap();
        fs::write(root.join("data.csv"), b"x,y\n1,2\n").unwrap();
        let oversized = "é".repeat(MAX_RECOVERY_SOURCE_BYTES as usize / 2 + 1);
        assert!(matches!(create_document_recovery_impl(root.to_str().unwrap(), "paper.md", &oversized, None), Err(HostError::UnsupportedFile(_))));
        assert!(matches!(create_document_recovery_impl(root.to_str().unwrap(), "../outside.md", "# Unsafe\n", None), Err(HostError::InvalidPath(_))));
        assert!(matches!(create_document_recovery_impl(root.to_str().unwrap(), "data.csv", "# Wrong type\n", None), Err(HostError::UnsupportedFile(_))));
        assert!(matches!(create_document_recovery_impl(root.to_str().unwrap(), "missing.md", "# Missing manuscript\n", None), Err(HostError::NotFound(_))));
        assert_eq!(fs::read(root.join("paper.md")).unwrap(), b"# Keep this saved paper\n");
        assert_eq!(fs::read(root.join("data.csv")).unwrap(), b"x,y\n1,2\n");
        assert!(!root.join(".draftmatter").exists());
    }

    #[test]
    fn explicit_document_recovery_failure_leaves_the_current_file_and_previous_backup_untouched() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        fs::write(root.join("paper.md"), b"# Current disk copy\n").unwrap();
        let previous = create_document_recovery_impl(root.to_str().unwrap(), "paper.md", "# Earlier editor copy\n", None).unwrap();
        let (directory, _) = recovery_document_directory(root, "paper.md").unwrap();
        fs::write(directory.join("document.json"), br#"{"schemaVersion":1,"documentPath":"README.md"}"#).unwrap();
        assert!(matches!(create_document_recovery_impl(root.to_str().unwrap(), "paper.md", "# Current unsaved copy\n", None), Err(HostError::InvalidProject(_))));
        assert_eq!(fs::read(root.join("paper.md")).unwrap(), b"# Current disk copy\n");
        assert_eq!(fs::read(root.join(previous.id)).unwrap(), b"# Earlier editor copy\n");
    }

    #[test]
    fn protected_recovery_and_current_editor_copy_survive_full_history_and_failed_disk_replacement() {
        for unsaved_edits in [false, true] {
            let temporary = tempdir().unwrap();
            let root = temporary.path();
            let disk_source = "# Current saved paper\n";
            let current_source = if unsaved_edits { "# Current editor with unsaved changes\n" } else { disk_source };
            fs::write(root.join("paper.md"), disk_source).unwrap();
            for index in 0..MAX_RECOVERY_FILES { create_recovery(root, "paper.md", format!("# Version {index}\n").as_bytes()).unwrap(); }
            let target = list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap().pop().unwrap();
            let current = create_document_recovery_impl(root.to_str().unwrap(), "paper.md", current_source, Some(&target.id)).unwrap();
            assert!(root.join(&target.id).is_file());
            assert_eq!(fs::read(root.join(&current.id)).unwrap(), current_source.as_bytes());
            let (directory, _) = recovery_document_directory(root, "paper.md").unwrap();
            let before = recovery_directory_entries(&directory, "paper.md").unwrap().into_iter().map(|(_, _, _, path)| path).collect::<Vec<_>>();
            assert_eq!(before.len(), MAX_RECOVERY_FILES + 1, "The selected original is protected outside the automatic budget");
            let request = SaveDocumentRequest { root: root.to_string_lossy().into_owned(), path: "paper.md".into(), content: target.source.clone(), expected_hash: Some(source_hash(disk_source.as_bytes())) };
            assert!(matches!(save_document_impl_with_fault(request.clone(), true), Err(HostError::Io(_))));
            assert_eq!(fs::read(root.join("paper.md")).unwrap(), disk_source.as_bytes());
            assert_eq!(fs::read(root.join(&target.id)).unwrap(), target.source.as_bytes());
            assert_eq!(fs::read(root.join(&current.id)).unwrap(), current_source.as_bytes());
            assert!(directory.join("restore-protection.json").is_file());
            let after = recovery_directory_entries(&directory, "paper.md").unwrap().into_iter().map(|(_, _, _, path)| path).collect::<Vec<_>>();
            assert_eq!(after.len(), MAX_RECOVERY_FILES + if unsaved_edits { 2 } else { 1 }, "A failed replacement must retain both protected sources");
            if !unsaved_edits { assert_eq!(before, after, "Saving the already-preserved disk source must reuse its safety copy"); }
            save_document_impl(request).unwrap();
            assert_eq!(fs::read(root.join("paper.md")).unwrap(), target.source.as_bytes());
            assert!(root.join(&target.id).is_file());
            assert!(root.join(&current.id).is_file());
            assert!(!directory.join("restore-protection.json").exists());
        }
    }

    #[test]
    fn explicit_recovery_protection_refuses_a_version_from_another_manuscript() {
        let temporary = tempdir().unwrap();
        let root = temporary.path();
        fs::write(root.join("paper.md"), b"# Current paper\n").unwrap();
        fs::write(root.join("README.md"), b"# Current readme\n").unwrap();
        let foreign = create_document_recovery_impl(root.to_str().unwrap(), "README.md", "# Readme backup\n", None).unwrap();
        assert!(matches!(create_document_recovery_impl(root.to_str().unwrap(), "paper.md", "# Unsaved paper\n", Some(&foreign.id)), Err(HostError::Conflict(_))));
        assert_eq!(fs::read(root.join("paper.md")).unwrap(), b"# Current paper\n");
        let (directory, _) = recovery_document_directory(root, "paper.md").unwrap();
        assert!(!directory.join("restore-protection.json").exists());
        assert!(list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn recovery_listing_never_follows_symlinked_files_or_directories() {
        use std::os::unix::fs::symlink;
        let temporary = tempdir().unwrap();
        let outside = tempdir().unwrap();
        let root = temporary.path();
        let valid = seed_legacy_recovery(root, "paper.md", b"# Valid\n", 1000);
        let private = outside.path().join("private.md");
        fs::write(&private, b"# Outside secret\n").unwrap();
        let linked = seed_legacy_recovery(root, "paper.md", b"# Outside secret\n", 2000);
        fs::remove_file(&linked).unwrap();
        symlink(&private, &linked).unwrap();
        let entries = list_document_recoveries_impl(root.to_str().unwrap(), "paper.md").unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].source, "# Valid\n");
        assert!(valid.exists());
        let another = tempdir().unwrap();
        fs::create_dir(another.path().join(".draftmatter")).unwrap();
        symlink(outside.path(), another.path().join(".draftmatter/recovery")).unwrap();
        assert!(matches!(list_document_recoveries_impl(another.path().to_str().unwrap(), "paper.md"), Err(HostError::InvalidPath(_))));
        assert_eq!(fs::read(&private).unwrap(), b"# Outside secret\n");
    }

    #[test]
    fn probes_zotero_versions_through_the_fixed_read_only_route() {
        let (address, server) = serve_zotero_once(
            r#"{"version":"7.0.15"}"#,
            "Zotero-API-Version: 3\r\nZotero-Schema-Version: 31\r\n",
        );
        let status = zotero_status_at(address);
        let request = server.join().unwrap();

        assert_eq!(
            status,
            ZoteroStatus {
                available: true,
                zotero_version: Some("7.0.15".into()),
                api_version: Some("3".into()),
                schema_version: Some("31".into()),
                message: None,
            }
        );
        assert!(request.starts_with("GET /api/ HTTP/1.1\r\n"));
        assert!(request.contains("Zotero-API-Version: 3"));
    }

    #[test]
    fn searches_zotero_items_and_retains_durable_identity() {
        let body = r#"[
          {"key":"PXW99EKT","version":42,"data":{"itemType":"journalArticle","title":"Canopy responses","creators":[{"creatorType":"author","firstName":"Alice","lastName":"Martin"}],"date":"2025-04-01","publicationTitle":"Plant Methods","DOI":"10.1000/canopy","url":"https://example.org/canopy","extra":"Citation Key: martinCanopy2025","citationKey":"martinCanopy2025"}},
          {"key":"ATTACH01","version":5,"data":{"itemType":"attachment","title":"PDF","creators":[]}}
        ]"#;
        let (address, server) = serve_zotero_once(
            body,
            "Last-Modified-Version: 902\r\nZotero-API-Version: 3\r\nZotero-Schema-Version: 31\r\n",
        );
        let result = zotero_search_at(address, "canopy water", 25).unwrap();
        let request = server.join().unwrap();

        assert_eq!(result.items.len(), 1);
        assert_eq!(result.items[0].item_key, "PXW99EKT");
        assert_eq!(result.items[0].version, 42);
        assert_eq!(
            result.items[0].citation_key.as_deref(),
            Some("martinCanopy2025")
        );
        assert_eq!(result.library_version.as_deref(), Some("902"));
        assert!(request
            .starts_with("GET /api/users/0/items/top?q=canopy%20water&limit=25 HTTP/1.1\r\n"));
        assert!(!request.contains("/connector/"));
    }

    #[test]
    fn lists_bounded_child_attachments_only_on_explicit_item_inspection() {
        let body = r#"[
          {"key":"ATTACH01","version":5,"data":{"itemType":"attachment","title":"Accepted manuscript","filename":"paper.pdf","contentType":"application/pdf","creators":[]}},
          {"key":"NOTE0001","version":2,"data":{"itemType":"note","title":"Reading note","creators":[]}}
        ]"#;
        let (address, server) = serve_zotero_once(body, "Zotero-API-Version: 3\r\n");
        let attachments = zotero_item_attachments_at(address, "PXW99EKT").unwrap();
        let request = server.join().unwrap();

        assert_eq!(attachments, vec![ZoteroAttachment {
            item_key: "ATTACH01".into(),
            title: "Accepted manuscript".into(),
            filename: Some("paper.pdf".into()),
            content_type: Some("application/pdf".into()),
        }]);
        assert!(request.starts_with(
            "GET /api/users/0/items/PXW99EKT/children?itemType=attachment&limit=25 HTTP/1.1\r\n"
        ));
        assert!(zotero_item_attachments_at(address, "../PXW99EKT").is_err());
    }

    #[test]
    fn degrades_zotero_probe_cleanly_when_the_port_is_closed() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);

        let status = zotero_status_at(address);
        assert!(!status.available);
        assert!(status.message.unwrap().contains("unavailable"));
    }

    #[test]
    fn validates_and_atomically_writes_user_selected_generated_exports() {
        assert_eq!(
            generated_export_extension("paper.final.qmd").unwrap(),
            "qmd"
        );
        assert_eq!(
            generated_export_extension("paper-submission.zip").unwrap(),
            "zip"
        );
        assert!(generated_export_extension("../paper.qmd").is_err());
        assert!(generated_export_extension("paper.pdf").is_err());
        for extension in ["bib", "json", "ris", "enw"] {
            assert_eq!(generated_export_extension(&format!("references.{extension}")).unwrap(), extension);
        }

        let directory = tempdir().unwrap();
        let path = directory.path().join("paper.docx");
        let result = save_generated_export_to_path(&path, "docx", b"word-package").unwrap();
        assert_eq!(result.bytes, 12);
        assert_eq!(fs::read(&path).unwrap(), b"word-package");
        assert!(
            save_generated_export_to_path(&directory.path().join("paper.html"), "docx", b"x")
                .is_err()
        );
    }
}
