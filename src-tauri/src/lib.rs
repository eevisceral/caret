use git2::{
    build::CheckoutBuilder, Cred, DiffOptions, PushOptions, RemoteCallbacks, Repository, Sort,
    Status, StatusOptions, Tree,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::env;
use std::path::{Path, PathBuf};
use tauri::menu::{Menu, MenuItemBuilder, PredefinedMenuItem, Submenu};
use tauri::{
    AppHandle, Emitter, Manager, State, UserAttentionType, WebviewUrl, WebviewWindowBuilder,
};
use tokio::sync::Mutex;
use uuid::Uuid;

mod assignments;
mod board;
mod candidate_integration;
mod credentials;
mod cursor_sdk_sidecar;
mod dictation;
mod external_attempts;
mod git_repo_scan;
mod github_checks;
mod goals;
mod isolated_workspace;
mod outcome_ledger;
mod run_journal;
mod scheduler;
mod service_core;
mod service_http;
mod slash_catalog;
mod storage_ops;
mod strategy;
mod terminal;
mod usage_ledger;
mod work_items;
mod workspace_file_index;
mod workspace_walk_denylist;

use credentials::CredentialStore;
use cursor_sdk_sidecar::SdkBridge;

use terminal::{terminal_close, terminal_open, terminal_resize, terminal_write};

#[cfg(desktop)]
use std::sync::OnceLock;
#[cfg(desktop)]
use tauri::image::Image;

/// Decoded once; also used by `WebviewWindowBuilder::icon` for the About window.
#[cfg(desktop)]
static APP_WINDOW_ICON: OnceLock<Image<'static>> = OnceLock::new();

#[cfg(desktop)]
fn app_window_icon() -> &'static Image<'static> {
    APP_WINDOW_ICON.get_or_init(|| {
        Image::from_bytes(include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/icons/128x128.png"
        )))
        .expect("decode embedded 128x128 app icon for window chrome")
    })
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct GitFileStatus {
    path: String,
    status: String,
    additions: i64,
    deletions: i64,
    staged: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct GitFileDiff {
    path: String,
    diff: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct GitLogEntry {
    sha: String,
    summary: String,
    author: String,
    timestamp: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct GitLogResponse {
    entries: Vec<GitLogEntry>,
    /// `true` when at least one more commit exists after this page.
    has_more: bool,
}

fn normalize_git_path(path: &str) -> String {
    path.replace('\\', "/")
}

/// A git path from the client must stay inside the working tree.
fn repo_relative_path(path: &str) -> Result<&str, String> {
    if path.is_empty()
        || path.starts_with('/')
        || path.starts_with('\\')
        || (path.len() >= 3 && path.as_bytes()[1] == b':')
    {
        return Err(format!("path must stay inside the repository: {path}"));
    }
    if path.split(['/', '\\']).any(|part| part == "..") {
        return Err(format!("path must stay inside the repository: {path}"));
    }
    Ok(path)
}

fn diff_stats_for_path(
    repo: &Repository,
    head_tree: Option<&Tree>,
    path: &str,
    include_index: bool,
    include_workdir: bool,
) -> Result<(i64, i64), git2::Error> {
    let mut additions = 0i64;
    let mut deletions = 0i64;

    if include_index {
        let mut options = DiffOptions::new();
        options.pathspec(path).include_untracked(true);
        let diff = repo.diff_tree_to_index(head_tree, None, Some(&mut options))?;
        let stats = diff.stats()?;
        additions += stats.insertions() as i64;
        deletions += stats.deletions() as i64;
    }

    if include_workdir {
        let mut options = DiffOptions::new();
        options
            .pathspec(path)
            .include_untracked(true)
            .recurse_untracked_dirs(true)
            .show_untracked_content(true);
        let diff = repo.diff_index_to_workdir(None, Some(&mut options))?;
        let stats = diff.stats()?;
        additions += stats.insertions() as i64;
        deletions += stats.deletions() as i64;
    }

    Ok((additions, deletions))
}

fn diff_patch_to_string(patch: &mut git2::Patch) -> Result<String, git2::Error> {
    let buf = patch.to_buf()?;
    Ok(buf
        .as_str()
        .map(|value| value.to_string())
        .unwrap_or_else(|| String::from_utf8_lossy(&buf).to_string()))
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct WorkspaceEntry {
    id: String,
    name: String,
    path: String,
    cursor_bin: Option<String>,
    #[serde(default)]
    settings: WorkspaceSettings,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct WorkspaceInfo {
    id: String,
    name: String,
    path: String,
    connected: bool,
    cursor_bin: Option<String>,
    #[serde(default)]
    settings: WorkspaceSettings,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
struct CommandMapNodePosition {
    x: f64,
    y: f64,
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "groupId")]
    group_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    collapsed: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
struct CommandMapViewport {
    x: f64,
    y: f64,
    zoom: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
struct CommandMapWaypoint {
    id: String,
    x: f64,
    y: f64,
    label: String,
    color: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
struct CommandMapState {
    #[serde(default, rename = "nodePositions")]
    node_positions: HashMap<String, CommandMapNodePosition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    viewport: Option<CommandMapViewport>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    waypoints: Vec<CommandMapWaypoint>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct LaunchScriptEntry {
    id: String,
    script: String,
    icon: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    label: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
struct WorkspaceSettings {
    #[serde(default, rename = "sidebarCollapsed")]
    sidebar_collapsed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "sortOrder")]
    sort_order: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "groupId")]
    group_id: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "cloneSourceWorkspaceId"
    )]
    clone_source_workspace_id: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "baseRevision"
    )]
    base_revision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "gitRoot")]
    git_root: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "launchScript"
    )]
    launch_script: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "launchScripts"
    )]
    launch_scripts: Option<Vec<LaunchScriptEntry>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "worktreeSetupScript"
    )]
    worktree_setup_script: Option<String>,
    /// Designated as a bot-run department (org chart legibility).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    is_department: Option<bool>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "worktreesFolder"
    )]
    worktrees_folder: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "commandMap"
    )]
    command_map: Option<CommandMapState>,
}

#[derive(Serialize, Clone)]
pub(crate) struct AppServerEvent {
    workspace_id: String,
    message: Value,
}

/// Per-thread turn id counter; agent persistence lives in the Node `@cursor/sdk` bridge.
struct AppState {
    workspaces: Mutex<HashMap<String, WorkspaceEntry>>,
    /// Local PTY sessions for the in-app debug terminal (xterm + shell).
    terminals: terminal::SessionRegistry,
    /// Shared so the stdout task can remove the entry when the stream ends.
    attached_threads: Mutex<HashSet<String>>,
    /// Keys `{workspace_id}:{thread_id}` for threads created via `start_thread` before their first `send_user_message`.
    /// The first **`@cursor/sdk`** send omits **`resume`** so **`Agent.create`** runs for provisional ids.
    pending_sdk_first_send_skip_resume_keys: Mutex<HashSet<String>>,
    storage_path: PathBuf,
    work_items_lock: Mutex<()>,
    sdk_bridge: SdkBridge,
    /// Keychain-backed Cursor API key storage.
    credentials: credentials::KeychainStore,
    /// Serializes assignment store access between commands and the scheduler.
    assignments_lock: Mutex<()>,
    /// Latest scheduler tick outcome per assignment, for the UI status panel.
    scheduler_status: Mutex<HashMap<String, scheduler::TickOutcome>>,
    /// Local team-service host, when started.
    service: Mutex<Option<service_http::ServiceHandle>>,
}

fn app_settings_path_for(storage: &Path) -> PathBuf {
    storage.with_file_name("app_settings.json")
}

/// Backs up the durable stores and prunes resolved runs older than the
/// retention window. Runs at startup; failures never block the app.
fn maintain_storage(state: &AppState) {
    let storage = &state.storage_path;
    if let Err(error) = storage_ops::create_backups(storage, 5) {
        eprintln!("[caret] backup pass failed: {error}");
    }
    // Outcome ledger retention (180 days; the redacted export keeps the rest).
    {
        let path = outcome_ledger_store_path(state);
        let now = run_journal::now_ms();
        let retention = 180 * 24 * 60 * 60 * 1000;
        if let Err(error) = outcome_ledger::prune(&path, now, retention) {
            eprintln!("[caret] outcome retention failed: {error}");
        }
    }
    let journal = run_journal::RunJournal(storage.with_file_name("run-journal.json"));
    match journal.prune_resolved(run_journal::now_ms()) {
        Ok(0) => {}
        Ok(removed) => eprintln!("[caret] retention removed {removed} resolved run records."),
        Err(error) => eprintln!("[caret] retention pass failed: {error}"),
    }
}

#[tauri::command]
async fn export_caret_data(
    destination: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let storage = state.storage_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let destination = PathBuf::from(destination.trim());
        if destination.as_os_str().is_empty() {
            return Err("Choose a file path for the export.".to_owned());
        }
        storage_ops::export_to(&storage, &destination)
            .map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn delete_work_item(
    workspace_id: String,
    thread_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let _guard = state.work_items_lock.lock().await;
    let path = state.storage_path.with_file_name("work-items.json");
    tauri::async_runtime::spawn_blocking(move || {
        work_items::delete(&path, &workspace_id, &thread_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

impl AppState {
    fn load(app: AppHandle) -> Result<Self, String> {
        let storage_path = app
            .path()
            .app_data_dir()
            .map_err(|error| format!("Could not locate Caret’s data directory: {error}"))?
            .join("workspaces.json");
        let workspaces = read_workspaces(&storage_path).map_err(|error| {
            format!(
                "Could not open Caret’s workspaces at {}: {error}",
                storage_path.display()
            )
        })?;
        Ok(Self {
            workspaces: Mutex::new(workspaces),
            terminals: terminal::new_session_registry(),
            attached_threads: Mutex::new(HashSet::new()),
            pending_sdk_first_send_skip_resume_keys: Mutex::new(HashSet::new()),
            sdk_bridge: SdkBridge::new(storage_path.with_file_name("run-journal.json")),
            storage_path,
            work_items_lock: Mutex::new(()),
            credentials: credentials::KeychainStore,
            assignments_lock: Mutex::new(()),
            scheduler_status: Mutex::new(HashMap::new()),
            service: Mutex::new(None),
        })
    }
}

fn assignments_store_path(state: &AppState) -> PathBuf {
    state
        .storage_path
        .with_file_name(assignments::ASSIGNMENTS_FILE)
}

fn work_items_store_path(state: &AppState) -> PathBuf {
    state.storage_path.with_file_name("work-items.json")
}

fn ledger_path_for(store: &Path) -> PathBuf {
    usage_ledger::ledger_path(store.parent().unwrap_or_else(|| Path::new(".")))
}

fn service_state_path(state: &AppState) -> PathBuf {
    state
        .storage_path
        .with_file_name(service_core::SERVICE_FILE)
}

fn goals_store_path(state: &AppState) -> PathBuf {
    state.storage_path.with_file_name(goals::GOALS_FILE)
}

fn outcome_ledger_store_path(state: &AppState) -> PathBuf {
    state
        .storage_path
        .with_file_name(outcome_ledger::OUTCOME_LEDGER_FILE)
}

/// Records one outcome event; failures never block the triggering action.
fn record_outcome(state: &AppState, event: outcome_ledger::NewOutcome, now_ms: u64) {
    let path = outcome_ledger_store_path(state);
    if let Err(error) = outcome_ledger::record(&path, event, now_ms) {
        tracing::warn!(%error, "Could not record an outcome event");
    }
}

fn service_admin_token() -> Result<String, String> {
    let store = credentials::KeychainStore;
    store
        .load(credentials::KEYCHAIN_SERVICE, "caret-service-admin")?
        .ok_or_else(|| "Start the team service once to create its admin credential.".to_owned())
}

/// Migrates a legacy plaintext settings key into the Keychain. Runs before
/// any settings read; failures keep the settings copy so no secret is lost.
fn migrate_credentials(state: &AppState) {
    if let Err(error) = credentials::migrate_plaintext(
        &state.credentials,
        &app_settings_path_for(&state.storage_path),
    ) {
        eprintln!("[caret] {error}");
    }
}

/// Status reported to the UI. Never contains the secret itself.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CredentialStatus {
    configured: bool,
    source: credentials::CredentialSource,
}

fn credential_status(state: &AppState) -> Result<CredentialStatus, String> {
    let (_, source) = credentials::stored_credential(
        &state.credentials,
        &app_settings_path_for(&state.storage_path),
    )?;
    Ok(CredentialStatus {
        configured: source != credentials::CredentialSource::None,
        source,
    })
}

/// Map / sidebar ordering: explicit `sort_order` first, then name, then id for stability.
fn workspace_flow_order_cmp(
    sort_a: Option<f64>,
    sort_b: Option<f64>,
    name_a: &str,
    name_b: &str,
    id_a: &str,
    id_b: &str,
) -> std::cmp::Ordering {
    match (sort_a, sort_b) {
        (Some(ao), Some(bo)) => ao
            .total_cmp(&bo)
            .then_with(|| name_a.cmp(name_b))
            .then_with(|| id_a.cmp(id_b)),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => name_a.cmp(name_b).then_with(|| id_a.cmp(id_b)),
    }
}

fn workspace_entry_persist_cmp(a: &WorkspaceEntry, b: &WorkspaceEntry) -> std::cmp::Ordering {
    workspace_flow_order_cmp(
        a.settings.sort_order,
        b.settings.sort_order,
        &a.name,
        &b.name,
        &a.id,
        &b.id,
    )
}

fn workspace_entries_sorted_for_persist(
    map: &HashMap<String, WorkspaceEntry>,
) -> Vec<WorkspaceEntry> {
    let mut v: Vec<WorkspaceEntry> = map.values().cloned().collect();
    v.sort_by(workspace_entry_persist_cmp);
    v
}

fn next_workspace_sort_order(map: &HashMap<String, WorkspaceEntry>) -> f64 {
    map.values()
        .filter_map(|e| e.settings.sort_order)
        .max_by(|a, b| a.total_cmp(b))
        .map(|m| m + 1.0)
        .unwrap_or(0.0)
}

fn read_workspaces(path: &PathBuf) -> Result<HashMap<String, WorkspaceEntry>, String> {
    let data = match std::fs::read_to_string(path) {
        Ok(data) => data,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(HashMap::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut list: Vec<WorkspaceEntry> = serde_json::from_str(&data).map_err(|e| e.to_string())?;

    let max_so = list
        .iter()
        .filter_map(|e| e.settings.sort_order)
        .max_by(|a, b| a.total_cmp(b));

    let mut next = max_so.map(|m| m + 1.0).unwrap_or(0.0);
    let mut changed = false;
    for entry in list.iter_mut() {
        if entry.settings.sort_order.is_none() {
            entry.settings.sort_order = Some(next);
            next += 1.0;
            changed = true;
        }
    }

    if changed {
        list.sort_by(workspace_entry_persist_cmp);
        write_workspaces(path, &list)?;
    }

    Ok(list
        .into_iter()
        .map(|entry| (entry.id.clone(), entry))
        .collect())
}

fn write_workspaces(path: &PathBuf, entries: &[WorkspaceEntry]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or("The workspace settings directory is unavailable.")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    serde_json::to_writer_pretty(&mut staged, entries).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    staged.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

fn app_settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("app_settings.json"))
}
fn default_app_settings_value() -> Value {
    serde_json::from_str(include_str!("../default_app_settings.json")).expect(
        "default_app_settings.json must be valid JSON and match the bundled AppSettings shape",
    )
}

fn merge_json_objects(base: Value, overlay: Value) -> Value {
    match (base, overlay) {
        (Value::Object(mut base_map), Value::Object(overlay_map)) => {
            for (k, v) in overlay_map {
                let merged = match base_map.get(&k) {
                    Some(bv) if bv.is_object() && v.is_object() => {
                        merge_json_objects(bv.clone(), v.clone())
                    }
                    _ => v,
                };
                base_map.insert(k, merged);
            }
            Value::Object(base_map)
        }
        (_, overlay) => overlay,
    }
}

fn read_merged_app_settings(path: &PathBuf) -> Result<Value, String> {
    let default = default_app_settings_value();
    if !path.exists() {
        return Ok(default);
    }
    let data = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let parsed: Value = match serde_json::from_str(&data) {
        Ok(v) => v,
        Err(_) => return Ok(default),
    };
    Ok(merge_json_objects(default, parsed))
}

fn write_app_settings_file(path: &PathBuf, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let data = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    std::fs::write(path, data).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_app_settings(app: AppHandle) -> Result<Value, String> {
    let path = app_settings_path(&app)?;
    let mut value = read_merged_app_settings(&path)?;
    // Credentials never travel through general settings IPC.
    credentials::strip_legacy_field(&mut value);
    Ok(value)
}

#[tauri::command]
async fn update_app_settings(
    app: AppHandle,
    _state: State<'_, AppState>,
    mut settings: Value,
) -> Result<Value, String> {
    if !settings.is_object() {
        return Err("settings must be a JSON object".to_string());
    }
    // Credentials are managed by the dedicated commands only; never persist
    // or overwrite them through settings.
    credentials::strip_legacy_field(&mut settings);
    let path = app_settings_path(&app)?;
    write_app_settings_file(&path, &settings)?;
    Ok(settings)
}

#[tauri::command]
fn is_mobile_runtime() -> Result<bool, String> {
    Ok(is_mobile_build())
}

/// Used by modules (e.g. `terminal`) that are not `#[tauri::command]` entry points.
pub(crate) fn is_mobile_build() -> bool {
    false
}

#[tauri::command]
fn set_main_window_urgency(app: AppHandle, active: bool) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main webview window not found".to_string())?;
    if active {
        window
            .request_user_attention(Some(UserAttentionType::Informational))
            .map_err(|e| e.to_string())
    } else {
        window
            .request_user_attention(None)
            .map_err(|e| e.to_string())
    }
}

/// Resolve and validate a workspace directory before persisting.
pub(crate) fn validate_workspace_directory(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Workspace path is empty".to_string());
    }
    let pb = PathBuf::from(trimmed);
    let canonical = std::fs::canonicalize(&pb)
        .map_err(|e| format!("Could not resolve workspace path: {}", e))?;
    let meta =
        std::fs::metadata(&canonical).map_err(|e| format!("Could not read workspace: {}", e))?;
    if !meta.is_dir() {
        return Err("Workspace path must be a folder".to_string());
    }
    Ok(canonical)
}

#[cfg(unix)]
fn cursor_bin_is_executable(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn cursor_bin_is_executable(_meta: &std::fs::Metadata) -> bool {
    true
}

/// When set, `cursor_bin` must exist, be a regular file, and be executable (on Unix).
fn validate_cursor_bin(cursor_bin: &Option<String>) -> Result<(), String> {
    let Some(raw) = cursor_bin else {
        return Ok(());
    };
    let t = raw.trim();
    if t.is_empty() {
        return Ok(());
    }
    let pb = PathBuf::from(t);
    let meta = std::fs::metadata(&pb).map_err(|e| format!("Agent binary not found: {}", e))?;
    if !meta.is_file() {
        return Err("Agent binary path must point to a file".to_string());
    }
    if !cursor_bin_is_executable(&meta) {
        return Err("Agent binary is not executable".to_string());
    }
    Ok(())
}

/// Cursor API key: Keychain first, then any legacy plaintext settings copy
/// that has not migrated, then `CURSOR_API_KEY` in the Tauri process
/// environment (handy for development).
pub(crate) fn resolve_cursor_api_key_for_agent(app: &AppHandle) -> Option<String> {
    let Ok(path) = app_settings_path(app) else {
        return env::var("CURSOR_API_KEY")
            .ok()
            .filter(|k| !k.trim().is_empty());
    };
    let store = credentials::KeychainStore;
    credentials::resolve_credential(&store, &path, env::var("CURSOR_API_KEY").ok())
        .ok()
        .and_then(|(secret, _)| secret)
}

#[tauri::command]
fn get_credential_status(state: State<'_, AppState>) -> Result<CredentialStatus, String> {
    credential_status(&state)
}

#[tauri::command]
async fn set_cursor_credential(
    secret: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<CredentialStatus, String> {
    credentials::save_credential(&state.credentials, &secret)?;
    let status = credential_status(&state)?;
    // The runtime reads the key when the sidecar starts; restart it so the
    // new credential takes effect.
    state.sdk_bridge.shutdown(&app).await;
    Ok(status)
}

#[tauri::command]
async fn clear_cursor_credential(
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<CredentialStatus, String> {
    credentials::clear_credential(&state.credentials, &app_settings_path(&app)?)?;
    let status = credential_status(&state)?;
    state.sdk_bridge.shutdown(&app).await;
    Ok(status)
}

/// A work item plus the runtime facts that make its evidence fresh or stale.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkItemView {
    #[serde(flatten)]
    item: work_items::WorkItem,
    /// Current HEAD of the isolated checkout, when it is a Git checkout.
    checkout_head: Option<String>,
}

fn checkout_head_of(path: &str) -> Option<String> {
    let repo = git2::Repository::open(std::path::Path::new(path)).ok()?;
    let head = repo.head().ok()?.peel_to_commit().ok()?;
    Some(head.id().to_string())
}

#[tauri::command]
async fn list_work_items(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<WorkItemView>, String> {
    let workspace = state
        .workspaces
        .lock()
        .await
        .get(&workspace_id)
        .cloned()
        .ok_or("Workspace not found.")?;
    let _guard = state.work_items_lock.lock().await;
    let items = work_items::list(
        &state.storage_path.with_file_name("work-items.json"),
        &workspace_id,
    )
    .map_err(|error| format!("Could not read work items: {error}"))?;
    drop(_guard);
    let checkout_head = if workspace.settings.base_revision.is_some() {
        let path = workspace.path;
        tauri::async_runtime::spawn_blocking(move || checkout_head_of(&path))
            .await
            .map_err(|error| error.to_string())?
    } else {
        None
    };
    Ok(items
        .into_iter()
        .map(|item| WorkItemView {
            item,
            checkout_head: checkout_head.clone(),
        })
        .collect())
}

#[tauri::command]
async fn save_work_item(
    workspace_id: String,
    input: work_items::WorkItemInput,
    state: State<'_, AppState>,
) -> Result<work_items::WorkItem, String> {
    let _guard = state.work_items_lock.lock().await;
    let workspaces = state.workspaces.lock().await;
    if !workspaces.contains_key(&workspace_id) {
        return Err("Workspace not found.".to_owned());
    }
    work_items::save(
        &state.storage_path.with_file_name("work-items.json"),
        workspace_id,
        input,
    )
}

#[tauri::command]
async fn update_work_candidate(
    workspace_id: String,
    thread_id: String,
    revision: u32,
    action: work_items::CandidateAction,
    state: State<'_, AppState>,
) -> Result<work_items::WorkItem, String> {
    let _guard = state.work_items_lock.lock().await;
    let workspace = state
        .workspaces
        .lock()
        .await
        .get(&workspace_id)
        .cloned()
        .ok_or("Workspace not found.")?;
    let base = workspace
        .settings
        .base_revision
        .ok_or("Open an isolated checkout to review a candidate.")?;
    let store = state.storage_path.with_file_name("work-items.json");
    let action_kind = action_kind_of(&action);
    let now_ms = run_journal::now_ms();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        work_items::update_candidate(
            &store,
            &workspace_id,
            &thread_id,
            revision,
            std::path::Path::new(&workspace.path),
            &base,
            action,
        )
    })
    .await
    .map_err(|error| error.to_string())?;
    let outcome = outcome?;
    // Record the transition on the outcome ledger (stats SSOT). The key
    // embeds the commit + revision so a replayed action cannot double count.
    if let Some(candidate) = outcome.candidates.last() {
        if let Some(kind) = action_kind {
            record_outcome(
                &state,
                outcome_ledger::NewOutcome {
                    kind,
                    key: outcome_ledger::event_key(
                        kind,
                        &format!("{}:{}:{}", outcome.thread_id, revision, candidate.commit),
                    ),
                    goal_id: outcome.goal_id.clone(),
                    workspace_id: outcome.workspace_id.clone(),
                    thread_id: Some(outcome.thread_id.clone()),
                    revision: Some(candidate.commit.clone()),
                    tokens: None,
                    note: None,
                },
                now_ms,
            );
        }
    }
    check_goal_completion(&state, outcome.goal_id.as_deref()).await;
    Ok(outcome)
}

/// The outcome kind a candidate action maps to, if it records one.
fn action_kind_of(action: &work_items::CandidateAction) -> Option<outcome_ledger::OutcomeKind> {
    match action {
        work_items::CandidateAction::Record => Some(outcome_ledger::OutcomeKind::CandidateRecorded),
        work_items::CandidateAction::Decide { accepted, .. } => {
            if *accepted {
                Some(outcome_ledger::OutcomeKind::CandidateAccepted)
            } else {
                Some(outcome_ledger::OutcomeKind::CandidateDeclined)
            }
        }
    }
}

/// Marks a goal completed by evidence when its accepted-candidate count
/// reaches the requirement, and records the outcome event exactly once.
async fn check_goal_completion(state: &AppState, goal_id: Option<&str>) {
    let Some(goal_id) = goal_id else { return };
    let Ok(Some(goal)) = goals::get(&goals_store_path(state), goal_id) else {
        return;
    };
    if goal.status != goals::GoalStatus::Active {
        return;
    }
    let events_path = outcome_ledger_store_path(state);
    let goal_id_owned = goal_id.to_owned();
    let count = tauri::async_runtime::spawn_blocking(move || {
        outcome_ledger::count_kind(
            &events_path,
            outcome_ledger::OutcomeKind::CandidateAccepted,
            Some(&goal_id_owned),
        )
    })
    .await
    .map_err(|error| error.to_string())
    .ok()
    .and_then(|count| count.ok());
    let Some(count) = count else { return };
    if count >= goal.min_accepted {
        if let Ok(Some(updated)) =
            goals::mark_completed_if_active(&goals_store_path(state), goal_id)
        {
            let now_ms = run_journal::now_ms();
            record_outcome(
                state,
                outcome_ledger::NewOutcome {
                    kind: outcome_ledger::OutcomeKind::GoalCompleted,
                    key: outcome_ledger::event_key(
                        outcome_ledger::OutcomeKind::GoalCompleted,
                        &updated.id,
                    ),
                    goal_id: Some(updated.id.clone()),
                    workspace_id: updated.workspace_id.clone(),
                    thread_id: None,
                    revision: None,
                    tokens: None,
                    note: Some(updated.title.clone()),
                },
                now_ms,
            );
        }
    }
}

#[tauri::command]
async fn promote_work_candidate(
    workspace_id: String,
    thread_id: String,
    revision: u32,
    commit: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let _guard = state.work_items_lock.lock().await;
    let workspace = state
        .workspaces
        .lock()
        .await
        .get(&workspace_id)
        .cloned()
        .ok_or("Workspace not found.")?;
    let path = state.storage_path.with_file_name("work-items.json");
    tauri::async_runtime::spawn_blocking(move || {
        work_items::promote_candidate(
            &path,
            std::path::Path::new(&workspace.path),
            &workspace_id,
            &thread_id,
            revision,
            &commit,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

async fn candidate_source(
    state: &AppState,
    workspace_id: &str,
) -> Result<(WorkspaceEntry, WorkspaceEntry), String> {
    let workspaces = state.workspaces.lock().await;
    let workspace = workspaces.get(workspace_id).ok_or("Workspace not found.")?;
    let id = workspace
        .settings
        .clone_source_workspace_id
        .as_ref()
        .ok_or("This checkout has no source workspace.")?;
    let source = workspaces
        .get(id)
        .ok_or("The source workspace is no longer on the map.")?;
    Ok((workspace.clone(), source.clone()))
}

fn open_integration_source(
    checkout: &WorkspaceEntry,
    source: &WorkspaceEntry,
) -> Result<Repository, String> {
    let checkout_repo = Repository::open(&checkout.path).map_err(|error| error.to_string())?;
    let source_repo = Repository::open(&source.path).map_err(|error| error.to_string())?;
    let canonical = |repo: &Repository| {
        repo.commondir()
            .canonicalize()
            .map_err(|error| error.to_string())
    };
    if !checkout_repo.is_worktree() || canonical(&checkout_repo)? != canonical(&source_repo)? {
        return Err(
            "The candidate checkout is no longer linked to the source repository.".to_owned(),
        );
    }
    Ok(source_repo)
}

#[tauri::command]
async fn get_candidate_integration_target(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<candidate_integration::IntegrationTarget, String> {
    let (checkout, source) = candidate_source(&state, &workspace_id).await?;
    let repo = open_integration_source(&checkout, &source)?;
    candidate_integration::target(&repo)
}

#[tauri::command]
async fn integrate_work_candidate(
    workspace_id: String,
    thread_id: String,
    revision: u32,
    commit: String,
    target_branch: String,
    target_revision: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let _guard = state.work_items_lock.lock().await;
    let (checkout, source) = candidate_source(&state, &workspace_id).await?;
    let path = state.storage_path.with_file_name("work-items.json");
    tauri::async_runtime::spawn_blocking(move || {
        work_items::accepted_candidate_id(&path, &workspace_id, &thread_id, revision, &commit)?;
        let oid = git2::Oid::from_str(&commit).map_err(|error| error.to_string())?;
        let repo = open_integration_source(&checkout, &source)?;
        candidate_integration::integrate(&repo, &target_branch, &target_revision, oid)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn refresh_candidate_checks(
    workspace_id: String,
    thread_id: String,
    revision: u32,
    commit: String,
    state: State<'_, AppState>,
) -> Result<work_items::WorkItem, String> {
    let (checkout, source) = candidate_source(&state, &workspace_id).await?;
    open_integration_source(&checkout, &source)?;
    let path = state.storage_path.with_file_name("work-items.json");
    work_items::check_evidence_target(&path, &workspace_id, &thread_id, revision, &commit)?;
    let repository = github_checks::origin(std::path::Path::new(&source.path))?;
    let evidence = github_checks::fetch(repository.clone(), &commit).await?;
    let _guard = state.work_items_lock.lock().await;
    let (checkout, source) = candidate_source(&state, &workspace_id).await?;
    open_integration_source(&checkout, &source)?;
    if github_checks::origin(std::path::Path::new(&source.path))? != repository {
        return Err(
            "Origin changed while loading checks. Retry against the current repository.".to_owned(),
        );
    }
    work_items::record_check_evidence(
        &path,
        &workspace_id,
        &thread_id,
        revision,
        &commit,
        evidence,
    )
}

#[tauri::command]
async fn get_work_candidate_diff(
    workspace_id: String,
    thread_id: String,
    commit: String,
    state: State<'_, AppState>,
) -> Result<work_items::CandidateDiff, String> {
    let workspace = state
        .workspaces
        .lock()
        .await
        .get(&workspace_id)
        .cloned()
        .ok_or("Workspace not found.")?;
    let path = state.storage_path.with_file_name("work-items.json");
    tauri::async_runtime::spawn_blocking(move || {
        work_items::candidate_diff(
            &path,
            &workspace_id,
            &thread_id,
            &commit,
            std::path::Path::new(&workspace.path),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_workspaces(state: State<'_, AppState>) -> Result<Vec<WorkspaceInfo>, String> {
    let workspaces = state.workspaces.lock().await;
    let runtime_running = state.sdk_bridge.is_running().await;
    let conversations = state.attached_threads.lock().await;
    let mut result = Vec::new();
    for entry in workspaces.values() {
        // Check if workspace has any active conversations
        let connected = runtime_running
            && conversations
                .iter()
                .any(|key| key.starts_with(&format!("{}:", entry.id)));
        result.push(WorkspaceInfo {
            id: entry.id.clone(),
            name: entry.name.clone(),
            path: entry.path.clone(),
            cursor_bin: entry.cursor_bin.clone(),
            connected,
            settings: entry.settings.clone(),
        });
    }
    result.sort_by(|a, b| {
        workspace_flow_order_cmp(
            a.settings.sort_order,
            b.settings.sort_order,
            &a.name,
            &b.name,
            &a.id,
            &b.id,
        )
    });
    Ok(result)
}

#[tauri::command]
async fn add_workspace(
    path: String,
    cursor_bin: Option<String>,
    state: State<'_, AppState>,
    _app: AppHandle,
) -> Result<Vec<WorkspaceInfo>, String> {
    let resolved_path = validate_workspace_directory(&path)?;
    let cursor_bin = cursor_bin
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    validate_cursor_bin(&cursor_bin)?;

    let created = {
        let mut workspaces = state.workspaces.lock().await;
        let mut out: Vec<WorkspaceInfo> = Vec::new();

        if git_repo_scan::is_git_workdir(&resolved_path) {
            // Any checkout (including linked worktrees): user explicitly picked this folder.
            let path_string = resolved_path.to_string_lossy().to_string();
            let name = resolved_path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("Workspace")
                .to_string();
            let next_sort = next_workspace_sort_order(&workspaces);
            let entry = WorkspaceEntry {
                id: Uuid::new_v4().to_string(),
                name,
                path: path_string.clone(),
                cursor_bin: cursor_bin.clone(),
                settings: WorkspaceSettings {
                    sort_order: Some(next_sort),
                    ..Default::default()
                },
            };
            out.push(WorkspaceInfo {
                id: entry.id.clone(),
                name: entry.name.clone(),
                path: path_string,
                cursor_bin: entry.cursor_bin.clone(),
                connected: false,
                settings: entry.settings.clone(),
            });
            workspaces.insert(entry.id.clone(), entry);
        } else {
            let mut roots = git_repo_scan::scan_nested_git_roots(&resolved_path)?;
            if roots.len() > git_repo_scan::MAX_NESTED_WORKSPACE_AUTO_IMPORT {
                roots.truncate(git_repo_scan::MAX_NESTED_WORKSPACE_AUTO_IMPORT);
            }
            if roots.is_empty() {
                let path_string = resolved_path.to_string_lossy().to_string();
                let name = resolved_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Workspace")
                    .to_string();
                let next_sort = next_workspace_sort_order(&workspaces);
                let entry = WorkspaceEntry {
                    id: Uuid::new_v4().to_string(),
                    name,
                    path: path_string.clone(),
                    cursor_bin: cursor_bin.clone(),
                    settings: WorkspaceSettings {
                        sort_order: Some(next_sort),
                        ..Default::default()
                    },
                };
                out.push(WorkspaceInfo {
                    id: entry.id.clone(),
                    name: entry.name.clone(),
                    path: path_string,
                    cursor_bin: entry.cursor_bin.clone(),
                    connected: false,
                    settings: entry.settings.clone(),
                });
                workspaces.insert(entry.id.clone(), entry);
            } else {
                let mut next_sort = next_workspace_sort_order(&workspaces);
                for root in roots {
                    let path_string = root.to_string_lossy().to_string();
                    let name = git_repo_scan::nested_repo_workspace_name(&resolved_path, &root);
                    let entry = WorkspaceEntry {
                        id: Uuid::new_v4().to_string(),
                        name,
                        path: path_string.clone(),
                        cursor_bin: cursor_bin.clone(),
                        settings: WorkspaceSettings {
                            sort_order: Some(next_sort),
                            ..Default::default()
                        },
                    };
                    next_sort += 1.0;
                    out.push(WorkspaceInfo {
                        id: entry.id.clone(),
                        name: entry.name.clone(),
                        path: path_string,
                        cursor_bin: entry.cursor_bin.clone(),
                        connected: false,
                        settings: entry.settings.clone(),
                    });
                    workspaces.insert(entry.id.clone(), entry);
                }
            }
        }

        let list = workspace_entries_sorted_for_persist(&workspaces);
        write_workspaces(&state.storage_path, &list)?;
        out
    };

    Ok(created)
}

#[tauri::command]
async fn create_isolated_workspace(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<WorkspaceInfo, String> {
    let source = state
        .workspaces
        .lock()
        .await
        .get(&workspace_id)
        .cloned()
        .ok_or("Workspace not found.")?;
    let entry = create_isolated_entry(&state, &source, None).await?;
    Ok(WorkspaceInfo {
        id: entry.id,
        name: entry.name,
        path: entry.path,
        cursor_bin: entry.cursor_bin,
        connected: false,
        settings: entry.settings,
    })
}

#[tauri::command]
async fn remove_workspace(
    id: String,
    cleanup: Option<bool>,
    discard_changes: Option<bool>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    let cleanup_requested = cleanup.unwrap_or(false);
    {
        let mut workspaces = state.workspaces.lock().await;
        let Some(entry) = workspaces.get(&id) else {
            return Ok(());
        };
        if cleanup_requested {
            let prefix = format!("{id}:");
            if state
                .attached_threads
                .lock()
                .await
                .iter()
                .any(|key| key.starts_with(&prefix))
            {
                return Err(
                    "This checkout still has attached agents. Archive them before removing it."
                        .to_owned(),
                );
            }
            let source_id = entry
                .settings
                .clone_source_workspace_id
                .as_ref()
                .ok_or("Only isolated checkouts created by Caret can be cleaned up here.")?;
            let source = workspaces
                .get(source_id)
                .ok_or("The source workspace is no longer on the map.")?
                .path
                .clone();
            let checkout = entry.path.clone();
            let registry_path = state
                .storage_path
                .with_file_name(isolated_workspace::REGISTRY_FILE);
            let workspace_id = id.clone();
            tauri::async_runtime::spawn_blocking(move || {
                isolated_workspace::cleanup(
                    &registry_path,
                    &workspace_id,
                    Path::new(&checkout),
                    Path::new(&source),
                    discard_changes.unwrap_or(false),
                )
            })
            .await
            .map_err(|error| error.to_string())??;
        }
        let mut list = workspace_entries_sorted_for_persist(&workspaces);
        list.retain(|entry| entry.id != id);
        write_workspaces(&state.storage_path, &list)?;
        workspaces.remove(&id);
    }

    let prefix = format!("{id}:");
    let thread_ids = {
        let mut conversations = state.attached_threads.lock().await;
        let keys_to_remove: Vec<String> = conversations
            .iter()
            .filter(|key| key.starts_with(&prefix))
            .cloned()
            .collect();
        let thread_ids: Vec<String> = keys_to_remove
            .iter()
            .filter_map(|key| key.strip_prefix(&prefix).map(str::to_string))
            .collect();
        for key in &keys_to_remove {
            conversations.remove(key);
        }
        thread_ids
    };
    {
        let mut pending = state.pending_sdk_first_send_skip_resume_keys.lock().await;
        pending.retain(|key| !key.starts_with(&prefix));
    }
    if !thread_ids.is_empty() && state.sdk_bridge.ensure(&app).await.is_ok() {
        for thread_id in thread_ids {
            let _ = state
                .sdk_bridge
                .fire_json(json!({
                    "op": "closeAgent",
                    "workspaceId": id,
                    "threadId": thread_id
                }))
                .await;
        }
    }

    Ok(())
}

/// What removing this isolated checkout would delete or keep.
#[tauri::command]
async fn get_isolated_cleanup_preview(
    id: String,
    state: State<'_, AppState>,
) -> Result<isolated_workspace::CleanupPreview, String> {
    let (checkout_path, source_workspace_id) = {
        let workspaces = state.workspaces.lock().await;
        let entry = workspaces.get(&id).ok_or("Workspace not found.")?;
        (
            entry.path.clone(),
            entry.settings.clone_source_workspace_id.clone(),
        )
    };
    let Some(source_id) = source_workspace_id else {
        return Err("Only isolated checkouts created by Caret can be cleaned up here.".to_owned());
    };
    let source_path = state
        .workspaces
        .lock()
        .await
        .get(&source_id)
        .map(|entry| entry.path.clone())
        .ok_or("The source workspace is no longer on the map.")?;
    let registry_path = state
        .storage_path
        .with_file_name(isolated_workspace::REGISTRY_FILE);
    let leased = state
        .attached_threads
        .lock()
        .await
        .iter()
        .any(|key| key.starts_with(&format!("{id}:")));
    let mut preview = tauri::async_runtime::spawn_blocking(move || {
        isolated_workspace::preview(
            &registry_path,
            &id,
            std::path::Path::new(&checkout_path),
            std::path::Path::new(&source_path),
        )
    })
    .await
    .map_err(|error| error.to_string())??;
    if leased {
        preview
            .blockers
            .push("This checkout still has attached agents.".to_owned());
    }
    Ok(preview)
}

#[tauri::command]
async fn update_workspace_settings(
    id: String,
    settings: WorkspaceSettings,
    state: State<'_, AppState>,
) -> Result<WorkspaceInfo, String> {
    let (entry_snapshot, list) = {
        let mut workspaces = state.workspaces.lock().await;
        let entry_snapshot = match workspaces.get_mut(&id) {
            Some(entry) => {
                entry.settings = settings.clone();
                entry.clone()
            }
            None => return Err("workspace not found".to_string()),
        };
        let list = workspace_entries_sorted_for_persist(&workspaces);
        (entry_snapshot, list)
    };
    write_workspaces(&state.storage_path, &list)?;

    let runtime_running = state.sdk_bridge.is_running().await;
    let conversations = state.attached_threads.lock().await;
    let connected = runtime_running
        && conversations
            .iter()
            .any(|key| key.starts_with(&format!("{}:", id)));
    Ok(WorkspaceInfo {
        id: entry_snapshot.id,
        name: entry_snapshot.name,
        path: entry_snapshot.path,
        cursor_bin: entry_snapshot.cursor_bin,
        connected,
        settings: entry_snapshot.settings,
    })
}

#[tauri::command]
async fn start_thread(
    workspace_id: String,
    state: State<'_, AppState>,
    _app: AppHandle,
) -> Result<Value, String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&workspace_id)
            .cloned()
            .ok_or("workspace not found")?
    };

    // Just create a new thread ID - session will be created when first message is sent
    let thread_id = Uuid::new_v4().to_string();
    {
        let mut pending = state.pending_sdk_first_send_skip_resume_keys.lock().await;
        pending.insert(format!("{workspace_id}:{thread_id}"));
    }

    Ok(json!({
        "threadId": thread_id,
        "cwd": entry.path
    }))
}

#[tauri::command]
async fn resume_thread(
    workspace_id: String,
    thread_id: String,
    include_history: Option<bool>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&workspace_id)
            .cloned()
            .ok_or("workspace not found")?
    };

    let cwd = entry.path.clone();
    let session_key = format!("{workspace_id}:{thread_id}");

    state.sdk_bridge.ensure(&app).await?;
    let history = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "attachAgent",
            "workspaceId": workspace_id.clone(),
            "threadId": thread_id.clone(),
            "cwd": entry.path.clone(),
            "includeHistory": include_history.unwrap_or(true),
        }))
        .await
        .map_err(|error| format!("SDK attachAgent failed: {error}"))?;

    state.attached_threads.lock().await.insert(session_key);

    Ok(json!({
        "threadId": thread_id,
        "cwd": cwd,
        "thread": history.get("thread"),
        "historyError": history.get("historyError"),
        "runOutcome": state.sdk_bridge.latest_outcome(&workspace_id, &thread_id),
    }))
}

#[tauri::command]
async fn list_threads(
    workspace_id: String,
    cursor: Option<String>,
    limit: Option<u32>,
    _sort_key: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&workspace_id)
            .cloned()
            .ok_or("workspace not found")?
    };

    state.sdk_bridge.ensure(&app).await?;
    match state
        .sdk_bridge
        .rpc_json(json!({
            "op": "listAgents",
            "cwd": entry.path.clone(),
            "cursor": cursor,
            "limit": limit.unwrap_or(50)
        }))
        .await
    {
        Ok(payload) => {
            let result = payload
                .get("result")
                .cloned()
                .unwrap_or(json!({"data":[],"nextCursor":null}));
            Ok(json!({"result": result}))
        }
        Err(e) => Err(e),
    }
}

#[tauri::command]
async fn archive_thread(
    workspace_id: String,
    thread_id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    let session_key = format!("{workspace_id}:{thread_id}");
    state.sdk_bridge.ensure(&app).await?;
    state
        .sdk_bridge
        .rpc_json(json!({
            "op": "closeAgent",
            "workspaceId": workspace_id,
            "threadId": thread_id
        }))
        .await?;
    state.attached_threads.lock().await.remove(&session_key);
    Ok(json!({"success": true}))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)] // Tauri IPC surface mirrors prior Codex-style opts
async fn send_user_message(
    workspace_id: String,
    thread_id: String,
    text: String,
    model: Option<String>,
    access_mode: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&workspace_id)
            .cloned()
            .ok_or("workspace not found")?
    };

    state.sdk_bridge.ensure(&app).await?;

    let session_key = format!("{workspace_id}:{thread_id}");

    let pending_new_thread = {
        let p = state.pending_sdk_first_send_skip_resume_keys.lock().await;
        p.contains(&session_key)
    };

    let skip_resume =
        pending_new_thread || thread_id.trim().is_empty() || thread_id.eq_ignore_ascii_case("new");

    let turn_id = Uuid::new_v4().to_string();

    let accepted = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "sendPrompt",
            "workspaceId": workspace_id,
            "threadId": thread_id,
            "cwd": entry.path,
            "text": text,
            "model": model,
            "access_mode": access_mode,
            "pending_new_thread": pending_new_thread,
            "skip_resume": skip_resume,
            "turn_id": turn_id,
        }))
        .await?;
    if let Some(err) = accepted.get("error").and_then(|e| e.as_str()) {
        return Err(err.to_string());
    }
    if pending_new_thread {
        state
            .pending_sdk_first_send_skip_resume_keys
            .lock()
            .await
            .remove(&session_key);
    }
    let active_thread = accepted
        .get("threadId")
        .and_then(|t| t.as_str())
        .filter(|t| !t.is_empty())
        .unwrap_or(thread_id.as_str())
        .to_string();
    state
        .attached_threads
        .lock()
        .await
        .insert(format!("{workspace_id}:{active_thread}"));

    Ok(json!({
        "turnId": turn_id,
        "threadId": active_thread,
        "turn": {
            "id": turn_id,
            "threadId": active_thread
        }
    }))
}

#[tauri::command]
async fn turn_interrupt(
    workspace_id: String,
    thread_id: String,
    turn_id: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    if turn_id.trim().is_empty() {
        return Err("Stop requires the ID of an active run.".to_string());
    }
    state
        .sdk_bridge
        .rpc_json(json!({
            "op": "cancelRun",
            "workspaceId": workspace_id,
            "threadId": thread_id,
            "turnId": turn_id,
        }))
        .await?;
    Ok(json!({"success": true}))
}

fn review_prompt(target: &Value) -> Result<String, String> {
    let kind = target
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("uncommittedChanges");
    let label = match kind {
        "uncommittedChanges" => "current changes".to_string(),
        "baseBranch" => {
            let branch = target
                .get("branch")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if branch.is_empty() {
                return Err("Review target is missing a branch.".to_string());
            }
            format!("base branch {branch}")
        }
        "commit" => {
            let sha = target
                .get("sha")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if sha.is_empty() {
                return Err("Review target is missing a commit.".to_string());
            }
            let title = target
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if title.is_empty() {
                format!("commit {sha}")
            } else {
                format!("commit {sha}: {title}")
            }
        }
        "custom" => {
            let instructions = target
                .get("instructions")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if instructions.is_empty() {
                return Err("Review target is missing instructions.".to_string());
            }
            instructions.to_string()
        }
        other => {
            return Err(format!(
                "Unknown review target '{other}'. Use current changes, a base branch, a commit, or custom instructions."
            ));
        }
    };
    Ok(format!(
        "Review {label}. Read the diff for that target and report bugs, regressions, and missing tests."
    ))
}

#[tauri::command]
async fn start_review(
    workspace_id: String,
    thread_id: String,
    target: Value,
    delivery: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    if let Some(mode) = delivery.as_deref() {
        if mode != "inline" {
            return Err(
                "Only an inline review is available. Send the review from the composer."
                    .to_string(),
            );
        }
    }
    send_user_message(
        workspace_id,
        thread_id,
        review_prompt(&target)?,
        None,
        None,
        state,
        app,
    )
    .await
}

#[tauri::command]
async fn list_cloud_agents(state: State<'_, AppState>, app: AppHandle) -> Result<Value, String> {
    state.sdk_bridge.ensure(&app).await?;
    let payload = state
        .sdk_bridge
        .rpc_json(json!({"op": "listCloudAgents"}))
        .await?;
    if let Some(error) = payload.get("error").and_then(|value| value.as_str()) {
        return Err(error.to_string());
    }
    Ok(payload.get("result").cloned().unwrap_or_else(|| json!({"agents":[]})))
}

#[tauri::command]
async fn launch_cloud_agent(
    repo_url: String,
    starting_ref: Option<String>,
    auto_create_pr: Option<bool>,
    model: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    state.sdk_bridge.ensure(&app).await?;
    let payload = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "launchCloudAgent",
            "repoUrl": repo_url,
            "startingRef": starting_ref,
            "autoCreatePR": auto_create_pr.unwrap_or(true),
            "model": model,
        }))
        .await?;
    if let Some(error) = payload.get("error").and_then(|value| value.as_str()) {
        return Err(error.to_string());
    }
    let agent_id = payload
        .get("agentId")
        .and_then(|value| value.as_str())
        .ok_or("Cloud launch did not return an agent id.")?;
    Ok(json!({"agentId": agent_id}))
}

#[tauri::command]
async fn prompt_cloud_agent(
    agent_id: String,
    text: String,
    model: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    if !agent_id.starts_with("bc-") {
        return Err("Cloud follow-up requires a cloud agent id.".to_string());
    }
    state.sdk_bridge.ensure(&app).await?;
    let turn_id = Uuid::new_v4().to_string();
    let payload = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "sendPrompt",
            "workspaceId": "cloud",
            "threadId": agent_id,
            "cwd": "",
            "text": text,
            "model": model,
            "pending_new_thread": false,
            "turn_id": turn_id,
        }))
        .await?;
    if let Some(error) = payload.get("error").and_then(|value| value.as_str()) {
        return Err(error.to_string());
    }
    Ok(json!({"turnId": turn_id, "threadId": agent_id}))
}

#[tauri::command]
async fn stop_cloud_agent(
    agent_id: String,
    turn_id: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .sdk_bridge
        .rpc_json(json!({
            "op": "cancelRun",
            "workspaceId": "cloud",
            "threadId": agent_id,
            "turnId": turn_id,
        }))
        .await?;
    Ok(json!({"success": true}))
}

#[tauri::command]
async fn model_list(
    workspace_id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    let _ = workspace_id;
    state.sdk_bridge.ensure(&app).await?;
    match state.sdk_bridge.rpc_json(json!({"op": "listModels"})).await {
        Ok(payload) => {
            if let Some(e) = payload.get("error").and_then(|x| x.as_str()) {
                return Err(e.to_string());
            }
            let data = payload
                .pointer("/result/data")
                .cloned()
                .unwrap_or_else(|| json!([]));
            Ok(json!({ "result": { "data": data } }))
        }
        Err(e) => Err(e),
    }
}

#[tauri::command]
async fn agent_about(
    _workspace_id: String,
    _state: State<'_, AppState>,
    _app: AppHandle,
) -> Result<Value, String> {
    Ok(json!({"result":{"text":
        "Caret uses the Cursor TypeScript `@cursor/sdk` runtime (cursor.com/docs/sdk/typescript).\nConfigure `CURSOR_API_KEY` via Cursor Dashboard → Integrations or in-app settings.",
    }}))
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
}

fn caret_sdk_package_json_path() -> PathBuf {
    repo_root().join("caret-agent-sdk").join("package.json")
}

fn caret_sdk_version_line() -> String {
    std::fs::read_to_string(caret_sdk_package_json_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| {
            v.get("dependencies")
                .and_then(|d| d.get("@cursor/sdk"))
                .or_else(|| v.get("devDependencies").and_then(|d| d.get("@cursor/sdk")))
                .and_then(|x| x.as_str())
                .map(|dep| format!("@cursor/sdk {dep}"))
        })
        .unwrap_or_else(|| "@cursor/sdk (unknown)".to_string())
}

#[tauri::command]
async fn agent_cli_version(
    _workspace_id: String,
    _state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    let version =
        cursor_sdk_sidecar::bundled_sdk_version_line(&app).unwrap_or_else(caret_sdk_version_line);
    Ok(json!({"version": version}))
}

#[tauri::command]
async fn agent_cli_update(
    _workspace_id: String,
    _state: State<'_, AppState>,
    _app: AppHandle,
) -> Result<Value, String> {
    Ok(json!({
        "success": false,
        "stdout": "",
        "stderr": "Embedded agent runtime is `@cursor/sdk` (see caret-agent-sdk/). Bump `@cursor/sdk` in caret-agent-sdk/package.json, run bun install && bun run build, then reinstall the app bundle."
    }))
}

#[tauri::command]
async fn account_rate_limits(
    _workspace_id: String,
    _state: State<'_, AppState>,
) -> Result<Value, String> {
    // `@cursor/sdk` does not expose structured rate-limit windows on this RPC path today.
    // Return an explicit envelope so the frontend can clear stale values and
    // render an honest "unavailable" state.
    Ok(json!({
        "result": {
            "rateLimits": null,
            "unavailable": true,
            "message": "Rate limits are unavailable for this workspace in the `@cursor/sdk` runtime."
        }
    }))
}

#[tauri::command]
async fn skills_list(workspace_id: String, state: State<'_, AppState>) -> Result<Value, String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&workspace_id)
            .cloned()
            .ok_or_else(|| "workspace not found".to_string())?
    };
    let root = validate_workspace_directory(&entry.path)?;
    let items = slash_catalog::build_merged_slash_catalog(&root)?;
    let skills: Vec<Value> = items
        .into_iter()
        .filter(|i| i.kind == "skill")
        .map(|i| {
            json!({
                "name": i.label,
                "path": i.relative_path.unwrap_or_default(),
                "description": i.description,
            })
        })
        .collect();
    Ok(json!({ "skills": skills }))
}

#[tauri::command]
async fn workspace_slash_catalog(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&workspace_id)
            .cloned()
            .ok_or_else(|| "workspace not found".to_string())?
    };
    let root = validate_workspace_directory(&entry.path)?;
    let items = slash_catalog::build_merged_slash_catalog(&root)?;
    Ok(json!({ "items": items }))
}

#[tauri::command]
async fn workspace_file_index(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&workspace_id)
            .cloned()
            .ok_or_else(|| "workspace not found".to_string())?
    };
    let root = validate_workspace_directory(&entry.path)?;
    let index = tokio::task::spawn_blocking(move || workspace_file_index::build_file_index(&root))
        .await
        .map_err(|e| format!("file index join error: {}", e))??;
    Ok(json!({
        "files": index.files,
        "truncated": index.truncated,
    }))
}

/// Lists **primary** git repository roots (`.git` directories only): workspace path when it is a
/// main repo, plus nested main repos up to `depth`, excluding linked worktrees, gitfile submodules,
/// and repos nested inside another repo’s tree. Not capped (unlike `add_workspace` auto-import).
#[tauri::command]
async fn list_git_roots(
    workspace_id: String,
    depth: u32,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&workspace_id)
            .cloned()
            .ok_or_else(|| "workspace not found".to_string())?
    };
    let root = validate_workspace_directory(&entry.path)?;
    let max_depth = (depth as usize).clamp(1, git_repo_scan::MAX_NESTED_GIT_SCAN_DEPTH);

    let set = tokio::task::spawn_blocking(move || -> Result<BTreeSet<PathBuf>, String> {
        let mut out: BTreeSet<PathBuf> = BTreeSet::new();
        if git_repo_scan::is_main_git_repository_root(&root) {
            let canon = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
            out.insert(canon);
        }
        for p in git_repo_scan::scan_nested_git_roots_with_limit(&root, max_depth)? {
            out.insert(p);
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("list_git_roots join error: {}", e))??;

    let mut paths: Vec<String> = set
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    paths.sort();
    Ok(paths)
}

#[tauri::command]
async fn respond_to_server_request(
    workspace_id: String,
    thread_id: String,
    request_id: Value,
    result: Value,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    state.sdk_bridge.ensure(&app).await?;
    let payload = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "respondPermission",
            "workspaceId": workspace_id,
            "threadId": thread_id,
            "request_id": request_id,
            "result": result,
        }))
        .await?;
    if let Some(err) = payload.get("error").and_then(|e| e.as_str()) {
        return Err(err.to_string());
    }
    Ok(())
}

#[tauri::command]
async fn connect_workspace(
    id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&id)
            .cloned()
            .ok_or_else(|| "workspace not found".to_string())?
    };
    state.sdk_bridge.ensure(&app).await?;
    let listed = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "listAgents",
            "cwd": entry.path,
            "limit": 1
        }))
        .await?;
    if let Some(err) = listed.get("error").and_then(|e| e.as_str()) {
        return Err(err.to_string());
    }
    let payload = AppServerEvent {
        workspace_id: id.clone(),
        message: json!({
            "method": "connected",
            "params": {
                "workspaceId": id.clone(),
            }
        }),
    };
    let _ = app.emit("app-server-event", payload);
    Ok(())
}

#[tauri::command]
async fn check_auth_status(
    _cursor_bin: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state.sdk_bridge.ensure(&app).await?;
    state
        .sdk_bridge
        .rpc_json(json!({"op": "checkApiKey"}))
        .await
}

#[tauri::command]
async fn login_agent(_cursor_bin: Option<String>, _app: AppHandle) -> Result<Value, String> {
    Ok(json!({
        "success": false,
        "message": "Paste CURSOR_API_KEY from Cursor Dashboard → Integrations into Caret session settings.",
    }))
}

#[tauri::command]
async fn logout_agent(_cursor_bin: Option<String>, _app: AppHandle) -> Result<Value, String> {
    Ok(json!({
        "success": false,
        "message": "Remove CURSOR_API_KEY from Caret session settings / environment.",
    }))
}

#[tauri::command]
fn is_macos_debug_build() -> bool {
    cfg!(target_os = "macos") && cfg!(debug_assertions)
}

#[tauri::command]
async fn send_notification_fallback(title: String, body: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let escaped_title = title.replace('\\', "\\\\").replace('"', "\\\"");
        let escaped_body = body.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            "display notification \"{}\" with title \"{}\"",
            escaped_body, escaped_title
        );
        let output = tokio::process::Command::new("osascript")
            .arg("-e")
            .arg(script)
            .output()
            .await
            .map_err(|e| e.to_string())?;
        if output.status.success() {
            return Ok(());
        }
        Err(String::from_utf8_lossy(&output.stderr).to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (title, body);
        Err("Notification fallback is only available on macOS.".to_string())
    }
}

#[tauri::command]
async fn get_git_status(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;

    let branch_name = match repo.head() {
        Ok(head) => {
            // First try shorthand (works for normal branches, even if branch doesn't exist yet)
            if let Some(shorthand) = head.shorthand() {
                shorthand.to_string()
            } else {
                // Try to extract branch name from full ref path (e.g., "refs/heads/main" -> "main")
                if let Some(name) = head.name() {
                    if let Some(branch) = name.strip_prefix("refs/heads/") {
                        branch.to_string()
                    } else if let Some(branch) = name.strip_prefix("refs/remotes/") {
                        // For remote branches, extract branch name (e.g., "refs/remotes/origin/main" -> "origin/main")
                        branch.to_string()
                    } else if name.starts_with("refs/") {
                        // For other refs, extract the last part
                        name.split('/').next_back().unwrap_or("").to_string()
                    } else {
                        name.to_string()
                    }
                } else {
                    // HEAD exists but has no name - might be detached HEAD or branch doesn't exist yet
                    // Try to get branch name from HEAD symbolic reference
                    if let Ok(head_ref) = repo.find_reference("HEAD") {
                        if let Some(target) = head_ref.symbolic_target() {
                            // Extract branch name from symbolic ref (e.g., "refs/heads/main" -> "main")
                            if let Some(branch) = target.strip_prefix("refs/heads/") {
                                branch.to_string()
                            } else {
                                target.to_string()
                            }
                        } else {
                            // Detached HEAD - try to get commit hash
                            if let Ok(commit) = head.peel_to_commit() {
                                let oid = commit.id();
                                format!(
                                    "HEAD@{}",
                                    oid.to_string().chars().take(7).collect::<String>()
                                )
                            } else {
                                String::new()
                            }
                        }
                    } else {
                        // Fallback: try to get commit hash if HEAD points to a commit
                        if let Ok(commit) = head.peel_to_commit() {
                            let oid = commit.id();
                            format!(
                                "HEAD@{}",
                                oid.to_string().chars().take(7).collect::<String>()
                            )
                        } else {
                            String::new()
                        }
                    }
                }
            }
        }
        Err(_) => {
            // HEAD doesn't exist - try to read HEAD reference directly as symbolic ref
            if let Ok(head_ref) = repo.find_reference("HEAD") {
                if let Some(target) = head_ref.symbolic_target() {
                    // Extract branch name from symbolic ref (e.g., "refs/heads/main" -> "main")
                    if let Some(branch) = target.strip_prefix("refs/heads/") {
                        branch.to_string()
                    } else {
                        target.to_string()
                    }
                } else {
                    String::new()
                }
            } else {
                // Try to read default branch from git config
                if let Ok(config) = repo.config() {
                    config.get_string("init.defaultBranch").unwrap_or_default()
                } else {
                    String::new()
                }
            }
        }
    };

    let mut status_options = StatusOptions::new();
    status_options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .renames_head_to_index(true)
        .renames_index_to_workdir(true)
        .include_ignored(false);

    let statuses = repo
        .statuses(Some(&mut status_options))
        .map_err(|e| e.to_string())?;

    let head_tree = repo.head().ok().and_then(|head| head.peel_to_tree().ok());

    let mut files = Vec::new();
    let mut total_additions = 0i64;
    let mut total_deletions = 0i64;
    for entry in statuses.iter() {
        let path = entry.path().unwrap_or("");
        if path.is_empty() {
            continue;
        }
        let status = entry.status();
        let status_str = if status.contains(Status::WT_NEW) || status.contains(Status::INDEX_NEW) {
            "A"
        } else if status.contains(Status::WT_MODIFIED) || status.contains(Status::INDEX_MODIFIED) {
            "M"
        } else if status.contains(Status::WT_DELETED) || status.contains(Status::INDEX_DELETED) {
            "D"
        } else if status.contains(Status::WT_RENAMED) || status.contains(Status::INDEX_RENAMED) {
            "R"
        } else if status.contains(Status::WT_TYPECHANGE)
            || status.contains(Status::INDEX_TYPECHANGE)
        {
            "T"
        } else {
            "--"
        };
        let normalized_path = normalize_git_path(path);
        let include_index = status.intersects(
            Status::INDEX_NEW
                | Status::INDEX_MODIFIED
                | Status::INDEX_DELETED
                | Status::INDEX_RENAMED
                | Status::INDEX_TYPECHANGE,
        );
        let include_workdir = status.intersects(
            Status::WT_NEW
                | Status::WT_MODIFIED
                | Status::WT_DELETED
                | Status::WT_RENAMED
                | Status::WT_TYPECHANGE,
        );
        let (additions, deletions) = diff_stats_for_path(
            &repo,
            head_tree.as_ref(),
            path,
            include_index,
            include_workdir,
        )
        .map_err(|e| e.to_string())?;
        total_additions += additions;
        total_deletions += deletions;
        let staged = include_index;
        files.push(GitFileStatus {
            path: normalized_path,
            status: status_str.to_string(),
            additions,
            deletions,
            staged,
        });
    }

    // Calculate ahead/behind counts
    let (ahead, behind, has_upstream) = {
        if branch_name.is_empty() {
            (0, 0, false)
        } else if let Ok(head) = repo.head() {
            if let Ok(branch) = repo.find_branch(&branch_name, git2::BranchType::Local) {
                if let Ok(upstream) = branch.upstream() {
                    if let (Some(local_oid), Some(upstream_oid)) =
                        (head.target(), upstream.get().target())
                    {
                        match repo.graph_ahead_behind(local_oid, upstream_oid) {
                            Ok((a, b)) => (a, b, true),
                            Err(_) => (0, 0, true),
                        }
                    } else {
                        (0, 0, true)
                    }
                } else {
                    (0, 0, false)
                }
            } else {
                (0, 0, false)
            }
        } else {
            (0, 0, false)
        }
    };

    Ok(json!({
        "branchName": branch_name,
        "files": files,
        "totalAdditions": total_additions,
        "totalDeletions": total_deletions,
        "ahead": ahead,
        "behind": behind,
        "hasUpstream": has_upstream,
    }))
}

#[tauri::command]
async fn get_git_diffs(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<GitFileDiff>, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;
    let head_tree = repo.head().ok().and_then(|head| head.peel_to_tree().ok());

    let mut options = DiffOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(true);

    let diff = match head_tree.as_ref() {
        Some(tree) => repo
            .diff_tree_to_workdir_with_index(Some(tree), Some(&mut options))
            .map_err(|e| e.to_string())?,
        None => repo
            .diff_tree_to_workdir_with_index(None, Some(&mut options))
            .map_err(|e| e.to_string())?,
    };

    let mut results = Vec::new();
    for (index, delta) in diff.deltas().enumerate() {
        let path = delta.new_file().path().or_else(|| delta.old_file().path());
        let Some(path) = path else {
            continue;
        };
        let patch = match git2::Patch::from_diff(&diff, index) {
            Ok(patch) => patch,
            Err(_) => continue,
        };
        let Some(mut patch) = patch else {
            continue;
        };
        let content = match diff_patch_to_string(&mut patch) {
            Ok(content) => content,
            Err(_) => continue,
        };
        if content.trim().is_empty() {
            continue;
        }
        results.push(GitFileDiff {
            path: normalize_git_path(path.to_string_lossy().as_ref()),
            diff: content,
        });
    }

    Ok(results)
}

const GIT_LOG_PAGE_MAX: usize = 100;

#[tauri::command]
async fn get_git_log(
    workspace_id: String,
    limit: Option<usize>,
    skip: Option<usize>,
    state: State<'_, AppState>,
) -> Result<GitLogResponse, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;
    let want = limit.unwrap_or(40).clamp(1, GIT_LOG_PAGE_MAX);
    let skip_n = skip.unwrap_or(0);
    let take_oids = want + 1;

    if repo.head().is_err() {
        return Ok(GitLogResponse {
            entries: Vec::new(),
            has_more: false,
        });
    }

    let mut revwalk = repo.revwalk().map_err(|e| e.to_string())?;
    if revwalk.push_head().is_err() {
        return Ok(GitLogResponse {
            entries: Vec::new(),
            has_more: false,
        });
    }
    revwalk.set_sorting(Sort::TIME).map_err(|e| e.to_string())?;

    let mut oids: Vec<git2::Oid> = Vec::new();
    let mut skipped = 0usize;
    for oid_result in revwalk {
        let oid = oid_result.map_err(|e| e.to_string())?;
        if skipped < skip_n {
            skipped += 1;
            continue;
        }
        oids.push(oid);
        if oids.len() == take_oids {
            break;
        }
    }

    let has_more = oids.len() == take_oids;
    if has_more {
        oids.pop();
    }

    let mut entries = Vec::with_capacity(oids.len());
    for oid in oids {
        let commit = repo.find_commit(oid).map_err(|e| e.to_string())?;
        let summary = commit.summary().unwrap_or("").to_string();
        let author = commit.author().name().unwrap_or("").to_string();
        let timestamp = commit.time().seconds();
        entries.push(GitLogEntry {
            sha: commit.id().to_string(),
            summary,
            author,
            timestamp,
        });
    }

    Ok(GitLogResponse { entries, has_more })
}

#[tauri::command]
async fn get_git_remote(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;
    let remotes = repo.remotes().map_err(|e| e.to_string())?;
    let name = if remotes.iter().any(|remote| remote == Some("origin")) {
        "origin".to_string()
    } else {
        remotes.iter().flatten().next().unwrap_or("").to_string()
    };
    if name.is_empty() {
        return Ok(None);
    }
    let remote = repo.find_remote(&name).map_err(|e| e.to_string())?;
    Ok(remote.url().map(|url| url.to_string()))
}

#[tauri::command]
async fn list_git_local_branches(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;
    let mut names: Vec<String> = Vec::new();
    for br in repo
        .branches(Some(git2::BranchType::Local))
        .map_err(|e| e.to_string())?
    {
        let (branch, _) = br.map_err(|e| e.to_string())?;
        if let Some(name) = branch.name().map_err(|e| e.to_string())? {
            names.push(name.to_string());
        }
    }
    names.sort();
    names.dedup();
    Ok(names)
}

#[tauri::command]
async fn git_checkout_local_branch(
    workspace_id: String,
    branch: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let branch = branch.trim().to_string();
    if branch.is_empty() {
        return Err("branch name is empty".to_string());
    }
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;
    let reference = repo
        .find_branch(&branch, git2::BranchType::Local)
        .map_err(|e| format!("branch {:?}: {}", branch, e))?
        .into_reference();
    let commit = reference.peel_to_commit().map_err(|e| e.to_string())?;
    let mut checkout = CheckoutBuilder::new();
    repo.checkout_tree(commit.as_object(), Some(&mut checkout))
        .map_err(|e| {
            format!(
                "could not checkout (save or discard local changes first): {}",
                e
            )
        })?;
    repo.set_head(
        reference
            .name()
            .ok_or_else(|| "invalid branch reference".to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn git_commit(
    workspace_id: String,
    message: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;

    if message.trim().is_empty() {
        return Err("commit message cannot be empty".to_string());
    }

    let mut index = repo.index().map_err(|e| e.to_string())?;
    let tree_id = index.write_tree().map_err(|e| e.to_string())?;
    let tree = repo.find_tree(tree_id).map_err(|e| e.to_string())?;

    let signature = commit_signature(&repo)?;
    let parent_commit = repo.head().ok().and_then(|head| head.peel_to_commit().ok());
    if parent_commit
        .as_ref()
        .is_some_and(|parent| parent.tree_id() == tree.id())
    {
        return Err("nothing staged to commit".to_string());
    }

    let parents = if let Some(parent) = parent_commit {
        vec![parent]
    } else {
        Vec::new()
    };

    let commit_id = repo
        .commit(
            Some("HEAD"),
            &signature,
            &signature,
            &message,
            &tree,
            &parents.iter().collect::<Vec<_>>(),
        )
        .map_err(|e| e.to_string())?;

    Ok(json!({
        "success": true,
        "commitId": commit_id.to_string()
    }))
}

#[tauri::command]
async fn git_stage(
    workspace_id: String,
    paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;
    let workdir = repo
        .workdir()
        .ok_or("this repository has no working tree")?
        .to_path_buf();
    let mut index = repo.index().map_err(|e| e.to_string())?;

    for path in paths {
        let path = repo_relative_path(&path)?.to_string();
        let full = workdir.join(&path);
        if full.is_file() {
            index
                .add_path(PathBuf::from(&path).as_path())
                .map_err(|e| format!("failed to stage {}: {}", path, e))?;
        } else {
            index
                .remove_path(PathBuf::from(&path).as_path())
                .map_err(|e| format!("failed to stage deletion of {}: {}", path, e))?;
        }
    }

    index.write().map_err(|e| e.to_string())?;

    Ok(json!({ "success": true }))
}

#[tauri::command]
async fn git_unstage(
    workspace_id: String,
    paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    if paths.is_empty() {
        return Ok(json!({ "success": true }));
    }
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;
    // Match `git reset HEAD -- <path>`: reset index entries to HEAD, not a bare
    // `index.remove_path` (which breaks tracked files and is not “unstage”).
    let head_commit = repo
        .head()
        .and_then(|h| h.peel_to_commit())
        .map_err(|e| e.to_string())?;
    let head = head_commit.as_object();
    let relative: Vec<&str> = paths
        .iter()
        .map(|path| repo_relative_path(path))
        .collect::<Result<Vec<_>, _>>()?;
    repo.reset_default(Some(head), relative)
        .map_err(|e| e.to_string())?;

    Ok(json!({ "success": true }))
}

#[tauri::command]
async fn git_discard(
    workspace_id: String,
    paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;
    let workdir = repo
        .workdir()
        .ok_or("this repository has no working tree")?
        .to_path_buf();

    for path in &paths {
        discard_worktree_path(&repo, &workdir, path)?;
    }

    Ok(json!({ "success": true }))
}

/// Restore one path to HEAD in the index and the working tree.
/// A path that is not in HEAD is removed.
fn discard_worktree_path(
    repo: &Repository,
    workdir: &std::path::Path,
    path: &str,
) -> Result<(), String> {
    let path = repo_relative_path(path)?;
    let head_tree = repo.head().ok().and_then(|head| head.peel_to_tree().ok());
    let in_head = head_tree
        .as_ref()
        .and_then(|tree| tree.get_path(std::path::Path::new(path)).ok())
        .is_some();
    if let Some(head) = repo.head().ok().and_then(|head| head.peel_to_commit().ok()) {
        let object = head.into_object();
        repo.reset_default(Some(&object), [path])
            .map_err(|e| format!("failed to discard {path}: {e}"))?;
    }
    if in_head {
        let mut checkout = CheckoutBuilder::new();
        checkout.force().path(path);
        repo.checkout_index(None, Some(&mut checkout))
            .map_err(|e| format!("failed to discard {path}: {e}"))?;
        return Ok(());
    }
    let full = workdir.join(path);
    if !full.starts_with(workdir) {
        return Err(format!("path must stay inside the repository: {path}"));
    }
    if full.is_file() {
        std::fs::remove_file(&full).map_err(|e| format!("failed to discard {path}: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod repo_path_tests {
    use super::repo_relative_path;

    #[test]
    fn rejects_an_unknown_review_target() {
        let err = super::review_prompt(&serde_json::json!({"type": "nope"})).unwrap_err();
        assert!(err.contains("Unknown review target"));
    }

    #[test]
    fn rejects_paths_that_leave_the_worktree() {
        assert!(repo_relative_path("src/lib.rs").is_ok());
        assert!(repo_relative_path("../secret").is_err());
        assert!(repo_relative_path("/etc/passwd").is_err());
        assert!(repo_relative_path("").is_err());
    }
}

#[tauri::command]
async fn git_push(
    workspace_id: String,
    remote: Option<String>,
    branch: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;

    let remote_name = remote.as_deref().unwrap_or("origin");
    let mut remote_obj = repo
        .find_remote(remote_name)
        .map_err(|e| format!("remote '{}' not found: {}", remote_name, e))?;

    let branch_name = branch.unwrap_or_else(|| {
        repo.head()
            .ok()
            .and_then(|head| head.shorthand().map(|s| s.to_string()))
            .unwrap_or_else(|| "main".to_string())
    });

    let refspec = format!("refs/heads/{}:refs/heads/{}", branch_name, branch_name);
    let refspecs = vec![refspec.as_str()];

    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(|_url, _username_from_url, _allowed_types| Cred::default());

    let mut push_options = PushOptions::new();
    push_options.remote_callbacks(callbacks);

    remote_obj
        .push(&refspecs, Some(&mut push_options))
        .map_err(|e| format!("push failed: {}", e))?;

    Ok(json!({ "success": true }))
}

#[tauri::command]
async fn git_fetch(
    workspace_id: String,
    remote: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;

    let remote_name = remote.as_deref().unwrap_or("origin");
    let mut remote_obj = repo
        .find_remote(remote_name)
        .map_err(|e| format!("remote '{}' not found: {}", remote_name, e))?;

    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(|_url, _username_from_url, _allowed_types| Cred::default());

    let mut fetch_options = git2::FetchOptions::new();
    fetch_options.remote_callbacks(callbacks);

    remote_obj
        .fetch(&[] as &[&str], Some(&mut fetch_options), None)
        .map_err(|e| format!("fetch failed: {}", e))?;

    Ok(json!({ "success": true }))
}

fn commit_signature(repo: &Repository) -> Result<git2::Signature<'static>, String> {
    repo.signature()
        .or_else(|_| git2::Signature::now("Caret", "caret@localhost"))
        .map_err(|e| {
            format!("git identity is missing and a fallback signature could not be created: {e}")
        })
}

/// Fast-forward when possible. When histories diverged, create a merge commit.
/// A conflicted merge is left in the working tree so it can be resolved and committed.
fn integrate_fetched_branch(
    repo: &Repository,
    branch_name: &str,
    remote_name: &str,
) -> Result<(), String> {
    let fetch_head = repo
        .find_reference("FETCH_HEAD")
        .map_err(|e| e.to_string())?;
    let fetch_commit = repo
        .reference_to_annotated_commit(&fetch_head)
        .map_err(|e| e.to_string())?;
    let (analysis, _) = repo
        .merge_analysis(&[&fetch_commit])
        .map_err(|e| e.to_string())?;
    let local_ref = format!("refs/heads/{branch_name}");

    if analysis.is_up_to_date() {
        return Ok(());
    }
    if analysis.is_unborn() {
        return Err(format!(
            "branch '{branch_name}' has no commits to integrate"
        ));
    }
    if analysis.is_fast_forward() {
        let object = repo
            .find_object(fetch_commit.id(), Some(git2::ObjectType::Commit))
            .map_err(|e| e.to_string())?;
        let mut checkout = CheckoutBuilder::new();
        checkout.safe();
        repo.checkout_tree(&object, Some(&mut checkout))
            .map_err(|e| {
                format!("could not fast-forward (save or discard local changes first): {e}")
            })?;
        let mut reference = repo.find_reference(&local_ref).map_err(|e| e.to_string())?;
        reference
            .set_target(fetch_commit.id(), "Fast-forward")
            .map_err(|e| e.to_string())?;
        repo.set_head(&local_ref).map_err(|e| e.to_string())?;
        return Ok(());
    }
    if !analysis.is_normal() {
        return Err(format!(
            "cannot integrate '{branch_name}' from '{remote_name}'"
        ));
    }

    let mut checkout = CheckoutBuilder::new();
    checkout.safe();
    repo.merge(&[&fetch_commit], None, Some(&mut checkout))
        .map_err(|e| format!("merge failed: {e}"))?;
    let mut index = repo.index().map_err(|e| e.to_string())?;
    if index.has_conflicts() {
        return Err(
            "Merge has conflicts. Resolve them in the working tree, then commit.".to_string(),
        );
    }
    let tree_id = index.write_tree().map_err(|e| e.to_string())?;
    let tree = repo.find_tree(tree_id).map_err(|e| e.to_string())?;
    let head = repo
        .head()
        .map_err(|e| e.to_string())?
        .peel_to_commit()
        .map_err(|e| e.to_string())?;
    let incoming = repo
        .find_commit(fetch_commit.id())
        .map_err(|e| e.to_string())?;
    let signature = commit_signature(repo)?;
    repo.commit(
        Some("HEAD"),
        &signature,
        &signature,
        &format!("Merge branch '{branch_name}' of {remote_name}"),
        &tree,
        &[&head, &incoming],
    )
    .map_err(|e| e.to_string())?;
    repo.cleanup_state().map_err(|e| e.to_string())?;
    index.write().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn git_pull(
    workspace_id: String,
    remote: Option<String>,
    branch: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;

    let remote_name = remote.as_deref().unwrap_or("origin");
    let mut remote_obj = repo
        .find_remote(remote_name)
        .map_err(|e| format!("remote '{}' not found: {}", remote_name, e))?;

    let branch_name = branch.unwrap_or_else(|| {
        repo.head()
            .ok()
            .and_then(|head| head.shorthand().map(|s| s.to_string()))
            .unwrap_or_else(|| "main".to_string())
    });

    let fetch_refspec = format!(
        "refs/heads/{}:refs/remotes/{}/{}",
        branch_name, remote_name, branch_name
    );
    let fetch_refspecs = vec![fetch_refspec.as_str()];

    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(|_url, _username_from_url, _allowed_types| Cred::default());

    let mut fetch_options = git2::FetchOptions::new();
    fetch_options.remote_callbacks(callbacks);

    remote_obj
        .fetch(&fetch_refspecs, Some(&mut fetch_options), None)
        .map_err(|e| format!("fetch failed: {}", e))?;

    integrate_fetched_branch(&repo, &branch_name, remote_name)?;

    Ok(json!({ "success": true }))
}

#[tauri::command]
async fn git_publish(
    workspace_id: String,
    remote: Option<String>,
    branch: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;

    let remote_name = remote.as_deref().unwrap_or("origin");
    let mut remote_obj = repo
        .find_remote(remote_name)
        .map_err(|e| format!("remote '{}' not found: {}", remote_name, e))?;

    let refspec = format!("refs/heads/{}:refs/heads/{}", branch, branch);
    let refspecs = vec![refspec.as_str()];

    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(|_url, _username_from_url, _allowed_types| Cred::default());

    let mut push_options = PushOptions::new();
    push_options.remote_callbacks(callbacks);

    remote_obj
        .push(&refspecs, Some(&mut push_options))
        .map_err(|e| format!("push failed: {}", e))?;

    let mut branch_ref = repo
        .find_branch(&branch, git2::BranchType::Local)
        .map_err(|e| e.to_string())?;
    branch_ref
        .set_upstream(Some(&format!("{}/{}", remote_name, branch)))
        .map_err(|e| format!("failed to set upstream: {}", e))?;

    Ok(json!({ "success": true }))
}

#[tauri::command]
async fn git_sync(
    workspace_id: String,
    remote: Option<String>,
    branch: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let workspaces = state.workspaces.lock().await;
    let entry = workspaces
        .get(&workspace_id)
        .ok_or("workspace not found")?
        .clone();
    drop(workspaces);

    let repo = Repository::open(&entry.path).map_err(|e| e.to_string())?;

    let remote_name = remote.as_deref().unwrap_or("origin");
    let mut remote_obj = repo
        .find_remote(remote_name)
        .map_err(|e| format!("remote '{}' not found: {}", remote_name, e))?;

    let branch_name = branch.unwrap_or_else(|| {
        repo.head()
            .ok()
            .and_then(|head| head.shorthand().map(|s| s.to_string()))
            .unwrap_or_else(|| "main".to_string())
    });

    // First, pull (fetch + merge)
    let fetch_refspec = format!(
        "refs/heads/{}:refs/remotes/{}/{}",
        branch_name, remote_name, branch_name
    );
    let fetch_refspecs = vec![fetch_refspec.as_str()];

    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(|_url, _username_from_url, _allowed_types| Cred::default());

    let mut fetch_options = git2::FetchOptions::new();
    fetch_options.remote_callbacks(callbacks);

    remote_obj
        .fetch(&fetch_refspecs, Some(&mut fetch_options), None)
        .map_err(|e| format!("fetch failed: {}", e))?;

    integrate_fetched_branch(&repo, &branch_name, remote_name)?;

    // Then, push
    let refspec = format!("refs/heads/{}:refs/heads/{}", branch_name, branch_name);
    let refspecs = vec![refspec.as_str()];

    let mut push_callbacks = RemoteCallbacks::new();
    push_callbacks.credentials(|_url, _username_from_url, _allowed_types| Cred::default());

    let mut push_options = PushOptions::new();
    push_options.remote_callbacks(push_callbacks);

    // Re-find remote after fetch
    let mut remote_obj_after_fetch = repo
        .find_remote(remote_name)
        .map_err(|e| format!("remote '{}' not found: {}", remote_name, e))?;

    remote_obj_after_fetch
        .push(&refspecs, Some(&mut push_options))
        .map_err(|e| format!("push failed: {}", e))?;

    Ok(json!({ "success": true }))
}

/// Run journal as a scheduler run-state source.
struct JournalRunState {
    journal: run_journal::RunJournal,
}

impl scheduler::RunStateSource for JournalRunState {
    fn observation(&mut self, workspace_id: &str, thread_id: &str) -> scheduler::RunObservation {
        match self.journal.latest_outcome(workspace_id, thread_id) {
            Ok(Some(outcome)) => match outcome.as_str() {
                "finished" => scheduler::RunObservation::Finished,
                "error" | "cancelled" => scheduler::RunObservation::Failed,
                _ => scheduler::RunObservation::Unknown,
            },
            Ok(None) | Err(_) => scheduler::RunObservation::Unknown,
        }
    }
}

struct LedgerUsage {
    path: PathBuf,
}

impl scheduler::UsageSource for LedgerUsage {
    fn tokens_for(&mut self, workspace_id: &str) -> Option<u64> {
        usage_ledger::summary_for(&self.path, workspace_id)
            .ok()
            .flatten()
            .map(|summary| summary.total_tokens)
    }
}

/// Launches one assignment run: isolated checkout, work item, and prompt.
/// Runs on a blocking thread and drives the async runtime internally.
struct RuntimeDispatcher {
    app: AppHandle,
}

impl scheduler::Dispatcher for RuntimeDispatcher {
    fn dispatch(
        &mut self,
        repository_path: &str,
        prompt: &str,
        acceptance: &str,
        owner: &str,
        revision: &str,
        goal_id: Option<&str>,
    ) -> Result<scheduler::DispatchedRun, String> {
        tauri::async_runtime::block_on(dispatch_assignment_run(
            &self.app,
            repository_path,
            prompt,
            acceptance,
            owner,
            revision,
            goal_id,
        ))
    }
}

/// Creates the isolated checkout, work item, and first agent run for an
/// assignment dispatch. The SDK sandbox remains enabled.
async fn dispatch_assignment_run(
    app: &AppHandle,
    repository_path: &str,
    prompt: &str,
    acceptance: &str,
    owner: &str,
    revision: &str,
    goal_id: Option<&str>,
) -> Result<scheduler::DispatchedRun, String> {
    let state = app.state::<AppState>();
    let source = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .values()
            .find(|entry| entry.path == repository_path)
            .cloned()
            .ok_or_else(|| "The watched repository is no longer on the map.".to_owned())?
    };
    state.sdk_bridge.ensure(app).await?;
    let isolated = create_isolated_entry(&state, &source, Some(revision.to_owned())).await?;
    let prepared = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "prepareAssignment",
            "workspaceId": isolated.id,
            "threadId": Uuid::new_v4().to_string(),
            "cwd": isolated.path,
        }))
        .await?;
    let thread_id = prepared
        .get("threadId")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
        .ok_or("The runtime did not return a thread for the assignment.")?
        .to_owned();
    // Use the provider thread ID in both the work item and run journal.
    let title = prompt.lines().next().unwrap_or("Assigned repair");
    let title = title.trim().chars().take(160).collect::<String>();
    let work_item = {
        let _guard = state.work_items_lock.lock().await;
        let input = work_items::WorkItemInput {
            thread_id: thread_id.clone(),
            title,
            owner: owner.to_owned(),
            acceptance: acceptance.to_owned(),
            revision: None,
            goal_id: goal_id.map(str::to_owned),
        };
        work_items::save(&work_items_store_path(&state), isolated.id.clone(), input)
    }?;
    // Launch the first turn; the run journal + events carry the rest.
    let turn_id = Uuid::new_v4().to_string();
    let accepted = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "sendPrompt",
            "workspaceId": isolated.id,
            "threadId": thread_id,
            "cwd": isolated.path,
            "text": prompt,
            "model": null,
            "access_mode": "workspace",
            "pending_new_thread": false,
            "skip_resume": false,
            "turn_id": turn_id,
        }))
        .await?;
    if let Some(error) = accepted.get("error").and_then(Value::as_str) {
        return Err(error.to_owned());
    }
    state
        .attached_threads
        .lock()
        .await
        .insert(format!("{}:{}", isolated.id, thread_id));
    Ok(scheduler::DispatchedRun {
        isolated_workspace_id: isolated.id,
        thread_id,
        work_item_id: work_item.id,
    })
}

/// Extracted core of `create_isolated_workspace`, shared with the scheduler.
async fn create_isolated_entry(
    state: &AppState,
    source: &WorkspaceEntry,
    revision: Option<String>,
) -> Result<WorkspaceEntry, String> {
    let id = Uuid::new_v4().to_string();
    let branch = format!("caret-{id}");
    let root = state.storage_path.with_file_name("worktrees");
    let destination = root.join(&branch);
    let registry_path = state
        .storage_path
        .with_file_name(isolated_workspace::REGISTRY_FILE);
    let source_path = PathBuf::from(&source.path);
    let checkout = destination.clone();
    let source_workspace_id = source.id.clone();
    let branch_name = branch.clone();
    let id_for_registry = id.clone();
    let base_revision = tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(root).map_err(|error| error.to_string())?;
        let base =
            isolated_workspace::create(&source_path, &checkout, &branch_name, revision.as_deref())?;
        isolated_workspace::record_created(
            &registry_path,
            id_for_registry,
            source_workspace_id,
            &source_path,
            branch_name,
            base.clone(),
            &checkout,
        )?;
        Ok::<String, String>(base)
    })
    .await
    .map_err(|error| error.to_string())??;
    let mut workspaces = state.workspaces.lock().await;
    let entry = WorkspaceEntry {
        name: format!("{} · {}", source.name, &id[..8]),
        path: destination.to_string_lossy().into_owned(),
        id,
        cursor_bin: source.cursor_bin.clone(),
        settings: WorkspaceSettings {
            sort_order: Some(next_workspace_sort_order(&workspaces)),
            clone_source_workspace_id: Some(source.id.clone()),
            base_revision: Some(base_revision),
            ..Default::default()
        },
    };
    let mut entries = workspace_entries_sorted_for_persist(&workspaces);
    entries.push(entry.clone());
    write_workspaces(&state.storage_path, &entries).map_err(|error| {
        format!(
            "Checkout saved at {}. Caret could not register it: {error}",
            destination.display()
        )
    })?;
    workspaces.insert(entry.id.clone(), entry.clone());
    Ok(entry)
}

const SCHEDULER_INTERVAL_MS: u64 = 120_000;

/// One scheduler pass over every assignment.
async fn scheduler_tick_all(app: &AppHandle) -> Result<usize, String> {
    let state = app.state::<AppState>();
    let list = {
        let _guard = state.assignments_lock.lock().await;
        assignments::list(&assignments_store_path(&state))?
    };
    let mut dispatched = 0usize;
    for assignment in list {
        let now_ms = run_journal::now_ms();
        // Cheap skip: paused assignments only need reconciliation when
        // something is still in flight.
        if assignment.paused
            && assignment
                .dispatches
                .iter()
                .all(|dispatch| !matches!(dispatch.state, assignments::DispatchState::Dispatched))
        {
            continue;
        }
        let repository = {
            let workspaces = state.workspaces.lock().await;
            let entry = workspaces.get(&assignment.workspace_id).cloned();
            match entry {
                Some(entry) => match tokio::task::spawn_blocking(move || {
                    github_checks::origin(std::path::Path::new(&entry.path))
                })
                .await
                .map_err(|error| error.to_string())?
                {
                    Ok(slug) => slug,
                    Err(error) => {
                        note_scheduler_tick(app, &assignment.id, Err(error.clone())).await;
                        continue;
                    }
                },
                None => {
                    note_scheduler_tick(
                        app,
                        &assignment.id,
                        Err("The watched workspace is not on the map.".to_owned()),
                    )
                    .await;
                    continue;
                }
            }
        };
        // Hold the assignments lock across the tick so commands (which use
        // the same lock) cannot interleave store mutations with the
        // scheduler's read-modify-write.
        let _guard = state.assignments_lock.lock().await;
        let store = assignments_store_path(&state);
        let source_path = {
            let workspaces = state.workspaces.lock().await;
            workspaces
                .get(&assignment.workspace_id)
                .map(|entry| entry.path.clone())
                .ok_or("The watched workspace is not on the map.")?
        };
        let app_handle = app.clone();
        let assignment_id = assignment.id.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            let mut check_source = scheduler::GitHubCheckSource { timeout_secs: 12 };
            let mut dispatcher = RuntimeDispatcher { app: app_handle };
            let mut run_state = JournalRunState {
                journal: run_journal::RunJournal(store.with_file_name("run-journal.json")),
            };
            let mut usage = LedgerUsage {
                path: ledger_path_for(&store),
            };
            scheduler::tick(
                &store,
                &repository,
                &source_path,
                &mut check_source,
                &mut dispatcher,
                &mut run_state,
                &mut usage,
                &assignment_id,
                now_ms,
            )
        })
        .await
        .map_err(|error| error.to_string())?;
        match result {
            Ok(outcome) => {
                dispatched += outcome.dispatched.len();
                record_scheduler_outcomes(state.inner(), &assignment, &outcome, now_ms);
                let _ = app.emit(
                    "scheduler-tick",
                    json!({
                        "assignmentId": assignment.id,
                        "assignmentName": assignment.name,
                        "outcome": &outcome,
                    }),
                );
                note_scheduler_tick(app, &assignment.id, Ok(outcome)).await;
            }
            Err(error) => note_scheduler_tick(app, &assignment.id, Err(error)).await,
        }
    }
    Ok(dispatched)
}

/// Mirrors scheduler outcomes onto the outcome ledger, keyed so retries and
/// re-reads cannot double count.
fn record_scheduler_outcomes(
    state: &AppState,
    assignment: &assignments::Assignment,
    outcome: &scheduler::TickOutcome,
    now_ms: u64,
) {
    for event_key in &outcome.dispatched {
        record_outcome(
            state,
            outcome_ledger::NewOutcome {
                kind: outcome_ledger::OutcomeKind::AssignmentDispatched,
                key: outcome_ledger::event_key(
                    outcome_ledger::OutcomeKind::AssignmentDispatched,
                    &format!("{}:{event_key}", assignment.id),
                ),
                goal_id: assignment.goal_id.clone(),
                workspace_id: assignment.workspace_id.clone(),
                thread_id: None,
                revision: event_key.rsplit(':').next().map(str::to_owned),
                tokens: None,
                note: Some(assignment.name.clone()),
            },
            now_ms,
        );
    }
    for resolved in &outcome.resolved {
        record_outcome(
            state,
            outcome_ledger::NewOutcome {
                kind: outcome_ledger::OutcomeKind::AssignmentResolved,
                key: outcome_ledger::event_key(
                    outcome_ledger::OutcomeKind::AssignmentResolved,
                    &format!(
                        "{}:{}:{}",
                        assignment.id, resolved.event_key, resolved.succeeded
                    ),
                ),
                goal_id: assignment.goal_id.clone(),
                workspace_id: assignment.workspace_id.clone(),
                thread_id: None,
                revision: None,
                tokens: None,
                note: Some(assignment.name.clone()),
            },
            now_ms,
        );
    }
    if !outcome.exhausted.is_empty() {
        record_outcome(
            state,
            outcome_ledger::NewOutcome {
                kind: outcome_ledger::OutcomeKind::AssignmentEscalated,
                key: outcome_ledger::event_key(
                    outcome_ledger::OutcomeKind::AssignmentEscalated,
                    &assignment.id,
                ),
                goal_id: assignment.goal_id.clone(),
                workspace_id: assignment.workspace_id.clone(),
                thread_id: None,
                revision: None,
                tokens: None,
                note: Some(assignment.name.clone()),
            },
            now_ms,
        );
    }
}

async fn note_scheduler_tick(
    app: &AppHandle,
    assignment_id: &str,
    result: Result<scheduler::TickOutcome, String>,
) {
    let state = app.state::<AppState>();
    let mut status = state.scheduler_status.lock().await;
    match result {
        Ok(outcome) => {
            status.insert(assignment_id.to_owned(), outcome);
        }
        Err(error) => {
            status.insert(
                assignment_id.to_owned(),
                scheduler::TickOutcome {
                    notes: vec![error],
                    ..Default::default()
                },
            );
        }
    }
}

async fn scheduler_loop(app: AppHandle) {
    loop {
        let started = std::time::Instant::now();
        if let Err(error) = scheduler_tick_all(&app).await {
            eprintln!("[caret] scheduler pass failed: {error}");
        }
        let elapsed = started.elapsed().as_millis() as u64;
        let sleep_for = SCHEDULER_INTERVAL_MS.saturating_sub(elapsed);
        tokio::time::sleep(std::time::Duration::from_millis(sleep_for)).await;
    }
}

#[tauri::command]
async fn list_assignments(
    state: State<'_, AppState>,
) -> Result<Vec<assignments::Assignment>, String> {
    let _guard = state.assignments_lock.lock().await;
    assignments::list(&assignments_store_path(&state))
}

#[tauri::command]
async fn save_assignment(
    input: assignments::AssignmentInput,
    state: State<'_, AppState>,
) -> Result<assignments::Assignment, String> {
    let _guard = state.assignments_lock.lock().await;
    let workspaces = state.workspaces.lock().await;
    assignments::save(
        &assignments_store_path(&state),
        |workspace_id| workspaces.contains_key(workspace_id),
        input,
    )
}

#[tauri::command]
async fn delete_assignment(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let _guard = state.assignments_lock.lock().await;
    let mut status = state.scheduler_status.lock().await;
    status.remove(&id);
    assignments::delete(&assignments_store_path(&state), &id)
}

#[tauri::command]
async fn set_assignment_paused(
    id: String,
    paused: bool,
    state: State<'_, AppState>,
) -> Result<assignments::Assignment, String> {
    let _guard = state.assignments_lock.lock().await;
    assignments::set_paused(&assignments_store_path(&state), &id, paused)
}

#[tauri::command]
async fn append_assignment_memory(
    id: String,
    expected_revision: u32,
    author: String,
    text: String,
    state: State<'_, AppState>,
) -> Result<assignments::Assignment, String> {
    let _guard = state.assignments_lock.lock().await;
    assignments::append_memory(
        &assignments_store_path(&state),
        &id,
        expected_revision,
        &author,
        &text,
    )
}

#[tauri::command]
async fn get_scheduler_status(
    state: State<'_, AppState>,
) -> Result<HashMap<String, scheduler::TickOutcome>, String> {
    Ok(state.scheduler_status.lock().await.clone())
}

/// Runs one scheduler tick for a single assignment immediately.
#[tauri::command]
async fn run_assignment_now(
    id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<scheduler::TickOutcome, String> {
    let _guard = state.assignments_lock.lock().await;
    let list = assignments::list(&assignments_store_path(&state))?;
    let assignment = list
        .into_iter()
        .find(|assignment| assignment.id == id)
        .ok_or("No assignment with this ID.")?;
    let repository = {
        let workspaces = state.workspaces.lock().await;
        let entry = workspaces
            .get(&assignment.workspace_id)
            .cloned()
            .ok_or("The watched workspace is not on the map.")?;
        drop(workspaces);
        tokio::task::spawn_blocking(move || {
            github_checks::origin(std::path::Path::new(&entry.path))
        })
        .await
        .map_err(|error| error.to_string())??
    };
    let store = assignments_store_path(&state);
    let source_path = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&assignment.workspace_id)
            .map(|entry| entry.path.clone())
            .ok_or("The watched workspace is not on the map.")?
    };
    let app_handle = app.clone();
    let assignment_id = assignment.id.clone();
    let now_ms = run_journal::now_ms();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let mut check_source = scheduler::GitHubCheckSource { timeout_secs: 12 };
        let mut dispatcher = RuntimeDispatcher { app: app_handle };
        let mut run_state = JournalRunState {
            journal: run_journal::RunJournal(store.with_file_name("run-journal.json")),
        };
        let mut usage = LedgerUsage {
            path: ledger_path_for(&store),
        };
        scheduler::tick(
            &store,
            &repository,
            &source_path,
            &mut check_source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
            &assignment_id,
            now_ms,
        )
    })
    .await
    .map_err(|error| error.to_string())??;
    record_scheduler_outcomes(state.inner(), &assignment, &outcome, run_journal::now_ms());
    let _ = app.emit(
        "scheduler-tick",
        json!({
            "assignmentId": assignment.id,
            "assignmentName": assignment.name,
            "outcome": &outcome,
        }),
    );
    note_scheduler_tick(&app, &assignment.id, Ok(outcome.clone())).await;
    Ok(outcome)
}

#[tauri::command]
async fn record_external_attempt(
    input: external_attempts::AttemptInput,
    state: State<'_, AppState>,
) -> Result<external_attempts::ExternalAttempt, String> {
    {
        let workspaces = state.workspaces.lock().await;
        if !workspaces.contains_key(&input.workspace_id) {
            return Err("Workspace not found.".to_owned());
        }
    }
    let path = state
        .storage_path
        .with_file_name(external_attempts::ATTEMPTS_FILE);
    tauri::async_runtime::spawn_blocking(move || external_attempts::record(&path, input))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn observe_github_workflow(
    workspace_id: String,
    run_id: String,
    state: State<'_, AppState>,
) -> Result<external_attempts::ExternalAttempt, String> {
    let run_id = run_id
        .trim()
        .parse::<u64>()
        .ok()
        .filter(|id| *id > 0)
        .ok_or("Enter a GitHub Actions run ID.")?;
    let checkout = state
        .workspaces
        .lock()
        .await
        .get(&workspace_id)
        .ok_or("Workspace not found.")?
        .path
        .clone();
    let repository =
        tokio::task::spawn_blocking(move || github_checks::origin(Path::new(&checkout)))
            .await
            .map_err(|error| error.to_string())??;
    let (revision, evidence) = github_checks::fetch_workflow(&repository, run_id).await?;
    let path = state
        .storage_path
        .with_file_name(external_attempts::ATTEMPTS_FILE);
    tokio::task::spawn_blocking(move || {
        external_attempts::observe_workflow(&path, workspace_id, revision, evidence)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_external_attempts(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<external_attempts::ExternalAttempt>, String> {
    let path = state
        .storage_path
        .with_file_name(external_attempts::ATTEMPTS_FILE);
    tauri::async_runtime::spawn_blocking(move || external_attempts::list(&path, &workspace_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
fn get_provider_capabilities() -> Vec<external_attempts::ProviderCapabilities> {
    vec![
        external_attempts::local_runtime_capabilities(),
        external_attempts::external_capabilities(),
        external_attempts::github_actions_capabilities(),
    ]
}

/// Pulls shared work items for one workspace's repository from the team
/// service, so a second maintainer's state is visible without leaving Caret.
#[tauri::command]
async fn service_pull_work_items(
    workspace_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let url = {
        let path = app_settings_path(&app)?;
        let settings = read_merged_app_settings(&path)?;
        settings
            .get("caretServiceUrl")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "Set the team service URL in settings first.".to_owned())?
            .to_owned()
    };
    let store = credentials::KeychainStore;
    let token = store
        .load(credentials::KEYCHAIN_SERVICE, SERVICE_CLIENT_ACCOUNT)?
        .ok_or_else(|| "Save the client credential in the Team service panel first.".to_owned())?;
    let repository = {
        let workspaces = state.workspaces.lock().await;
        let entry = workspaces
            .get(&workspace_id)
            .ok_or("Workspace not found.")?
            .path
            .clone();
        drop(workspaces);
        tokio::task::spawn_blocking(move || github_checks::origin(std::path::Path::new(&entry)))
            .await
            .map_err(|error| error.to_string())??
    };
    let (status, body) = service_http::http_get_json(
        &format!("{url}/v1/work-items?repository={repository}"),
        &token,
    )
    .await?;
    if status >= 400 {
        return Err(body
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("The team service refused the pull.")
            .to_owned());
    }
    let now = run_journal::now_ms();
    // Flag decisions whose authority has expired so the operator sees why an
    // old acceptance can no longer be acted on.
    let items = body
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|mut item| {
            if let Some(decisions) = item.get_mut("decisions").and_then(Value::as_array_mut) {
                for decision in decisions {
                    let expires = decision.get("expiresMs").and_then(Value::as_u64);
                    decision["expired"] = json!(expires.is_some_and(|expires| expires <= now));
                }
            }
            item
        })
        .collect::<Vec<_>>();
    Ok(json!({ "repository": repository, "items": items }))
}

/// Per-workspace token usage with explicit unknown handling.
#[tauri::command]
async fn get_usage_report(state: State<'_, AppState>) -> Result<Value, String> {
    let path = usage_ledger::ledger_path(state.storage_path.parent().unwrap_or(Path::new(".")));
    let summaries = tokio::task::spawn_blocking(move || usage_ledger::summarize(&path))
        .await
        .map_err(|error| error.to_string())??;
    Ok(json!({
        // A workspace with no recorded usage is missing from `workspaces`:
        // treat that as unknown spend, never zero.
        "workspaces": summaries,
    }))
}

const SERVICE_DEFAULT_PORT: u16 = 45_920;

/// Starts the local team-service host and (first run) returns its admin
/// credential exactly once; later starts reuse the stored one.
#[tauri::command]
async fn start_caret_service(
    port: Option<u16>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let mut guard = state.service.lock().await;
    if let Some(handle) = guard.as_ref() {
        return Ok(json!({ "running": true, "port": handle.port }));
    }
    let port = port.unwrap_or(SERVICE_DEFAULT_PORT);
    let state_path = service_state_path(&state);
    let mut existing = service_core::load(&state_path)?;
    let admin_token =
        match service_core::administrator(&existing) {
            Some(admin) => {
                if service_core::hash_token(&service_admin_token()?) != admin.token_hash {
                    return Err(
                        "The Keychain credential does not match the team service administrator."
                            .to_owned(),
                    );
                }
                None
            }
            None if existing.identities.is_empty() => {
                let token = format!("cst_{}", uuid::Uuid::new_v4().simple());
                let store = credentials::KeychainStore;
                store.save(credentials::KEYCHAIN_SERVICE, "caret-service-admin", &token)?;
                existing.identities.push(service_core::Identity {
                    id: uuid::Uuid::new_v4().to_string(),
                    label: "Caret Admin".to_owned(),
                    kind: service_core::IdentityKind::Human,
                    token_hash: service_core::hash_token(&token),
                    scopes: vec!["*".to_owned()],
                    revoked: false,
                    administrator: true,
                    created_at_ms: run_journal::now_ms(),
                });
                service_core::persist(&state_path, &existing)?;
                Some(token)
            }
            None => return Err(
                "The existing team service has no administrator. Restore its state from backup."
                    .to_owned(),
            ),
        };
    service_core::prune(
        &state_path,
        run_journal::now_ms(),
        SERVICE_AUDIT_RETENTION_MS,
    )?;
    let handle = service_http::serve(state_path, port).await?;
    let bound = handle.port;
    *guard = Some(handle);
    Ok(json!({
        "running": true,
        "port": bound,
        // The raw admin credential is only returned here, once, on first run.
        "adminToken": admin_token,
        "bind": "127.0.0.1"
    }))
}

#[tauri::command]
async fn stop_caret_service(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state.service.lock().await;
    if let Some(handle) = guard.take() {
        let _ = handle.shutdown.send(true);
        handle.task.await.map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Retention for the shared audit log, applied when the service starts.
const SERVICE_AUDIT_RETENTION_MS: u64 = 180 * 24 * 60 * 60 * 1000;

#[tauri::command]
async fn get_caret_service_status(state: State<'_, AppState>) -> Result<Value, String> {
    let guard = state.service.lock().await;
    let running = guard.is_some();
    let port = guard.as_ref().map(|handle| handle.port);
    drop(guard);
    let path = service_state_path(&state);
    let mut summary = tokio::task::spawn_blocking(move || service_http::state_summary(&path))
        .await
        .map_err(|error| error.to_string())??;
    summary["running"] = json!(running);
    summary["port"] = json!(port);
    Ok(summary)
}

#[tauri::command]
async fn service_create_identity(
    label: String,
    kind: String,
    scopes: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let token = service_admin_token()?;
    let kind = if kind == "service" {
        "service"
    } else {
        "human"
    };
    let state_path = service_state_path(&state);
    tokio::task::spawn_blocking(move || {
        service_core::create_identity(
            &state_path,
            &label,
            if kind == "service" {
                service_core::IdentityKind::Service
            } else {
                service_core::IdentityKind::Human
            },
            scopes,
            &token,
        )
    })
    .await
    .map_err(|error| error.to_string())?
    .map(|(identity, token)| json!({ "identity": { "id": identity.id, "label": identity.label, "kind": identity.kind, "scopes": identity.scopes, "revoked": identity.revoked }, "token": token }))
}

#[tauri::command]
async fn service_revoke_identity(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let token = service_admin_token()?;
    let state_path = service_state_path(&state);
    tokio::task::spawn_blocking(move || service_core::revoke_identity(&state_path, &id, &token))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn take_shared_work_item(
    id: String,
    expected_revision: u32,
    app: AppHandle,
) -> Result<Value, String> {
    let id = Uuid::parse_str(&id).map_err(|_| "Invalid shared work item ID.")?;
    let settings = read_merged_app_settings(&app_settings_path(&app)?)?;
    let url = settings
        .get("caretServiceUrl")
        .and_then(Value::as_str)
        .map(|url| url.trim().trim_end_matches('/'))
        .filter(|url| !url.is_empty())
        .ok_or("Set the team service URL in the Team service panel first.")?;
    let token = credentials::KeychainStore
        .load(credentials::KEYCHAIN_SERVICE, SERVICE_CLIENT_ACCOUNT)?
        .ok_or("Save the client credential in the Team service panel first.")?;
    let (status, item) = service_http::http_post_json(
        &format!("{url}/v1/work-items/{id}/takeover"),
        &token,
        &json!({ "expectedRevision": expected_revision }),
    )
    .await?;
    if status != 200 {
        return Err(item
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("The team service refused the handoff.")
            .to_owned());
    }
    Ok(item)
}

async fn board_request(
    workspace_id: String,
    team: bool,
    thread_id: Option<String>,
    action: Option<board::Action>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let checkout = state
        .workspaces
        .lock()
        .await
        .get(&workspace_id)
        .ok_or("Workspace not found.")?
        .path
        .clone();
    if let Some(id) = &thread_id {
        Uuid::parse_str(id).map_err(|_| "Invalid board thread ID.")?;
    }
    if team {
        let settings = read_merged_app_settings(&app_settings_path(&app)?)?;
        let service = settings
            .get("caretServiceUrl")
            .and_then(Value::as_str)
            .map(|url| url.trim().trim_end_matches('/'))
            .filter(|url| !url.is_empty())
            .ok_or("Connect to the team service before opening the shared board.")?;
        let token = credentials::KeychainStore
            .load(credentials::KEYCHAIN_SERVICE, SERVICE_CLIENT_ACCOUNT)?
            .ok_or("Save the client credential in the Team service panel first.")?;
        let repository =
            tokio::task::spawn_blocking(move || github_checks::origin(Path::new(&checkout)))
                .await
                .map_err(|error| error.to_string())??;
        let query = thread_id
            .map(|id| format!("&thread={id}"))
            .unwrap_or_default();
        let url = format!("{service}/v1/board?repository={repository}{query}");
        let (status, body) = match action {
            Some(action) => service_http::http_post_json(&url, &token, &json!(action)).await?,
            None => service_http::http_get_json(&url, &token).await?,
        };
        if status != 200 {
            return Err(body["error"]
                .as_str()
                .unwrap_or("The team board refused the request.")
                .to_owned());
        }
        return Ok(body);
    }
    let path = state.storage_path.with_file_name(board::LOCAL_FILE);
    tokio::task::spawn_blocking(move || {
        let actor = board::Author {
            id: "desktop".to_owned(),
            label: "Local operator".to_owned(),
        };
        let now = run_journal::now_ms();
        if let Some(action) = action {
            let thread = board::apply(&path, &workspace_id, actor, action, now)?;
            Ok(json!({ "thread": thread }))
        } else {
            let threads = board::read(&path, &workspace_id, thread_id.as_deref(), now)?;
            Ok(json!({ "actor": actor, "threads": threads }))
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_board(
    workspace_id: String,
    team: bool,
    thread_id: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    board_request(workspace_id, team, thread_id, None, app, state).await
}

#[tauri::command]
async fn write_board(
    workspace_id: String,
    team: bool,
    action: board::Action,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    board_request(workspace_id, team, None, Some(action), app, state).await
}

const SERVICE_CLIENT_ACCOUNT: &str = "caret-service-client";

#[tauri::command]
async fn set_service_client_credential(url: String, token: String) -> Result<(), String> {
    let url = url.trim().trim_end_matches('/');
    let token = token.trim();
    if !token.starts_with("cst_") || token.len() > 256 {
        return Err("Enter the credential issued by your team service.".to_owned());
    }
    let (status, _) = service_http::http_get_json(&format!("{url}/v1/work-items"), token).await?;
    if status != 200 {
        return Err("The team service rejected the credential.".to_owned());
    }
    credentials::KeychainStore.save(credentials::KEYCHAIN_SERVICE, SERVICE_CLIENT_ACCOUNT, token)
}

#[tauri::command]
fn clear_service_client_credential() -> Result<(), String> {
    credentials::KeychainStore.delete(credentials::KEYCHAIN_SERVICE, SERVICE_CLIENT_ACCOUNT)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DecisionPush {
    pub(crate) workspace_id: String,
    pub(crate) thread_id: String,
    pub(crate) revision: u32,
    pub(crate) commit: String,
    pub(crate) accepted: bool,
}

/// Pushes a local acceptance/decline decision to the configured team service.
/// Requires `caretServiceUrl` in app settings and the service client token in
/// the Keychain (`caret-service-client`).
#[tauri::command]
async fn push_decision_to_service(
    input: DecisionPush,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let url = {
        let path = app_settings_path(&app)?;
        let settings = read_merged_app_settings(&path)?;
        settings
            .get("caretServiceUrl")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "Set the team service URL in settings first.".to_owned())?
            .to_owned()
    };
    let store = credentials::KeychainStore;
    let token = store
        .load(credentials::KEYCHAIN_SERVICE, SERVICE_CLIENT_ACCOUNT)?
        .ok_or_else(|| "Save the client credential in the Team service panel first.".to_owned())?;
    let item = {
        let _guard = state.work_items_lock.lock().await;
        work_items::list(&work_items_store_path(&state), &input.workspace_id)
            .map_err(|error| error.to_string())?
            .into_iter()
            .find(|item| item.thread_id == input.thread_id)
            .ok_or("No work item is attached to this thread.")?
    };
    if item.revision != input.revision {
        return Err("The local work item changed; reopen it before sharing.".to_owned());
    }
    let decision = item
        .candidates
        .iter()
        .find(|candidate| {
            candidate.commit == input.commit && candidate.acceptance == item.acceptance
        })
        .and_then(|candidate| candidate.decision.as_ref())
        .filter(|decision| decision.accepted == input.accepted)
        .ok_or("Record a decision for this exact candidate before sharing.")?;
    let checkout = state
        .workspaces
        .lock()
        .await
        .get(&input.workspace_id)
        .ok_or("Workspace not found.")?
        .path
        .clone();
    let repository =
        tokio::task::spawn_blocking(move || github_checks::origin(Path::new(&checkout)))
            .await
            .map_err(|error| error.to_string())??;
    let url = url.trim_end_matches('/');
    let (status, body) = service_http::http_get_json(
        &format!("{url}/v1/work-items?repository={repository}"),
        &token,
    )
    .await?;
    if status != 200 {
        return Err(body
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("The team service refused the repository lookup.")
            .to_owned());
    }
    let remote_items = body
        .as_array()
        .ok_or("The team service returned unreadable work items.")?;
    let id = &item.id;
    let remote_revision = if let Some(remote) = remote_items
        .iter()
        .find(|remote| remote["id"].as_str() == Some(id))
    {
        if remote["acceptance"].as_str() != Some(item.acceptance.as_str()) {
            return Err("The shared acceptance criteria changed. Review the shared item before sending a decision.".to_owned());
        }
        remote["revision"]
            .as_u64()
            .ok_or("The shared item has no revision.")?
    } else {
        let (status, body) = service_http::http_post_json(
            &format!("{url}/v1/work-items"),
            &token,
            &json!({
                "id": id, "repository": repository, "expectedRevision": null,
                "title": item.title, "owner": item.owner, "acceptance": item.acceptance,
            }),
        )
        .await?;
        if status != 200 {
            return Err(body
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("The team service rejected the snapshot.")
                .to_owned());
        }
        body["revision"]
            .as_u64()
            .ok_or("The shared item has no revision.")?
    };
    let (status, body) = service_http::http_post_json(
        &format!("{url}/v1/work-items/{id}/decision"),
        &token,
        &json!({
            "workItemRevision": remote_revision,
            "commit": input.commit,
            "accepted": input.accepted,
            "rationale": decision.rationale,
        }),
    )
    .await?;
    if status >= 400 {
        return Err(body
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("The team service rejected the decision.")
            .to_owned());
    }
    Ok(body)
}

#[tauri::command]
async fn list_goals(state: State<'_, AppState>) -> Result<Vec<goals::Goal>, String> {
    let _guard = state.work_items_lock.lock().await;
    let path = goals_store_path(state.inner());
    tauri::async_runtime::spawn_blocking(move || goals::list(&path))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_goal(
    input: goals::GoalInput,
    state: State<'_, AppState>,
) -> Result<goals::Goal, String> {
    let _guard = state.work_items_lock.lock().await;
    let valid_ids: Vec<String> = state.workspaces.lock().await.keys().cloned().collect();
    let path = goals_store_path(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        goals::save(
            &path,
            move |workspace_id| valid_ids.iter().any(|id| id == workspace_id),
            input,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn delete_goal(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let _guard = state.work_items_lock.lock().await;
    let path = goals_store_path(state.inner());
    tauri::async_runtime::spawn_blocking(move || goals::delete(&path, &id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn set_goal_status(
    id: String,
    status: goals::GoalStatus,
    state: State<'_, AppState>,
) -> Result<goals::Goal, String> {
    let _guard = state.work_items_lock.lock().await;
    let path = goals_store_path(state.inner());
    let now_ms = run_journal::now_ms();
    let updated =
        tauri::async_runtime::spawn_blocking(move || goals::set_status(&path, &id, status))
            .await
            .map_err(|error| error.to_string())??;
    if status == goals::GoalStatus::Completed {
        record_outcome(
            &state,
            outcome_ledger::NewOutcome {
                kind: outcome_ledger::OutcomeKind::GoalCompleted,
                key: outcome_ledger::event_key(
                    outcome_ledger::OutcomeKind::GoalCompleted,
                    &updated.id,
                ),
                goal_id: Some(updated.id.clone()),
                workspace_id: updated.workspace_id.clone(),
                thread_id: None,
                revision: None,
                tokens: None,
                note: Some(updated.title.clone()),
            },
            now_ms,
        );
    }
    Ok(updated)
}

/// The strategy snapshot behind "watch the stats".
#[tauri::command]
async fn get_strategy_snapshot(
    state: State<'_, AppState>,
) -> Result<strategy::StrategySnapshot, String> {
    let names: HashMap<String, String> = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .values()
            .map(|entry| (entry.id.clone(), entry.name.clone()))
            .collect()
    };
    let designated: HashSet<String> = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .values()
            .filter(|entry| entry.settings.is_department == Some(true))
            .map(|entry| entry.id.clone())
            .collect()
    };
    let stores = strategy::Stores {
        app_data: state
            .storage_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .to_path_buf(),
    };
    let now_ms = run_journal::now_ms();
    tauri::async_runtime::spawn_blocking(move || {
        strategy::snapshot(&stores, &names, &designated, now_ms)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Writes a goal briefing (markdown) for handoff to another maintainer.
#[tauri::command]
async fn export_goal_briefing(
    goal_id: String,
    destination: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let names: HashMap<String, String> = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .values()
            .map(|entry| (entry.id.clone(), entry.name.clone()))
            .collect()
    };
    let stores = strategy::Stores {
        app_data: state
            .storage_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .to_path_buf(),
    };
    let now_ms = run_journal::now_ms();
    let markdown = tauri::async_runtime::spawn_blocking(move || {
        let snapshot = strategy::snapshot(&stores, &names, &HashSet::new(), now_ms)?;
        strategy::goal_briefing(&snapshot, &goal_id)
    })
    .await
    .map_err(|error| error.to_string())??;
    let destination = PathBuf::from(destination.trim());
    if destination.as_os_str().is_empty() {
        return Err("Choose a file path for the briefing.".to_owned());
    }
    if let Some(parent) = destination.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    std::fs::write(&destination, markdown).map_err(|error| error.to_string())?;
    Ok(destination.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .enable_macos_default_menu(false)
        .menu(|handle| {
            let app_name = handle.package_info().name.clone();
            let about_item =
                MenuItemBuilder::with_id("about", format!("About {app_name}")).build(handle)?;
            let app_menu = Submenu::with_items(
                handle,
                app_name,
                true,
                &[
                    &about_item,
                    &PredefinedMenuItem::separator(handle)?,
                    &PredefinedMenuItem::services(handle, None)?,
                    &PredefinedMenuItem::separator(handle)?,
                    &PredefinedMenuItem::hide(handle, None)?,
                    &PredefinedMenuItem::hide_others(handle, None)?,
                    &PredefinedMenuItem::separator(handle)?,
                    &PredefinedMenuItem::quit(handle, None)?,
                ],
            )?;

            let file_menu = Submenu::with_items(
                handle,
                "File",
                true,
                &[
                    &PredefinedMenuItem::close_window(handle, None)?,
                    #[cfg(not(target_os = "macos"))]
                    &PredefinedMenuItem::quit(handle, None)?,
                ],
            )?;

            let edit_menu = Submenu::with_items(
                handle,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(handle, None)?,
                    &PredefinedMenuItem::redo(handle, None)?,
                    &PredefinedMenuItem::separator(handle)?,
                    &PredefinedMenuItem::cut(handle, None)?,
                    &PredefinedMenuItem::copy(handle, None)?,
                    &PredefinedMenuItem::paste(handle, None)?,
                    &PredefinedMenuItem::select_all(handle, None)?,
                ],
            )?;

            let view_menu = Submenu::with_items(
                handle,
                "View",
                true,
                &[&PredefinedMenuItem::fullscreen(handle, None)?],
            )?;

            let window_menu = Submenu::with_items(
                handle,
                "Window",
                true,
                &[
                    &PredefinedMenuItem::minimize(handle, None)?,
                    &PredefinedMenuItem::maximize(handle, None)?,
                    &PredefinedMenuItem::separator(handle)?,
                    &PredefinedMenuItem::close_window(handle, None)?,
                ],
            )?;

            let help_menu = Submenu::with_items(handle, "Help", true, &[])?;

            Menu::with_items(
                handle,
                &[
                    &app_menu,
                    &file_menu,
                    &edit_menu,
                    &view_menu,
                    &window_menu,
                    &help_menu,
                ],
            )
        })
        .on_menu_event(|app, event| {
            if event.id() == "about" {
                if let Some(window) = app.get_webview_window("about") {
                    let _ = window.show();
                    let _ = window.set_focus();
                    return;
                }
                let about = {
                    let b = WebviewWindowBuilder::new(
                        app,
                        "about",
                        WebviewUrl::App("index.html".into()),
                    )
                    .title("About")
                    .resizable(false)
                    .inner_size(380.0, 280.0)
                    .center();
                    #[cfg(desktop)]
                    {
                        b.icon(app_window_icon().clone())
                            .expect("about window icon")
                    }
                    #[cfg(not(desktop))]
                    {
                        b
                    }
                };
                let _ = about.build();
            }
        })
        .setup(|app| {
            let state = AppState::load(app.handle().clone()).map_err(std::io::Error::other)?;
            migrate_credentials(&state);
            maintain_storage(&state);
            app.manage(state);
            app.manage(std::sync::Arc::new(dictation::DictationService::new()));

            // Recurring assignment scheduler.
            tauri::async_runtime::spawn(scheduler_loop(app.handle().clone()));

            // Re-apply window icon from embedded PNG so `tauri dev` picks up icon changes
            // after rebuilding (bundle metadata can lag behind `src-tauri/icons/`).
            #[cfg(desktop)]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_icon(app_window_icon().clone());
            }

            // Ensure main window is ready for text input initialization
            // This helps macOS IMK properly initialize text input contexts
            // The main window is created from tauri.conf.json
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }

            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_app_settings,
            get_credential_status,
            set_cursor_credential,
            clear_cursor_credential,
            export_caret_data,
            delete_work_item,
            list_assignments,
            save_assignment,
            delete_assignment,
            set_assignment_paused,
            append_assignment_memory,
            get_scheduler_status,
            run_assignment_now,
            record_external_attempt,
            observe_github_workflow,
            list_external_attempts,
            get_provider_capabilities,
            get_usage_report,
            list_goals,
            save_goal,
            delete_goal,
            set_goal_status,
            get_strategy_snapshot,
            export_goal_briefing,
            start_caret_service,
            stop_caret_service,
            get_caret_service_status,
            read_board,
            write_board,
            service_create_identity,
            service_revoke_identity,
            push_decision_to_service,
            service_pull_work_items,
            take_shared_work_item,
            set_service_client_credential,
            clear_service_client_credential,
            list_work_items,
            save_work_item,
            update_work_candidate,
            get_work_candidate_diff,
            refresh_candidate_checks,
            promote_work_candidate,
            get_candidate_integration_target,
            integrate_work_candidate,
            update_app_settings,
            is_mobile_runtime,
            set_main_window_urgency,
            git_sync,
            list_workspaces,
            add_workspace,
            create_isolated_workspace,
            get_isolated_cleanup_preview,
            remove_workspace,
            update_workspace_settings,
            start_thread,
            send_user_message,
            turn_interrupt,
            start_review,
            respond_to_server_request,
            resume_thread,
            list_threads,
            list_git_roots,
            archive_thread,
            connect_workspace,
            get_git_status,
            get_git_diffs,
            get_git_log,
            get_git_remote,
            list_git_local_branches,
            git_checkout_local_branch,
            git_commit,
            git_stage,
            git_unstage,
            git_discard,
            git_push,
            git_pull,
            git_fetch,
            git_publish,
            model_list,
            list_cloud_agents,
            launch_cloud_agent,
            prompt_cloud_agent,
            stop_cloud_agent,
            account_rate_limits,
            agent_about,
            agent_cli_version,
            agent_cli_update,
            skills_list,
            workspace_slash_catalog,
            workspace_file_index,
            check_auth_status,
            login_agent,
            logout_agent,
            is_macos_debug_build,
            send_notification_fallback,
            terminal_open,
            terminal_write,
            terminal_resize,
            terminal_close,
            dictation::dictation_model_status,
            dictation::dictation_download_model,
            dictation::dictation_cancel_download,
            dictation::dictation_remove_model,
            dictation::dictation_request_permission,
            dictation::dictation_start,
            dictation::dictation_stop,
            dictation::dictation_cancel
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
