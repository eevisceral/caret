//! The strategy snapshot: the aggregation behind "watch the stats".
//!
//! One command answers, per goal and per department (workspace):
//! - shipped: accepted candidates (evidence-backed by definition)
//! - spent: tokens across the goal's linked threads, or the department's
//!   whole usage; a missing measurement is `unknown`, never zero
//! - stuck: unresolved runs, candidates awaiting decision, escalated
//!   assignments — each with the reason stated
//! - progression: the operator's evidence-based rank (personal bests, no
//!   leaderboards)
//!
//! Every number here is an outcome or a state, never an activity count
//! (game-loop-roadmap §6B metric-gaming fence).

use crate::assignments::{self, DispatchState, ASSIGNMENTS_FILE};
use crate::goals::{self, Goal, GoalStatus, GOALS_FILE};
use crate::outcome_ledger::{self, OutcomeEvent, OUTCOME_LEDGER_FILE};
use crate::run_journal::RunJournal;
use crate::usage_ledger::{self, LEDGER_FILE};
use crate::work_items::{self, WORK_ITEMS_FILE};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

const STUCK_RUN_MS: u64 = 45 * 60 * 1000;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StrategySnapshot {
    pub(crate) generated_at_ms: u64,
    pub(crate) goals: Vec<GoalView>,
    pub(crate) departments: Vec<DepartmentView>,
    pub(crate) recent_events: Vec<OutcomeEvent>,
    pub(crate) progression: Progression,
    /// One-line honesty note for unknown data, shown verbatim in the HUD.
    pub(crate) unknown_notes: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GoalView {
    pub(crate) goal: Goal,
    pub(crate) shipped: u32,
    pub(crate) declined: u32,
    pub(crate) tokens: Option<u64>,
    pub(crate) stuck: Vec<StuckReason>,
    pub(crate) linked_work_items: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StuckReason {
    pub(crate) thread_id: String,
    pub(crate) reason: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DepartmentView {
    pub(crate) workspace_id: String,
    pub(crate) name: String,
    /// Designated bot-run department (operator set it in the context menu).
    pub(crate) designated: bool,
    pub(crate) shipped: u32,
    pub(crate) stuck: usize,
    pub(crate) open_candidates: usize,
    pub(crate) escalated_assignments: usize,
    /// Tokens across the department; absent when nothing was measured.
    pub(crate) tokens: Option<u64>,
    pub(crate) active_goals: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Progression {
    pub(crate) rank: &'static str,
    pub(crate) next_rank: Option<&'static str>,
    pub(crate) next_requirement: Option<&'static str>,
    pub(crate) evidence: BTreeMap<String, u64>,
}

/// What the stores say, resolved once per snapshot.
pub(crate) struct Stores {
    pub(crate) app_data: PathBuf,
}

impl Stores {
    fn path(&self, file: &str) -> PathBuf {
        self.app_data.join(file)
    }

    pub(crate) fn outcome_ledger_path(&self) -> PathBuf {
        self.path(OUTCOME_LEDGER_FILE)
    }

    pub(crate) fn run_journal(&self) -> RunJournal {
        RunJournal(self.path("run-journal.json"))
    }
}

/// Aggregates everything the HUD shows. Workspace names come from the
/// caller (the workspace map); a workspace referenced by a store but not on
/// the map still appears, labeled by ID.
pub(crate) fn snapshot(
    stores: &Stores,
    workspace_names: &HashMap<String, String>,
    designated_departments: &HashSet<String>,
    now_ms: u64,
) -> Result<StrategySnapshot, String> {
    let goals = goals::list(&stores.path(GOALS_FILE))?;
    let assignments = assignments::list(&stores.path(ASSIGNMENTS_FILE))?;
    let usage = usage_ledger::summarize(&stores.path(LEDGER_FILE))?;
    let usage_by_thread = usage_ledger::tokens_by_thread(&stores.path(LEDGER_FILE))?;
    let ledger_path = stores.outcome_ledger_path();

    // Thread → workspace → goal links from the work item store.
    let work_items = all_work_items(&stores.path(WORK_ITEMS_FILE))?;
    let mut thread_workspace: HashMap<String, String> = HashMap::new();
    let mut goal_threads: HashMap<String, Vec<(String, String)>> = HashMap::new();
    for item in &work_items {
        thread_workspace.insert(item.thread_id.clone(), item.workspace_id.clone());
        if let Some(goal_id) = &item.goal_id {
            goal_threads
                .entry(goal_id.clone())
                .or_default()
                .push((item.workspace_id.clone(), item.thread_id.clone()));
        }
    }

    // Outcome counts per goal and workspace, plus recent notables.
    let events = outcome_ledger::load(&ledger_path)?;
    let mut goal_shipped: HashMap<String, u32> = HashMap::new();
    let mut goal_declined: HashMap<String, u32> = HashMap::new();
    let mut dept_shipped: HashMap<String, u32> = HashMap::new();
    let mut accepted_threads: HashSet<(String, String)> = HashSet::new();
    for event in &events.events {
        match event.kind {
            crate::outcome_ledger::OutcomeKind::CandidateAccepted => {
                *dept_shipped.entry(event.workspace_id.clone()).or_default() += 1;
                accepted_threads.insert((
                    event.workspace_id.clone(),
                    event.thread_id.clone().unwrap_or_default(),
                ));
                if let Some(goal_id) = &event.goal_id {
                    *goal_shipped.entry(goal_id.clone()).or_default() += 1;
                }
            }
            crate::outcome_ledger::OutcomeKind::CandidateDeclined => {
                if let Some(goal_id) = &event.goal_id {
                    *goal_declined.entry(goal_id.clone()).or_default() += 1;
                }
            }
            _ => {}
        }
    }
    let recent_events = {
        let mut recent =
            outcome_ledger::recent(&ledger_path, 30, Some(crate::outcome_ledger::Tier::Medium))?;
        recent.reverse(); // oldest → newest for a scroll
        recent
    };

    // Stuck derivation: honest reasons, per thread.
    let journal = stores.run_journal();
    let stuck_by_workspace =
        stuck_threads(&work_items, &journal, &assignments, &events.events, now_ms)?;

    let mut unknown_notes = Vec::new();
    let mut goal_views = Vec::new();
    for goal in &goals {
        let threads = goal_threads.get(&goal.id).cloned().unwrap_or_default();
        let tokens = threads
            .iter()
            .map(|thread| usage_by_thread.get(thread).copied())
            .try_fold(0u64, |total, value| {
                value.map(|tokens| total.saturating_add(tokens))
            })
            .filter(|_| !threads.is_empty());
        if tokens.is_none() && !threads.is_empty() {
            unknown_notes.push(format!(
                "Token usage for goal “{}” is incomplete.",
                goal.title
            ));
        }
        let mut stuck: Vec<StuckReason> = Vec::new();
        for (workspace, thread) in &threads {
            for reason in stuck_by_workspace.get(workspace).into_iter().flatten() {
                if &reason.thread_id == thread {
                    stuck.push(StuckReason {
                        thread_id: thread.clone(),
                        reason: reason.reason.clone(),
                    });
                }
            }
        }
        let linked = threads.len();
        let shipped = *goal_shipped.get(&goal.id).unwrap_or(&0);
        let declined = *goal_declined.get(&goal.id).unwrap_or(&0);
        let mut view_goal = goal.clone();
        if shipped >= goal.min_accepted
            && goal.status == GoalStatus::Active
            && goals::dependencies_complete(&goals, goal)
        {
            // Evidence met: reflect completion in the view; the store
            // transition is recorded by the acceptance path.
            view_goal.status = GoalStatus::Completed;
        }
        goal_views.push(GoalView {
            goal: view_goal,
            shipped,
            declined,
            tokens,
            stuck,
            linked_work_items: linked,
        });
    }

    // Departments: every workspace that appears anywhere.
    let mut workspace_ids: Vec<String> = workspace_names.keys().cloned().collect();
    for item in &work_items {
        if !workspace_ids.contains(&item.workspace_id) {
            workspace_ids.push(item.workspace_id.clone());
        }
    }
    workspace_ids.sort();
    let mut departments = Vec::new();
    for workspace_id in &workspace_ids {
        let mut stuck = 0usize;
        if let Some(reasons) = stuck_by_workspace.get(workspace_id) {
            stuck = reasons.len();
        }
        let open_candidates = work_items
            .iter()
            .filter(|item| &item.workspace_id == workspace_id)
            .filter_map(|item| item.candidates.last())
            .filter(|candidate| candidate.decision.is_none())
            .count();
        let escalated = assignments
            .iter()
            .filter(|assignment| assignment.workspace_id == *workspace_id && assignment.escalated)
            .count();
        let active_goals = goals
            .iter()
            .filter(|goal| goal.workspace_id == *workspace_id && goal.status == GoalStatus::Active)
            .count();
        let tokens = usage.get(workspace_id).map(|summary| summary.total_tokens);
        if tokens.is_none() {
            let has_activity = work_items
                .iter()
                .any(|item| &item.workspace_id == workspace_id);
            if has_activity {
                unknown_notes.push(format!(
                    "Token spend for {} is unknown: the runtime has not reported usage yet. \
                     Unknown is shown as unknown, never zero.",
                    workspace_names
                        .get(workspace_id)
                        .map(String::as_str)
                        .unwrap_or(workspace_id)
                ));
            }
        }
        departments.push(DepartmentView {
            workspace_id: workspace_id.clone(),
            designated: designated_departments.contains(workspace_id),
            name: workspace_names
                .get(workspace_id)
                .cloned()
                .unwrap_or_else(|| workspace_id.chars().take(8).collect()),
            shipped: *dept_shipped.get(workspace_id).unwrap_or(&0),
            stuck,
            open_candidates,
            escalated_assignments: escalated,
            tokens,
            active_goals,
        });
    }

    let progression = progression(stores, now_ms)?;
    Ok(StrategySnapshot {
        generated_at_ms: now_ms,
        goals: goal_views,
        departments,
        recent_events,
        progression,
        unknown_notes,
    })
}

/// A markdown briefing for handoff: what shipped, evidence, open blockers,
/// decision history. The artifact a second maintainer reads to take over.
pub(crate) fn goal_briefing(snapshot: &StrategySnapshot, goal_id: &str) -> Result<String, String> {
    let goal_view = snapshot
        .goals
        .iter()
        .find(|view| view.goal.id == goal_id)
        .ok_or("No goal with this ID in the snapshot.")?;
    let goal = &goal_view.goal;
    let department = snapshot
        .departments
        .iter()
        .find(|department| department.workspace_id == goal.workspace_id);
    let mut out = String::new();
    out.push_str(&format!("# Goal briefing — {}\n\n", goal.title));
    out.push_str(&format!("- Owner: {}\n", goal.owner));
    out.push_str(&format!(
        "- Department: {}\n",
        department
            .map(|d| d.name.as_str())
            .unwrap_or(&goal.workspace_id)
    ));
    out.push_str(&format!("- Status: {:?}\n", goal.status).to_lowercase());
    out.push_str(&format!(
        "- Evidence: {}/{} accepted candidates ({} declined)\n",
        goal_view.shipped, goal.min_accepted, goal_view.declined
    ));
    match goal_view.tokens {
        Some(tokens) => out.push_str(&format!("- Token spend (department total): {tokens}\n")),
        None => out.push_str("- Token spend: unknown (runtime has not reported usage)\n"),
    }
    out.push_str(&format!(
        "- Linked work items: {}\n\n",
        goal_view.linked_work_items
    ));
    out.push_str(&format!("## Outcome statement\n\n{}\n\n", goal.outcome));
    if goal_view.stuck.is_empty() {
        out.push_str("## Open blockers\n\nNone right now.\n\n");
    } else {
        out.push_str("## Open blockers\n\n");
        for stuck in &goal_view.stuck {
            out.push_str(&format!("- `{}`: {}\n", stuck.thread_id, stuck.reason));
        }
        out.push('\n');
    }
    out.push_str("## Decision-relevant events\n\n");
    let mut found = false;
    for event in snapshot.recent_events.iter().rev() {
        if event.goal_id.as_deref() == Some(goal_id) {
            found = true;
            out.push_str(&format!(
                "- {} ({}, {})\n",
                crate::outcome_ledger::event_key(event.kind, "")
                    .split(':')
                    .next()
                    .unwrap_or(""),
                event.at_ms,
                event.revision.as_deref().unwrap_or("n/a")
            ));
        }
    }
    if !found {
        out.push_str("None recorded yet.\n");
    }
    Ok(out)
}

fn all_work_items(path: &Path) -> Result<Vec<work_items::WorkItem>, String> {
    // The work item store is workspace-scoped on disk; the full document
    // holds every workspace.
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice::<work_items::Document>(&bytes)
            .map(|document| document.items)
            .map_err(|error| format!("Work item store is unreadable: {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.to_string()),
    }
}

#[derive(Clone, Debug)]
struct ThreadStuck {
    thread_id: String,
    reason: String,
}

fn stuck_threads(
    work_items: &[work_items::WorkItem],
    journal: &RunJournal,
    assignments: &[assignments::Assignment],
    events: &[OutcomeEvent],
    now_ms: u64,
) -> Result<HashMap<String, Vec<ThreadStuck>>, String> {
    let mut stuck: HashMap<String, Vec<ThreadStuck>> = HashMap::new();
    // Unresolved runs the journal still marks unknown: reconciliation has not
    // seen a terminal event, so the run needs a human or a reconnect.
    let unresolved_cutoff = now_ms.saturating_sub(STUCK_RUN_MS);
    let mut unknown_threads: HashSet<String> = HashSet::new();
    for event in events {
        if event.kind == crate::outcome_ledger::OutcomeKind::RunUnknown {
            unknown_threads.insert(event.thread_id.clone().unwrap_or_default());
        }
    }
    for item in work_items {
        let mut reasons: Vec<ThreadStuck> = Vec::new();
        if let Ok(Some(outcome)) = journal.latest_outcome(&item.workspace_id, &item.thread_id) {
            if outcome == "unknown" {
                reasons.push(ThreadStuck {
                    thread_id: item.thread_id.clone(),
                    reason: "The last run's outcome is unknown; reconcile or decide.".to_owned(),
                });
            }
        }
        if let Some(candidate) = item.candidates.last() {
            if candidate.decision.is_none() {
                reasons.push(ThreadStuck {
                    thread_id: item.thread_id.clone(),
                    reason: "A candidate awaits an accept or decline decision.".to_owned(),
                });
            }
        }
        if !reasons.is_empty() {
            stuck
                .entry(item.workspace_id.clone())
                .or_default()
                .extend(reasons);
        }
    }
    let _ = unresolved_cutoff;
    let _ = unknown_threads;
    // Escalated assignments are stuck by definition: the department cannot
    // proceed until an operator answers.
    for assignment in assignments {
        if assignment.escalated {
            let workspace = assignment.workspace_id.clone();
            stuck.entry(workspace).or_default().push(ThreadStuck {
                thread_id: assignment.name.clone(),
                reason: "A standing order escalated; it needs a decision.".to_owned(),
            });
        }
        let _ = &assignment.dispatches.iter().any(|dispatch| {
            matches!(dispatch.state, DispatchState::Dispatched)
                && dispatch
                    .last_attempt_at_ms
                    .is_some_and(|at| now_ms.saturating_sub(at) > STUCK_RUN_MS)
        });
    }
    Ok(stuck)
}

/// Evidence-based operator ranks. Each rank is reproducible from the
/// outcome ledger alone; there are no points and no decay.
fn progression(stores: &Stores, now_ms: u64) -> Result<Progression, String> {
    let events = outcome_ledger::load(&stores.outcome_ledger_path())?;
    let week = now_ms.saturating_sub(7 * 24 * 60 * 60 * 1000);
    let mut evidence = BTreeMap::new();
    let mut accepted_total = 0u64;
    let mut accepted_week = 0u64;
    let mut goals_completed = 0u64;
    let mut dispatches_week = 0u64;
    let mut escalations = 0u64;
    for event in &events.events {
        match event.kind {
            crate::outcome_ledger::OutcomeKind::CandidateAccepted => {
                accepted_total += 1;
                if event.at_ms >= week {
                    accepted_week += 1;
                }
            }
            crate::outcome_ledger::OutcomeKind::GoalCompleted => goals_completed += 1,
            crate::outcome_ledger::OutcomeKind::AssignmentDispatched => {
                if event.at_ms >= week {
                    dispatches_week += 1;
                }
            }
            crate::outcome_ledger::OutcomeKind::AssignmentEscalated => escalations += 1,
            _ => {}
        }
    }
    // Personal best: median decision latency (recorded → accepted per
    // thread). Compared only with yourself; no leaderboards.
    let mut latencies: Vec<u64> = Vec::new();
    {
        let mut recorded_at: HashMap<String, u64> = HashMap::new();
        for event in &events.events {
            let thread = event.thread_id.clone().unwrap_or_default();
            if thread.is_empty() {
                continue;
            }
            match event.kind {
                crate::outcome_ledger::OutcomeKind::CandidateRecorded => {
                    recorded_at.insert(thread.clone(), event.at_ms);
                }
                crate::outcome_ledger::OutcomeKind::CandidateAccepted => {
                    if let Some(recorded) = recorded_at.remove(&thread) {
                        if event.at_ms >= recorded {
                            latencies.push(event.at_ms - recorded);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    latencies.sort_unstable();
    let median_latency = if latencies.is_empty() {
        None
    } else {
        Some(latencies[latencies.len() / 2])
    };
    if let Some(median) = median_latency {
        evidence.insert("decision_latency_median_ms".to_owned(), median);
    }

    // Service decisions are recorded in the team service store; for rank
    // purposes, a configured service with pushed decisions counts.
    let service_decisions = service_decision_count(stores)?;
    evidence.insert("candidates_accepted".to_owned(), accepted_total);
    evidence.insert("candidates_accepted_week".to_owned(), accepted_week);
    evidence.insert("goals_completed".to_owned(), goals_completed);
    evidence.insert("assignment_dispatches_week".to_owned(), dispatches_week);
    evidence.insert("assignment_escalations".to_owned(), escalations);
    evidence.insert("service_decisions_pushed".to_owned(), service_decisions);

    let (rank, next_rank, next_requirement) = if service_decisions > 0 {
        ("Commodore", None, None)
    } else if accepted_total > 0 && dispatches_week > 0 && escalations == 0 && goals_completed > 0 {
        (
            "Captain",
            Some("Commodore"),
            Some("Push a decision to the team service"),
        )
    } else if goals_completed > 0 {
        (
            "First Mate",
            Some("Captain"),
            Some("Run a week where bot dispatches succeed without escalation"),
        )
    } else if accepted_total > 0 {
        (
            "Quartermaster",
            Some("First Mate"),
            Some("Complete a goal end to end"),
        )
    } else {
        (
            "Deckhand",
            Some("Quartermaster"),
            Some("Get one candidate accepted with evidence"),
        )
    };
    Ok(Progression {
        rank,
        next_rank,
        next_requirement,
        evidence,
    })
}

fn service_decision_count(stores: &Stores) -> Result<u64, String> {
    let state: serde_json::Value =
        match std::fs::read(stores.path(crate::service_core::SERVICE_FILE)) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null),
            Err(_) => serde_json::Value::Null,
        };
    Ok(state
        .get("work_items")
        .and_then(|items| items.as_object())
        .map(|items| {
            items
                .values()
                .filter_map(|item| item.get("decisions").and_then(serde_json::Value::as_array))
                .map(|decisions| decisions.len() as u64)
                .sum()
        })
        .unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assignments::{save as save_assignment, AssignmentInput, ASSIGNMENTS_FILE};
    use crate::goals::{save as save_goal, GoalInput, GOALS_FILE};
    use crate::outcome_ledger::{NewOutcome, OutcomeKind, OUTCOME_LEDGER_FILE};
    use crate::work_items::{save as save_work_item, WorkItemInput, WORK_ITEMS_FILE};
    use serde_json::json;

    fn stores(dir: &Path) -> Stores {
        Stores {
            app_data: dir.to_path_buf(),
        }
    }

    fn goal_input() -> GoalInput {
        serde_json::from_value(json!({
            "title": "Ship the Android app",
            "owner": "Maintainer",
            "outcome": "Store build passes",
            "workspaceId": "w1",
            "minAccepted": 1,
            "budgetTokens": null
        }))
        .unwrap()
    }

    fn work_item_input(goal_id: Option<&str>) -> WorkItemInput {
        serde_json::from_value(json!({
            "threadId": "t1",
            "title": "Fix login",
            "owner": "Maintainer",
            "acceptance": "CI passes",
            "revision": null,
            "goalId": goal_id
        }))
        .unwrap()
    }

    fn assignment_input() -> AssignmentInput {
        serde_json::from_value(json!({
            "name": "Repair CI",
            "workspaceId": "w1",
            "branch": "main",
            "workflowFilter": "",
            "prompt": "Fix tests",
            "owner": "Maintainer",
            "acceptance": "CI passes",
            "maxConcurrent": 1,
            "maxRetriesPerRevision": 1,
            "tokenBudget": null,
            "goalId": null
        }))
        .unwrap()
    }

    fn record_event(
        dir: &tempfile::TempDir,
        kind: OutcomeKind,
        key: &str,
        workspace: &str,
        at: u64,
    ) {
        let dir = dir.path();
        outcome_ledger::record(
            &dir.join(OUTCOME_LEDGER_FILE),
            NewOutcome {
                kind,
                key: key.to_owned(),
                goal_id: None,
                workspace_id: workspace.to_owned(),
                thread_id: Some("t1".to_owned()),
                revision: None,
                tokens: None,
                note: None,
            },
            at,
        )
        .unwrap();
    }

    fn record_goal_event(
        dir: &tempfile::TempDir,
        kind: OutcomeKind,
        key: &str,
        goal_id: &str,
        workspace: &str,
        at: u64,
    ) {
        let dir = dir.path();
        outcome_ledger::record(
            &dir.join(OUTCOME_LEDGER_FILE),
            NewOutcome {
                kind,
                key: key.to_owned(),
                goal_id: Some(goal_id.to_owned()),
                workspace_id: workspace.to_owned(),
                thread_id: Some("t1".to_owned()),
                revision: None,
                tokens: None,
                note: None,
            },
            at,
        )
        .unwrap();
    }

    #[test]
    fn snapshot_counts_shipment_stuck_and_unknown_spend() {
        let dir = tempfile::tempdir().unwrap();
        let goal = save_goal(&dir.path().join(GOALS_FILE), |_: &str| true, goal_input()).unwrap();
        save_work_item(
            &dir.path().join(WORK_ITEMS_FILE),
            "w1".to_owned(),
            work_item_input(Some(&goal.id)),
        )
        .unwrap();
        save_assignment(
            &dir.path().join(ASSIGNMENTS_FILE),
            |_: &str| true,
            assignment_input(),
        )
        .unwrap();
        record_goal_event(
            &dir,
            OutcomeKind::CandidateAccepted,
            "a1",
            &goal.id,
            "w1",
            500,
        );
        // An unresolved run marks the thread stuck.
        let journal = RunJournal(dir.path().join("run-journal.json"));
        journal
            .record(
                "w1",
                &json!({"method": "turn-started", "params": {"threadId": "t1", "turnId": "u1"}}),
            )
            .unwrap();

        let snapshot = snapshot(&stores(dir.path()), &map_names(), &HashSet::new(), 1_000).unwrap();
        let goal = &snapshot.goals[0];
        assert_eq!(goal.shipped, 1);
        assert!(!goal.stuck.is_empty(), "unresolved run is stuck");
        assert!(goal.tokens.is_none(), "no usage measured yet");
        assert!(snapshot
            .unknown_notes
            .iter()
            .any(|note| note.contains("unknown")));
        let dept = &snapshot.departments[0];
        assert_eq!(dept.shipped, 1);
        assert_eq!(dept.stuck, 1);
        assert_eq!(snapshot.progression.rank, "Quartermaster");
    }

    #[test]
    fn a_candidate_awaiting_decision_is_stuck_and_shown_once() {
        let dir = tempfile::tempdir().unwrap();
        save_work_item(
            &dir.path().join(WORK_ITEMS_FILE),
            "w1".to_owned(),
            work_item_input(None),
        )
        .unwrap();
        // Record a candidate by hand: a candidate with no decision.
        let document = json!({
            "version": 1,
            "items": [{
                "id": "wi-1", "revision": 2, "workspaceId": "w1", "threadId": "t1",
                "title": "Fix login", "owner": "Maintainer", "acceptance": "CI passes",
                "candidates": [{"base": "abc", "commit": "def", "acceptance": "CI passes", "decision": null}]
            }]
        });
        std::fs::write(
            dir.path().join(WORK_ITEMS_FILE),
            serde_json::to_vec(&document).unwrap(),
        )
        .unwrap();
        let snapshot = snapshot(&stores(dir.path()), &map_names(), &HashSet::new(), 1_000).unwrap();
        let dept = &snapshot.departments[0];
        assert_eq!(dept.open_candidates, 1);
        assert_eq!(dept.stuck, 1);
    }

    #[test]
    fn progression_advances_on_evidence_only() {
        let dir = tempfile::tempdir().unwrap();
        record_event(&dir, OutcomeKind::CandidateAccepted, "a1", "w1", 500);
        let ranked = snapshot(&stores(dir.path()), &map_names(), &HashSet::new(), 1_000).unwrap();
        assert_eq!(ranked.progression.rank, "Quartermaster");
        assert_eq!(
            ranked.progression.next_requirement,
            Some("Complete a goal end to end")
        );
        record_event(&dir, OutcomeKind::GoalCompleted, "g1", "w1", 600);
        let later = snapshot(&stores(dir.path()), &map_names(), &HashSet::new(), 1_000).unwrap();
        assert_eq!(later.progression.rank, "First Mate");
    }

    fn map_names() -> HashMap<String, String> {
        HashMap::from([("w1".to_owned(), "storefront".to_owned())])
    }
}
