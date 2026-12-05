//! Outcome ledger: the stats SSOT. One queryable, versioned store that
//! answers "what shipped, what did it cost, where is it stuck" per goal,
//! department (workspace), and period.
//!
//! Design rules (game-loop-roadmap §6A):
//! - Events are outcomes, never activity. Kinds are enumerated; anything
//!   activity-shaped (messages sent, minutes open) must not become a kind.
//! - Writes are idempotent per event `key`, so a retried dispatch or a
//!   replayed transition cannot double count.
//! - Token totals and run outcomes stay in their own stores
//!   (`usage_ledger`, `run_journal`); this ledger references them and never
//!   re-records them.
//! - Bounded retention: the store holds at most MAX_EVENTS events, oldest
//!   dropped first, and is versioned JSON written atomically like every
//!   other Caret store.

use serde::{Deserialize, Serialize};
use std::path::Path;

pub(crate) const OUTCOME_LEDGER_FILE: &str = "outcome-ledger.json";
pub(crate) const LEDGER_VERSION: u32 = 1;

const MAX_EVENTS: usize = 20_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum OutcomeKind {
    RunFinished,
    RunFailed,
    RunUnknown,
    CandidateRecorded,
    CandidateAccepted,
    CandidateDeclined,
    ChecksGreen,
    ChecksRed,
    AssignmentDispatched,
    AssignmentResolved,
    AssignmentEscalated,
    GoalCompleted,
}

/// Feedback tier per game-loop-roadmap §6C. The mapping lives here so the
/// whole pricing of importance is one table, not vibes scattered in views.
impl OutcomeKind {
    pub(crate) fn tier(self) -> Tier {
        match self {
            OutcomeKind::RunFinished
            | OutcomeKind::RunUnknown
            | OutcomeKind::CandidateRecorded
            | OutcomeKind::AssignmentDispatched
            | OutcomeKind::AssignmentResolved => Tier::Small,
            OutcomeKind::RunFailed
            | OutcomeKind::CandidateDeclined
            | OutcomeKind::ChecksGreen
            | OutcomeKind::ChecksRed => Tier::Medium,
            OutcomeKind::CandidateAccepted
            | OutcomeKind::AssignmentEscalated
            | OutcomeKind::GoalCompleted => Tier::Large,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Tier {
    Small,
    Medium,
    Large,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OutcomeEvent {
    pub(crate) id: String,
    /// Stable dedup key: `(kind, subject)`. A retried dispatch or a replayed
    /// transition with the same key is a no-op.
    pub(crate) key: String,
    pub(crate) kind: OutcomeKind,
    pub(crate) at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) goal_id: Option<String>,
    pub(crate) workspace_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) revision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) note: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct Ledger {
    pub(crate) version: u32,
    pub(crate) events: Vec<OutcomeEvent>,
}

fn empty() -> Ledger {
    Ledger {
        version: LEDGER_VERSION,
        events: Vec::new(),
    }
}

/// Counts events of one kind, optionally scoped to a goal. Used by the
/// goal-completion check without exposing the store shape.
pub(crate) fn count_kind(
    path: &Path,
    kind: OutcomeKind,
    goal_id: Option<&str>,
) -> Result<u32, String> {
    Ok(load(path)?
        .events
        .iter()
        .filter(|event| event.kind == kind && event.goal_id.as_deref() == goal_id)
        .count() as u32)
}

pub(crate) fn load(path: &Path) -> Result<Ledger, String> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let ledger: Ledger = serde_json::from_slice(&bytes)
                .map_err(|error| format!("Outcome ledger is unreadable: {error}"))?;
            if ledger.version != LEDGER_VERSION {
                return Err("Unsupported outcome ledger version.".to_owned());
            }
            Ok(ledger)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(empty()),
        Err(error) => Err(error.to_string()),
    }
}

fn persist(path: &Path, ledger: &Ledger) -> Result<(), String> {
    let parent = path.parent().ok_or("Outcome ledger has no parent folder")?;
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

fn kind_str(kind: OutcomeKind) -> &'static str {
    match kind {
        OutcomeKind::RunFinished => "run_finished",
        OutcomeKind::RunFailed => "run_failed",
        OutcomeKind::RunUnknown => "run_unknown",
        OutcomeKind::CandidateRecorded => "candidate_recorded",
        OutcomeKind::CandidateAccepted => "candidate_accepted",
        OutcomeKind::CandidateDeclined => "candidate_declined",
        OutcomeKind::ChecksGreen => "checks_green",
        OutcomeKind::ChecksRed => "checks_red",
        OutcomeKind::AssignmentDispatched => "assignment_dispatched",
        OutcomeKind::AssignmentResolved => "assignment_resolved",
        OutcomeKind::AssignmentEscalated => "assignment_escalated",
        OutcomeKind::GoalCompleted => "goal_completed",
    }
}

/// Builds the stable dedup key for an outcome.
pub(crate) fn event_key(kind: OutcomeKind, subject: &str) -> String {
    format!("{}:{subject}", kind_str(kind))
}

/// A new event before it is keyed and stamped.
#[derive(Clone, Debug)]
pub(crate) struct NewOutcome {
    pub(crate) kind: OutcomeKind,
    pub(crate) key: String,
    pub(crate) goal_id: Option<String>,
    pub(crate) workspace_id: String,
    pub(crate) thread_id: Option<String>,
    pub(crate) revision: Option<String>,
    pub(crate) tokens: Option<u64>,
    pub(crate) note: Option<String>,
}

/// Records an outcome event. Idempotent per `key`: the first write wins and
/// later duplicates are no-ops. Returns `Ok(None)` for a duplicate.
pub(crate) fn record(
    path: &Path,
    new_event: NewOutcome,
    now_ms: u64,
) -> Result<Option<OutcomeEvent>, String> {
    let mut ledger = load(path)?;
    if ledger.events.iter().any(|event| event.key == new_event.key) {
        return Ok(None);
    }
    let event = OutcomeEvent {
        id: uuid::Uuid::new_v4().to_string(),
        key: new_event.key,
        kind: new_event.kind,
        at_ms: now_ms,
        goal_id: new_event.goal_id,
        workspace_id: new_event.workspace_id,
        thread_id: new_event.thread_id,
        revision: new_event.revision,
        tokens: new_event.tokens,
        note: new_event.note,
    };
    ledger.events.push(event.clone());
    if ledger.events.len() > MAX_EVENTS {
        let overflow = ledger.events.len() - MAX_EVENTS;
        ledger.events.drain(0..overflow);
    }
    persist(path, &ledger)?;
    Ok(Some(event))
}

/// Recent events, newest first, optionally filtered to a tier minimum.
pub(crate) fn recent(
    path: &Path,
    limit: usize,
    minimum_tier: Option<Tier>,
) -> Result<Vec<OutcomeEvent>, String> {
    let ledger = load(path)?;
    Ok(ledger
        .events
        .iter()
        .rev()
        .filter(|event| match minimum_tier {
            Some(minimum) => event.kind.tier() >= minimum,
            None => true,
        })
        .take(limit.clamp(1, 500))
        .cloned()
        .collect())
}

/// Drops events older than the retention window.
pub(crate) fn prune(path: &Path, now_ms: u64, retention_ms: u64) -> Result<usize, String> {
    let mut ledger = load(path)?;
    let cutoff = now_ms.saturating_sub(retention_ms);
    let before = ledger.events.len();
    ledger.events.retain(|event| event.at_ms >= cutoff);
    let removed = before - ledger.events.len();
    if removed > 0 {
        persist(path, &ledger)?;
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(kind: OutcomeKind, key: &str, workspace: &str, _at: u64) -> NewOutcome {
        NewOutcome {
            kind,
            key: key.to_owned(),
            goal_id: None,
            workspace_id: workspace.to_owned(),
            thread_id: None,
            revision: None,
            tokens: None,
            note: None,
        }
    }

    #[test]
    fn records_idempotently_per_key_and_keeps_first_timestamp() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OUTCOME_LEDGER_FILE);
        let first = record(
            &path,
            event(OutcomeKind::CandidateAccepted, "k1", "w1", 100),
            100,
        )
        .unwrap()
        .unwrap();
        assert_eq!(first.at_ms, 100);
        let duplicate = record(
            &path,
            event(OutcomeKind::CandidateAccepted, "k1", "w1", 999),
            999,
        )
        .unwrap();
        assert!(duplicate.is_none(), "same key is a no-op");
        assert_eq!(recent(&path, 10, None).unwrap()[0].at_ms, 100);
        assert_eq!(recent(&path, 10, None).unwrap().len(), 1);
    }

    #[test]
    fn tiers_price_importance_once_in_one_table() {
        assert_eq!(OutcomeKind::RunFinished.tier(), Tier::Small);
        assert_eq!(OutcomeKind::ChecksGreen.tier(), Tier::Medium);
        assert_eq!(OutcomeKind::CandidateAccepted.tier(), Tier::Large);
        assert_eq!(OutcomeKind::GoalCompleted.tier(), Tier::Large);
    }

    #[test]
    fn recent_filters_by_tier_and_limits() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OUTCOME_LEDGER_FILE);
        record(&path, event(OutcomeKind::RunFinished, "a", "w", 1), 1).unwrap();
        record(&path, event(OutcomeKind::ChecksGreen, "b", "w", 2), 2).unwrap();
        record(&path, event(OutcomeKind::GoalCompleted, "c", "w", 3), 3).unwrap();
        record(&path, event(OutcomeKind::CandidateAccepted, "d", "w", 4), 4).unwrap();
        let large = recent(&path, 10, Some(Tier::Large)).unwrap();
        assert_eq!(large.len(), 2);
        assert_eq!(
            large[0].kind,
            OutcomeKind::CandidateAccepted,
            "newest first"
        );
        let capped = recent(&path, 2, None).unwrap();
        assert_eq!(capped.len(), 2);
    }

    #[test]
    fn stays_bounded_and_prunes_by_age() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OUTCOME_LEDGER_FILE);
        // Pre-fill at one over the cap in a single write, then exercise the
        // trimming through record() — no O(n²) hammering of the store.
        let events: Vec<OutcomeEvent> = (0..MAX_EVENTS)
            .map(|index| OutcomeEvent {
                id: format!("seed-{index}"),
                key: format!("k{index}"),
                kind: OutcomeKind::RunFinished,
                at_ms: index as u64,
                goal_id: None,
                workspace_id: "w".to_owned(),
                thread_id: None,
                revision: None,
                tokens: None,
                note: None,
            })
            .collect();
        std::fs::write(
            &path,
            serde_json::to_vec(&Ledger {
                version: LEDGER_VERSION,
                events,
            })
            .unwrap(),
        )
        .unwrap();
        record(
            &path,
            event(OutcomeKind::RunFinished, "k-new", "w", 10_000),
            10_000,
        )
        .unwrap();
        assert_eq!(load(&path).unwrap().events.len(), MAX_EVENTS);
        // The oldest entries were dropped; the new record is kept last.
        let ledger = load(&path).unwrap();
        assert_eq!(ledger.events[0].key, "k1");
        assert_eq!(
            ledger.events.last().map(|event| event.key.as_str()),
            Some("k-new")
        );
        assert!(prune(&path, 1_000, 500).unwrap() > 0);
        // Every surviving event is inside the retention window.
        let ledger = load(&path).unwrap();
        assert!(ledger.events.iter().all(|event| event.at_ms >= 500));
    }
}
