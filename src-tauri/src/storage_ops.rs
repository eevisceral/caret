//! Local data ownership: backups, redacted export, and work-item deletion.
//!
//! Backups protect the durable JSON stores before large updates. The export
//! never contains credentials, transcripts, or model output — it carries the
//! operator's own records (workspaces, work items, decisions, run outcomes,
//! assignments) so support can reconstruct a workflow without sensitive data.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Names of the durable stores that participate in backup and export.
const STORE_FILES: &[&str] = &[
    "workspaces.json",
    crate::work_items::WORK_ITEMS_FILE,
    "run-journal.json",
    crate::assignments::ASSIGNMENTS_FILE,
    crate::isolated_workspace::REGISTRY_FILE,
    crate::external_attempts::ATTEMPTS_FILE,
    crate::goals::GOALS_FILE,
    crate::usage_ledger::LEDGER_FILE,
    crate::outcome_ledger::OUTCOME_LEDGER_FILE,
    crate::service_core::SERVICE_FILE,
    crate::board::LOCAL_FILE,
    crate::board::TEAM_FILE,
];

fn app_data_dir(storage: &Path) -> PathBuf {
    storage
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn backups_dir(storage: &Path) -> PathBuf {
    app_data_dir(storage).join("backups")
}

/// Copies every store that exists into `backups/` with a timestamped name and
/// keeps only the newest `keep` generations of each file.
pub(crate) fn create_backups(storage: &Path, keep: usize) -> Result<Vec<PathBuf>, String> {
    let dir = backups_dir(storage);
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let stamp = {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        now.to_string()
    };
    let mut created = Vec::new();
    for &name in STORE_FILES {
        let source = app_data_dir(storage).join(name);
        let mut input = match std::fs::File::open(&source) {
            Ok(input) => input,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("Could not back up {name}: {error}")),
        };
        let stem = name.strip_suffix(".json").unwrap_or(name);
        let target = dir.join(format!("{stem}-{stamp}.json"));
        let mut staged =
            tempfile::NamedTempFile::new_in(&dir).map_err(|error| error.to_string())?;
        std::io::copy(&mut input, &mut staged).map_err(|error| error.to_string())?;
        staged
            .as_file()
            .sync_all()
            .map_err(|error| error.to_string())?;
        staged.persist(&target).map_err(|error| error.to_string())?;
        created.push(target);
    }
    prune_backups(&dir, keep)?;
    Ok(created)
}

fn prune_backups(dir: &Path, keep: usize) -> Result<(), String> {
    let mut generations: std::collections::HashMap<String, Vec<(u64, PathBuf)>> =
        std::collections::HashMap::new();
    for entry in std::fs::read_dir(dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        let Some(stem) = name.strip_suffix(".json") else {
            continue;
        };
        let Some((stem, stamp)) = stem.rsplit_once('-') else {
            continue;
        };
        if !stem_is_store(stem) {
            continue;
        }
        let Ok(number) = stamp.parse::<u64>() else {
            continue;
        };
        generations
            .entry(stem.to_owned())
            .or_default()
            .push((number, path));
    }
    for (_, mut entries) in generations {
        entries.sort_by_key(|(number, _)| *number);
        while entries.len() > keep {
            let (_, path) = entries.remove(0);
            std::fs::remove_file(path).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn stem_is_store(stem: &str) -> bool {
    STORE_FILES
        .iter()
        .any(|name| name.strip_suffix(".json") == Some(stem))
}

/// One work item as exported: identity, ownership, decisions and evidence,
/// without any transcript or model output.
fn export_work_item(item: &Value) -> Value {
    json!({
        "id": item.get("id"),
        "workspaceId": item.get("workspaceId"),
        "threadId": item.get("threadId"),
        "title": item.get("title"),
        "owner": item.get("owner"),
        "acceptance": item.get("acceptance"),
        "revision": item.get("revision"),
        "candidates": item.get("candidates").cloned().unwrap_or_else(|| json!([])),
    })
}

fn read_store(path: &Path) -> Result<Value, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("Could not export {}: {error}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
        Err(error) => Err(format!("Could not export {}: {error}", path.display())),
    }
}

fn export_assignment(assignment: &Value) -> Value {
    json!({
        "id": assignment.get("id"),
        "workspaceId": assignment.get("workspaceId"),
        "name": assignment.get("name"),
        "owner": assignment.get("owner"),
        "branch": assignment.get("branch"),
        "paused": assignment.get("paused"),
        "escalated": assignment.get("escalated"),
        "dispatches": assignment.get("dispatches").and_then(Value::as_array).map(|entries| {
            entries.iter().map(|entry| json!({
                "eventKey": entry.get("eventKey"),
                "revision": entry.get("revision"),
                "state": entry.get("state"),
                "attempts": entry.get("attempts"),
                "workItemId": entry.get("workItemId"),
                "threadId": entry.get("threadId"),
            })).collect::<Vec<_>>()
        }).unwrap_or_default(),
    })
}

fn workspace_export(entry: &Value) -> Value {
    json!({
        "id": entry.get("id"),
        "name": entry.get("name"),
        "path": entry.get("path"),
        "settings": {
            "baseRevision": entry.pointer("/settings/baseRevision"),
            "cloneSourceWorkspaceId": entry.pointer("/settings/cloneSourceWorkspaceId"),
        },
    })
}

/// Builds the redacted export document.
pub(crate) fn export_document(storage: &Path) -> Result<Value, String> {
    let dir = app_data_dir(storage);
    let workspaces = read_store(&dir.join("workspaces.json"))?;
    let work_items = read_store(&dir.join("work-items.json"))?;
    let assignments = read_store(&dir.join("assignments.json"))?;
    let journal = read_store(&dir.join("run-journal.json"))?;
    let exported_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(json!({
        "version": 1,
        "exportedAtMs": exported_at,
        // Explicit statement of what this export intentionally excludes.
        "excludes": ["credentials", "transcripts", "model output", "settings with secrets", "assignment prompts and memory", "raw dispatch errors"],
        "workspaces": workspaces
            .as_array()
            .map(|entries| entries.iter().map(workspace_export).collect::<Vec<_>>())
            .unwrap_or_default(),
        "workItems": work_items
            .pointer("/items")
            .and_then(|items| items.as_array())
            .map(|items| items.iter().map(export_work_item).collect::<Vec<_>>())
            .unwrap_or_default(),
        "runOutcomes": journal.get("workspaces").cloned().unwrap_or_else(|| json!({})),
        "assignments": assignments.get("assignments").and_then(Value::as_array).map(|entries| entries.iter().map(export_assignment).collect::<Vec<_>>()).unwrap_or_default(),
    }))
}

/// Writes the redacted export to `destination`.
pub(crate) fn export_to(storage: &Path, destination: &Path) -> Result<PathBuf, String> {
    if destination.is_dir() {
        return Err("Choose a file path for the export, not a folder.".to_owned());
    }
    if let Some(parent) = destination.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let document = export_document(storage)?;
    let mut staged = tempfile::NamedTempFile::new_in(
        destination
            .parent()
            .ok_or("export destination has no parent folder")?,
    )
    .map_err(|error| error.to_string())?;
    serde_json::to_writer_pretty(&mut staged, &document).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    staged
        .persist(destination)
        .map_err(|error| error.to_string())?;
    Ok(destination.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn storage_dir(dir: &Path) -> PathBuf {
        dir.join("workspaces.json")
    }

    fn write_store(dir: &Path, name: &str, value: Value) {
        std::fs::write(dir.join(name), serde_json::to_vec(&value).unwrap()).unwrap();
    }

    #[test]
    fn backups_copy_existing_stores_and_prune_old_generations() {
        let dir = tempfile::tempdir().unwrap();
        let storage = storage_dir(dir.path());
        write_store(
            dir.path(),
            "work-items.json",
            json!({"version": 1, "items": []}),
        );
        write_store(
            dir.path(),
            "run-journal.json",
            json!({"version": 1, "workspaces": {}}),
        );

        let first = create_backups(&storage, 2).unwrap();
        assert_eq!(first.len(), 2);
        // A second generation in the same millisecond overwrites the same file
        // name, so stamp generations by hand instead: add two older entries.
        let backup_dir = dir.path().join("backups");
        std::fs::write(backup_dir.join("work-items-1.json"), b"{}").unwrap();
        std::fs::write(backup_dir.join("work-items-2.json"), b"{}").unwrap();
        std::fs::write(backup_dir.join("unrelated-4.json"), b"{}").unwrap();
        create_backups(&storage, 2).unwrap();
        let names: Vec<String> = std::fs::read_dir(&backup_dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        // Old hand-made generations are pruned regardless of how many
        // same-millisecond generations the two runs produced.
        assert!(names.iter().all(|name| name != "work-items-1.json"));
        assert!(
            names
                .iter()
                .filter(|name| name.starts_with("work-items-"))
                .count()
                <= 2
        );
        assert!(names.iter().any(|name| name.starts_with("work-items-")
            && name != "work-items-1.json"
            && name != "work-items-2.json"));
        // Unrelated files are never touched.
        assert!(names.iter().any(|name| name == "unrelated-4.json"));
    }

    #[test]
    fn export_contains_records_but_no_secrets_or_settings() {
        let dir = tempfile::tempdir().unwrap();
        let storage = storage_dir(dir.path());
        write_store(
            dir.path(),
            "workspaces.json",
            json!([{
                "id": "w1",
                "name": "storefront",
                "path": "/repo",
                "cursorBin": null,
                "settings": {
                    "baseRevision": "abc",
                    "worktreesFolder": "/tmp/worktrees"
                }
            }]),
        );
        write_store(
            dir.path(),
            "work-items.json",
            json!({"version": 1, "items": [{
                "id": "wi1", "revision": 3, "workspaceId": "w1", "threadId": "t1",
                "title": "Fix login", "owner": "Maintainer", "acceptance": "CI passes",
                "candidates": [{"base": "abc", "commit": "def", "acceptance": "CI passes", "decision": null}]
            }]}),
        );
        write_store(
            dir.path(),
            "app_settings.json",
            json!({"cursorCloudApiKey": "secret-key"}),
        );
        let document = export_document(&storage).unwrap();
        let text = serde_json::to_string(&document).unwrap();
        assert!(!text.contains("secret-key"));
        assert!(!text.contains("worktreesFolder"));
        assert!(text.contains("Fix login"));
        assert!(text.contains("storefront"));
        assert_eq!(
            document["workItems"][0]["candidates"][0]["commit"],
            json!("def")
        );
    }

    #[test]
    fn export_omits_raw_assignment_text_and_refuses_an_unreadable_store() {
        let dir = tempfile::tempdir().unwrap();
        let storage = storage_dir(dir.path());
        write_store(
            dir.path(),
            "assignments.json",
            json!({"assignments": [{
                "id": "a", "prompt": "sensitive prompt", "memory": ["sensitive memory"],
                "dispatches": [{"eventKey": "ci:1", "error": "sensitive failure"}]
            }]}),
        );
        let document = export_document(&storage).unwrap();
        assert_eq!(
            document["assignments"][0]["dispatches"][0]["eventKey"],
            "ci:1"
        );
        assert!(!document.to_string().contains("sensitive"));
        std::fs::write(dir.path().join("assignments.json"), b"{").unwrap();
        assert!(export_document(&storage).is_err());
    }

    #[test]
    fn export_writes_the_document_and_delete_removes_only_the_target() {
        let dir = tempfile::tempdir().unwrap();
        let storage = storage_dir(dir.path());
        write_store(
            dir.path(),
            "work-items.json",
            json!({"version": 1, "items": [
                {"id": "wi1", "revision": 1, "workspaceId": "w1", "threadId": "t1", "title": "A", "owner": "o", "acceptance": "a", "candidates": []},
                {"id": "wi2", "revision": 1, "workspaceId": "w1", "threadId": "t2", "title": "B", "owner": "o", "acceptance": "a", "candidates": []}
            ]}),
        );
        let destination = dir.path().join("exports").join("caret-export.json");
        export_to(&storage, &destination).unwrap();
        assert!(destination.is_file());
        assert!(destination.extension().is_some());

        crate::work_items::delete(&dir.path().join("work-items.json"), "w1", "t1").unwrap();
        let remaining = read_store(&dir.path().join("work-items.json")).unwrap();
        assert_eq!(remaining["items"].as_array().unwrap().len(), 1);
        assert_eq!(remaining["items"][0]["threadId"], json!("t2"));
        assert!(
            crate::work_items::delete(&dir.path().join("work-items.json"), "w1", "missing")
                .is_err()
        );
    }
}
