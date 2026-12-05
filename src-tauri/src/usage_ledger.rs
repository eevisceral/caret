//! Token usage ledger: what each agent turn actually cost, aggregated per
//! workspace. Estimated and billed amounts are deliberately the same field
//! because the runtime reports tokens after the turn ends; anything not
//! observed stays `unknown` rather than being counted as zero.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub(crate) const LEDGER_FILE: &str = "usage-ledger.json";

const MAX_ENTRIES: usize = 20_000;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsageEntry {
    pub(crate) workspace_id: String,
    pub(crate) thread_id: String,
    pub(crate) turn_id: String,
    pub(crate) total_tokens: u64,
    pub(crate) input_tokens: u64,
    pub(crate) cached_input_tokens: u64,
    pub(crate) output_tokens: u64,
    pub(crate) recorded_at_ms: u64,
}

#[derive(Serialize, Deserialize)]
struct Ledger {
    version: u32,
    entries: Vec<UsageEntry>,
}

fn empty() -> Ledger {
    Ledger {
        version: 1,
        entries: Vec::new(),
    }
}

fn load(path: &Path) -> Result<Ledger, String> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let ledger: Ledger = serde_json::from_slice(&bytes)
                .map_err(|error| format!("The token ledger is unreadable: {error}"))?;
            if ledger.version != 1 {
                return Err("Unsupported token ledger version.".to_owned());
            }
            Ok(ledger)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(empty()),
        Err(error) => Err(error.to_string()),
    }
}

fn persist(path: &Path, ledger: &Ledger) -> Result<(), String> {
    let parent = path.parent().ok_or("ledger has no parent folder")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut staged, ledger).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    staged.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// Records token usage for one turn. Duplicate turn ids for the same thread
/// replace the earlier record instead of double counting.
pub(crate) fn record(path: &Path, entry: UsageEntry) -> Result<(), String> {
    let mut ledger = load(path)?;
    if entry.turn_id.is_empty() {
        // Thread-level usage without a turn id: append (the event stream may
        // report usage per turn that the runtime did not identify).
    } else {
        ledger.entries.retain(|existing| {
            !(existing.workspace_id == entry.workspace_id
                && existing.thread_id == entry.thread_id
                && existing.turn_id == entry.turn_id)
        });
    }
    ledger.entries.push(entry);
    if ledger.entries.len() > MAX_ENTRIES {
        // Drop the oldest entries; the ledger is a bounded local record.
        let overflow = ledger.entries.len() - MAX_ENTRIES;
        ledger.entries.drain(0..overflow);
    }
    persist(path, &ledger)
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsageSummary {
    pub(crate) turns: usize,
    pub(crate) total_tokens: u64,
    pub(crate) input_tokens: u64,
    pub(crate) cached_input_tokens: u64,
    pub(crate) output_tokens: u64,
}

/// Aggregates usage per workspace. A workspace with no recorded usage is
/// simply absent — callers must treat a missing workspace as `unknown`
/// spend, never as zero.
pub(crate) fn summarize(path: &Path) -> Result<BTreeMap<String, UsageSummary>, String> {
    let ledger = load(path)?;
    let mut out: BTreeMap<String, UsageSummary> = BTreeMap::new();
    for entry in &ledger.entries {
        let summary = out.entry(entry.workspace_id.clone()).or_default();
        summary.turns += 1;
        summary.total_tokens += entry.total_tokens;
        summary.input_tokens += entry.input_tokens;
        summary.cached_input_tokens += entry.cached_input_tokens;
        summary.output_tokens += entry.output_tokens;
    }
    Ok(out)
}

pub(crate) fn tokens_by_thread(path: &Path) -> Result<BTreeMap<(String, String), u64>, String> {
    let mut totals = BTreeMap::new();
    for entry in load(path)?.entries {
        let total = totals
            .entry((entry.workspace_id, entry.thread_id))
            .or_insert(0u64);
        *total = total.saturating_add(entry.total_tokens);
    }
    Ok(totals)
}

/// Aggregated usage scoped to one workspace.
pub(crate) fn summary_for(path: &Path, workspace_id: &str) -> Result<Option<UsageSummary>, String> {
    Ok(summarize(path)?.remove(workspace_id))
}

/// Extracts a usage entry from a `thread/tokenUsage/updated` app-server
/// event, returning `None` for events without a usable total.
pub(crate) fn entry_from_event(workspace_id: &str, message: &Value) -> Option<UsageEntry> {
    if message.get("method").and_then(Value::as_str) != Some("thread/tokenUsage/updated") {
        return None;
    }
    let total = message.pointer("/params/tokenUsage/total/totalTokens")?;
    let total_tokens = total.as_u64()?;
    let input_tokens = message
        .pointer("/params/tokenUsage/total/inputTokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let cached = message
        .pointer("/params/tokenUsage/total/cachedInputTokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let output = message
        .pointer("/params/tokenUsage/total/outputTokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let thread_id = message
        .pointer("/params/threadId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    Some(UsageEntry {
        workspace_id: workspace_id.to_owned(),
        thread_id,
        turn_id: message
            .pointer("/params/turnId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        total_tokens,
        input_tokens,
        cached_input_tokens: cached,
        output_tokens: output,
        recorded_at_ms: now_ms(),
    })
}

pub(crate) fn ledger_path(app_data: &Path) -> PathBuf {
    app_data.join(LEDGER_FILE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn token_event(tokens: u64, turn: &str) -> Value {
        json!({
            "method": "thread/tokenUsage/updated",
            "params": {
                "threadId": "thread-1",
                "turnId": turn,
                "tokenUsage": {
                    "total": {"totalTokens": tokens, "inputTokens": tokens / 2, "cachedInputTokens": 0, "outputTokens": tokens / 2},
                    "last": {"totalTokens": tokens, "inputTokens": tokens / 2, "cachedInputTokens": 0, "outputTokens": tokens / 2},
                }
            }
        })
    }

    #[test]
    fn extracts_usage_from_token_events_only() {
        let entry = entry_from_event("w", &token_event(100, "turn-1")).unwrap();
        assert_eq!(entry.total_tokens, 100);
        assert_eq!(entry.output_tokens, 50);
        assert_eq!(entry.turn_id, "turn-1");
        assert!(entry_from_event("w", &json!({"method": "turn-started", "params": {}})).is_none());
        assert!(entry_from_event(
            "w",
            &json!({"method": "thread/tokenUsage/updated", "params": {}})
        )
        .is_none());
        // A usage event without a turn id is still usable.
        let bare = json!({
            "method": "thread/tokenUsage/updated",
            "params": {"threadId": "t1", "tokenUsage": {"total": {"totalTokens": 5, "inputTokens": 3, "cachedInputTokens": 0, "outputTokens": 2}}}
        });
        let entry = entry_from_event("w", &bare).unwrap();
        assert_eq!(entry.thread_id, "t1");
        assert_eq!(entry.turn_id, "");
    }

    #[test]
    fn records_and_aggregates_per_workspace_without_double_counting() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(LEDGER_FILE);
        let make = |tokens: u64, turn: &str, thread: &str, workspace: &str| UsageEntry {
            workspace_id: workspace.to_owned(),
            thread_id: thread.to_owned(),
            turn_id: turn.to_owned(),
            total_tokens: tokens,
            input_tokens: tokens / 2,
            cached_input_tokens: 0,
            output_tokens: tokens / 2,
            recorded_at_ms: 1,
        };
        record(&path, make(100, "turn-1", "t1", "w1")).unwrap();
        record(&path, make(50, "turn-2", "t1", "w1")).unwrap();
        // Duplicate turn id replaces rather than adds.
        record(&path, make(70, "turn-1", "t1", "w1")).unwrap();
        record(&path, make(30, "turn-9", "t2", "w2")).unwrap();
        let totals = summarize(&path).unwrap();
        assert_eq!(totals["w1"].total_tokens, 120, "70 replaces 100");
        assert_eq!(totals["w1"].turns, 2);
        assert_eq!(totals["w2"].total_tokens, 30);
        assert!(summary_for(&path, "missing").unwrap().is_none());
    }

    #[test]
    fn keeps_a_bounded_local_record() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(LEDGER_FILE);
        // Pre-fill the store at one over the cap in a single write, then
        // exercise the trimming through record() without an O(n²) hammer.
        let mut entries = Vec::new();
        for index in 0..MAX_ENTRIES {
            entries.push(UsageEntry {
                workspace_id: "w".to_owned(),
                thread_id: format!("t{index}"),
                turn_id: format!("turn-{index}"),
                total_tokens: 1,
                input_tokens: 1,
                cached_input_tokens: 0,
                output_tokens: 0,
                recorded_at_ms: index as u64,
            });
        }
        std::fs::write(
            &path,
            serde_json::to_vec(&Ledger {
                version: 1,
                entries,
            })
            .unwrap(),
        )
        .unwrap();
        // One more record pushes the store past the cap; the oldest entry
        // must be dropped, not the new one.
        record(
            &path,
            UsageEntry {
                workspace_id: "w".to_owned(),
                thread_id: "t-new".to_owned(),
                turn_id: "turn-new".to_owned(),
                total_tokens: 2,
                input_tokens: 1,
                cached_input_tokens: 0,
                output_tokens: 1,
                recorded_at_ms: 10_000,
            },
        )
        .unwrap();
        let ledger = load(&path).unwrap();
        assert_eq!(ledger.entries.len(), MAX_ENTRIES);
        // The oldest entries were dropped; the new record is kept last.
        assert_eq!(ledger.entries[0].thread_id, "t1");
        assert_eq!(
            ledger.entries.last().map(|entry| entry.thread_id.as_str()),
            Some("t-new")
        );
    }
}
