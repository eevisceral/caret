//! The recurring-assignment scheduler.
//!
//! Every tick reconciles dispatch state with observed reality (provider check
//! runs, run outcomes) and then launches queued dispatches within the
//! assignment's concurrency and retry bounds. The core `tick` is pure over
//! injected traits: check source (GitHub), dispatcher (runtime), and run
//! state (journal), so the whole state machine is testable without the
//! network or the agent runtime.
//!
//! Ordering guarantees:
//! - A dispatch record is persisted (Queued) before any launch is attempted,
//!   so a crash can only lead to a retry, never to a double dispatch.
//! - Duplicate provider events deduplicate by event key; one authoritative
//!   dispatch per event.
//! - An expired lease with an unknown outcome resolves as failed and counts
//!   toward the retry bound, so a dead run cannot block the queue forever.

use crate::assignments::{self, Assignment, DispatchRecord, DispatchState};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

/// One failing check observation on a watched branch.
#[derive(Clone, Debug)]
pub(crate) struct FailingHead {
    pub sha: String,
    /// Provider event identity, e.g. `check-run:1234`. Combined with the
    /// revision when deduplicating.
    pub event_key: String,
    pub workflow: String,
}

/// Where the scheduler reads CI reality from.
pub(crate) trait CheckSource {
    /// The latest failing check run on `branch` (empty = default branch),
    /// filtered by check-name prefix (empty = any), if any.
    fn failing_head(
        &mut self,
        repository: &str,
        branch: &str,
        workflow_filter: &str,
    ) -> Result<Option<FailingHead>, String>;
}

/// What a launched dispatch produced.
#[derive(Clone, Debug)]
pub(crate) struct DispatchedRun {
    pub isolated_workspace_id: String,
    pub thread_id: String,
    pub work_item_id: String,
}

/// Where the scheduler launches runs.
pub(crate) trait Dispatcher {
    /// Creates an isolated checkout, a work item, and one agent run.
    /// `goal_id` links the work item to the assignment's goal, when set.
    fn dispatch(
        &mut self,
        repository_path: &str,
        prompt: &str,
        acceptance: &str,
        owner: &str,
        revision: &str,
        goal_id: Option<&str>,
    ) -> Result<DispatchedRun, String>;
}

/// Terminal state of a launched run, when observable.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RunObservation {
    Finished,
    Failed,
    /// The runtime cannot say (restart, journal loss).
    Unknown,
}

/// Where the scheduler reads run outcomes from.
pub(crate) trait RunStateSource {
    fn observation(&mut self, workspace_id: &str, thread_id: &str) -> RunObservation;
}

/// Per-run token usage for budget admission. `None` means unknown.
pub(crate) trait UsageSource {
    fn tokens_for(&mut self, workspace_id: &str) -> Option<u64>;
}

#[derive(Clone, Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TickOutcome {
    pub(crate) scheduled: Vec<String>,
    pub(crate) dispatched: Vec<String>,
    pub(crate) resolved: Vec<ResolvedDispatch>,
    pub(crate) exhausted: Vec<String>,
    pub(crate) notes: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResolvedDispatch {
    pub(crate) event_key: String,
    pub(crate) succeeded: bool,
}

const LEASE_MS: u64 = 30 * 60 * 1000;

/// Runs one scheduler tick for one assignment.
#[allow(clippy::too_many_arguments)]
pub(crate) fn tick(
    store_path: &Path,
    repository: &str,
    repository_path: &str,
    check_source: &mut dyn CheckSource,
    dispatcher: &mut dyn Dispatcher,
    run_state: &mut dyn RunStateSource,
    usage: &mut dyn UsageSource,
    assignment_id: &str,
    now: u64,
) -> Result<TickOutcome, String> {
    let mut outcome = TickOutcome::default();
    let Some(assignment) = assignments::get(store_path, assignment_id)? else {
        outcome
            .notes
            .push("The assignment no longer exists.".to_owned());
        return Ok(outcome);
    };

    // 1. Reconcile in-flight dispatches against observed run outcomes.
    reconcile(&assignment, store_path, run_state, now, &mut outcome)?;

    // 2. Admission bounds.
    let assignment = assignments::get(store_path, assignment_id)?.ok_or("Assignment vanished.")?;
    if assignment.paused {
        outcome.notes.push("Paused; no new dispatches.".to_owned());
        return Ok(outcome);
    }
    if assignment.escalated {
        outcome
            .notes
            .push("Escalated; an operator must resume before new dispatches.".to_owned());
        return Ok(outcome);
    }
    let in_flight = in_flight_count(&assignment);
    let budget_blocked = budget_blocked(&assignment, usage, &mut outcome);
    if budget_blocked || in_flight >= assignment.max_concurrent as usize {
        if in_flight >= assignment.max_concurrent as usize {
            outcome
                .notes
                .push("Concurrency bound reached; waiting for runs to resolve.".to_owned());
        }
        return Ok(outcome);
    }

    if let Some(reason) = goal_admission_blocker(store_path, &assignment) {
        outcome.notes.push(reason);
        return Ok(outcome);
    }

    // 3. Observe CI. Re-launch an existing queued record first (a previous
    // launch failed and was retried), otherwise schedule a new one.
    let head =
        check_source.failing_head(repository, &assignment.branch, &assignment.workflow_filter)?;
    let Some(head) = head else {
        return Ok(outcome);
    };
    let event_key = format!("{}:{}", head.event_key, head.sha);
    if assignment.dispatches.iter().any(|dispatch| {
        dispatch.event_key == event_key
            && dispatch.state == (DispatchState::Resolved { succeeded: true })
    }) {
        outcome
            .notes
            .push(format!("Already completed a repair for {event_key}."));
        return Ok(outcome);
    }
    let active_for_key = assignment.dispatches.iter().any(|dispatch| {
        dispatch.event_key == event_key
            && matches!(
                dispatch.state,
                DispatchState::Queued | DispatchState::Dispatched
            )
    });
    let queued_for_key = assignment
        .dispatches
        .iter()
        .any(|dispatch| dispatch.event_key == event_key && dispatch.state == DispatchState::Queued);
    if queued_for_key {
        launch(
            store_path,
            repository_path,
            dispatcher,
            assignment_id,
            &event_key,
            now,
            &mut outcome,
        )?;
        return Ok(outcome);
    }
    if active_for_key {
        outcome
            .notes
            .push(format!("Already active for {event_key}."));
        return Ok(outcome);
    }
    let attempts_for_revision = assignment
        .dispatches
        .iter()
        .filter(|dispatch| dispatch.revision == head.sha)
        .count() as u32;
    if attempts_for_revision > assignment.max_retries_per_revision {
        outcome.notes.push(format!(
            "Revision {} already reached the retry bound; not dispatching again.",
            head.sha
        ));
        return Ok(outcome);
    }
    assignments::schedule_dispatch(store_path, assignment_id, &event_key, &head.sha, now)?;
    outcome.notes.push(format!(
        "Scheduled repair for {} ({workflow}).",
        head.sha,
        workflow = head.workflow
    ));
    outcome.scheduled.push(event_key.clone());

    // 4. Launch one queued dispatch.
    launch(
        store_path,
        repository_path,
        dispatcher,
        assignment_id,
        &event_key,
        now,
        &mut outcome,
    )?;
    Ok(outcome)
}

fn goal_admission_blocker(store_path: &Path, assignment: &Assignment) -> Option<String> {
    fn check(store_path: &Path, goal_id: &str) -> Result<(), String> {
        use crate::{goals, usage_ledger, work_items};
        let goals = goals::list(&store_path.with_file_name(goals::GOALS_FILE))?;
        let goal = goals
            .iter()
            .find(|goal| goal.id == goal_id)
            .ok_or("The linked goal is unavailable.")?;
        if goal.status != goals::GoalStatus::Active || !goals::dependencies_complete(&goals, goal) {
            return Err("The linked goal is inactive or has unfinished dependencies.".to_owned());
        }
        let Some(budget) = goal.budget_tokens else {
            return Ok(());
        };
        let totals =
            usage_ledger::tokens_by_thread(&store_path.with_file_name(usage_ledger::LEDGER_FILE))?;
        let items = work_items::list_for_goal(
            &store_path.with_file_name(work_items::WORK_ITEMS_FILE),
            goal_id,
        )
        .map_err(|error| error.to_string())?;
        let mut spent = 0u64;
        for item in items {
            let tokens = totals.get(&(item.workspace_id, item.thread_id)).ok_or(
                "The goal’s usage is incomplete; new runs are held under its token budget.",
            )?;
            spent = spent.saturating_add(*tokens);
        }
        if spent >= budget {
            return Err(
                "The goal reached its observed token budget; new runs are held.".to_owned(),
            );
        }
        Ok(())
    }
    check(store_path, assignment.goal_id.as_deref()?).err()
}

/// Launches the oldest queued dispatch of an assignment.
pub(crate) fn launch(
    store_path: &Path,
    repository_path: &str,
    dispatcher: &mut dyn Dispatcher,
    assignment_id: &str,
    event_key: &str,
    now: u64,
    outcome: &mut TickOutcome,
) -> Result<(), String> {
    let Some(assignment) = assignments::get(store_path, assignment_id)? else {
        return Ok(());
    };
    let Some(queued) = assignment
        .dispatches
        .iter()
        .find(|dispatch| dispatch.event_key == event_key && dispatch.state == DispatchState::Queued)
        .cloned()
    else {
        return Ok(());
    };
    let attempts = queued.attempts + 1;
    // Mark Dispatched with a lease before launching so a concurrent tick
    // cannot double-launch.
    assignments::mutate_dispatch(store_path, assignment_id, event_key, |dispatch| {
        dispatch.attempts = attempts;
        dispatch.last_attempt_at_ms = Some(now);
        dispatch.state = DispatchState::Dispatched;
        dispatch.lease_expires_ms = Some(now + LEASE_MS);
    })?;
    let prompt = compose_prompt(&assignment, &queued.revision);
    match dispatcher.dispatch(
        repository_path,
        &prompt,
        &assignment.acceptance,
        &assignment.owner,
        &queued.revision,
        assignment.goal_id.as_deref(),
    ) {
        Ok(run) => {
            assignments::mutate_dispatch(store_path, assignment_id, event_key, |dispatch| {
                dispatch.isolated_workspace_id = Some(run.isolated_workspace_id);
                dispatch.thread_id = Some(run.thread_id);
                dispatch.work_item_id = Some(run.work_item_id);
                dispatch.error = None;
            })?;
            outcome.dispatched.push(event_key.to_owned());
        }
        Err(error) => {
            let exhausted = attempts > assignment.max_retries_per_revision;
            assignments::mutate_dispatch(store_path, assignment_id, event_key, |dispatch| {
                dispatch.error = Some(error.clone());
                if exhausted {
                    dispatch.state = DispatchState::Exhausted;
                } else {
                    dispatch.state = DispatchState::Queued;
                    dispatch.lease_expires_ms = None;
                }
            })?;
            if exhausted {
                escalate(store_path, assignment_id)?;
                outcome.exhausted.push(event_key.to_owned());
            }
            outcome.notes.push(format!("Dispatch failed: {error}"));
        }
    }
    Ok(())
}

/// Marks escalated after repeated failures; an operator resumes.
fn escalate(store_path: &Path, assignment_id: &str) -> Result<(), String> {
    assignments::set_escalated(store_path, assignment_id, true).map(|_| ())
}

fn compose_prompt(assignment: &Assignment, revision: &str) -> String {
    let mut prompt = String::new();
    prompt.push_str(&assignment.prompt);
    prompt.push_str("\n\nCaret assignment notes:\n");
    prompt.push_str(&format!(
        "- The failing revision under repair is {revision}.\n"
    ));
    prompt.push_str(&format!(
        "- Acceptance criteria: {}\n",
        assignment.acceptance
    ));
    prompt.push_str(
        "- Work on the isolated checkout you were given, commit your changes, and summarize \
         what you changed.\n",
    );
    if !assignment.memory.is_empty() {
        prompt.push_str("\nNotes from previous runs (oldest first):\n");
        for note in &assignment.memory {
            prompt.push_str(&format!("- {}\n", note.text));
        }
    }
    prompt
}

fn in_flight_count(assignment: &Assignment) -> usize {
    assignment
        .dispatches
        .iter()
        .filter(|dispatch| matches!(dispatch.state, DispatchState::Dispatched))
        .count()
}

fn budget_blocked(
    assignment: &Assignment,
    usage: &mut dyn UsageSource,
    outcome: &mut TickOutcome,
) -> bool {
    let Some(budget) = assignment.token_budget else {
        return false;
    };
    for dispatch in &assignment.dispatches {
        let Some(workspace) = &dispatch.isolated_workspace_id else {
            continue;
        };
        match usage.tokens_for(workspace) {
            Some(tokens) if tokens > budget => {
                outcome.notes.push(format!(
                    "Run {} spent {tokens} tokens over the {budget} budget; not dispatching more.",
                    dispatch.event_key
                ));
                return true;
            }
            Some(_) => {}
            None => outcome.notes.push(format!(
                "Usage for {} is unknown; budget admission counts it as not yet measured.",
                dispatch.event_key
            )),
        }
    }
    false
}

/// Reconciles Dispatched records against the run state source.
fn reconcile(
    assignment: &Assignment,
    store_path: &Path,
    run_state: &mut dyn RunStateSource,
    now: u64,
    outcome: &mut TickOutcome,
) -> Result<(), String> {
    let records: Vec<DispatchRecord> = assignment
        .dispatches
        .iter()
        .filter(|dispatch| dispatch.state == DispatchState::Dispatched)
        .cloned()
        .collect();
    for record in records {
        let (Some(workspace), Some(thread)) = (&record.isolated_workspace_id, &record.thread_id)
        else {
            // The launch may have succeeded before the process lost its link.
            // Require operator reconciliation before trying another repair.
            if record.lease_expires_ms.is_some_and(|expires| expires > now) {
                continue;
            }
            escalate(store_path, &assignment.id)?;
            resolve(
                store_path,
                assignment.id.as_str(),
                &record,
                false,
                Some("The dispatch lost its run identity.".to_owned()),
                now,
                outcome,
            )?;
            continue;
        };
        match run_state.observation(workspace, thread) {
            RunObservation::Finished => {
                resolve(
                    store_path,
                    assignment.id.as_str(),
                    &record,
                    true,
                    None,
                    now,
                    outcome,
                )?;
            }
            RunObservation::Failed => {
                resolve(
                    store_path,
                    assignment.id.as_str(),
                    &record,
                    false,
                    Some("The agent run failed.".to_owned()),
                    now,
                    outcome,
                )?;
            }
            RunObservation::Unknown => {
                let expired = record.lease_expires_ms.is_none_or(|expires| expires <= now);
                if expired {
                    escalate(store_path, &assignment.id)?;
                    resolve(
                        store_path,
                        assignment.id.as_str(),
                        &record,
                        false,
                        Some("Run state unknown and the lease expired.".to_owned()),
                        now,
                        outcome,
                    )?;
                }
            }
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn resolve(
    store_path: &Path,
    assignment_id: &str,
    record: &DispatchRecord,
    succeeded: bool,
    error: Option<String>,
    now: u64,
    outcome: &mut TickOutcome,
) -> Result<(), String> {
    assignments::mutate_dispatch(store_path, assignment_id, &record.event_key, |dispatch| {
        dispatch.state = DispatchState::Resolved { succeeded };
        dispatch.error = error.clone();
        dispatch.lease_expires_ms = None;
        let _ = now;
    })?;
    outcome.resolved.push(ResolvedDispatch {
        event_key: record.event_key.clone(),
        succeeded,
    });
    if !succeeded {
        let Some(assignment) = assignments::get(store_path, assignment_id)? else {
            return Ok(());
        };
        let total = assignment
            .dispatches
            .iter()
            .filter(|dispatch| dispatch.revision == record.revision)
            .count() as u32;
        if total > assignment.max_retries_per_revision {
            assignments::set_escalated(store_path, assignment_id, true)?;
            outcome.exhausted.push(format!(
                "{} (revision {})",
                record.event_key, record.revision
            ));
        }
    }
    Ok(())
}

/// GitHub check runs through the `gh` CLI, bounded like the manual evidence path.
pub(crate) struct GitHubCheckSource {
    pub timeout_secs: u64,
}

impl GitHubCheckSource {
    fn run_gh(&self, args: &[&str]) -> Result<String, String> {
        use std::process::{Command, Stdio};
        let child = Command::new("gh")
            .env("PATH", crate::cursor_sdk_sidecar::desktop_tool_path()?)
            .args(["api", "--hostname", "github.com", "--method", "GET"])
            .args(args)
            .env("GH_PROMPT_DISABLED", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| {
                "Could not start the GitHub CLI. Install gh and sign in with gh auth login."
                    .to_owned()
            })?;
        let (sender, receiver) = std::sync::mpsc::channel();
        let _ = std::thread::spawn(move || {
            let _ = sender.send(child.wait_with_output());
        });
        let output = receiver
            .recv_timeout(std::time::Duration::from_secs(self.timeout_secs))
            .map_err(|_| "GitHub check retrieval timed out.")?
            .map_err(|_| "GitHub check retrieval failed.")?;
        if !output.status.success() {
            return Err(
                "GitHub check retrieval failed. Verify gh authentication, repository read \
                 access, and that the branch is on GitHub."
                    .to_owned(),
            );
        }
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }

    fn head_sha(&self, repository: &str, branch: &str) -> Result<String, String> {
        let branch = branch.trim().to_owned();
        let branch = if branch.is_empty() {
            // Resolve the repository's default branch.
            let text = self.run_gh(&[&format!("repos/{repository}")])?;
            let value: serde_json::Value = serde_json::from_str(&text)
                .map_err(|_| "GitHub returned an unreadable repository response.".to_owned())?;
            value
                .get("default_branch")
                .and_then(Value::as_str)
                .unwrap_or("main")
                .to_owned()
        } else {
            branch
        };
        let text = self.run_gh(&[&format!("repos/{repository}/commits/{branch}")])?;
        let value: serde_json::Value = serde_json::from_str(&text)
            .map_err(|_| "GitHub returned an unreadable commit response.".to_owned())?;
        value
            .get("sha")
            .and_then(|sha| sha.as_str())
            .map(str::to_owned)
            .ok_or_else(|| "GitHub did not report the branch head.".to_owned())
    }
}

#[derive(Deserialize)]
struct CheckRunRow {
    id: u64,
    name: String,
    status: String,
    conclusion: Option<String>,
}

#[derive(Deserialize)]
struct CheckPage {
    total_count: usize,
    check_runs: Vec<CheckRunRow>,
}

impl CheckSource for GitHubCheckSource {
    fn failing_head(
        &mut self,
        repository: &str,
        branch: &str,
        workflow_filter: &str,
    ) -> Result<Option<FailingHead>, String> {
        let sha = self.head_sha(repository, branch.trim())?;
        let mut checks: Vec<CheckRunRow> = Vec::new();
        let mut total = 1usize;
        let mut page = 1usize;
        const PAGE_SIZE: usize = 100;
        const MAX_PAGES: usize = 3;
        while checks.len() < total && page <= MAX_PAGES {
            let text = self.run_gh(&[&format!(
                "repos/{repository}/commits/{sha}/check-runs?filter=latest&per_page={PAGE_SIZE}&page={page}"
            )])?;
            let value: CheckPage = serde_json::from_str(&text)
                .map_err(|_| "GitHub returned an unreadable check response.".to_owned())?;
            total = value.total_count;
            checks.extend(value.check_runs);
            page += 1;
        }
        let failing = checks
            .into_iter()
            .filter(|check| {
                check.status == "completed"
                    && !matches!(
                        check.conclusion.as_deref(),
                        Some("success") | Some("skipped") | Some("neutral")
                    )
            })
            .filter(|check| {
                workflow_filter.is_empty()
                    || check
                        .name
                        .to_ascii_lowercase()
                        .starts_with(&workflow_filter.to_ascii_lowercase())
            })
            .min_by_key(|check| check.id);
        Ok(failing.map(|check| FailingHead {
            sha,
            event_key: format!("check-run:{}", check.id),
            workflow: check.name,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assignments::{save, AssignmentInput, ASSIGNMENTS_FILE};
    use serde_json::json;
    use std::collections::BTreeMap;

    fn assignment_input() -> AssignmentInput {
        serde_json::from_value(json!({
            "name": "Repair CI",
            "workspaceId": "w1",
            "branch": "main",
            "workflowFilter": "test",
            "prompt": "Fix the failing tests.",
            "owner": "Maintainer",
            "acceptance": "CI passes.",
            "maxConcurrent": 1,
            "maxRetriesPerRevision": 1,
            "tokenBudget": null
        }))
        .unwrap()
    }

    struct FixedSource(Option<FailingHead>);

    impl CheckSource for FixedSource {
        fn failing_head(
            &mut self,
            _: &str,
            _: &str,
            _: &str,
        ) -> Result<Option<FailingHead>, String> {
            Ok(self.0.clone())
        }
    }

    struct RecordingDispatcher {
        runs: Vec<(String, String)>,
        fail_times: u32,
    }

    impl RecordingDispatcher {
        fn new(fail_times: u32) -> Self {
            Self {
                runs: Vec::new(),
                fail_times,
            }
        }
    }

    impl Dispatcher for RecordingDispatcher {
        fn dispatch(
            &mut self,
            repository_path: &str,
            prompt: &str,
            _acceptance: &str,
            _owner: &str,
            revision: &str,
            _goal_id: Option<&str>,
        ) -> Result<DispatchedRun, String> {
            if self.fail_times > 0 {
                self.fail_times -= 1;
                return Err("launch failed".to_owned());
            }
            let id = format!("run-{}", self.runs.len() + 1);
            self.runs.push((prompt.to_owned(), revision.to_owned()));
            let _ = repository_path;
            Ok(DispatchedRun {
                isolated_workspace_id: format!("iso-{id}"),
                thread_id: id.clone(),
                work_item_id: format!("wi-{id}"),
            })
        }
    }

    struct TableRunState(BTreeMap<(String, String), RunObservation>);

    impl RunStateSource for TableRunState {
        fn observation(&mut self, workspace_id: &str, thread_id: &str) -> RunObservation {
            self.0
                .get(&(workspace_id.to_owned(), thread_id.to_owned()))
                .copied()
                .unwrap_or(RunObservation::Unknown)
        }
    }

    struct TableUsage(BTreeMap<String, u64>);

    impl UsageSource for TableUsage {
        fn tokens_for(&mut self, workspace_id: &str) -> Option<u64> {
            self.0.get(workspace_id).copied()
        }
    }

    fn store(dir: &tempfile::TempDir) -> std::path::PathBuf {
        let path = dir.path().join(ASSIGNMENTS_FILE);
        save(&path, |_: &str| true, assignment_input()).unwrap();
        path
    }

    fn failing() -> FailingHead {
        FailingHead {
            sha: "abc123".to_owned(),
            event_key: "check-run:7".to_owned(),
            workflow: "test".to_owned(),
        }
    }

    fn tick_once(
        store_path: &Path,
        source: &mut dyn CheckSource,
        dispatcher: &mut dyn Dispatcher,
        run_state: &mut dyn RunStateSource,
        usage: &mut dyn UsageSource,
    ) -> TickOutcome {
        tick(
            store_path,
            "owner/repo",
            "/repo",
            source,
            dispatcher,
            run_state,
            usage,
            assignments::list(store_path).unwrap()[0].id.as_str(),
            1_000,
        )
        .unwrap()
    }

    #[test]
    fn schedules_and_launches_once_for_a_duplicate_event() {
        let dir = tempfile::tempdir().unwrap();
        let path = store(&dir);
        let mut source = FixedSource(Some(failing()));
        let mut dispatcher = RecordingDispatcher::new(0);
        let mut run_state = TableRunState(BTreeMap::new());
        let mut usage = TableUsage(BTreeMap::new());

        let first = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert_eq!(first.dispatched.len(), 1);
        assert_eq!(dispatcher.runs.len(), 1);
        // The same event again dispatches nothing new: the run is in flight
        // and the concurrency bound holds the queue.
        let second = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert!(second.dispatched.is_empty());
        assert!(
            second
                .notes
                .iter()
                .any(|note| note.contains("Concurrency bound")
                    || note.contains("Already dispatched")),
            "notes: {:?}",
            second.notes
        );
        assert_eq!(dispatcher.runs.len(), 1);
    }

    #[test]
    fn a_failing_run_resolves_then_a_retry_runs_and_the_revision_bound_stops_a_third() {
        let dir = tempfile::tempdir().unwrap();
        let path = store(&dir);
        let mut source = FixedSource(Some(failing()));
        let mut dispatcher = RecordingDispatcher::new(0);
        let mut run_state = TableRunState(BTreeMap::new());
        let mut usage = TableUsage(BTreeMap::new());
        tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        let assignment = &assignments::list(&path).unwrap()[0];
        let (workspace, thread) = (
            assignment.dispatches[0]
                .isolated_workspace_id
                .clone()
                .unwrap(),
            assignment.dispatches[0].thread_id.clone().unwrap(),
        );
        // The run failed.
        run_state
            .0
            .insert((workspace, thread), RunObservation::Failed);
        let reconciled = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert_eq!(reconciled.resolved.len(), 1);
        assert!(!reconciled.resolved[0].succeeded);
        // The retry launches in the same tick: one dispatch used, bound 1.
        assert_eq!(reconciled.dispatched.len(), 1);
        assert_eq!(dispatcher.runs.len(), 2);
        let retry_record = assignments::list(&path).unwrap()[0]
            .dispatches
            .iter()
            .find(|dispatch| dispatch.state == DispatchState::Dispatched)
            .cloned()
            .unwrap();
        run_state.0.insert(
            (
                retry_record.isolated_workspace_id.clone().unwrap(),
                retry_record.thread_id.clone().unwrap(),
            ),
            RunObservation::Failed,
        );
        // Resolve the retry; two failed runs for the same revision exceed
        // the retry bound, so the assignment escalates and stops trying.
        let outcome = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert_eq!(outcome.resolved.len(), 1);
        assert!(outcome.dispatched.is_empty());
        assert!(outcome.notes.iter().any(|note| note.contains("Escalated")));
        assert!(assignments::list(&path).unwrap()[0].escalated);
        assert_eq!(assignments::list(&path).unwrap()[0].dispatches.len(), 2);
    }

    #[test]
    fn launch_failures_are_retried_then_escalate_and_stop_dispatching() {
        let dir = tempfile::tempdir().unwrap();
        let path = store(&dir);
        // max_retries_per_revision = 1 → attempts allowed = bound + 1 = 2.
        let mut source = FixedSource(Some(failing()));
        let mut dispatcher = RecordingDispatcher::new(2);
        let mut run_state = TableRunState(BTreeMap::new());
        let mut usage = TableUsage(BTreeMap::new());
        let first = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert_eq!(first.dispatched.len(), 0, "first launch fails");
        assert!(first
            .notes
            .iter()
            .any(|note| note.contains("Dispatch failed")));
        let second = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert_eq!(second.dispatched.len(), 0, "retry also fails");
        assert_eq!(second.exhausted.len(), 1, "exhausted after the retry bound");
        let assignment = &assignments::list(&path).unwrap()[0];
        assert!(assignment.escalated);
        let third = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert!(third.dispatched.is_empty());
        assert!(third.notes.iter().any(|note| note.contains("Escalated")));
        // Resuming clears escalation. A NEW provider event (a re-run of CI)
        // retries the revision within the revision bound.
        assignments::set_paused(&path, &assignment.id, false).unwrap();
        dispatcher.fail_times = 0;
        source.0 = Some(FailingHead {
            sha: "abc123".to_owned(),
            event_key: "check-run:8".to_owned(),
            workflow: "test".to_owned(),
        });
        let fourth = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert_eq!(fourth.dispatched.len(), 1);
    }

    #[test]
    fn pause_blocks_new_dispatches_but_reconciliation_continues() {
        let dir = tempfile::tempdir().unwrap();
        let path = store(&dir);
        let mut source = FixedSource(Some(failing()));
        let mut dispatcher = RecordingDispatcher::new(0);
        let mut run_state = TableRunState(BTreeMap::new());
        let mut usage = TableUsage(BTreeMap::new());
        tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        let assignment = assignments::list(&path).unwrap().remove(0);
        let (workspace, thread) = (
            assignment.dispatches[0]
                .isolated_workspace_id
                .clone()
                .unwrap(),
            assignment.dispatches[0].thread_id.clone().unwrap(),
        );
        run_state
            .0
            .insert((workspace, thread), RunObservation::Finished);
        assignments::set_paused(&path, &assignment.id, true).unwrap();
        let outcome = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert_eq!(outcome.resolved.len(), 1, "reconciles while paused");
        assert!(outcome.dispatched.is_empty());
        assert!(outcome.notes.iter().any(|note| note.contains("Paused")));
    }

    #[test]
    fn an_expired_lease_with_unknown_state_resolves_as_failed() {
        let dir = tempfile::tempdir().unwrap();
        let path = store(&dir);
        let mut source = FixedSource(Some(failing()));
        let mut dispatcher = RecordingDispatcher::new(0);
        let mut run_state = TableRunState(BTreeMap::new());
        let mut usage = TableUsage(BTreeMap::new());
        tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        // No observation recorded; advance the clock far past the lease.
        let assignment = assignments::list(&path).unwrap().remove(0);
        let late = tick_at(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
            1_000 + 31 * 60 * 1000,
        );
        assert!(late.resolved.iter().any(|resolved| !resolved.succeeded));
        assert!(late.dispatched.is_empty());
        assert!(assignments::list(&path).unwrap()[0].escalated);
        assert_eq!(
            assignments::list(&path).unwrap().remove(0).id,
            assignment.id
        );
    }

    fn tick_at(
        store_path: &Path,
        source: &mut dyn CheckSource,
        dispatcher: &mut dyn Dispatcher,
        run_state: &mut dyn RunStateSource,
        usage: &mut dyn UsageSource,
        now: u64,
    ) -> TickOutcome {
        tick(
            store_path,
            "owner/repo",
            "/repo",
            source,
            dispatcher,
            run_state,
            usage,
            assignments::list(store_path).unwrap()[0].id.as_str(),
            now,
        )
        .unwrap()
    }

    #[test]
    fn budget_exhaustion_blocks_dispatch_and_reports_unknown_usage() {
        let dir = tempfile::tempdir().unwrap();
        let path = store(&dir);
        {
            let mut document =
                serde_json::from_slice::<serde_json::Value>(&std::fs::read(&path).unwrap())
                    .unwrap();
            document["assignments"][0]["tokenBudget"] = json!(1_000);
            std::fs::write(&path, serde_json::to_vec(&document).unwrap()).unwrap();
        }
        let mut source = FixedSource(Some(failing()));
        let mut dispatcher = RecordingDispatcher::new(0);
        let mut run_state = TableRunState(BTreeMap::new());
        let mut usage = TableUsage(BTreeMap::new());
        let outcome = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert_eq!(
            outcome.dispatched.len(),
            1,
            "no spend yet, first run allowed"
        );
        // Over budget after the run recorded usage.
        let assignment = assignments::list(&path).unwrap().remove(0);
        let workspace = assignment.dispatches[0]
            .isolated_workspace_id
            .clone()
            .unwrap();
        usage.0.insert(workspace, 1_500);
        let outcome = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert!(outcome.dispatched.is_empty());
        assert!(outcome
            .notes
            .iter()
            .any(|note| note.contains("over the 1000 budget")));
        // Unknown usage is reported, not counted as zero or as exhaustion.
        usage.0.clear();
        let outcome = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert!(outcome.notes.iter().any(|note| note.contains("Usage for")));
    }

    #[test]
    fn the_prompt_carries_revision_acceptance_and_memory() {
        let dir = tempfile::tempdir().unwrap();
        let path = store(&dir);
        let mut source = FixedSource(Some(failing()));
        let mut dispatcher = RecordingDispatcher::new(0);
        let mut run_state = TableRunState(BTreeMap::new());
        let mut usage = TableUsage(BTreeMap::new());
        let assignment = assignments::list(&path).unwrap().remove(0);
        assignments::append_memory(&path, &assignment.id, 1, "Maintainer", "Run bun test first")
            .unwrap();
        let outcome = tick_once(
            &path,
            &mut source,
            &mut dispatcher,
            &mut run_state,
            &mut usage,
        );
        assert_eq!(outcome.dispatched.len(), 1);
        let (prompt, revision) = dispatcher.runs.remove(0);
        assert_eq!(revision, "abc123");
        assert!(prompt.contains("Fix the failing tests."));
        assert!(prompt.contains("abc123"));
        assert!(prompt.contains("CI passes."));
        assert!(prompt.contains("Run bun test first"));
    }
}
