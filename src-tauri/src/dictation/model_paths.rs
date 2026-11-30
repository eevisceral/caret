//! Resolve Parakeet TDT int8 model directories (same file layout as Handy).

use std::path::{Path, PathBuf};

const DEFAULT_MODEL_ID: &str = "parakeet-tdt-0.6b-v3-int8";

/// Files required inside a model directory.
pub const ENCODER_NAME: &str = "encoder-model.int8.onnx";
pub const DECODER_NAME: &str = "decoder_joint-model.int8.onnx";
pub const PREPROCESSOR_NAME: &str = "nemo128.onnx";
pub const VOCAB_NAME: &str = "vocab.txt";

pub fn default_model_id() -> &'static str {
    DEFAULT_MODEL_ID
}

pub fn validate_model_dir(dir: &Path) -> bool {
    dir.join(ENCODER_NAME).is_file()
        && dir.join(DECODER_NAME).is_file()
        && dir.join(PREPROCESSOR_NAME).is_file()
        && dir.join(VOCAB_NAME).is_file()
}

/// Caret stores models under `{app_data}/models/{modelId}/`.
pub fn app_models_root(app_data: &Path) -> PathBuf {
    app_data.join("models")
}

pub fn app_model_dir(app_data: &Path, model_id: &str) -> PathBuf {
    let id = if model_id.trim().is_empty() {
        DEFAULT_MODEL_ID
    } else {
        model_id.trim()
    };
    app_models_root(app_data).join(id)
}

/// Handy’s default path (read-only fallback).
pub fn handy_model_dir(model_id: &str) -> Option<PathBuf> {
    let id = if model_id.trim().is_empty() {
        DEFAULT_MODEL_ID
    } else {
        model_id.trim()
    };
    if let Some(h) = home_dir() {
        let p = h
            .join("Library/Application Support/com.pais.handy/models/")
            .join(id);
        if validate_model_dir(&p) {
            return Some(p);
        }
    }
    None
}

/// Axel’s default dev bundle path.
pub fn axel_model_dir(model_id: &str) -> Option<PathBuf> {
    let id = if model_id.trim().is_empty() {
        DEFAULT_MODEL_ID
    } else {
        model_id.trim()
    };
    if let Some(h) = home_dir() {
        let p = h
            .join("Library/Application Support/com.example.Axel/models/")
            .join(id);
        if validate_model_dir(&p) {
            return Some(p);
        }
    }
    None
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// First directory that contains a valid Parakeet bundle: app data, Handy, Axel.
pub fn resolve_model_dir(app_data: &Path, model_id: &str) -> Option<PathBuf> {
    let app_dir = app_model_dir(app_data, model_id);
    if validate_model_dir(&app_dir) {
        return Some(app_dir);
    }
    if let Some(p) = handy_model_dir(model_id) {
        return Some(p);
    }
    axel_model_dir(model_id)
}
