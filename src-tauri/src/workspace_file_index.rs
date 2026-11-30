//! Gitignore-aware workspace file listing for @-mention picker (ignore crate / ripgrep engine).

use ignore::WalkBuilder;
use serde::Serialize;
use std::path::Path;

use crate::workspace_walk_denylist::is_denylisted_workspace_dir;

const MAX_FILES: usize = 100_000;
const MAX_PATH_BYTES: usize = 4096;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileIndexEntry {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileIndexBuild {
    pub files: Vec<WorkspaceFileIndexEntry>,
    /// True when the walk stopped before exhausting the tree because `MAX_FILES` was reached.
    /// May be a false positive if the workspace contains exactly `MAX_FILES` files.
    pub truncated: bool,
}

fn normalize_rel(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Walk `root` (must be canonical dir) respecting `.gitignore` and common directory denylist.
pub fn build_file_index(root: &Path) -> Result<WorkspaceFileIndexBuild, String> {
    let mut out: Vec<WorkspaceFileIndexEntry> = Vec::new();
    let mut truncated = false;

    let mut walk = WalkBuilder::new(root);
    walk.git_ignore(true);
    walk.git_global(true);
    walk.git_exclude(true);
    walk.hidden(false);
    walk.follow_links(false);
    walk.filter_entry(move |entry| {
        if entry.depth() == 0 {
            return true;
        }
        let name = entry.file_name();
        !is_denylisted_workspace_dir(name)
    });

    for result in walk.build() {
        let entry = match result {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let path = entry.path();
        let rel = match path.strip_prefix(root) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let rel_str = normalize_rel(rel);
        if rel_str.len() > MAX_PATH_BYTES {
            continue;
        }
        let name = rel
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        if name.is_empty() {
            continue;
        }
        if out.len() >= MAX_FILES {
            truncated = true;
            break;
        }
        out.push(WorkspaceFileIndexEntry {
            path: rel_str,
            name,
        });
    }

    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(WorkspaceFileIndexBuild {
        files: out,
        truncated,
    })
}
