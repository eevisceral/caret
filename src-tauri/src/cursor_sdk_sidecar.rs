//! Node `@cursor/sdk` bridge: JSON objects on stdin (newline-delimited) → envelopes on stdout.
//! Keeps IPC parallel to legacy CLI bridge (see `crate::ConversationSession` deprecation).

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::{mpsc, oneshot, Mutex},
};

use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

use crate::{resolve_cursor_api_key_for_agent, AppServerEvent};

/// In-flight sidecar requests keyed by request id, resolved when the matching response line arrives.
type PendingRpcs = Arc<Mutex<HashMap<String, oneshot::Sender<Result<Value, String>>>>>;

#[derive(Clone, Default)]
pub struct SdkBridge {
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
    if let Ok(resolved) = app
        .path()
        .resolve("caret-agent-sdk", BaseDirectory::Resource)
    {
        let script = resolved.join("dist").join("sidecar.cjs");
        if script.is_file() {
            return Ok((resolved, script));
        }
    }
    let (sdk, script) = dev_sidecar_bundle();
    if script.is_file() {
        return Ok((sdk, script));
    }
    Err(format!(
        "Caret SDK bundle missing at {} — run `{}` before `tauri build`.",
        script.display(),
        "(cd caret-agent-sdk && bun install && bun run build)"
    ))
}

async fn stdin_writer(mut stdin: tokio::process::ChildStdin, mut rx: mpsc::Receiver<String>) {
    while let Some(line) = rx.recv().await {
        let _ = stdin.write_all(line.as_bytes()).await;
        let _ = stdin.write_all(b"\n").await;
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

async fn stdout_drain_stdout(
    mut reader: BufReader<tokio::process::ChildStdout>,
    app: AppHandle,
    generation: u64,
    generation_counter: Arc<AtomicU64>,
    inner: Arc<Mutex<Option<SdkBridgeInner>>>,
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
            let _ = app.emit(
                "app-server-event",
                AppServerEvent {
                    workspace_id,
                    message,
                },
            );
        }
    }
    if generation_counter.load(Ordering::SeqCst) == generation {
        {
            let mut gate = inner.lock().await;
            if gate.as_ref().map(|i| i.generation) == Some(generation) {
                *gate = None;
            }
        }
        fail_pending(&rpc_pending, "sidecar exited").await;
    }
}

impl SdkBridge {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn shutdown(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        {
            let mut gate = self.inner.lock().await;
            *gate = None;
        }
        fail_pending(&self.rpc_pending, "sidecar stopped").await;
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
                }
            }
        }

        let (sdk_root, script) = resolve_sidecar_paths(app)?;

        let api_key = resolve_cursor_api_key_for_agent(app);

        let mut cmd = Command::new("node");
        cmd.arg(&script);
        cmd.current_dir(&sdk_root);
        cmd.stdin(std::process::Stdio::piped());
        cmd.stdout(std::process::Stdio::piped());
        cmd.stderr(std::process::Stdio::piped());
        cmd.env_remove("CURSOR_API_KEY");
        if let Some(k) = api_key.clone() {
            cmd.env("CURSOR_API_KEY", k);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("failed to spawn Cursor SDK sidecar ({e}); is `node` on PATH?"))?;
        let stdin = child.stdin.take().ok_or("sidecar missing stdin")?;
        let stdout = child.stdout.take().ok_or("sidecar missing stdout")?;
        let stderr = child.stderr.take();

        let (tx, rx) = mpsc::channel::<String>(64);

        let app_emit = app.clone();
        let pending_rpc = self.rpc_pending.clone();
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let generation_counter = self.generation.clone();
        let inner = self.inner.clone();
        tauri::async_runtime::spawn(async move {
            stdout_drain_stdout(
                BufReader::new(stdout),
                app_emit,
                generation,
                generation_counter,
                inner,
                pending_rpc,
            )
            .await;
        });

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

        tauri::async_runtime::spawn(stdin_writer(stdin, rx));

        *gate = Some(SdkBridgeInner {
            line_tx: tx,
            child,
            generation,
        });
        Ok(())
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
        {
            let mut g = self.rpc_pending.lock().await;
            g.insert(id.clone(), tx_done);
        }
        self.fire_json(line).await?;

        rx_done
            .await
            .map_err(|_| "sidecar RPC channel closed".to_string())?
    }
}
