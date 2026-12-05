use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunRecord {
    turn_id: String,
    outcome: Option<String>,
    /// Wall-clock ms of the last event recorded for this run; used for retention.
    #[serde(default)]
    updated_at_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    previous_turn_ids: Vec<String>,
}

/// How long resolved run records are kept locally. Unresolved records are
/// never pruned: they must stay visible for reconciliation.
const RESOLVED_RETENTION_MS: u64 = 90 * 24 * 60 * 60 * 1000;

#[derive(Serialize, Deserialize)]
struct Journal {
    version: u32,
    workspaces: BTreeMap<String, BTreeMap<String, RunRecord>>,
}

fn load(path: &Path) -> io::Result<Journal> {
    match fs::read(path) {
        Ok(bytes) => {
            let journal: Journal = serde_json::from_slice(&bytes)?;
            if journal.version != 1 {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Unsupported run journal version",
                ));
            }
            Ok(journal)
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Journal {
            version: 1,
            workspaces: BTreeMap::new(),
        }),
        Err(error) => Err(error),
    }
}

fn persist_journal(path: &Path, journal: &Journal) -> io::Result<()> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(parent)?;
    let mut staged = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(&mut staged, journal)?;
    staged.flush()?;
    staged.as_file().sync_all()?;
    staged.persist(path).map_err(|error| error.error)?;
    #[cfg(unix)]
    fs::File::open(parent)?.sync_all()?;
    Ok(())
}

pub(crate) struct RunJournal(pub PathBuf);

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

impl RunJournal {
    pub(crate) fn record(&self, workspace: &str, message: &Value) -> io::Result<bool> {
        let method = message["method"].as_str().unwrap_or_default();
        if !matches!(method, "turn-started" | "turn-completed") {
            return Ok(false);
        }
        let params = &message["params"];
        let (Some(thread_id), Some(turn_id)) =
            (params["threadId"].as_str(), params["turnId"].as_str())
        else {
            return Ok(false);
        };
        let timestamp = now_ms();
        let mut journal = load(&self.0)?;
        let threads = journal.workspaces.entry(workspace.to_owned()).or_default();
        if method == "turn-started" {
            let mut previous_turn_ids = Vec::new();
            if let Some(previous) = threads.get(thread_id) {
                if previous.turn_id == turn_id
                    || previous.previous_turn_ids.iter().any(|id| id == turn_id)
                {
                    return Ok(false);
                }
                previous_turn_ids = previous.previous_turn_ids.clone();
                previous_turn_ids.push(previous.turn_id.clone());
                if previous_turn_ids.len() > 128 {
                    previous_turn_ids.remove(0);
                }
            }
            threads.insert(
                thread_id.to_owned(),
                RunRecord {
                    turn_id: turn_id.to_owned(),
                    outcome: None,
                    updated_at_ms: Some(timestamp),
                    previous_turn_ids,
                },
            );
        } else {
            let Some(run) = threads.get_mut(thread_id) else {
                return Ok(false);
            };
            if run.turn_id != turn_id || run.outcome.is_some() {
                return Ok(false);
            }
            run.outcome = Some(
                params["outcome"]
                    .as_str()
                    .filter(|value| matches!(*value, "finished" | "error" | "cancelled"))
                    .unwrap_or("unknown")
                    .to_owned(),
            );
            run.updated_at_ms = Some(timestamp);
        }
        persist_journal(&self.0, &journal)?;
        Ok(true)
    }

    /// Drops resolved records older than the retention window. Unresolved
    /// records stay because reconciliation may still need them.
    pub(crate) fn prune_resolved(&self, now_ms: u64) -> io::Result<usize> {
        let mut journal = load(&self.0)?;
        let mut removed = 0usize;
        let cutoff = now_ms.saturating_sub(RESOLVED_RETENTION_MS);
        for threads in journal.workspaces.values_mut() {
            let before = threads.len();
            threads.retain(|_, run| match (&run.outcome, run.updated_at_ms) {
                (Some(outcome), Some(updated)) if outcome != "unknown" => updated >= cutoff,
                _ => true,
            });
            removed += before - threads.len();
        }
        journal.workspaces.retain(|_, threads| !threads.is_empty());
        if removed > 0 {
            persist_journal(&self.0, &journal)?;
        }
        Ok(removed)
    }

    pub(crate) fn latest_outcome(
        &self,
        workspace: &str,
        thread: &str,
    ) -> io::Result<Option<String>> {
        let journal = load(&self.0)?;
        Ok(journal
            .workspaces
            .get(workspace)
            .and_then(|threads| threads.get(thread))
            .map(|run| run.outcome.clone().unwrap_or_else(|| "unknown".to_owned())))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reloads_outcomes_and_ignores_stale_completions() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("runs.json");
        let event = |method, turn, outcome| {
            json!({
                "method": method, "params": {"threadId": "thread", "turnId": turn, "outcome": outcome}
            })
        };
        let journal = RunJournal(path.clone());
        journal
            .record("repo", &event("turn-started", "old", ""))
            .unwrap();
        journal
            .record("repo", &event("turn-started", "new", ""))
            .unwrap();
        journal
            .record("repo", &event("turn-completed", "old", "finished"))
            .unwrap();
        assert!(!journal
            .record("repo", &event("turn-started", "old", ""))
            .unwrap());
        let reopened = RunJournal(path);
        assert_eq!(
            reopened
                .latest_outcome("repo", "thread")
                .unwrap()
                .as_deref(),
            Some("unknown")
        );
        reopened
            .record("repo", &event("turn-completed", "new", "cancelled"))
            .unwrap();
        reopened
            .record("repo", &event("turn-started", "new", ""))
            .unwrap();
        assert_eq!(
            reopened
                .latest_outcome("repo", "thread")
                .unwrap()
                .as_deref(),
            Some("cancelled")
        );
        assert_eq!(reopened.latest_outcome("other", "thread").unwrap(), None);
    }

    #[test]
    fn prunes_resolved_records_but_keeps_unresolved_and_fresh_ones() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("runs.json");
        let journal = RunJournal(path.clone());
        let now: u64 = 4_000_000_000_000;
        {
            // Write a hand-crafted journal with controlled timestamps.
            let document = json!({
                "version": 1,
                "workspaces": {
                    "repo": {
                        "old": {"turnId": "t1", "outcome": "finished", "updatedAtMs": now - 91 * 24 * 60 * 60 * 1000},
                        "fresh": {"turnId": "t2", "outcome": "error", "updatedAtMs": now},
                        "unresolved": {"turnId": "t3", "outcome": null, "updatedAtMs": now - 91 * 24 * 60 * 60 * 1000}
                    },
                    "empty-after-prune": {
                        "gone": {"turnId": "t4", "outcome": "cancelled", "updatedAtMs": now - 91 * 24 * 60 * 60 * 1000}
                    }
                }
            });
            std::fs::write(&path, serde_json::to_vec(&document).unwrap()).unwrap();
        }
        let removed = journal.prune_resolved(now).unwrap();
        assert_eq!(removed, 2);
        assert!(journal.latest_outcome("repo", "old").unwrap().is_none());
        assert_eq!(
            journal.latest_outcome("repo", "fresh").unwrap().as_deref(),
            Some("error")
        );
        assert_eq!(
            journal
                .latest_outcome("repo", "unresolved")
                .unwrap()
                .as_deref(),
            Some("unknown")
        );
        assert!(journal
            .latest_outcome("empty-after-prune", "gone")
            .unwrap()
            .is_none());
    }
}
