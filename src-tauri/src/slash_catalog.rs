//! User home (`~/.cursor` / `%USERPROFILE%\.cursor`) and project (`.cursor`) scan for slash palette.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_SLASH_CATALOG_FILES: usize = 800;
const MAX_SLASH_DEPTH: usize = 16;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SlashCatalogItem {
    pub kind: String,
    pub id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub insert_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relative_path: Option<String>,
    /// `"user"` = global `~/.cursor`; `"workspace"` = open project's `.cursor`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
}

fn normalize_rel(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn path_under_root(root: &Path, file: &Path) -> bool {
    file.strip_prefix(root).is_ok()
}

fn strip_root(root: &Path, full: &Path) -> PathBuf {
    full.strip_prefix(root)
        .map(Path::to_path_buf)
        .unwrap_or_else(|_| full.to_path_buf())
}

fn read_description_hint(path: &Path) -> Option<String> {
    let data = fs::read(path).ok()?;
    let take = data.len().min(8192);
    let s = String::from_utf8_lossy(&data[..take]);
    for line in s.lines().take(120) {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("description:") {
            let v = rest.trim().trim_matches('"').trim_matches('\'');
            if !v.is_empty() {
                return Some(v.chars().take(200).collect());
            }
        }
    }
    None
}

/// `~/.cursor` (Unix) or `%USERPROFILE%\.cursor` (Windows).
pub fn resolve_user_cursor_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".cursor"))
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".cursor"))
    }
}

fn walk_files(
    dir: &Path,
    depth: usize,
    seen: &mut usize,
    visit: &mut impl FnMut(&Path) -> Result<(), String>,
) -> Result<(), String> {
    if depth > MAX_SLASH_DEPTH || *seen >= MAX_SLASH_CATALOG_FILES {
        return Ok(());
    }
    if !dir.is_dir() {
        return Ok(());
    }
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return Ok(()),
    };
    for entry in entries.filter_map(|e| e.ok()) {
        if *seen >= MAX_SLASH_CATALOG_FILES {
            break;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            walk_files(&path, depth + 1, seen, visit)?;
        } else if meta.is_file() {
            *seen += 1;
            visit(&path)?;
        }
    }
    Ok(())
}

fn push_rule(
    cursor_base: &Path,
    workspace_root: Option<&Path>,
    scope: &str,
    path: &Path,
    items: &mut Vec<SlashCatalogItem>,
) -> Result<(), String> {
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
    if ext != "mdc" && ext != "md" {
        return Ok(());
    }
    let canonical = match fs::canonicalize(path) {
        Ok(p) => p,
        Err(_) => return Ok(()),
    };
    if !path_under_root(cursor_base, &canonical) {
        return Ok(());
    }
    let rel_from_cursor = normalize_rel(&strip_root(cursor_base, &canonical));
    let label = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("rule")
        .to_string();
    let (insert_text, relative_path) = if let Some(ws) = workspace_root {
        let rp = normalize_rel(&strip_root(ws, &canonical));
        (format!("@{rp}"), Some(rp))
    } else {
        let abs = normalize_rel(&canonical);
        (format!("@{abs}"), Some(abs))
    };
    let id = format!("{scope}:rule:{rel_from_cursor}");
    let description = read_description_hint(&canonical);
    items.push(SlashCatalogItem {
        kind: "rule".into(),
        id,
        label,
        description,
        insert_text,
        relative_path,
        scope: Some(scope.to_string()),
    });
    Ok(())
}

fn push_command(
    cursor_base: &Path,
    workspace_root: Option<&Path>,
    scope: &str,
    path: &Path,
    items: &mut Vec<SlashCatalogItem>,
) -> Result<(), String> {
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
    if ext != "md" {
        return Ok(());
    }
    let canonical = match fs::canonicalize(path) {
        Ok(p) => p,
        Err(_) => return Ok(()),
    };
    if !path_under_root(cursor_base, &canonical) {
        return Ok(());
    }
    let rel_from_cursor = normalize_rel(&strip_root(cursor_base, &canonical));
    let label = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("command")
        .to_string();
    let insert_text = format!("/{label}");
    let id = format!("{scope}:command:{rel_from_cursor}");
    let relative_path = Some(if let Some(ws) = workspace_root {
        normalize_rel(&strip_root(ws, &canonical))
    } else {
        normalize_rel(&canonical)
    });
    let description = read_description_hint(&canonical);
    items.push(SlashCatalogItem {
        kind: "command".into(),
        id,
        label,
        description,
        insert_text,
        relative_path,
        scope: Some(scope.to_string()),
    });
    Ok(())
}

fn push_skill(
    cursor_base: &Path,
    workspace_root: Option<&Path>,
    scope: &str,
    path: &Path,
    items: &mut Vec<SlashCatalogItem>,
) -> Result<(), String> {
    if path.file_name().and_then(|n| n.to_str()) != Some("SKILL.md") {
        return Ok(());
    }
    let canonical = match fs::canonicalize(path) {
        Ok(p) => p,
        Err(_) => return Ok(()),
    };
    if !path_under_root(cursor_base, &canonical) {
        return Ok(());
    }
    let Some(parent) = canonical.parent() else {
        return Ok(());
    };
    let label = parent
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("skill")
        .to_string();
    let rel_from_cursor = normalize_rel(&strip_root(cursor_base, &canonical));
    let insert_text = format!("${label}");
    let id = format!("{scope}:skill:{rel_from_cursor}");
    let relative_path = Some(if let Some(ws) = workspace_root {
        normalize_rel(&strip_root(ws, &canonical))
    } else {
        normalize_rel(&canonical)
    });
    let description = read_description_hint(&canonical);
    items.push(SlashCatalogItem {
        kind: "skill".into(),
        id,
        label,
        description,
        insert_text,
        relative_path,
        scope: Some(scope.to_string()),
    });
    Ok(())
}

fn collect_cursor_installation(
    cursor_base: &Path,
    workspace_root: Option<&Path>,
    scope: &str,
    items: &mut Vec<SlashCatalogItem>,
    seen: &mut usize,
) -> Result<(), String> {
    let cursor_base = fs::canonicalize(cursor_base).map_err(|e| e.to_string())?;

    let rules_dir = cursor_base.join("rules");
    if rules_dir.is_dir() {
        walk_files(&rules_dir, 0, seen, &mut |p| {
            push_rule(&cursor_base, workspace_root, scope, p, items)
        })?;
    }

    let commands_dir = cursor_base.join("commands");
    if commands_dir.is_dir() {
        walk_files(&commands_dir, 0, seen, &mut |p| {
            push_command(&cursor_base, workspace_root, scope, p, items)
        })?;
    }

    let skills_dir = cursor_base.join("skills");
    if skills_dir.is_dir() {
        walk_files(&skills_dir, 0, seen, &mut |p| {
            push_skill(&cursor_base, workspace_root, scope, p, items)
        })?;
    }

    Ok(())
}

/// Merges **user** `~/.cursor` (always) with **workspace** `{workspace_root}/.cursor` when present.
pub fn build_merged_slash_catalog(workspace_root: &Path) -> Result<Vec<SlashCatalogItem>, String> {
    let mut items = Vec::new();
    let mut seen = 0usize;

    if let Some(user_cursor) = resolve_user_cursor_dir() {
        if user_cursor.is_dir() {
            let _ = collect_cursor_installation(&user_cursor, None, "user", &mut items, &mut seen);
        }
    }

    let ws = fs::canonicalize(workspace_root).map_err(|e| e.to_string())?;
    let proj_cursor = ws.join(".cursor");
    if proj_cursor.is_dir() {
        collect_cursor_installation(&proj_cursor, Some(&ws), "workspace", &mut items, &mut seen)?;
    }

    items.sort_by(|a, b| {
        let ord_scope = |s: Option<&String>| match s.map(|v| v.as_str()) {
            Some("workspace") => 0u8,
            Some("user") => 1,
            _ => 2,
        };
        ord_scope(a.scope.as_ref())
            .cmp(&ord_scope(b.scope.as_ref()))
            .then_with(|| a.kind.cmp(&b.kind))
            .then_with(|| a.label.to_lowercase().cmp(&b.label.to_lowercase()))
    });

    Ok(items)
}
