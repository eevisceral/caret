//! Node `@cursor/sdk` bridge: JSON objects on stdin (newline-delimited) → envelopes on stdout.
//! Keeps IPC parallel to legacy CLI bridge (see `crate::ConversationSession` deprecation).

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::{
    io::{AsyncBufRead, AsyncBufReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::{mpsc, oneshot, Mutex},
};

use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

use crate::{resolve_cursor_api_key_for_agent, AppServerEvent};

/// In-flight sidecar requests keyed by request id, resolved when the matching response line arrives.
type PendingRpcs = Arc<Mutex<HashMap<String, oneshot::Sender<Result<Value, String>>>>>;

#[derive(Clone)]
pub struct SdkBridge {
    journal_path: PathBuf,
    inner: Arc<Mutex<Option<SdkBridgeInner>>>,
    /// Bumped when the process is replaced so a dying stdout task cannot clear the new one.
    generation: Arc<AtomicU64>,
    rpc_pending: PendingRpcs,
}

struct SdkBridgeInner {
    line_tx: mpsc::Sender<String>,
    child: Child,
    generation: u64,
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
}

pub(crate) fn bundled_sdk_version_line(app: &AppHandle) -> Option<String> {
    let (root, _) = resolve_sidecar_paths(app).ok()?;
    let text = std::fs::read_to_string(root.join("package.json")).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    value
        .get("dependencies")
        .and_then(|d| d.get("@cursor/sdk"))
        .or_else(|| {
            value
                .get("devDependencies")
                .and_then(|d| d.get("@cursor/sdk"))
        })
        .and_then(|x| x.as_str())
        .map(|dep| format!("@cursor/sdk {dep}"))
}

fn dev_sidecar_bundle() -> (PathBuf, PathBuf) {
    let sdk = repo_root().join("caret-agent-sdk");
    let script = sdk.join("dist").join("sidecar.cjs");
    (sdk, script)
}

fn resolve_sidecar_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    if tauri::is_dev() {
        let (sdk, script) = dev_sidecar_bundle();
        if script.is_file() {
            return Ok((sdk, script));
        }
        return Err("Build Caret’s agent runtime with bun run build:sidecar.".into());
    }

    if let Ok(resolved) = app
        .path()
        .resolve("caret-agent-sdk", BaseDirectory::Resource)
    {
        let script = resolved.join("dist").join("sidecar.cjs");
        if script.is_file() {
            return Ok((resolved, script));
        }
    }
    Err("Caret’s agent runtime is missing. Reinstall Caret from a complete release bundle.".into())
}

pub(crate) fn desktop_tool_path() -> Result<std::ffi::OsString, String> {
    let inherited = env::var_os("PATH").unwrap_or_default();
    let paths = env::split_paths(&inherited).filter(|path| path.is_absolute());
    // Finder uses launchd's PATH, which usually excludes Homebrew and Node's installer.
    #[cfg(target_os = "macos")]
    let paths = paths.chain(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/opt/homebrew/opt/node@24/bin",
            "/usr/local/opt/node@24/bin",
            "/opt/homebrew/opt/node@22/bin",
            "/usr/local/opt/node@22/bin",
            "/usr/bin",
            "/bin",
        ]
        .into_iter()
        .map(PathBuf::from),
    );
    env::join_paths(paths)
        .map_err(|error| format!("Invalid PATH for Caret’s desktop tools: {error}"))
}

// The ping uses the same NDJSON channel as agent requests and needs no credentials.
async fn wait_until_ready(
    stdin: &mut (impl AsyncWrite + Unpin),
    stdout: &mut (impl AsyncBufRead + Unpin),
    timeout: Duration,
) -> Result<(), String> {
    tokio::time::timeout(timeout, async {
        stdin
            .write_all(b"{\"op\":\"ping\",\"id\":\"caret-startup\"}\n")
            .await
            .map_err(|_| "The agent runtime closed its input during startup.")?;

        let mut line = String::new();
        while stdout
            .read_line(&mut line)
            .await
            .map_err(|_| "Could not read the agent runtime’s startup reply.")?
            != 0
        {
            if let Ok(envelope) = serde_json::from_str::<Value>(&line) {
                if envelope.pointer("/reply/id").and_then(Value::as_str) == Some("caret-startup") {
                    return if envelope
                        .pointer("/reply/payload/ok")
                        .and_then(Value::as_bool)
                        == Some(true)
                    {
                        Ok(())
                    } else {
                        Err("The agent runtime rejected its startup check.")
                    };
                }
            }
            line.clear();
        }
        Err("The agent runtime exited during startup.")
    })
    .await
    .map_err(|_| "The agent runtime did not finish starting in time.".to_owned())?
    .map_err(str::to_owned)
}

async fn stdin_writer(mut stdin: tokio::process::ChildStdin, mut rx: mpsc::Receiver<String>) {
    while let Some(line) = rx.recv().await {
        if stdin.write_all(line.as_bytes()).await.is_err() || stdin.write_all(b"\n").await.is_err()
        {
            break;
        }
    }
}

async fn fail_pending(
    rpc_pending: &Mutex<HashMap<String, oneshot::Sender<Result<Value, String>>>>,
    reason: &str,
) {
    let mut pending = rpc_pending.lock().await;
    for (_, tx) in pending.drain() {
        let _ = tx.send(Err(reason.to_string()));
    }
}

fn emit_disconnected(app: &AppHandle) {
    let _ = app.emit(
        "app-server-event",
        AppServerEvent {
            workspace_id: String::new(),
            message: json!({ "method": "runtime-disconnected", "params": {} }),
        },
    );
}

/// Mirrors a terminal run outcome onto the outcome ledger (stats SSOT). The
/// dedup key embeds thread and turn so replays cannot double count.
fn record_run_outcome(
    journal: &crate::run_journal::RunJournal,
    workspace_id: &str,
    message: &Value,
) {
    let ledger_path = match journal.0.parent() {
        Some(parent) => parent.join(crate::outcome_ledger::OUTCOME_LEDGER_FILE),
        None => return,
    };
    let thread_id = message
        .pointer("/params/threadId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let turn_id = message
        .pointer("/params/turnId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let outcome = message
        .pointer("/params/outcome")
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    let (kind, key_outcome) = match outcome {
        "finished" => (crate::outcome_ledger::OutcomeKind::RunFinished, "finished"),
        "error" | "cancelled" => (crate::outcome_ledger::OutcomeKind::RunFailed, outcome),
        _ => (crate::outcome_ledger::OutcomeKind::RunUnknown, "unknown"),
    };
    if thread_id.is_empty() || turn_id.is_empty() {
        return;
    }
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0);
    let event = crate::outcome_ledger::NewOutcome {
        kind,
        key: crate::outcome_ledger::event_key(
            kind,
            &format!("{workspace_id}:{thread_id}:{turn_id}"),
        ),
        goal_id: None,
        workspace_id: workspace_id.to_owned(),
        thread_id: Some(thread_id),
        revision: None,
        tokens: None,
        note: Some(key_outcome.to_owned()),
    };
    if let Err(error) = crate::outcome_ledger::record(&ledger_path, event, now_ms) {
        tracing::warn!(%error, "Could not record a run outcome");
    }
}

async fn stdout_drain_stdout(
    mut reader: BufReader<tokio::process::ChildStdout>,
    app: AppHandle,
    generation: u64,
    inner: Arc<Mutex<Option<SdkBridgeInner>>>,
    journal: crate::run_journal::RunJournal,
    rpc_pending: PendingRpcs,
) {
    let mut buf = String::new();
    loop {
        buf.clear();
        match reader.read_line(&mut buf).await {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => break,
        }
        let line = buf.trim_end_matches(['\r', '\n']);
        if line.is_empty() {
            continue;
        }
        let gate = inner.lock().await;
        if gate.as_ref().map(|entry| entry.generation) != Some(generation) {
            break;
        }
        let v: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => {
                let _ = app.emit(
                    "app-server-event",
                    AppServerEvent {
                        workspace_id: String::new(),
                        message: json!({
                            "method": "stderr",
                            "params": { "chunk": "sidecar stdout was not json\n" }
                        }),
                    },
                );
                continue;
            }
        };

        if let Some(reply) = v.get("reply") {
            let id = reply
                .get("id")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let payload = reply.get("payload").cloned().unwrap_or(json!({}));
            if let Some(payload_err) = payload.get("error").and_then(|e| e.as_str()) {
                if let Some(tx) = rpc_pending.lock().await.remove(&id) {
                    let _ = tx.send(Err(payload_err.to_string()));
                }
            } else if !id.is_empty() {
                if let Some(tx) = rpc_pending.lock().await.remove(&id) {
                    let _ = tx.send(Ok(payload));
                }
            }
            continue;
        }

        if let Some(evt) = v.get("event") {
            let workspace_id = evt
                .get("workspace_id")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let message = evt.get("message").cloned().unwrap_or(json!({}));
            match journal.record(&workspace_id, &message) {
                Ok(true) if message["method"] == "turn-completed" => {
                    record_run_outcome(&journal, &workspace_id, &message);
                }
                Err(error) => {
                    let _ = app.emit(
                        "app-server-event",
                        AppServerEvent {
                            workspace_id: workspace_id.clone(),
                            message: json!({"method": "stderr", "params": {
                                "chunk": format!("Could not save run state: {error}")
                            }}),
                        },
                    );
                }
                _ => {}
            }
            if let Some(entry) = crate::usage_ledger::entry_from_event(&workspace_id, &message) {
                let ledger_path = journal
                    .0
                    .parent()
                    .map(|parent| parent.join(crate::usage_ledger::LEDGER_FILE));
                if let Some(ledger_path) = ledger_path {
                    if let Err(error) = crate::usage_ledger::record(&ledger_path, entry) {
                        tracing::warn!(%error, "Could not record token usage");
                    }
                }
            }
            let _ = app.emit(
                "app-server-event",
                AppServerEvent {
                    workspace_id,
                    message,
                },
            );
        }
    }
    let mut gate = inner.lock().await;
    if gate.as_ref().map(|entry| entry.generation) == Some(generation) {
        *gate = None;
        fail_pending(&rpc_pending, "sidecar exited").await;
        emit_disconnected(&app);
    }
}

impl SdkBridge {
    pub fn new(journal_path: PathBuf) -> Self {
        Self {
            journal_path,
            inner: Default::default(),
            generation: Default::default(),
            rpc_pending: Default::default(),
        }
    }

    pub fn latest_outcome(&self, workspace: &str, thread: &str) -> Option<String> {
        crate::run_journal::RunJournal(self.journal_path.clone())
            .latest_outcome(workspace, thread)
            .unwrap_or_else(|error| {
                tracing::warn!(%error, "Could not read run journal");
                Some("unknown".to_owned())
            })
    }

    pub async fn shutdown(&self, app: &AppHandle) {
        let mut gate = self.inner.lock().await;
        self.generation.fetch_add(1, Ordering::SeqCst);
        if gate.take().is_some() {
            fail_pending(&self.rpc_pending, "sidecar stopped").await;
            emit_disconnected(app);
        }
    }

    pub async fn ensure(&self, app: &AppHandle) -> Result<(), String> {
        let mut gate = self.inner.lock().await;
        if let Some(existing) = gate.as_mut() {
            match existing.child.try_wait() {
                Ok(None) => return Ok(()),
                _ => {
                    *gate = None;
                    self.generation.fetch_add(1, Ordering::SeqCst);
                    fail_pending(&self.rpc_pending, "sidecar exited").await;
                    emit_disconnected(app);
                }
            }
        }

        let (sdk_root, script) = resolve_sidecar_paths(app)?;

        let api_key = resolve_cursor_api_key_for_agent(app);

        let mut cmd = Command::new("node");
        cmd.env("PATH", desktop_tool_path()?);
        cmd.kill_on_drop(true);
        cmd.arg(&script);
        cmd.current_dir(&sdk_root);
        cmd.stdin(std::process::Stdio::piped());
        cmd.stdout(std::process::Stdio::piped());
        cmd.stderr(std::process::Stdio::piped());
        for variable in ["CURSOR_API_KEY", "NODE_OPTIONS", "NODE_PATH"] {
            cmd.env_remove(variable);
        }
        if let Some(k) = api_key {
            cmd.env("CURSOR_API_KEY", k);
        }

        let mut child = cmd
            .spawn()
            .map_err(|error| {
                format!(
                    "Could not start Caret’s agent runtime ({error}). Install Node.js 22.13 or later from nodejs.org or Homebrew, then reopen Caret."
                )
            })?;
        let mut stdin = child.stdin.take().ok_or("sidecar missing stdin")?;
        let mut stdout = BufReader::new(child.stdout.take().ok_or("sidecar missing stdout")?);
        let stderr = child.stderr.take();

        if let Some(mut se) = stderr {
            let app2 = app.clone();
            tauri::async_runtime::spawn(async move {
                let mut r = BufReader::new(&mut se);
                let mut line = String::new();
                loop {
                    line.clear();
                    if r.read_line(&mut line).await.unwrap_or(0) == 0 {
                        break;
                    }
                    let t = line.trim_end();
                    if t.is_empty() {
                        continue;
                    }
                    let payload = AppServerEvent {
                        workspace_id: "".to_string(),
                        message: json!({
                            "method": "stderr",
                            "params": { "chunk": t }
                        }),
                    };
                    let _ = app2.emit("app-server-event", payload);
                }
            });
        }

        wait_until_ready(&mut stdin, &mut stdout, Duration::from_secs(10))
            .await
            .map_err(|error| {
                format!("{error} Check that Node.js 22.13 or later is installed. See Caret’s debug log for runtime output.")
            })?;

        let (tx, rx) = mpsc::channel::<String>(64);

        let app_emit = app.clone();
        let pending_rpc = self.rpc_pending.clone();
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let inner = self.inner.clone();
        let journal = crate::run_journal::RunJournal(self.journal_path.clone());
        tauri::async_runtime::spawn(async move {
            stdout_drain_stdout(stdout, app_emit, generation, inner, journal, pending_rpc).await;
        });

        tauri::async_runtime::spawn(stdin_writer(stdin, rx));

        *gate = Some(SdkBridgeInner {
            line_tx: tx,
            child,
            generation,
        });
        Ok(())
    }

    pub async fn is_running(&self) -> bool {
        self.inner
            .lock()
            .await
            .as_mut()
            .is_some_and(|entry| matches!(entry.child.try_wait(), Ok(None)))
    }

    async fn line_tx(&self) -> Result<mpsc::Sender<String>, String> {
        self.inner
            .lock()
            .await
            .as_ref()
            .map(|i| i.line_tx.clone())
            .ok_or_else(|| "SDK sidecar not running".to_string())
    }

    pub async fn fire_json(&self, mut line: Value) -> Result<(), String> {
        if let Some(obj) = line.as_object_mut() {
            let missing = obj
                .get("id")
                .and_then(|v| v.as_str())
                .map(|s| s.is_empty())
                .unwrap_or(true);
            if missing {
                obj.insert("id".to_string(), json!(Uuid::new_v4().to_string()));
            }
        } else {
            return Err("sidecar payload must be a JSON object".to_string());
        }
        let tx = self.line_tx().await?;
        tx.send(line.to_string())
            .await
            .map_err(|_| "sidecar stdin closed".to_string())
    }

    pub async fn rpc_json(&self, mut line: Value) -> Result<Value, String> {
        let id = Uuid::new_v4().to_string();
        if let Some(obj) = line.as_object_mut() {
            obj.insert("id".to_string(), json!(id));
        } else {
            return Err("RPC payload must be a JSON object".to_string());
        }
        let (tx_done, rx_done) = oneshot::channel();
        let writer = {
            let gate = self.inner.lock().await;
            let writer = gate
                .as_ref()
                .ok_or("SDK sidecar not running")?
                .line_tx
                .clone();
            self.rpc_pending.lock().await.insert(id.clone(), tx_done);
            writer
        };
        let response = tokio::time::timeout(std::time::Duration::from_secs(60), async {
            writer
                .send(line.to_string())
                .await
                .map_err(|_| "sidecar stdin closed".to_string())?;
            rx_done
                .await
                .map_err(|_| "sidecar RPC channel closed".to_string())?
        })
        .await;
        self.rpc_pending.lock().await.remove(&id);
        response
            .map_err(|_| "The agent runtime did not acknowledge the request in time.".to_string())?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn waits_for_the_matching_ping_reply() {
        let mut input = Vec::new();
        let mut output = BufReader::new(
            b"starting\n{\"reply\":{\"id\":\"other\",\"payload\":{\"ok\":true}}}\n{\"reply\":{\"id\":\"caret-startup\",\"payload\":{\"ok\":true}}}\n"
                .as_slice(),
        );
        wait_until_ready(&mut input, &mut output, Duration::from_secs(1))
            .await
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&input).unwrap(),
            json!({"op": "ping", "id": "caret-startup"})
        );
    }

    #[tokio::test]
    async fn reports_runtime_exit_and_invalid_startup_reply() {
        let mut input = Vec::new();
        let mut closed = BufReader::new(b"".as_slice());
        let mut rejected = BufReader::new(
            b"{\"reply\":{\"id\":\"caret-startup\",\"payload\":{\"ok\":false}}}\n".as_slice(),
        );
        assert_eq!(
            wait_until_ready(&mut input, &mut closed, Duration::from_secs(1))
                .await
                .unwrap_err(),
            "The agent runtime exited during startup."
        );
        assert_eq!(
            wait_until_ready(&mut input, &mut rejected, Duration::from_secs(1))
                .await
                .unwrap_err(),
            "The agent runtime rejected its startup check."
        );
    }

    #[tokio::test]
    async fn bounds_a_stalled_startup() {
        let mut input = Vec::new();
        let (_open_writer, output) = tokio::io::duplex(64);
        let mut output = BufReader::new(output);
        assert_eq!(
            wait_until_ready(&mut input, &mut output, Duration::from_millis(10))
                .await
                .unwrap_err(),
            "The agent runtime did not finish starting in time."
        );
    }
}
