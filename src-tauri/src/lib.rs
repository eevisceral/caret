use git2::{
    build::CheckoutBuilder, Cred, DiffOptions, PushOptions, RemoteCallbacks, Repository, Sort,
    Status, StatusOptions, Tree,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::env;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::menu::{Menu, MenuItemBuilder, PredefinedMenuItem, Submenu};
use tauri::{
    AppHandle, Emitter, Manager, State, UserAttentionType, WebviewUrl, WebviewWindowBuilder,
};
use tokio::sync::Mutex;
use uuid::Uuid;

mod cursor_sdk_sidecar;
mod dictation;
mod git_repo_scan;
mod slash_catalog;
mod terminal;
mod workspace_file_index;
mod workspace_walk_denylist;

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
struct ConversationSession {
    next_id: AtomicU64,
}

struct AppState {
    workspaces: Mutex<HashMap<String, WorkspaceEntry>>,
    /// Local PTY sessions for the in-app debug terminal (xterm + shell).
    terminals: terminal::SessionRegistry,
    /// Shared so the stdout task can remove the entry when the stream ends.
    conversations: Arc<Mutex<HashMap<String, Arc<ConversationSession>>>>, // key: "{workspace_id}:{thread_id}"
    /// Keys `{workspace_id}:{thread_id}` for threads created via `start_thread` before their first `send_user_message`.
    /// The first **`@cursor/sdk`** send omits **`resume`** so **`Agent.create`** runs for provisional ids.
    pending_sdk_first_send_skip_resume_keys: Mutex<HashSet<String>>,
    storage_path: PathBuf,
    sdk_bridge: SdkBridge,
}

impl AppState {
    fn load(app: AppHandle) -> Self {
        let storage_path = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| std::env::current_dir().unwrap_or_else(|_| ".".into()))
            .join("workspaces.json");
        let workspaces = read_workspaces(&storage_path).unwrap_or_default();
        Self {
            workspaces: Mutex::new(workspaces),
            terminals: terminal::new_session_registry(),
            conversations: Arc::new(Mutex::new(HashMap::new())),
            pending_sdk_first_send_skip_resume_keys: Mutex::new(HashSet::new()),
            storage_path,
            sdk_bridge: SdkBridge::new(),
        }
    }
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
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let data = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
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
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let data = serde_json::to_string_pretty(entries).map_err(|e| e.to_string())?;
    std::fs::write(path, data).map_err(|e| e.to_string())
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
    read_merged_app_settings(&path)
}

#[tauri::command]
async fn update_app_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Value,
) -> Result<Value, String> {
    if !settings.is_object() {
        return Err("settings must be a JSON object".to_string());
    }
    let previous_key = resolve_cursor_api_key_for_agent(&app);
    let path = app_settings_path(&app)?;
    write_app_settings_file(&path, &settings)?;
    if settings.get("cursorCloudApiKey").is_some() {
        let next_key = resolve_cursor_api_key_for_agent(&app);
        if previous_key != next_key {
            state.sdk_bridge.shutdown().await;
        }
    }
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

/// Cursor API key: optional value from app settings (`cursorCloudApiKey`), else `CURSOR_API_KEY` in
/// the Tauri process environment (same as prior behavior when no app key is set).
pub(crate) fn resolve_cursor_api_key_for_agent(app: &AppHandle) -> Option<String> {
    let path = app_settings_path(app).ok()?;
    let settings = read_merged_app_settings(&path).ok()?;
    if let Some(s) = settings.get("cursorCloudApiKey").and_then(|v| v.as_str()) {
        let t = s.trim();
        if !t.is_empty() {
            return Some(t.to_string());
        }
    }
    env::var("CURSOR_API_KEY").ok()
}

#[tauri::command]
async fn list_workspaces(state: State<'_, AppState>) -> Result<Vec<WorkspaceInfo>, String> {
    let workspaces = state.workspaces.lock().await;
    let conversations = state.conversations.lock().await;
    let mut result = Vec::new();
    for entry in workspaces.values() {
        // Check if workspace has any active conversations
        let connected = conversations
            .keys()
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
async fn remove_workspace(
    id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    {
        let mut workspaces = state.workspaces.lock().await;
        workspaces.remove(&id);
        let list = workspace_entries_sorted_for_persist(&workspaces);
        write_workspaces(&state.storage_path, &list)?;
    }

    let prefix = format!("{id}:");
    let thread_ids = {
        let mut conversations = state.conversations.lock().await;
        let keys_to_remove: Vec<String> = conversations
            .keys()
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

    let conversations = state.conversations.lock().await;
    let connected = conversations
        .keys()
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

    if state.conversations.lock().await.contains_key(&session_key) {
        return Ok(json!({
            "threadId": thread_id,
            "cwd": cwd
        }));
    }

    state.sdk_bridge.ensure(&app).await?;
    match state
        .sdk_bridge
        .rpc_json(json!({
            "op": "attachAgent",
            "workspaceId": workspace_id.clone(),
            "threadId": thread_id.clone(),
            "cwd": entry.path.clone(),
        }))
        .await
    {
        Ok(_) => {}
        Err(e) => return Err(format!("SDK attachAgent failed: {e}")),
    };

    state.conversations.lock().await.insert(
        session_key.clone(),
        Arc::new(ConversationSession {
            next_id: AtomicU64::new(1),
        }),
    );

    Ok(json!({
        "threadId": thread_id,
        "cwd": cwd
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
    let _ = state.conversations.lock().await.remove(&session_key);
    state.sdk_bridge.ensure(&app).await.ok();
    let _ = state
        .sdk_bridge
        .fire_json(json!({
            "op": "closeAgent",
            "workspaceId": workspace_id,
            "threadId": thread_id
        }))
        .await;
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
        let mut p = state.pending_sdk_first_send_skip_resume_keys.lock().await;
        p.remove(&session_key)
    };

    let skip_resume =
        pending_new_thread || thread_id.trim().is_empty() || thread_id.eq_ignore_ascii_case("new");

    let session_arc = {
        let mut conv = state.conversations.lock().await;
        conv.entry(session_key.clone())
            .or_insert_with(|| {
                Arc::new(ConversationSession {
                    next_id: AtomicU64::new(1),
                })
            })
            .clone()
    };

    let turn_id = format!(
        "turn-{}",
        session_arc.next_id.fetch_add(1, Ordering::SeqCst)
    );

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
    let active_thread = accepted
        .get("threadId")
        .and_then(|t| t.as_str())
        .filter(|t| !t.is_empty())
        .unwrap_or(thread_id.as_str())
        .to_string();
    if active_thread != thread_id {
        let mut conv = state.conversations.lock().await;
        if let Some(session) = conv.remove(&session_key) {
            conv.insert(format!("{workspace_id}:{active_thread}"), session);
        }
    }

    let payload = AppServerEvent {
        workspace_id: workspace_id.clone(),
        message: json!({
            "method": "turn-started",
            "params": {
                "threadId": active_thread,
                "turnId": turn_id,
                "turn": {
                    "id": turn_id,
                    "threadId": active_thread
                }
            }
        }),
    };
    let _ = app.emit("app-server-event", payload);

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
    _turn_id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    state.sdk_bridge.ensure(&app).await.ok();
    let _ = state
        .sdk_bridge
        .fire_json(json!({
            "op": "cancelRun",
            "workspaceId": workspace_id,
            "threadId": thread_id,
        }))
        .await;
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
    let _ = state.sdk_bridge.ensure(&app).await;
    match state
        .sdk_bridge
        .rpc_json(json!({"op": "checkApiKey"}))
        .await
    {
        Ok(v) => {
            let authenticated = v
                .get("authenticated")
                .and_then(|b| b.as_bool())
                .unwrap_or(false);
            let msg = v.get("message").and_then(|m| m.as_str()).unwrap_or("");
            Ok(json!({"authenticated": authenticated, "message": msg}))
        }
        Err(_) => Ok(json!({
                "authenticated": resolve_cursor_api_key_for_agent(&app).is_some(),
                "message": "Could not probe API key via SDK sidecar.",
        })),
    }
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
            let state = AppState::load(app.handle().clone());
            app.manage(state);
            app.manage(std::sync::Arc::new(dictation::DictationService::new()));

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
            update_app_settings,
            is_mobile_runtime,
            set_main_window_urgency,
            git_sync,
            list_workspaces,
            add_workspace,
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
