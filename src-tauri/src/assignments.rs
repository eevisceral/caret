//! Recurring assignments: a durable store for CI-triggered work and the
//! dispatch records that make scheduling idempotent across restarts.
//!
//! One authoritative dispatch per failing revision (deduplicated by provider
//! event key + revision). Dispatches persist before any launch attempt so a
//! restart can never double-dispatch, and every state transition is recorded.

use serde::{Deserialize, Serialize};
use std::path::Path;

pub(crate) const ASSIGNMENTS_FILE: &str = "assignments.json";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Assignment {
    pub(crate) id: String,
    pub(crate) revision: u32,
    pub(crate) name: String,
    pub(crate) workspace_id: String,
    /// Branch to watch; empty means the repository default branch.
    #[serde(default)]
    pub(crate) branch: String,
    /// Only react to checks whose name starts with this (empty = any).
    #[serde(default)]
    pub(crate) workflow_filter: String,
    pub(crate) prompt: String,
    pub(crate) owner: String,
    pub(crate) acceptance: String,
    /// Maximum simultaneously running dispatches.
    pub(crate) max_concurrent: u32,
    /// Re-dispatch attempts per failing revision before escalation.
    pub(crate) max_retries_per_revision: u32,
    /// Per-run token budget; a run's isolated workspace exceeding it is not
    /// dispatched again until the budget is raised. `None` = unbounded.
    #[serde(default)]
    pub(crate) token_budget: Option<u64>,
    /// The goal this standing order contributes to, when one is set.
    #[serde(default)]
    pub(crate) goal_id: Option<String>,
    #[serde(default)]
    pub(crate) paused: bool,
    /// Escalated: dispatches failed repeatedly and Caret stopped trying
    /// until an operator resumes.
    #[serde(default)]
    pub(crate) escalated: bool,
    /// Versioned operational memory: operator notes visible to future runs.
    #[serde(default)]
    pub(crate) memory: Vec<MemoryNote>,
    pub(crate) created_at_ms: u64,
    pub(crate) updated_at_ms: u64,
    #[serde(default)]
    pub(crate) dispatches: Vec<DispatchRecord>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub(crate) enum DispatchState {
    /// Persisted and waiting to be launched.
    Queued,
    /// Launched; the lease protects against double dispatch.
    Dispatched,
    /// The run ended. `succeeded` mirrors the terminal run outcome.
    Resolved { succeeded: bool },
    /// Retry bound reached without a resolved success.
    Exhausted,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DispatchRecord {
    /// Dedup key: provider event id + failing revision.
    pub(crate) event_key: String,
    pub(crate) revision: String,
    pub(crate) state: DispatchState,
    pub(crate) attempts: u32,
    pub(crate) last_attempt_at_ms: Option<u64>,
    pub(crate) work_item_id: Option<String>,
    pub(crate) thread_id: Option<String>,
    /// Isolated checkout workspace created for the dispatch, when launched.
    pub(crate) isolated_workspace_id: Option<String>,
    pub(crate) error: Option<String>,
    /// Lease expiry for Dispatched records; expired leases are reclaimable.
    pub(crate) lease_expires_ms: Option<u64>,
}

#[derive(Serialize, Deserialize)]
struct Document {
    version: u32,
    assignments: Vec<Assignment>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn load(path: &Path) -> Result<Document, String> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let document: Document = serde_json::from_slice(&bytes)
                .map_err(|error| format!("Assignment store is unreadable: {error}"))?;
            if document.version != 1 {
                return Err("Unsupported assignment store version.".to_owned());
            }
            Ok(document)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Document {
            version: 1,
            assignments: Vec::new(),
        }),
        Err(error) => Err(error.to_string()),
    }
}

fn persist(path: &Path, document: &Document) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or("Assignment store has no parent folder")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut staged, document).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    staged.persist(path).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::fs;
        if let Ok(directory) = fs::File::open(parent) {
            let _ = directory.sync_all();
        }
    }
    Ok(())
}

pub(crate) fn list(path: &Path) -> Result<Vec<Assignment>, String> {
    Ok(load(path)?.assignments)
}

pub(crate) fn get(path: &Path, id: &str) -> Result<Option<Assignment>, String> {
    Ok(load(path)?
        .assignments
        .into_iter()
        .find(|assignment| assignment.id == id))
}

fn validate_field(value: &str, label: &str, limit: usize) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.chars().count() > limit {
        return Err(format!(
            "{label} must contain between 1 and {limit} characters."
        ));
    }
    Ok(trimmed.to_owned())
}

/// A validated assignment edit. Editing requires the current revision; a
/// stale edit is rejected so concurrent operators cannot overwrite each other.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AssignmentInput {
    pub(crate) id: Option<String>,
    pub(crate) revision: Option<u32>,
    pub(crate) name: String,
    pub(crate) workspace_id: String,
    pub(crate) branch: String,
    pub(crate) workflow_filter: String,
    pub(crate) prompt: String,
    pub(crate) owner: String,
    pub(crate) acceptance: String,
    pub(crate) max_concurrent: u32,
    pub(crate) max_retries_per_revision: u32,
    pub(crate) token_budget: Option<u64>,
    #[serde(default)]
    pub(crate) goal_id: Option<String>,
}

pub(crate) fn save(
    path: &Path,
    workspace_exists: impl Fn(&str) -> bool,
    input: AssignmentInput,
) -> Result<Assignment, String> {
    let name = validate_field(&input.name, "Name", 160)?;
    let prompt = validate_field(&input.prompt, "Prompt", 8000)?;
    let owner = validate_field(&input.owner, "Owner", 160)?;
    let acceptance = validate_field(&input.acceptance, "Acceptance criteria", 4000)?;
    let branch = input.branch.trim().to_owned();
    let workflow_filter = input.workflow_filter.trim().to_owned();
    if !workspace_exists(&input.workspace_id) {
        return Err("The assignment's workspace is not on the map.".to_owned());
    }
    if input.max_concurrent == 0 || input.max_concurrent > 16 {
        return Err("Concurrent runs must be between 1 and 16.".to_owned());
    }
    if input.max_retries_per_revision > 10 {
        return Err("Retries per revision must be 10 or fewer.".to_owned());
    }
    let mut document = load(path)?;
    let now = now_ms();
    let existing_id = input.id.clone().unwrap_or_default();
    if let Some(existing) = document
        .assignments
        .iter_mut()
        .find(|assignment| assignment.id == existing_id)
    {
        if input.revision != Some(existing.revision) {
            return Err("This assignment changed. Reload it before saving.".to_owned());
        }
        // Dispatch bookkeeping survives edits.
        let dispatches = existing.dispatches.clone();
        let escalated = existing.escalated;
        let created_at_ms = existing.created_at_ms;
        let updated = Assignment {
            revision: existing
                .revision
                .checked_add(1)
                .ok_or("Assignment revision limit reached.")?,
            id: existing.id.clone(),
            name,
            workspace_id: input.workspace_id,
            branch,
            workflow_filter,
            prompt,
            owner,
            acceptance,
            max_concurrent: input.max_concurrent,
            max_retries_per_revision: input.max_retries_per_revision,
            token_budget: input.token_budget,
            goal_id: input.goal_id,
            paused: existing.paused,
            escalated,
            memory: existing.memory.clone(),
            created_at_ms,
            updated_at_ms: now,
            dispatches,
        };
        *existing = updated.clone();
        persist(path, &document)?;
        return Ok(updated);
    }
    if input.revision.is_some() || !existing_id.is_empty() {
        return Err("This assignment is no longer available. Reload the editor.".to_owned());
    }
    let assignment = Assignment {
        id: uuid::Uuid::new_v4().to_string(),
        revision: 1,
        name,
        workspace_id: input.workspace_id,
        branch,
        workflow_filter,
        prompt,
        owner,
        acceptance,
        max_concurrent: input.max_concurrent,
        max_retries_per_revision: input.max_retries_per_revision,
        token_budget: input.token_budget,
        goal_id: input.goal_id,
        paused: false,
        escalated: false,
        memory: Vec::new(),
        created_at_ms: now,
        updated_at_ms: now,
        dispatches: Vec::new(),
    };
    document.assignments.push(assignment.clone());
    persist(path, &document)?;
    Ok(assignment)
}

pub(crate) fn delete(path: &Path, id: &str) -> Result<(), String> {
    let mut document = load(path)?;
    let before = document.assignments.len();
    document
        .assignments
        .retain(|assignment| assignment.id != id);
    if document.assignments.len() == before {
        return Err("No assignment with this ID.".to_owned());
    }
    persist(path, &document)
}

/// Pauses or resumes new dispatches. Resuming clears escalation.
pub(crate) fn set_paused(path: &Path, id: &str, paused: bool) -> Result<Assignment, String> {
    let mut document = load(path)?;
    let assignment = document
        .assignments
        .iter_mut()
        .find(|assignment| assignment.id == id)
        .ok_or("No assignment with this ID.")?;
    assignment.paused = paused;
    if !paused {
        assignment.escalated = false;
    }
    assignment.updated_at_ms = now_ms();
    let updated = assignment.clone();
    persist(path, &document)?;
    Ok(updated)
}

/// Marks (or clears) the escalation flag without touching pause state.
pub(crate) fn set_escalated(path: &Path, id: &str, escalated: bool) -> Result<Assignment, String> {
    let mut document = load(path)?;
    let assignment = document
        .assignments
        .iter_mut()
        .find(|assignment| assignment.id == id)
        .ok_or("No assignment with this ID.")?;
    assignment.escalated = escalated;
    assignment.updated_at_ms = now_ms();
    let updated = assignment.clone();
    persist(path, &document)?;
    Ok(updated)
}

/// An operator note appended to the assignment's versioned memory.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MemoryNote {
    pub(crate) revision: u32,
    pub(crate) text: String,
    pub(crate) author: String,
    pub(crate) at_ms: u64,
}

const MEMORY_LIMIT_NOTES: usize = 200;
const MEMORY_NOTE_LIMIT: usize = 2000;

/// Appends an operator note; the expected assignment version guards against
/// concurrent edits. Memory is visible to future dispatch prompts.
pub(crate) fn append_memory(
    path: &Path,
    id: &str,
    expected_revision: u32,
    author: &str,
    text: &str,
) -> Result<Assignment, String> {
    let text = validate_field(text, "Memory note", MEMORY_NOTE_LIMIT)?;
    let author = validate_field(author, "Author", 160)?;
    let mut document = load(path)?;
    let assignment = document
        .assignments
        .iter_mut()
        .find(|assignment| assignment.id == id)
        .ok_or("No assignment with this ID.")?;
    if assignment.revision != expected_revision {
        return Err("This assignment changed. Reload it before saving.".to_owned());
    }
    assignment.memory.push(MemoryNote {
        revision: assignment.revision,
        text,
        author,
        at_ms: now_ms(),
    });
    if assignment.memory.len() > MEMORY_LIMIT_NOTES {
        let overflow = assignment.memory.len() - MEMORY_LIMIT_NOTES;
        assignment.memory.drain(0..overflow);
    }
    assignment.revision = assignment
        .revision
        .checked_add(1)
        .ok_or("Assignment revision limit reached.")?;
    assignment.updated_at_ms = now_ms();
    let updated = assignment.clone();
    persist(path, &document)?;
    Ok(updated)
}

/// Schedules a dispatch: persists the record before anything is launched so
/// a crash between store and launch can only ever lead to a retry, never to
/// a double dispatch.
///
/// Deduplication only considers active records (Queued/Dispatched): a
/// resolved or exhausted record for the same event is history, and a new
/// dispatch for the same event is a retry under the revision bound.
pub(crate) fn schedule_dispatch(
    path: &Path,
    assignment_id: &str,
    event_key: &str,
    revision: &str,
    now: u64,
) -> Result<Assignment, String> {
    let mut document = load(path)?;
    let assignment = document
        .assignments
        .iter_mut()
        .find(|assignment| assignment.id == assignment_id)
        .ok_or("No assignment with this ID.")?;
    if assignment.dispatches.iter().any(|dispatch| {
        dispatch.event_key == event_key
            && matches!(
                dispatch.state,
                DispatchState::Queued | DispatchState::Dispatched
            )
    }) {
        // Already active; not an error — dedupe is the normal case.
        return Ok(assignment.clone());
    }
    assignment.dispatches.push(DispatchRecord {
        event_key: event_key.to_owned(),
        revision: revision.to_owned(),
        state: DispatchState::Queued,
        attempts: 0,
        last_attempt_at_ms: None,
        work_item_id: None,
        thread_id: None,
        isolated_workspace_id: None,
        error: None,
        lease_expires_ms: None,
    });
    assignment.updated_at_ms = now;
    let updated = assignment.clone();
    persist(path, &document)?;
    Ok(updated)
}

/// One atomic mutation of the most recent dispatch record for an event key
/// under the store lock. Terminal history stays untouched.
pub(crate) fn mutate_dispatch(
    path: &Path,
    assignment_id: &str,
    event_key: &str,
    mutate: impl FnOnce(&mut DispatchRecord),
) -> Result<Assignment, String> {
    let mut document = load(path)?;
    let assignment = document
        .assignments
        .iter_mut()
        .find(|assignment| assignment.id == assignment_id)
        .ok_or("No assignment with this ID.")?;
    let dispatch = assignment
        .dispatches
        .iter_mut()
        .rev()
        .find(|dispatch| dispatch.event_key == event_key)
        .ok_or("This dispatch is no longer known.")?;
    mutate(dispatch);
    assignment.updated_at_ms = now_ms();
    let updated = assignment.clone();
    persist(path, &document)?;
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input(id: Option<&str>, revision: Option<u32>) -> AssignmentInput {
        serde_json::from_value(json!({
            "id": id,
            "revision": revision,
            "name": "Repair failing CI",
            "workspaceId": "w1",
            "branch": "main",
            "workflowFilter": "test",
            "prompt": "Fix the failing tests.",
            "owner": "Maintainer",
            "acceptance": "CI passes on the head revision.",
            "maxConcurrent": 1,
            "maxRetriesPerRevision": 2,
            "tokenBudget": null
        }))
        .unwrap()
    }

    #[test]
    fn saves_edits_with_stale_revision_rejection_and_workspace_check() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ASSIGNMENTS_FILE);
        let exists = |id: &str| id == "w1";
        let first = save(&path, exists, input(None, None)).unwrap();
        assert_eq!(first.revision, 1);
        let edited = save(&path, exists, input(Some(&first.id), Some(1))).unwrap();
        assert_eq!(edited.revision, 2);
        assert!(save(&path, exists, input(Some(&first.id), Some(1))).is_err());
        assert!(save(&path, |_: &str| false, input(None, None)).is_err());
        // Dispatch records survive edits.
        schedule_dispatch(&path, &first.id, "run:1:sha", "sha", 5).unwrap();
        let after_edit = save(&path, exists, input(Some(&first.id), Some(2))).unwrap();
        assert_eq!(after_edit.dispatches.len(), 1);
    }

    #[test]
    fn schedule_dispatch_is_idempotent_per_event_key() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ASSIGNMENTS_FILE);
        let assignment = save(&path, |_: &str| true, input(None, None)).unwrap();
        let first = schedule_dispatch(&path, &assignment.id, "run:1:sha", "sha", 5).unwrap();
        let second = schedule_dispatch(&path, &assignment.id, "run:1:sha", "sha", 6).unwrap();
        assert_eq!(first.dispatches.len(), 1);
        assert_eq!(second.dispatches.len(), 1);
        assert_eq!(second.dispatches[0].state, DispatchState::Queued);
        let third = schedule_dispatch(&path, &assignment.id, "run:2:sha", "sha", 7).unwrap();
        assert_eq!(
            third.dispatches.len(),
            2,
            "new event id for the same revision is a new event"
        );
        // A resolved record for the same event key is history: it does not
        // block a retry dispatch.
        let resolved = mutate_dispatch(&path, &assignment.id, "run:1:sha", |dispatch| {
            dispatch.state = DispatchState::Resolved { succeeded: false };
        })
        .unwrap();
        let retried = schedule_dispatch(&path, &assignment.id, "run:1:sha", "sha", 8).unwrap();
        assert_eq!(resolved.dispatches.len(), 2);
        assert_eq!(retried.dispatches.len(), 3);
        assert_eq!(
            retried
                .dispatches
                .iter()
                .rev()
                .find(|d| d.event_key == "run:1:sha")
                .map(|d| d.state.clone()),
            Some(DispatchState::Queued)
        );
    }

    #[test]
    fn pause_resume_and_memory_follow_the_revision_guard() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ASSIGNMENTS_FILE);
        let assignment = save(&path, |_: &str| true, input(None, None)).unwrap();
        let paused = set_paused(&path, &assignment.id, true).unwrap();
        assert!(paused.paused);
        let resumed = set_paused(&path, &assignment.id, false).unwrap();
        assert!(!resumed.paused);
        let noted = append_memory(
            &path,
            &assignment.id,
            resumed.revision,
            "Maintainer",
            "Prefer npm ci over npm install",
        )
        .unwrap();
        assert_eq!(noted.revision, resumed.revision + 1);
        assert_eq!(noted.memory[0].text, "Prefer npm ci over npm install");
        assert!(append_memory(
            &path,
            &assignment.id,
            resumed.revision,
            "Maintainer",
            "stale"
        )
        .is_err());
        assert!(append_memory(&path, &assignment.id, noted.revision, "Maintainer", "  ").is_err());
    }

    #[test]
    fn delete_requires_an_existing_assignment() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ASSIGNMENTS_FILE);
        let assignment = save(&path, |_: &str| true, input(None, None)).unwrap();
        delete(&path, &assignment.id).unwrap();
        assert!(list(&path).unwrap().is_empty());
        assert!(delete(&path, &assignment.id).is_err());
    }
}
