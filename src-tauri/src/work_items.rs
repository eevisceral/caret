use serde::{Deserialize, Serialize};
use std::{fs, io, path::Path};
use uuid::Uuid;

pub(crate) const WORK_ITEMS_FILE: &str = "work-items.json";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkItem {
    pub(crate) id: String,
    pub(crate) revision: u32,
    pub(crate) workspace_id: String,
    pub(crate) thread_id: String,
    pub(crate) title: String,
    pub(crate) owner: String,
    pub(crate) acceptance: String,
    /// The goal this work item contributes evidence to, when one is set.
    #[serde(default)]
    pub(crate) goal_id: Option<String>,
    #[serde(default)]
    pub(crate) candidates: Vec<Candidate>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Candidate {
    pub(crate) base: String,
    pub(crate) commit: String,
    pub(crate) acceptance: String,
    pub(crate) decision: Option<Decision>,
    #[serde(default)]
    pub(crate) checks: Option<crate::github_checks::CheckEvidence>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Decision {
    pub(crate) reviewer: String,
    pub(crate) rationale: String,
    pub(crate) accepted: bool,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum CandidateAction {
    Record,
    Decide {
        commit: String,
        reviewer: String,
        rationale: String,
        accepted: bool,
    },
}

#[derive(Serialize, Deserialize)]
pub(crate) struct Document {
    pub(crate) version: u32,
    pub(crate) items: Vec<WorkItem>,
}

fn load(path: &Path) -> io::Result<Document> {
    match fs::read(path) {
        Ok(bytes) => {
            let document: Document = serde_json::from_slice(&bytes)?;
            if document.version != 1 {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Unsupported work item store version",
                ));
            }
            Ok(document)
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Document {
            version: 1,
            items: Vec::new(),
        }),
        Err(error) => Err(error),
    }
}

pub(crate) fn list(path: &Path, workspace: &str) -> io::Result<Vec<WorkItem>> {
    Ok(load(path)?
        .items
        .into_iter()
        .filter(|item| item.workspace_id == workspace)
        .collect())
}

pub(crate) fn list_for_goal(path: &Path, goal_id: &str) -> io::Result<Vec<WorkItem>> {
    Ok(load(path)?
        .items
        .into_iter()
        .filter(|item| item.goal_id.as_deref() == Some(goal_id))
        .collect())
}

pub(crate) fn delete(path: &Path, workspace: &str, thread: &str) -> Result<(), String> {
    let mut document = load(path).map_err(|error| error.to_string())?;
    let before = document.items.len();
    document
        .items
        .retain(|item| item.workspace_id != workspace || item.thread_id != thread);
    if document.items.len() == before {
        return Err("No work item is attached to this thread.".to_owned());
    }
    persist(path, &document)
}

fn field(value: String, label: &str, limit: usize) -> Result<String, String> {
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
pub(crate) struct WorkItemInput {
    pub(crate) thread_id: String,
    pub(crate) title: String,
    pub(crate) owner: String,
    pub(crate) acceptance: String,
    pub(crate) revision: Option<u32>,
    #[serde(default)]
    pub(crate) goal_id: Option<String>,
}

pub(crate) fn save(
    path: &Path,
    workspace_id: String,
    input: WorkItemInput,
) -> Result<WorkItem, String> {
    let thread_id = field(input.thread_id, "Thread ID", 256)?;
    let title = field(input.title, "Title", 160)?;
    let owner = field(input.owner, "Owner", 160)?;
    let acceptance = field(input.acceptance, "Acceptance criteria", 4000)?;
    let mut document = load(path).map_err(|error| error.to_string())?;
    let mut item = WorkItem {
        id: Uuid::new_v4().to_string(),
        revision: 1,
        workspace_id,
        thread_id,
        title,
        owner,
        acceptance,
        goal_id: input.goal_id.clone(),
        candidates: Vec::new(),
    };
    if let Some(existing) = document.items.iter_mut().find(|existing| {
        existing.workspace_id == item.workspace_id && existing.thread_id == item.thread_id
    }) {
        if input.revision != Some(existing.revision) {
            return Err(
                "This work item changed. Reopen it to load the current version.".to_owned(),
            );
        }
        item.id = existing.id.clone();
        item.candidates.clone_from(&existing.candidates);
        item.goal_id.clone_from(&existing.goal_id);
        item.revision = existing
            .revision
            .checked_add(1)
            .ok_or("Work item revision limit reached.")?;
        *existing = item.clone();
    } else {
        if input.revision.is_some() {
            return Err("This work item is no longer available. Reopen the editor.".to_owned());
        }
        document.items.push(item.clone());
    }
    persist(path, &document)?;
    Ok(item)
}

pub(crate) fn update_candidate(
    path: &Path,
    workspace: &str,
    thread: &str,
    revision: u32,
    repository: &Path,
    base: &str,
    action: CandidateAction,
) -> Result<WorkItem, String> {
    let mut document = load(path).map_err(|error| error.to_string())?;
    let item = document
        .items
        .iter_mut()
        .find(|item| item.workspace_id == workspace && item.thread_id == thread)
        .ok_or("Save the work item first.")?;
    if item.revision != revision {
        return Err("The work item changed. Reopen it to load the current version.".to_owned());
    }
    let repo = git2::Repository::open(repository).map_err(|error| error.to_string())?;
    let base_oid = git2::Oid::from_str(base).map_err(|error| error.to_string())?;
    let head = repo
        .head()
        .and_then(|head| head.peel_to_commit())
        .map_err(|error| error.to_string())?;
    let mut options = git2::StatusOptions::new();
    options.include_untracked(true);
    if !repo
        .statuses(Some(&mut options))
        .map_err(|error| error.to_string())?
        .is_empty()
    {
        return Err(
            "Commit or set aside checkout changes before recording or deciding on a candidate."
                .to_owned(),
        );
    }
    if head.id() == base_oid
        || !repo
            .graph_descendant_of(head.id(), base_oid)
            .map_err(|error| error.to_string())?
    {
        return Err(
            "The candidate must be a new commit descended from the isolated checkout base."
                .to_owned(),
        );
    }
    let current_commit = head.id().to_string();
    match action {
        CandidateAction::Record => {
            if item.candidates.last().is_some_and(|candidate| {
                candidate.commit == current_commit && candidate.acceptance == item.acceptance
            }) {
                return Ok(item.clone());
            }
            item.candidates.push(Candidate {
                base: base.to_owned(),
                commit: current_commit,
                acceptance: item.acceptance.clone(),
                decision: None,
                checks: None,
            });
        }
        CandidateAction::Decide {
            commit,
            reviewer,
            rationale,
            accepted,
        } => {
            if accepted
                && item.candidates.iter().any(|candidate| {
                    candidate
                        .decision
                        .as_ref()
                        .is_some_and(|decision| decision.accepted)
                })
            {
                return Err("This work item already has an accepted candidate.".to_owned());
            }
            let candidate = item.candidates.last_mut().filter(|candidate| {
                candidate.commit == commit && commit == current_commit && candidate.acceptance == item.acceptance
            }).ok_or("The checkout no longer matches the reviewed candidate. Record the current commit first.")?;
            if candidate.decision.is_some() {
                return Err("This candidate already has a decision.".to_owned());
            }
            candidate.decision = Some(Decision {
                reviewer: field(reviewer, "Reviewer", 160)?,
                rationale: field(rationale, "Rationale", 4000)?,
                accepted,
            });
        }
    }
    item.revision = item
        .revision
        .checked_add(1)
        .ok_or("Work item revision limit reached.")?;
    let result = item.clone();
    persist(path, &document)?;
    Ok(result)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CandidateDiff {
    patch: String,
    truncated: bool,
    changed_files: usize,
}

pub(crate) fn candidate_diff(
    store: &Path,
    workspace: &str,
    thread: &str,
    commit: &str,
    checkout: &Path,
) -> Result<CandidateDiff, String> {
    const MAX_PATCH_BYTES: usize = 512 * 1024;
    let document = load(store).map_err(|error| error.to_string())?;
    let candidate = document
        .items
        .iter()
        .find(|item| item.workspace_id == workspace && item.thread_id == thread)
        .and_then(|item| {
            item.candidates
                .iter()
                .rev()
                .find(|candidate| candidate.commit == commit)
        })
        .ok_or("This commit is not a recorded candidate for the work item.")?;
    let result = (|| -> Result<CandidateDiff, git2::Error> {
        let repo = git2::Repository::open(checkout)?;
        let tree_at = |revision: &str| repo.find_commit(git2::Oid::from_str(revision)?)?.tree();
        let base = tree_at(&candidate.base)?;
        let head = tree_at(&candidate.commit)?;
        let diff = repo.diff_tree_to_tree(Some(&base), Some(&head), None)?;
        let mut patch = Vec::new();
        let mut truncated = false;
        let printed = diff.print(git2::DiffFormat::Patch, |_, _, line| {
            let origin = line.origin();
            let with_prefix = matches!(origin, '+' | '-' | ' ');
            if patch.len() + line.content().len() + usize::from(with_prefix) > MAX_PATCH_BYTES {
                truncated = true;
                return false;
            }
            if with_prefix {
                patch.push(origin as u8);
            }
            patch.extend_from_slice(line.content());
            true
        });
        if !truncated {
            printed?;
        }
        Ok(CandidateDiff {
            patch: String::from_utf8_lossy(&patch).into_owned(),
            truncated,
            changed_files: diff.deltas().len(),
        })
    })();
    result.map_err(|error| format!("Could not read the recorded candidate diff: {error}"))
}

pub(crate) fn accepted_candidate_id(
    store: &Path,
    workspace: &str,
    thread: &str,
    revision: u32,
    commit: &str,
) -> Result<String, String> {
    let document = load(store).map_err(|error| error.to_string())?;
    let item = document
        .items
        .iter()
        .find(|item| {
            item.workspace_id == workspace && item.thread_id == thread && item.revision == revision
        })
        .ok_or("Reopen the work item to load its current revision.")?;
    item.candidates
        .iter()
        .find(|candidate| {
            candidate.commit == commit
                && candidate.acceptance == item.acceptance
                && candidate
                    .decision
                    .as_ref()
                    .is_some_and(|decision| decision.accepted)
        })
        .ok_or("The commit needs an acceptance decision against the current criteria.")?;
    Ok(item.id.clone())
}

pub(crate) fn promote_candidate(
    store: &Path,
    checkout: &Path,
    workspace: &str,
    thread: &str,
    revision: u32,
    commit: &str,
) -> Result<String, String> {
    let item_id = accepted_candidate_id(store, workspace, thread, revision, commit)?;
    let id = Uuid::parse_str(&item_id).map_err(|_| "The saved work item ID is invalid.")?;
    let branch = format!("caret/accepted/{id}");
    let repo = git2::Repository::open(checkout).map_err(|error| error.to_string())?;
    let oid = git2::Oid::from_str(commit).map_err(|error| error.to_string())?;
    let commit = repo.find_commit(oid).map_err(|error| error.to_string())?;
    match repo.branch(&branch, &commit, false).map(drop) {
        Ok(_) => Ok(branch),
        Err(error) if error.code() == git2::ErrorCode::Exists => {
            let existing = repo
                .find_branch(&branch, git2::BranchType::Local)
                .map_err(|error| error.to_string())?;
            if existing.get().target() == Some(oid) {
                Ok(branch)
            } else {
                Err("The integration branch already exists at a different commit.".to_owned())
            }
        }
        Err(error) => Err(format!("Could not create the integration branch: {error}")),
    }
}

pub(crate) fn record_check_evidence(
    store: &Path,
    workspace: &str,
    thread: &str,
    revision: u32,
    commit: &str,
    evidence: crate::github_checks::CheckEvidence,
) -> Result<WorkItem, String> {
    let mut document = load(store).map_err(|error| error.to_string())?;
    let item = document
        .items
        .iter_mut()
        .find(|item| {
            item.workspace_id == workspace && item.thread_id == thread && item.revision == revision
        })
        .ok_or("The work item changed while loading checks. Reopen it before retrying.")?;
    let candidate = item
        .candidates
        .iter_mut()
        .rev()
        .find(|candidate| candidate.commit == commit)
        .ok_or("This commit is not a recorded candidate for the work item.")?;
    item.revision = item
        .revision
        .checked_add(1)
        .ok_or("Work item revision limit reached.")?;
    candidate.checks = Some(evidence);
    let result = item.clone();
    persist(store, &document)?;
    Ok(result)
}

pub(crate) fn check_evidence_target(
    store: &Path,
    workspace: &str,
    thread: &str,
    revision: u32,
    commit: &str,
) -> Result<(), String> {
    let item = load(store)
        .map_err(|error| error.to_string())?
        .items
        .into_iter()
        .find(|item| {
            item.workspace_id == workspace && item.thread_id == thread && item.revision == revision
        })
        .ok_or("Reopen the work item to load its current revision.")?;
    if !item
        .candidates
        .iter()
        .any(|candidate| candidate.commit == commit)
    {
        return Err("This commit is not a recorded candidate for the work item.".to_owned());
    }
    git2::Oid::from_str(commit).map_err(|_| "The candidate commit ID is invalid.".to_owned())?;
    Ok(())
}

fn persist(path: &Path, document: &Document) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or("The Caret data directory is unavailable.")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut staged, document).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    staged.persist(path).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    fs::File::open(parent)
        .and_then(|directory| directory.sync_all())
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edits_preserve_work_identity_and_workspace_scope() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("work.json");
        let input = |title: &str, revision| WorkItemInput {
            thread_id: "thread".to_owned(),
            title: title.to_owned(),
            owner: "maintainer".to_owned(),
            acceptance: "CI passes".to_owned(),
            revision,
            goal_id: None,
        };
        save(&path, "one".to_owned(), input("First", None)).unwrap();
        let id = list(&path, "one").unwrap()[0].id.clone();
        save(&path, "one".to_owned(), input("Updated", Some(1))).unwrap();
        assert!(save(&path, "one".to_owned(), input(" ", Some(2))).is_err());
        assert!(save(&path, "one".to_owned(), input("Stale", Some(1))).is_err());
        let reopened = list(&path, "one").unwrap();
        assert_eq!(reopened.len(), 1);
        assert_eq!(reopened[0].id, id);
        assert_eq!(reopened[0].title, "Updated");
        assert!(list(&path, "two").unwrap().is_empty());
    }
}
