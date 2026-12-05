//! Goals: the core loop's step-1 noun. A goal is an outcome a department
//! owns, with an acceptance-evidence requirement, a token budget, and a
//! status. Threads (work items) and assignments link to a goal; the strategy
//! snapshot derives progress, spend, and stuck counts from those links.
//!
//! A goal is completed by evidence, not by ceremony: when its linked work
//! items accumulate `min_accepted` accepted candidates, it completes
//! automatically and records a `goal_completed` outcome event.

use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path};

pub(crate) const GOALS_FILE: &str = "goals.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum GoalStatus {
    Active,
    Completed,
    Retired,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Goal {
    pub(crate) id: String,
    pub(crate) revision: u32,
    pub(crate) title: String,
    pub(crate) owner: String,
    /// The outcome statement / acceptance criteria.
    pub(crate) outcome: String,
    /// The department (workspace) that owns the outcome.
    pub(crate) workspace_id: String,
    /// Completed when this many accepted candidates exist across linked
    /// work items.
    pub(crate) min_accepted: u32,
    /// Token budget across the goal's linked threads; `None` = unbounded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) budget_tokens: Option<u64>,
    #[serde(default)]
    pub(crate) depends_on: Vec<String>,
    pub(crate) status: GoalStatus,
    pub(crate) created_at_ms: u64,
    pub(crate) updated_at_ms: u64,
}

#[derive(Serialize, Deserialize)]
struct Document {
    version: u32,
    goals: Vec<Goal>,
}

fn load(path: &Path) -> Result<Document, String> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let document: Document = serde_json::from_slice(&bytes)
                .map_err(|error| format!("Goal store is unreadable: {error}"))?;
            if document.version != 1 {
                return Err("Unsupported goal store version.".to_owned());
            }
            Ok(document)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Document {
            version: 1,
            goals: Vec::new(),
        }),
        Err(error) => Err(error.to_string()),
    }
}

fn persist(path: &Path, document: &Document) -> Result<(), String> {
    let parent = path.parent().ok_or("Goal store has no parent folder")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut staged, document).map_err(|error| error.to_string())?;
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

fn field(value: &str, label: &str, limit: usize) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.chars().count() > limit {
        return Err(format!(
            "{label} must contain between 1 and {limit} characters."
        ));
    }
    Ok(trimmed.to_owned())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GoalInput {
    pub(crate) id: Option<String>,
    pub(crate) revision: Option<u32>,
    pub(crate) title: String,
    pub(crate) owner: String,
    pub(crate) outcome: String,
    pub(crate) workspace_id: String,
    pub(crate) min_accepted: u32,
    pub(crate) budget_tokens: Option<u64>,
    pub(crate) depends_on: Option<Vec<String>>,
}

fn validate_dependencies(goals: &[Goal], id: &str, dependencies: &[String]) -> Result<(), String> {
    if dependencies.len() > 100 {
        return Err("A goal can depend on at most 100 goals.".to_owned());
    }
    let mut pending = dependencies.iter().map(String::as_str).collect::<Vec<_>>();
    let mut visited = HashSet::new();
    while let Some(dependency) = pending.pop() {
        if dependency == id {
            return Err("Goal dependencies cannot form a cycle.".to_owned());
        }
        if !visited.insert(dependency) {
            continue;
        }
        let goal = goals
            .iter()
            .find(|goal| goal.id == dependency)
            .ok_or("One of the selected dependencies no longer exists.")?;
        pending.extend(goal.depends_on.iter().map(String::as_str));
    }
    Ok(())
}

pub(crate) fn dependencies_complete(goals: &[Goal], goal: &Goal) -> bool {
    goal.depends_on.iter().all(|id| {
        goals.iter().any(|prerequisite| {
            &prerequisite.id == id && prerequisite.status == GoalStatus::Completed
        })
    })
}

pub(crate) fn save(
    path: &Path,
    workspace_exists: impl Fn(&str) -> bool,
    input: GoalInput,
) -> Result<Goal, String> {
    let title = field(&input.title, "Title", 160)?;
    let owner = field(&input.owner, "Owner", 160)?;
    let outcome = field(&input.outcome, "Outcome", 4000)?;
    if !workspace_exists(&input.workspace_id) {
        return Err("The goal's department is not on the map.".to_owned());
    }
    if input.min_accepted == 0 || input.min_accepted > 100 {
        return Err(
            "Acceptance evidence must be between 1 and 100 accepted candidates.".to_owned(),
        );
    }
    let mut document = load(path)?;
    let now = now_ms();
    let existing_id = input.id.clone().unwrap_or_default();
    let mut dependencies = input.depends_on.unwrap_or_else(|| {
        document
            .goals
            .iter()
            .find(|goal| goal.id == existing_id)
            .map(|goal| goal.depends_on.clone())
            .unwrap_or_default()
    });
    dependencies.sort();
    dependencies.dedup();
    validate_dependencies(&document.goals, &existing_id, &dependencies)?;
    if let Some(existing) = document
        .goals
        .iter_mut()
        .find(|goal| goal.id == existing_id)
    {
        if input.revision != Some(existing.revision) {
            return Err("This goal changed. Reload it before saving.".to_owned());
        }
        let mut updated = existing.clone();
        updated.revision = existing
            .revision
            .checked_add(1)
            .ok_or("Goal revision limit reached.")?;
        updated.title = title;
        updated.owner = owner;
        updated.outcome = outcome;
        updated.workspace_id = input.workspace_id;
        updated.min_accepted = input.min_accepted;
        updated.budget_tokens = input.budget_tokens;
        updated.depends_on = dependencies;
        updated.updated_at_ms = now;
        *existing = updated.clone();
        persist(path, &document)?;
        return Ok(updated);
    }
    if input.revision.is_some() || !existing_id.is_empty() {
        return Err("This goal is no longer available. Reload the editor.".to_owned());
    }
    let goal = Goal {
        id: uuid::Uuid::new_v4().to_string(),
        revision: 1,
        title,
        owner,
        outcome,
        workspace_id: input.workspace_id,
        min_accepted: input.min_accepted,
        budget_tokens: input.budget_tokens,
        depends_on: dependencies,
        status: GoalStatus::Active,
        created_at_ms: now,
        updated_at_ms: now,
    };
    document.goals.push(goal.clone());
    persist(path, &document)?;
    Ok(goal)
}

pub(crate) fn list(path: &Path) -> Result<Vec<Goal>, String> {
    Ok(load(path)?.goals)
}

pub(crate) fn get(path: &Path, id: &str) -> Result<Option<Goal>, String> {
    Ok(load(path)?.goals.into_iter().find(|goal| goal.id == id))
}

pub(crate) fn delete(path: &Path, id: &str) -> Result<(), String> {
    let mut document = load(path)?;
    if document
        .goals
        .iter()
        .any(|goal| goal.depends_on.iter().any(|dependency| dependency == id))
    {
        return Err("Remove this goal from its dependents before deleting it.".to_owned());
    }
    let before = document.goals.len();
    document.goals.retain(|goal| goal.id != id);
    if document.goals.len() == before {
        return Err("No goal with this ID.".to_owned());
    }
    persist(path, &document)
}

/// Marks a goal completed or retired. Completed by evidence elsewhere; a
/// manual complete records the operator's judgment.
pub(crate) fn set_status(path: &Path, id: &str, status: GoalStatus) -> Result<Goal, String> {
    let mut document = load(path)?;
    let index = document
        .goals
        .iter()
        .position(|goal| goal.id == id)
        .ok_or("No goal with this ID.")?;
    if status == GoalStatus::Completed
        && !dependencies_complete(&document.goals, &document.goals[index])
    {
        return Err("Complete this goal’s dependencies first.".to_owned());
    }
    let goal = &mut document.goals[index];
    goal.status = status;
    goal.updated_at_ms = now_ms();
    let updated = goal.clone();
    persist(path, &document)?;
    Ok(updated)
}

/// Marks a goal completed only if it is still active; used by the
/// evidence-driven auto-completion path.
pub(crate) fn mark_completed_if_active(path: &Path, id: &str) -> Result<Option<Goal>, String> {
    let mut document = load(path)?;
    let Some(index) = document.goals.iter().position(|goal| goal.id == id) else {
        return Ok(None);
    };
    if document.goals[index].status != GoalStatus::Active
        || !dependencies_complete(&document.goals, &document.goals[index])
    {
        return Ok(None);
    }
    let goal = &mut document.goals[index];
    goal.status = GoalStatus::Completed;
    goal.updated_at_ms = now_ms();
    let updated = goal.clone();
    persist(path, &document)?;
    Ok(Some(updated))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input(id: Option<&str>, revision: Option<u32>) -> GoalInput {
        serde_json::from_value(json!({
            "id": id,
            "revision": revision,
            "title": "Cut checkout latency in half",
            "owner": "Maintainer",
            "outcome": "p99 checkout latency under 200ms, evidenced by CI",
            "workspaceId": "w1",
            "minAccepted": 1,
            "budgetTokens": null
        }))
        .unwrap()
    }

    #[test]
    fn saves_with_revision_guard_and_workspace_check() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(GOALS_FILE);
        let exists = |id: &str| id == "w1";
        let goal = save(&path, exists, input(None, None)).unwrap();
        assert_eq!(goal.status, GoalStatus::Active);
        let edited = save(&path, exists, input(Some(&goal.id), Some(1))).unwrap();
        assert_eq!(edited.revision, 2);
        assert!(save(&path, exists, input(Some(&goal.id), Some(1))).is_err());
        assert!(save(&path, |_: &str| false, input(None, None)).is_err());
        assert!(save(&path, exists, {
            let mut bad = input(None, None);
            bad.min_accepted = 0;
            bad
        })
        .is_err());
    }

    #[test]
    fn dependencies_block_completion_and_reject_cycles_and_dangling_links() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(GOALS_FILE);
        let prerequisite = save(&path, |_| true, input(None, None)).unwrap();
        let mut dependent_input = input(None, None);
        dependent_input.depends_on = Some(vec![prerequisite.id.clone()]);
        let dependent = save(&path, |_| true, dependent_input).unwrap();
        assert!(mark_completed_if_active(&path, &dependent.id)
            .unwrap()
            .is_none());
        assert!(delete(&path, &prerequisite.id).is_err());
        let mut cycle = input(Some(&prerequisite.id), Some(prerequisite.revision));
        cycle.depends_on = Some(vec![dependent.id.clone()]);
        assert!(save(&path, |_| true, cycle).is_err());
        set_status(&path, &prerequisite.id, GoalStatus::Completed).unwrap();
        assert!(mark_completed_if_active(&path, &dependent.id)
            .unwrap()
            .is_some());
    }

    #[test]
    fn status_transitions_and_auto_completion_are_guarded() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(GOALS_FILE);
        let goal = save(&path, |_: &str| true, input(None, None)).unwrap();
        // Auto-complete only fires once; the second call is a no-op.
        let first = mark_completed_if_active(&path, &goal.id).unwrap().unwrap();
        assert_eq!(first.status, GoalStatus::Completed);
        assert!(mark_completed_if_active(&path, &goal.id).unwrap().is_none());
        let retired = set_status(&path, &goal.id, GoalStatus::Retired).unwrap();
        assert_eq!(retired.status, GoalStatus::Retired);
        assert!(delete(&path, &goal.id).is_ok());
        assert!(delete(&path, &goal.id).is_err());
    }
}
