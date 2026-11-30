//! Interactive PTY sessions for the debug-panel terminal (xterm in the webview).
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde_json::json;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use tauri::{AppHandle, Emitter, State};

use crate::AppState;

const READ_BUF: usize = 4096;
/// Max consecutive full-buffer reads to coalesce into one `terminal_data` emit (reduces WebView/IPC load).
const MAX_COALESCE_FULL_READS: u32 = 8;
/// Max UTF-8 bytes to accumulate before forcing an emit (alongside full-read coalescing).
const MAX_COALESCE_BYTES: usize = 32 * 1024;
const TERM_MAX_COL: u16 = 500;
const TERM_MAX_ROW: u16 = 200;

/// Composite key for [`SessionRegistry`].
#[derive(Debug, Clone, Hash, PartialEq, Eq)]
pub(crate) struct TerminalKey {
    pub(crate) workspace_id: String,
    pub(crate) terminal_id: String,
}

pub(crate) type SessionRegistry = Arc<StdMutex<HashMap<TerminalKey, Arc<SessionInner>>>>;

pub(crate) fn new_session_registry() -> SessionRegistry {
    Arc::new(StdMutex::new(HashMap::new()))
}

pub(crate) struct SessionInner {
    master: StdMutex<Box<dyn MasterPty + Send>>,
    writer: StdMutex<Box<dyn Write + Send>>,
    child: StdMutex<Box<dyn Child + Send + Sync>>,
}

fn evict_terminal_session(map: &mut HashMap<TerminalKey, Arc<SessionInner>>, key: &TerminalKey) {
    if let Some(session) = map.remove(key) {
        if let Ok(mut c) = session.child.lock() {
            let _ = c.kill();
        }
    }
}

fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn validate_term_grid(cols: u16, rows: u16) -> Result<(), String> {
    if cols < 1 || rows < 1 {
        return Err("Terminal size must be at least 1x1".to_string());
    }
    if cols > TERM_MAX_COL || rows > TERM_MAX_ROW {
        return Err(format!(
            "Terminal size out of range (max {}×{})",
            TERM_MAX_COL, TERM_MAX_ROW
        ));
    }
    Ok(())
}

fn resolve_shell() -> String {
    if let Ok(s) = std::env::var("SHELL") {
        let p = Path::new(s.trim());
        if p.is_absolute() && p.exists() {
            if let Ok(meta) = std::fs::metadata(p) {
                if meta.is_file() {
                    return s;
                }
            }
        }
    }
    if Path::new("/bin/zsh").exists() {
        return "/bin/zsh".to_string();
    }
    if Path::new("/bin/bash").exists() {
        return "/bin/bash".to_string();
    }
    "/bin/sh".to_string()
}

fn shell_basename_interactive(cmd: &mut CommandBuilder, shell: &str) {
    let base = Path::new(shell)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if base == "zsh" || base == "bash" {
        cmd.arg("-i");
    }
}

/// Appends `chunk` to `pending` and returns complete UTF-8 text, leaving a possibly incomplete
/// suffix in `pending` for the next `read` (or EOF flush). Replaces ill-formed substrings with U+FFFD.
fn drain_utf8_from_pending(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut out = String::new();
    loop {
        if pending.is_empty() {
            break;
        }
        match str::from_utf8(pending) {
            Ok(s) => {
                out.push_str(s);
                pending.clear();
                break;
            }
            Err(e) => {
                let n = e.valid_up_to();
                if n > 0 {
                    out.push_str(unsafe { str::from_utf8_unchecked(&pending[..n]) });
                    pending.drain(0..n);
                    continue;
                }
                match e.error_len() {
                    None => {
                        if pending.len() < 4 {
                            break;
                        }
                        pending.drain(0..1);
                        out.push('\u{FFFD}');
                    }
                    Some(elen) => {
                        pending.drain(0..elen);
                        out.push('\u{FFFD}');
                    }
                }
            }
        }
    }
    out
}

fn emit_terminal_data(app: &AppHandle, key: &TerminalKey, data: &str) {
    let _ = app.emit(
        "terminal_data",
        json!({
            "workspaceId": key.workspace_id,
            "terminalId": key.terminal_id,
            "data": data,
        }),
    );
}

fn start_reader_thread(
    app: AppHandle,
    key: TerminalKey,
    map: SessionRegistry,
    mut reader: Box<dyn Read + Send>,
    child_holder: Arc<SessionInner>,
) {
    let _ = std::thread::Builder::new()
        .name("caret-pty-reader".to_string())
        .spawn(move || {
            let mut buf = [0u8; READ_BUF];
            let mut pending: Vec<u8> = Vec::new();
            let mut coalesce = String::new();
            let mut full_streak: u32 = 0;

            let mut read_loop = || -> bool {
                match reader.read(&mut buf) {
                    Ok(0) => {
                        if !pending.is_empty() {
                            coalesce.push_str(&String::from_utf8_lossy(&pending));
                            pending.clear();
                        }
                        if !coalesce.is_empty() {
                            emit_terminal_data(&app, &key, &coalesce);
                            coalesce.clear();
                        }
                        false
                    }
                    Ok(n) => {
                        let piece = drain_utf8_from_pending(&mut pending, &buf[..n]);
                        coalesce.push_str(&piece);
                        if n < READ_BUF {
                            full_streak = 0;
                            if !coalesce.is_empty() {
                                emit_terminal_data(&app, &key, &coalesce);
                                coalesce.clear();
                            }
                        } else {
                            full_streak = full_streak.saturating_add(1);
                            if full_streak >= MAX_COALESCE_FULL_READS
                                || coalesce.len() >= MAX_COALESCE_BYTES
                            {
                                if !coalesce.is_empty() {
                                    emit_terminal_data(&app, &key, &coalesce);
                                    coalesce.clear();
                                }
                                full_streak = 0;
                            }
                        }
                        true
                    }
                    Err(_) => {
                        if !pending.is_empty() {
                            coalesce.push_str(&String::from_utf8_lossy(&pending));
                            pending.clear();
                        }
                        if !coalesce.is_empty() {
                            emit_terminal_data(&app, &key, &coalesce);
                            coalesce.clear();
                        }
                        false
                    }
                }
            };

            while read_loop() {}

            let code = (|| {
                let mut ch = child_holder.child.lock().ok()?;
                ch.wait().ok().map(|st| st.exit_code())
            })();

            if let Ok(mut m) = map.lock() {
                match m.get(&key) {
                    Some(current) if Arc::ptr_eq(current, &child_holder) => {
                        let _ = app.emit(
                            "terminal_session",
                            json!({
                                "workspaceId": key.workspace_id,
                                "terminalId": key.terminal_id,
                                "exitCode": code,
                            }),
                        );
                        m.remove(&key);
                    }
                    _ => {
                        // Evicted via `terminal_open` replace or `terminal_close` — do not notify
                        // the webview (would tear down a newer session for the same id).
                    }
                }
            }
        });
}

/// Opens a new PTY with a shell in the workspace directory. Emits `terminal_data` and `terminal_session` on the Tauri event bus.
#[tauri::command]
pub async fn terminal_open(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace_id: String,
    terminal_id: String,
    cols: u16,
    rows: u16,
) -> Result<serde_json::Value, String> {
    if crate::is_mobile_build() {
        return Err("Terminal is not available in this build.".to_string());
    }

    validate_term_grid(cols, rows)?;

    let key = TerminalKey {
        workspace_id: workspace_id.clone(),
        terminal_id: terminal_id.clone(),
    };

    let cwd: PathBuf = {
        let workspaces = state.workspaces.lock().await;
        let entry = workspaces
            .get(&workspace_id)
            .ok_or_else(|| "Unknown workspace".to_string())?;
        crate::validate_workspace_directory(&entry.path)?
    };

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(pty_size(cols, rows))
        .map_err(|e| e.to_string())?;

    let shell = resolve_shell();
    let mut cmd = CommandBuilder::new(&shell);
    cmd.cwd(&cwd);
    cmd.env("TERM", "xterm-256color");
    shell_basename_interactive(&mut cmd, &shell);

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn shell: {}", e))?;
    drop(pair.slave);

    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let master = pair.master;

    let inner = Arc::new(SessionInner {
        master: StdMutex::new(master),
        writer: StdMutex::new(writer),
        child: StdMutex::new(child),
    });

    {
        let mut m = state.terminals.lock().map_err(|e| e.to_string())?;
        // Replace any stale session (webview remount / open before close IPC lands). Old reader
        // threads only `remove` if the map still points at their `Arc` (see `start_reader_thread`).
        evict_terminal_session(&mut m, &key);
        m.insert(key.clone(), Arc::clone(&inner));
    }

    start_reader_thread(
        app,
        key,
        Arc::clone(&state.terminals),
        reader,
        Arc::clone(&inner),
    );

    Ok(json!({ "id": terminal_id }))
}

#[tauri::command]
pub fn terminal_write(
    state: State<'_, AppState>,
    workspace_id: String,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    let key = TerminalKey {
        workspace_id,
        terminal_id,
    };
    let map = state.terminals.lock().map_err(|e| e.to_string())?;
    let session = map
        .get(&key)
        .ok_or_else(|| "Unknown terminal session".to_string())?;
    let mut w = session.writer.lock().map_err(|e| e.to_string())?;
    w.write_all(data.as_bytes())
        .map_err(|e| format!("Failed to write to terminal: {}", e))?;
    w.flush()
        .map_err(|e| format!("Failed to flush terminal: {}", e))?;
    Ok(())
}

#[tauri::command]
pub fn terminal_resize(
    state: State<'_, AppState>,
    workspace_id: String,
    terminal_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    validate_term_grid(cols, rows)?;
    let key = TerminalKey {
        workspace_id,
        terminal_id,
    };
    let map = state.terminals.lock().map_err(|e| e.to_string())?;
    let session = map
        .get(&key)
        .ok_or_else(|| "Unknown terminal session".to_string())?;
    let master = session.master.lock().map_err(|e| e.to_string())?;
    master
        .resize(pty_size(cols, rows))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn terminal_close(
    state: State<'_, AppState>,
    workspace_id: String,
    terminal_id: String,
) -> Result<(), String> {
    let key = TerminalKey {
        workspace_id,
        terminal_id,
    };
    let mut m = state.terminals.lock().map_err(|e| e.to_string())?;
    evict_terminal_session(&mut m, &key);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::drain_utf8_from_pending;
    use super::validate_term_grid;

    #[test]
    fn validate_term_rejects_zero() {
        assert!(validate_term_grid(0, 10).is_err());
        assert!(validate_term_grid(10, 0).is_err());
    }

    #[test]
    fn validate_term_accepts_small_grid() {
        assert!(validate_term_grid(1, 1).is_ok());
    }

    #[test]
    fn utf8_split_across_chunks_reconstructs() {
        let mut p = Vec::new();
        let b = "€".as_bytes();
        assert_eq!(drain_utf8_from_pending(&mut p, &b[0..1]), "");
        assert_eq!(drain_utf8_from_pending(&mut p, &b[1..3]), "€");
        assert!(p.is_empty());
    }

    #[test]
    fn utf8_replaces_invalid_subsequence() {
        let mut p = Vec::new();
        // Invalid lone continuation byte: emit replacement and keep going
        let s = drain_utf8_from_pending(&mut p, &[0x80, 0x41]);
        assert_eq!(s, "\u{FFFD}A");
    }
}
