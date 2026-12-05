use git2::{build::CheckoutBuilder, Oid, Repository, RepositoryState, StatusOptions};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IntegrationTarget {
    pub(crate) branch: String,
    pub(crate) revision: String,
}

pub(crate) fn target(repo: &Repository) -> Result<IntegrationTarget, String> {
    let head = repo.head().map_err(|error| error.to_string())?;
    let branch = head
        .name()
        .and_then(|name| name.strip_prefix("refs/heads/"))
        .filter(|_| head.is_branch())
        .ok_or("Check out a local branch in the source workspace before integrating.")?;
    let revision = head
        .target()
        .ok_or("The source branch does not point to a commit.")?;
    Ok(IntegrationTarget {
        branch: branch.to_owned(),
        revision: revision.to_string(),
    })
}

pub(crate) fn integrate(
    repo: &Repository,
    branch: &str,
    revision: &str,
    commit: Oid,
) -> Result<(), String> {
    if repo.state() != RepositoryState::Clean {
        return Err("Finish the Git operation running in the source workspace first.".to_owned());
    }
    let mut transaction = repo.transaction().map_err(|error| error.to_string())?;
    let branch_ref = format!("refs/heads/{branch}");
    transaction
        .lock_ref("HEAD")
        .map_err(|error| error.to_string())?;
    transaction
        .lock_ref(&branch_ref)
        .map_err(|error| error.to_string())?;
    let current = target(repo)?;
    if current.branch != branch || current.revision != revision {
        return Err(
            "The source branch changed after confirmation. Review its state before retrying."
                .to_owned(),
        );
    }
    let mut status_options = StatusOptions::new();
    status_options.include_untracked(true);
    if !repo
        .statuses(Some(&mut status_options))
        .map_err(|error| error.to_string())?
        .is_empty()
    {
        return Err(
            "Commit or set aside changes in the source checkout before integrating.".to_owned(),
        );
    }
    let from = Oid::from_str(revision).map_err(|error| error.to_string())?;
    if from == commit {
        return Ok(());
    }
    if !repo
        .graph_descendant_of(commit, from)
        .map_err(|error| error.to_string())?
    {
        return Err(
            "The source branch has diverged. Integrate the local candidate branch in Git."
                .to_owned(),
        );
    }
    let after = repo
        .find_commit(commit)
        .map_err(|error| error.to_string())?;
    transaction
        .set_target(
            &branch_ref,
            commit,
            None,
            "Caret: integrate accepted candidate",
        )
        .map_err(|error| error.to_string())?;
    let mut checkout = CheckoutBuilder::new();
    checkout.safe().overwrite_ignored(false);
    repo.checkout_tree(after.as_object(), Some(&mut checkout))
        .map_err(|error| format!("Could not update the source checkout: {error}"))?;
    transaction.commit().map_err(|error| {
        format!("The checkout was updated but Git could not finalize the branch reference. Inspect Git status before retrying: {error}")
    })?;
    Ok(())
}
