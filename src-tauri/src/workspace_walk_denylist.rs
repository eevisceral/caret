//! Shared directory denylist for workspace tree walks (file index, nested git discovery).

use std::ffi::OsStr;

/// Skip these directory names when descending (heavy or irrelevant subtrees).
pub fn is_denylisted_workspace_dir(name: &OsStr) -> bool {
    let Some(s) = name.to_str() else {
        return false;
    };
    matches!(
        s,
        "node_modules"
            | "target"
            | "dist"
            | "build"
            | ".git"
            | ".venv"
            | "venv"
            | "__pycache__"
            | ".next"
            | ".turbo"
            | ".parcel-cache"
            | "coverage"
    )
}
