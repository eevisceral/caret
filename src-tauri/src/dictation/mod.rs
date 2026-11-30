//! Local Parakeet TDT dictation: ONNX in-process + cpal capture.
//!
//! Tauri event: **`dictation`** — payload matches frontend `DictationEvent` in `src/types.ts`.

mod audio;
mod inference;
mod model_paths;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::AppHandle;
use tauri::Emitter;
use tauri::Manager;

use self::audio::AudioCapture;
use self::inference::ParakeetEngine;
use self::model_paths::{app_model_dir, default_model_id, resolve_model_dir};
use std::thread;

/// Event name (listen in JS with `listen("dictation", ...)`).
pub const DICTATION_EVENT: &str = "dictation";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DictationModelStatusJson {
    state: String,
    model_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<DownloadProgressJson>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
}

#[derive(Serialize, Clone)]
struct DownloadProgressJson {
    #[serde(skip_serializing_if = "Option::is_none")]
    total_bytes: Option<u64>,
    downloaded_bytes: u64,
}

pub struct DictationService {
    inner: Mutex<DictationInner>,
}

#[derive(Default)]
struct DictationInner {
    engine: Option<Arc<ParakeetEngine>>,
    last_model_dir: Option<PathBuf>,
    /// `cpal::Stream` is not `Send` on macOS; the mic stream lives in a dedicated thread.
    stop_tx: Option<std::sync::mpsc::Sender<()>>,
    done_rx: Option<std::sync::mpsc::Receiver<Result<Vec<f32>, String>>>,
}

impl DictationService {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(DictationInner::default()),
        }
    }
}

fn emit_dictation(app: &AppHandle, payload: serde_json::Value) {
    let _ = app.emit(DICTATION_EVENT, payload);
}

/// RMS of the last `max_samples` frames (mono), 0..≈0.15 for typical speech.
fn rms_tail(buf: &[f32], max_samples: usize) -> f32 {
    if buf.is_empty() {
        return 0.0;
    }
    let n = buf.len().min(max_samples);
    let slice = &buf[buf.len().saturating_sub(n)..];
    let mut sum = 0.0_f32;
    for &s in slice {
        sum += s * s;
    }
    (sum / slice.len() as f32).sqrt()
}

fn model_status_value(
    app: &AppHandle,
    model_id_override: Option<String>,
) -> Result<serde_json::Value, String> {
    let model_id = model_id_override
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| default_model_id().to_string());
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    if let Some(dir) = resolve_model_dir(&data_dir, &model_id) {
        return Ok(serde_json::to_value(DictationModelStatusJson {
            state: "ready".to_string(),
            model_id: model_id.clone(),
            progress: None,
            error: None,
            path: Some(dir.to_string_lossy().into_owned()),
        })
        .unwrap());
    }
    let app_dir = app_model_dir(&data_dir, &model_id);
    Ok(serde_json::to_value(DictationModelStatusJson {
        state: "missing".to_string(),
        model_id,
        progress: None,
        error: None,
        path: if app_dir.exists() {
            Some(app_dir.to_string_lossy().into_owned())
        } else {
            None
        },
    })
    .unwrap())
}

#[tauri::command]
pub fn dictation_model_status(
    app: AppHandle,
    model_id: Option<String>,
) -> Result<serde_json::Value, String> {
    model_status_value(&app, model_id)
}

#[tauri::command]
pub fn dictation_download_model(
    _app: AppHandle,
    _model_id: Option<String>,
) -> Result<serde_json::Value, String> {
    Err("Model download is not available in this build. Use a Handy-installed Parakeet bundle or copy model files into the app models directory.".to_string())
}

#[tauri::command]
pub fn dictation_cancel_download(
    app: AppHandle,
    model_id: Option<String>,
) -> Result<serde_json::Value, String> {
    model_status_value(&app, model_id)
}

#[tauri::command]
pub fn dictation_remove_model(
    app: AppHandle,
    service: tauri::State<'_, Arc<DictationService>>,
    model_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let model_id = model_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| default_model_id().to_string());
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = app_model_dir(&data_dir, &model_id);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    {
        let mut g = service.inner.lock();
        g.engine = None;
        g.last_model_dir = None;
    }
    model_status_value(&app, Some(model_id))
}

#[tauri::command]
pub fn dictation_request_permission(app: AppHandle) -> Result<bool, String> {
    // Opening a short capture session triggers the macOS microphone prompt if needed.
    match AudioCapture::start() {
        Ok(cap) => {
            let _ = cap.stop_and_take();
            Ok(true)
        }
        Err(e) => {
            emit_dictation(
                &app,
                serde_json::json!({
                    "type": "error",
                    "message": e,
                }),
            );
            Ok(false)
        }
    }
}

#[tauri::command]
pub fn dictation_start(
    app: AppHandle,
    service: tauri::State<'_, Arc<DictationService>>,
    preferred_language: Option<String>,
    model_id: Option<String>,
) -> Result<String, String> {
    let _ = preferred_language;
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let model_id = model_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| default_model_id().to_string());
    let model_dir = resolve_model_dir(&data_dir, &model_id)
        .ok_or_else(|| "Parakeet model not found. Install via Handy or place the int8 ONNX bundle in app data models.".to_string())?;

    let mut g = service.inner.lock();
    if g.stop_tx.is_some() {
        return Err("Dictation already active".to_string());
    }
    // Warm up engine so missing weights fail early.
    if g.engine.is_none() || g.last_model_dir.as_ref() != Some(&model_dir) {
        let eng = Arc::new(ParakeetEngine::from_dir(&model_dir)?);
        g.engine = Some(eng);
        g.last_model_dir = Some(model_dir);
    }

    let (tx_stop, rx_stop) = std::sync::mpsc::channel::<()>();
    let (tx_done, rx_done) = std::sync::mpsc::channel::<Result<Vec<f32>, String>>();
    let app_for_levels = app.clone();
    thread::spawn(move || {
        let out: Result<Vec<f32>, String> = (|| {
            let cap = AudioCapture::start()?;
            let buf = cap.monitor_buffer();
            let stop_level = Arc::new(AtomicBool::new(false));
            let sl = stop_level.clone();
            let app_lv = app_for_levels.clone();
            let level_h = thread::spawn(move || {
                while !sl.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_millis(60));
                    let rms = buf.lock().map(|g| rms_tail(&g, 4096)).unwrap_or(0.0);
                    // Map mic RMS to 0..1 (Swift `DictationMeterWaveform` style boost/curve)
                    let boosted = (rms * 14.0).min(1.0);
                    let shaped = (boosted.powf(0.88) * 1.05).min(1.0);
                    emit_dictation(
                        &app_lv,
                        serde_json::json!({
                            "type": "level",
                            "value": shaped,
                        }),
                    );
                }
            });
            let _ = rx_stop.recv();
            stop_level.store(true, Ordering::Relaxed);
            let _ = level_h.join();
            cap.stop_and_take()
        })();
        let _ = tx_done.send(out);
    });
    g.stop_tx = Some(tx_stop);
    g.done_rx = Some(rx_done);
    emit_dictation(
        &app,
        serde_json::json!({
            "type": "state",
            "state": "listening",
        }),
    );
    Ok("listening".to_string())
}

#[tauri::command]
pub fn dictation_stop(
    app: AppHandle,
    service: tauri::State<'_, Arc<DictationService>>,
) -> Result<String, String> {
    let (stop_tx, done_rx) = {
        let mut g = service.inner.lock();
        let st = g
            .stop_tx
            .take()
            .ok_or_else(|| "Dictation not active".to_string())?;
        let dr = g
            .done_rx
            .take()
            .ok_or_else(|| "Dictation not active".to_string())?;
        (st, dr)
    };
    let _ = stop_tx.send(());
    emit_dictation(
        &app,
        serde_json::json!({
            "type": "state",
            "state": "processing",
        }),
    );
    let samples = done_rx
        .recv()
        .map_err(|_| "Recording thread ended unexpectedly".to_string())??;
    let engine = {
        let g = service.inner.lock();
        g.engine
            .as_ref()
            .ok_or_else(|| "Model not loaded".to_string())?
            .clone()
    };
    let app2 = app.clone();
    let text = match engine.transcribe(&samples) {
        Ok(t) => t,
        Err(e) => {
            emit_dictation(
                &app2,
                serde_json::json!({
                    "type": "error",
                    "message": e,
                }),
            );
            emit_dictation(
                &app2,
                serde_json::json!({
                    "type": "state",
                    "state": "idle",
                }),
            );
            return Ok("idle".to_string());
        }
    };
    if !text.is_empty() {
        emit_dictation(
            &app2,
            serde_json::json!({
                "type": "transcript",
                "text": text,
            }),
        );
    }
    emit_dictation(
        &app2,
        serde_json::json!({
            "type": "state",
            "state": "idle",
        }),
    );
    Ok("idle".to_string())
}

#[tauri::command]
pub fn dictation_cancel(
    app: AppHandle,
    service: tauri::State<'_, Arc<DictationService>>,
) -> Result<String, String> {
    {
        let mut g = service.inner.lock();
        if let (Some(st), Some(dr)) = (g.stop_tx.take(), g.done_rx.take()) {
            let _ = st.send(());
            let _ = dr.recv();
        }
    }
    emit_dictation(
        &app,
        serde_json::json!({
            "type": "canceled",
            "message": "canceled",
        }),
    );
    emit_dictation(
        &app,
        serde_json::json!({
            "type": "state",
            "state": "idle",
        }),
    );
    Ok("idle".to_string())
}
