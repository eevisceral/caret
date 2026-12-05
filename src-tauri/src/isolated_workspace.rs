use git2::{Repository, WorktreeAddOptions};
use serde::{Deserialize, Serialize};
use std::path::Path;

pub(crate) const REGISTRY_FILE: &str = "worktree-registry.json";

pub(crate) fn create(
    source: &Path,
    destination: &Path,
    name: &str,
    revision: Option<&str>,
) -> Result<String, String> {
    let repo = Repository::open(source)
        .map_err(|error| format!("Could not open Git repository: {error}"))?;
    let base = match revision {
        Some(revision) => {
            let oid = git2::Oid::from_str(revision)
                .map_err(|_| "The CI event must identify a full Git commit.")?;
            repo.find_commit(oid)
                .map_err(|_| format!("CI commit {revision} is missing locally. Fetch the watched branch before retrying."))?
        }
        None => repo
            .head()
            .and_then(|head| head.peel_to_commit())
            .map_err(|error| {
                format!("The workspace needs a Git commit before it can be isolated: {error}")
            })?,
    };
    let mut branch = repo
        .branch(name, &base, false)
        .map_err(|error| error.to_string())?;
    let mut options = WorktreeAddOptions::new();
    options.reference(Some(branch.get()));
    if let Err(error) = repo.worktree(name, destination, Some(&options)) {
        // This invocation created the branch. Git can refuse deletion if the
        // worktree was registered before checkout failed, so preserve it then.
        let _ = branch.delete();
        return Err(format!(
            "Could not create checkout at {}: {error}",
            destination.display()
        ));
    }
    Ok(base.id().to_string())
}

/// One Caret-created isolated checkout in the registry.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorktreeRecord {
    pub(crate) workspace_id: String,
    pub(crate) source_workspace_id: String,
    /// Canonical commondir of the source repository at creation time.
    pub(crate) source_repo: String,
    pub(crate) branch: String,
    pub(crate) base_revision: String,
    pub(crate) path: String,
    pub(crate) created_at_ms: u64,
}

#[derive(Serialize, Deserialize)]
struct Registry {
    version: u32,
    worktrees: Vec<WorktreeRecord>,
}

static REGISTRY_WRITES: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn load_registry(path: &Path) -> Result<Registry, String> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let registry: Registry = serde_json::from_slice(&bytes)
                .map_err(|error| format!("The worktree registry is unreadable: {error}"))?;
            if registry.version != 1 {
                return Err("Unsupported worktree registry version.".to_owned());
            }
            Ok(registry)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Registry {
            version: 1,
            worktrees: Vec::new(),
        }),
        Err(error) => Err(error.to_string()),
    }
}

fn persist_registry(path: &Path, registry: &Registry) -> Result<(), String> {
    let parent = path.parent().ok_or("registry has no parent")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut staged, registry).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    staged.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

pub(crate) fn register(path: &Path, record: WorktreeRecord) -> Result<(), String> {
    let _guard = REGISTRY_WRITES.lock();
    let mut registry = load_registry(path)?;
    registry
        .worktrees
        .retain(|entry| entry.workspace_id != record.workspace_id);
    registry.worktrees.push(record);
    persist_registry(path, &registry)
}

fn find(path: &Path, workspace_id: &str) -> Result<Option<WorktreeRecord>, String> {
    Ok(load_registry(path)?
        .worktrees
        .into_iter()
        .find(|entry| entry.workspace_id == workspace_id))
}

fn unregister(path: &Path, workspace_id: &str) -> Result<(), String> {
    let _guard = REGISTRY_WRITES.lock();
    let mut registry = load_registry(path)?;
    registry
        .worktrees
        .retain(|entry| entry.workspace_id != workspace_id);
    persist_registry(path, &registry)
}

/// What cleanup would do right now, without touching anything.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CleanupPreview {
    pub(crate) registered: bool,
    pub(crate) is_linked_worktree: bool,
    pub(crate) clean: bool,
    /// Branch tip equals the base revision, so nothing would be lost.
    pub(crate) branch_at_base: bool,
    /// Branch tip is merged into the source's current branch.
    pub(crate) branch_merged: bool,
    pub(crate) blockers: Vec<String>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn preview(
    registry_path: &Path,
    workspace_id: &str,
    checkout: &Path,
    source: &Path,
) -> Result<CleanupPreview, String> {
    let record = find(registry_path, workspace_id)?;
    let checkout_repo = Repository::open(checkout)
        .map_err(|error| format!("Could not open the checkout: {error}"))?;
    let source_repo = Repository::open(source)
        .map_err(|error| format!("Could not open the source repository: {error}"))?;
    let linked = checkout_repo.is_worktree()
        && checkout_repo
            .commondir()
            .canonicalize()
            .map(|common| common == source_repo.commondir().canonicalize().unwrap_or_default())
            .unwrap_or(false);
    let mut options = git2::StatusOptions::new();
    options.include_untracked(true).recurse_untracked_dirs(true);
    let clean = checkout_repo
        .statuses(Some(&mut options))
        .map(|statuses| statuses.is_empty())
        .map_err(|error| error.to_string())?;
    let branch_tip = checkout_repo
        .head()
        .ok()
        .and_then(|head| head.peel_to_commit().ok())
        .map(|commit| commit.id());
    // The base revision comes from the registry entry or the caller; the
    // preview compares against the branch's own starting point via the
    // registered record when available.
    let base = record.as_ref().map(|r| r.base_revision.clone());
    let branch_at_base = match (&branch_tip, base) {
        (Some(tip), Some(base)) => git2::Oid::from_str(&base)
            .map(|base| *tip == base)
            .unwrap_or(false),
        _ => false,
    };
    let branch_merged = match (
        &branch_tip,
        source_repo
            .head()
            .ok()
            .and_then(|head| head.peel_to_commit().ok())
            .map(|commit| commit.id()),
    ) {
        (Some(tip), Some(head)) => source_repo.graph_descendant_of(head, *tip).unwrap_or(false),
        _ => false,
    };
    let mut blockers = Vec::new();
    if record.is_none() {
        blockers.push(
            "Caret did not register this checkout. Remove it manually if appropriate.".to_owned(),
        );
    }
    if !linked {
        blockers.push("The checkout is no longer linked to the source repository.".to_owned());
    }
    if !clean {
        blockers.push("The checkout has uncommitted changes.".to_owned());
    }
    if !branch_at_base && !branch_merged {
        blockers.push(
            "The branch has commits that are neither at the base revision nor integrated. \
             The branch will be kept."
                .to_owned(),
        );
    }
    Ok(CleanupPreview {
        registered: record.is_some(),
        is_linked_worktree: linked,
        clean,
        branch_at_base,
        branch_merged,
        blockers,
    })
}

/// Result of removing an isolated checkout.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CleanupResult {
    pub(crate) worktree_removed: bool,
    pub(crate) branch_deleted: bool,
    pub(crate) branch_kept_reason: Option<String>,
}

/// Removes a Caret-owned worktree and, when safe, its branch.
///
/// Uncommitted changes always abort unless `discard_changes` is explicit.
/// A branch with unintegrated commits is never deleted: only the worktree is
/// removed, and the branch stays for the operator to handle through Git.
pub(crate) fn cleanup(
    registry_path: &Path,
    workspace_id: &str,
    checkout: &Path,
    source: &Path,
    discard_changes: bool,
) -> Result<CleanupResult, String> {
    let record = find(registry_path, workspace_id)?;
    let result = preview(registry_path, workspace_id, checkout, source)?;
    if !result.is_linked_worktree {
        return Err(result.blockers.first().cloned().unwrap_or_else(|| {
            "The checkout is not a linked worktree of this source repository.".to_owned()
        }));
    }
    if !result.clean && !discard_changes {
        return Err(
            "The checkout has uncommitted changes. Decide on them first, or confirm discarding them."
                .to_owned(),
        );
    }
    let record = record.ok_or("Caret did not register this checkout.")?;
    let registered_path = Path::new(&record.path)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if checkout.canonicalize().map_err(|error| error.to_string())? != registered_path {
        return Err("The checkout path does not match the worktree registry.".to_owned());
    }
    let checkout_repo = Repository::open(checkout).map_err(|error| error.to_string())?;
    let head = checkout_repo.head().map_err(|error| error.to_string())?;
    let observed_tip = if head.shorthand() == Some(record.branch.as_str()) {
        head.target()
    } else {
        None
    };
    // The worktree name is the entry under `<repo>/.git/worktrees/`, which is
    // not necessarily the checkout directory's name on disk. The gitdir ends
    // with a slash, so take the last path component of it directly.
    let name = checkout_repo
        .path()
        .components()
        .next_back()
        .and_then(|component| component.as_os_str().to_str())
        .ok_or("Could not identify the worktree name.")?
        .to_owned();
    // Force here is bounded by the clean/discard check above: it only unlocks
    // removing a worktree that is clean or whose operator explicitly chose to
    // discard the changes. Never silent.
    let source_repo_for_removal = Repository::open(source).map_err(|error| error.to_string())?;
    if let Ok(worktree) = source_repo_for_removal.find_worktree(&name) {
        let mut options = git2::WorktreePruneOptions::new();
        // The clean/discard decision above is the gate; a worktree locked by
        // something else out-of-band must fail loudly instead of vanishing.
        options.valid(true).working_tree(true);
        worktree
            .prune(Some(&mut options))
            .map_err(|error| format!("Could not remove the checkout: {error}"))?;
    } else {
        return Err(format!(
            "The source repository no longer lists this checkout (looked for '{name}')."
        ));
    }
    unregister(registry_path, workspace_id)?;
    let branch_cleanup = if result.branch_at_base || result.branch_merged {
        delete_unchanged_branch(&source_repo_for_removal, &record, observed_tip)
    } else {
        Err("The branch has unintegrated commits, so Caret kept it.".to_owned())
    };
    Ok(CleanupResult {
        worktree_removed: true,
        branch_deleted: branch_cleanup.is_ok(),
        branch_kept_reason: branch_cleanup.err(),
    })
}

fn delete_unchanged_branch(
    repo: &Repository,
    record: &WorktreeRecord,
    observed_tip: Option<git2::Oid>,
) -> Result<(), String> {
    let tip = observed_tip.ok_or("The checkout was no longer on its registered branch.")?;
    let name = format!("refs/heads/{}", record.branch);
    let mut transaction = repo.transaction().map_err(|error| error.to_string())?;
    transaction
        .lock_ref(&name)
        .map_err(|error| error.to_string())?;
    if repo
        .find_reference(&name)
        .map_err(|error| error.to_string())?
        .target()
        != Some(tip)
    {
        return Err("The branch moved during cleanup, so Caret kept it.".to_owned());
    }
    let merged = repo
        .head()
        .ok()
        .and_then(|head| head.target())
        .is_some_and(|head| head == tip || repo.graph_descendant_of(head, tip).unwrap_or(false));
    if tip.to_string() != record.base_revision && !merged {
        return Err("The branch is no longer integrated, so Caret kept it.".to_owned());
    }
    transaction
        .remove(&name)
        .map_err(|error| error.to_string())?;
    transaction.commit().map_err(|error| error.to_string())
}

pub(crate) fn record_created(
    registry_path: &Path,
    workspace_id: String,
    source_workspace_id: String,
    source_path: &Path,
    branch: String,
    base_revision: String,
    checkout: &Path,
) -> Result<(), String> {
    let source_repo = Repository::open(source_path)
        .map_err(|error| format!("Could not resolve the source repository: {error}"))?;
    let source_commondir = source_repo
        .commondir()
        .canonicalize()
        .map_err(|error| format!("Could not resolve the source repository: {error}"))?;
    register(
        registry_path,
        WorktreeRecord {
            workspace_id,
            source_workspace_id,
            source_repo: source_commondir.to_string_lossy().into_owned(),
            branch,
            base_revision,
            path: checkout.to_string_lossy().into_owned(),
            created_at_ms: now_ms(),
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[allow(unused_imports)]
    use crate::work_items::{
        candidate_diff, promote_candidate, save, update_candidate, CandidateAction,
    };

    fn fixture_repo(dir: &Path) -> (Repository, git2::Oid) {
        let source = dir.join("source");
        let repo = Repository::init(&source).unwrap();
        let author = git2::Signature::now("Fixture", "fixture@example.invalid").unwrap();
        std::fs::write(source.join("file"), "base").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file")).unwrap();
        let tree_id = index.write_tree().unwrap();
        drop(index);
        let tree = repo.find_tree(tree_id).unwrap();
        let base = repo
            .commit(Some("HEAD"), &author, &author, "base", &tree, &[])
            .unwrap();
        drop(tree);
        (repo, base)
    }

    #[test]
    fn cleanup_preserves_unregistered_checkouts_and_unreadable_registries() {
        let fixture = tempfile::tempdir().unwrap();
        let (repo, _) = fixture_repo(fixture.path());
        let source = repo.workdir().unwrap();
        let checkout = fixture.path().join("manual");
        create(source, &checkout, "manual", None).unwrap();
        let registry = fixture.path().join(REGISTRY_FILE);
        assert!(cleanup(&registry, "manual", &checkout, source, true).is_err());
        let corrupt = b"{";
        std::fs::write(&registry, corrupt).unwrap();
        assert!(cleanup(&registry, "manual", &checkout, source, true).is_err());
        assert_eq!(std::fs::read(&registry).unwrap(), corrupt);
        assert!(checkout.exists());
    }

    #[test]
    fn ci_checkout_starts_at_the_observed_commit_after_head_moves() {
        let fixture = tempfile::tempdir().unwrap();
        let (repo, base) = fixture_repo(fixture.path());
        let source = repo.workdir().unwrap();
        let original = repo.find_commit(base).unwrap();
        let signature = git2::Signature::now("Fixture", "fixture@example.invalid").unwrap();
        let newer = repo
            .commit(
                Some("HEAD"),
                &signature,
                &signature,
                "newer",
                &original.tree().unwrap(),
                &[&original],
            )
            .unwrap();
        std::fs::write(source.join("file"), "dirty source").unwrap();
        let checkout = fixture.path().join("ci");
        assert_eq!(
            create(source, &checkout, "caret-ci", Some(&base.to_string())).unwrap(),
            base.to_string()
        );
        assert_eq!(
            Repository::open(&checkout)
                .unwrap()
                .head()
                .unwrap()
                .target(),
            Some(base)
        );
        assert_eq!(repo.head().unwrap().target(), Some(newer));
        assert_eq!(
            std::fs::read_to_string(source.join("file")).unwrap(),
            "dirty source"
        );
        assert!(create(
            source,
            &fixture.path().join("missing"),
            "caret-missing",
            Some(&"1".repeat(40))
        )
        .is_err());
        assert!(repo
            .find_branch("caret-missing", git2::BranchType::Local)
            .is_err());
    }

    #[test]
    fn cleanup_refuses_dirty_checkouts_and_keeps_unintegrated_branches() {
        let fixture = tempfile::tempdir().unwrap();
        let (repo, base) = fixture_repo(fixture.path());
        let source_dir = repo.workdir().unwrap().to_path_buf();
        let checkout = fixture.path().join("isolated");
        create(&source_dir, &checkout, "caret-candidate", None).unwrap();
        let registry = fixture.path().join(REGISTRY_FILE);
        record_created(
            &registry,
            "ws-1".to_owned(),
            "ws-source".to_owned(),
            repo.workdir().unwrap(),
            "caret-candidate".to_owned(),
            base.to_string(),
            &checkout,
        )
        .unwrap();

        // A dirty checkout is never removed, not even with discard set to a
        // polite "no".
        std::fs::write(checkout.join("file"), "dirty").unwrap();
        let preview = preview(&registry, "ws-1", &checkout, &source_dir).unwrap();
        assert!(!preview.clean);
        assert!(preview.blockers.iter().any(|b| b.contains("uncommitted")));
        let error = cleanup(&registry, "ws-1", &checkout, &source_dir, false).unwrap_err();
        assert!(error.contains("uncommitted"));

        // Uncommitted work survives; the operator explicitly discards it.
        let result = cleanup(&registry, "ws-1", &checkout, &source_dir, true).unwrap();
        assert!(result.worktree_removed);
        assert!(result.branch_deleted, "branch at base is safe to delete");
        assert!(!checkout.exists());
        assert!(repo
            .find_branch("caret-candidate", git2::BranchType::Local)
            .is_err());
        assert!(find(&registry, "ws-1").unwrap().is_none());
    }

    #[test]
    fn cleanup_keeps_a_branch_with_unintegrated_commits() {
        let fixture = tempfile::tempdir().unwrap();
        let (repo, base) = fixture_repo(fixture.path());
        let source_dir = repo.workdir().unwrap().to_path_buf();
        let checkout = fixture.path().join("isolated");
        create(&source_dir, &checkout, "caret-candidate", None).unwrap();
        let registry = fixture.path().join(REGISTRY_FILE);
        record_created(
            &registry,
            "ws-1".to_owned(),
            "ws-source".to_owned(),
            &source_dir,
            "caret-candidate".to_owned(),
            base.to_string(),
            &checkout,
        )
        .unwrap();
        let candidate_repo = Repository::open(&checkout).unwrap();
        let author = git2::Signature::now("Fixture", "fixture@example.invalid").unwrap();
        std::fs::write(checkout.join("file"), "candidate").unwrap();
        let mut index = candidate_repo.index().unwrap();
        index.add_path(Path::new("file")).unwrap();
        // Persist the index so other handles see the staged state.
        index.write().unwrap();
        let tree = candidate_repo
            .find_tree(index.write_tree().unwrap())
            .unwrap();
        let parent = candidate_repo.find_commit(base).unwrap();
        candidate_repo
            .commit(
                Some("HEAD"),
                &author,
                &author,
                "candidate",
                &tree,
                &[&parent],
            )
            .unwrap();

        let result = cleanup(&registry, "ws-1", &checkout, &source_dir, false).unwrap();
        assert!(result.worktree_removed);
        assert!(!result.branch_deleted);
        assert!(result
            .branch_kept_reason
            .as_deref()
            .is_some_and(|reason| reason.contains("kept")));
        // The branch and its commit stay reachable.
        assert!(repo
            .find_branch("caret-candidate", git2::BranchType::Local)
            .is_ok());
        assert!(!checkout.exists());
    }

    #[test]
    fn preview_rejects_a_checkout_that_lost_its_source_link() {
        let fixture = tempfile::tempdir().unwrap();
        let (repo, _) = fixture_repo(fixture.path());
        let checkout = fixture.path().join("isolated");
        create(repo.workdir().unwrap(), &checkout, "caret-candidate", None).unwrap();
        let registry = fixture.path().join(REGISTRY_FILE);
        record_created(
            &registry,
            "ws-1".to_owned(),
            "ws-source".to_owned(),
            repo.workdir().unwrap(),
            "caret-candidate".to_owned(),
            "x".to_owned(),
            &checkout,
        )
        .unwrap();
        // A different repository as "source": the worktree is not linked to it.
        let other = Repository::init(fixture.path().join("other")).unwrap();
        let error = preview(&registry, "ws-1", &checkout, other.workdir().unwrap()).unwrap();
        assert!(!error.is_linked_worktree);
        assert!(cleanup(&registry, "ws-1", &checkout, other.workdir().unwrap(), true).is_err());
    }

    #[test]
    fn isolates_two_checkouts_from_each_other_and_a_dirty_source() {
        let fixture = tempfile::tempdir().unwrap();
        let source = fixture.path().join("source");
        let repo = Repository::init(&source).unwrap();
        let author = git2::Signature::now("Fixture", "fixture@example.invalid").unwrap();
        std::fs::write(source.join("file"), "base").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file")).unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let base = repo
            .commit(Some("HEAD"), &author, &author, "base", &tree, &[])
            .unwrap();
        std::fs::write(source.join("file"), "dirty").unwrap();
        let first = fixture.path().join("first");
        let second = fixture.path().join("second");
        assert_eq!(
            create(&source, &first, "caret-first", None).unwrap(),
            base.to_string()
        );
        assert_eq!(
            create(&source, &second, "caret-second", None).unwrap(),
            base.to_string()
        );
        std::fs::write(first.join("file"), "first edit").unwrap();
        assert_eq!(
            std::fs::read_to_string(second.join("file")).unwrap(),
            "base"
        );
        assert_eq!(
            std::fs::read_to_string(source.join("file")).unwrap(),
            "dirty"
        );
        assert_eq!(
            Repository::open(first).unwrap().head().unwrap().shorthand(),
            Some("caret-first")
        );
    }
    #[test]
    fn records_a_decision_only_for_the_current_clean_candidate() {
        use crate::work_items::{
            candidate_diff, promote_candidate, save, update_candidate, CandidateAction,
        };

        let fixture = tempfile::tempdir().unwrap();
        let source = fixture.path().join("source");
        let repo = Repository::init(&source).unwrap();
        let author = git2::Signature::now("Fixture", "fixture@example.invalid").unwrap();
        let base_tree = repo
            .find_tree(repo.index().unwrap().write_tree().unwrap())
            .unwrap();
        let base = repo
            .commit(Some("HEAD"), &author, &author, "base", &base_tree, &[])
            .unwrap();
        let checkout = fixture.path().join("isolated");
        create(&source, &checkout, "caret-candidate", None).unwrap();
        let candidate_repo = Repository::open(&checkout).unwrap();
        std::fs::write(checkout.join("change"), "candidate").unwrap();
        let mut index = candidate_repo.index().unwrap();
        index.add_path(Path::new("change")).unwrap();
        index.write().unwrap();
        let tree = candidate_repo
            .find_tree(index.write_tree().unwrap())
            .unwrap();
        let parent = candidate_repo.find_commit(base).unwrap();
        let commit = candidate_repo
            .commit(
                Some("HEAD"),
                &author,
                &author,
                "candidate",
                &tree,
                &[&parent],
            )
            .unwrap();
        let store = fixture.path().join("work.json");
        save(&store, "workspace".to_owned(), serde_json::from_value(serde_json::json!({
            "threadId": "thread", "title": "Change", "owner": "Maintainer", "acceptance": "CI passes"
        })).unwrap()).unwrap();
        let update = |revision, action| {
            update_candidate(
                &store,
                "workspace",
                "thread",
                revision,
                &checkout,
                &base.to_string(),
                action,
            )
        };
        update(1, CandidateAction::Record).unwrap();
        let decide = |sha: String| CandidateAction::Decide {
            commit: sha,
            reviewer: "Maintainer".to_owned(),
            rationale: "Reviewed the committed patch".to_owned(),
            accepted: true,
        };
        assert!(update(2, decide(base.to_string())).is_err());
        std::fs::write(checkout.join("change"), "uncommitted").unwrap();
        assert!(update(2, decide(commit.to_string())).is_err());
        std::fs::write(checkout.join("change"), "candidate").unwrap();
        let result = serde_json::to_value(update(2, decide(commit.to_string())).unwrap()).unwrap();
        assert_eq!(result["candidates"][0]["decision"]["accepted"], true);
        assert!(update(3, decide(commit.to_string())).is_err());
        std::fs::write(checkout.join("change"), "uncommitted").unwrap();
        let diff = serde_json::to_value(
            candidate_diff(
                &store,
                "workspace",
                "thread",
                &commit.to_string(),
                &checkout,
            )
            .unwrap(),
        )
        .unwrap();
        assert!(diff["patch"].as_str().unwrap().contains("+candidate"));
        assert!(!diff["patch"].as_str().unwrap().contains("uncommitted"));
        let promote = || {
            promote_candidate(
                &store,
                &checkout,
                "workspace",
                "thread",
                3,
                &commit.to_string(),
            )
        };
        let branch = promote().unwrap();
        assert_eq!(promote().unwrap(), branch);
        assert_eq!(
            repo.find_branch(&branch, git2::BranchType::Local)
                .unwrap()
                .get()
                .target(),
            Some(commit)
        );
        assert_eq!(repo.head().unwrap().target(), Some(base));
        assert_eq!(
            std::fs::read_to_string(checkout.join("change")).unwrap(),
            "uncommitted"
        );
        let target = crate::candidate_integration::target(&repo).unwrap();
        let integrate = |expected: &str| {
            crate::candidate_integration::integrate(&repo, &target.branch, expected, commit)
        };
        assert!(integrate(&commit.to_string()).is_err());
        std::fs::write(source.join("unrelated"), "keep me").unwrap();
        assert!(integrate(&target.revision).is_err());
        assert_eq!(repo.head().unwrap().target(), Some(base));
        std::fs::remove_file(source.join("unrelated")).unwrap();
        integrate(&target.revision).unwrap();
        assert_eq!(repo.head().unwrap().target(), Some(commit));
        assert_eq!(
            std::fs::read_to_string(source.join("change")).unwrap(),
            "candidate"
        );
        assert_eq!(
            std::fs::read_to_string(checkout.join("change")).unwrap(),
            "uncommitted"
        );
    }
}
