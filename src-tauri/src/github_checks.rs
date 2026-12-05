use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    process::Stdio,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CheckEvidence {
    repository: String,
    observed_at_ms: u64,
    truncated: bool,
    checks: Vec<CheckRun>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct CheckRun {
    id: u64,
    head_sha: String,
    name: String,
    status: String,
    conclusion: Option<String>,
}

#[derive(Deserialize)]
struct CheckPage {
    total_count: usize,
    check_runs: Vec<CheckRun>,
}

pub(crate) fn slug(remote: &str) -> Result<&str, String> {
    let path = remote
        .strip_prefix("https://github.com/")
        .or_else(|| remote.strip_prefix("git@github.com:"))
        .or_else(|| remote.strip_prefix("ssh://git@github.com/"))
        .ok_or("GitHub check evidence requires an origin on github.com.")?;
    let path = path.strip_suffix(".git").unwrap_or(path);
    let valid = |segment: &str| {
        !segment.is_empty()
            && segment != "."
            && segment != ".."
            && segment
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    };
    if !path
        .split_once('/')
        .is_some_and(|(owner, repo)| valid(owner) && valid(repo))
    {
        return Err("Origin must identify one GitHub owner and repository.".to_owned());
    }
    Ok(path)
}

pub(crate) fn origin(checkout: &Path) -> Result<String, String> {
    let repo = git2::Repository::open(checkout).map_err(|error| error.to_string())?;
    let remote = repo
        .find_remote("origin")
        .map_err(|_| "The workspace has no origin remote.")?;
    slug(remote.url().ok_or("Origin does not have a readable URL.")?).map(str::to_owned)
}

fn append_page(
    checks: &mut Vec<CheckRun>,
    commit: &str,
    page: CheckPage,
) -> Result<(usize, usize), String> {
    if page
        .check_runs
        .iter()
        .any(|check| !check.head_sha.eq_ignore_ascii_case(commit))
    {
        return Err("GitHub returned check evidence for a different commit.".to_owned());
    }
    let count = page.check_runs.len();
    checks.extend(page.check_runs);
    Ok((count, page.total_count))
}

async fn api_get(endpoint: &str) -> Result<Vec<u8>, String> {
    let output = tokio::time::timeout(
        Duration::from_secs(12),
        tokio::process::Command::new("gh")
            .env("PATH", crate::cursor_sdk_sidecar::desktop_tool_path()?)
            .args([
                "api",
                "--hostname",
                "github.com",
                "--method",
                "GET",
                endpoint,
            ])
            .env("GH_PROMPT_DISABLED", "1")
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| "GitHub request timed out.")?
    .map_err(|_| "Could not start the GitHub CLI. Install gh and sign in with gh auth login.")?;
    if !output.status.success() {
        return Err("GitHub request failed. Verify gh authentication, repository read access, and that the requested data is on GitHub.".to_owned());
    }
    Ok(output.stdout)
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkflowObservation {
    pub(crate) repository: String,
    pub(crate) run_id: u64,
    pub(crate) attempt: u32,
    pub(crate) status: String,
    pub(crate) conclusion: Option<String>,
    pub(crate) observed_at_ms: u64,
}

#[derive(Deserialize)]
struct WorkflowRepository {
    full_name: String,
}

#[derive(Deserialize)]
struct WorkflowRun {
    id: u64,
    run_attempt: u32,
    head_sha: String,
    status: String,
    conclusion: Option<String>,
    repository: WorkflowRepository,
}

fn decode_workflow(
    repository: &str,
    id: u64,
    bytes: &[u8],
) -> Result<(String, WorkflowObservation), String> {
    let run: WorkflowRun =
        serde_json::from_slice(bytes).map_err(|_| "GitHub returned an unreadable workflow run.")?;
    if run.id != id
        || !run.repository.full_name.eq_ignore_ascii_case(repository)
        || run.head_sha.len() != 40
        || git2::Oid::from_str(&run.head_sha).is_err()
        || run.run_attempt == 0
    {
        return Err(
            "GitHub returned a workflow run for a different repository or an invalid commit."
                .to_owned(),
        );
    }
    Ok((
        run.head_sha,
        WorkflowObservation {
            repository: repository.to_owned(),
            run_id: id,
            attempt: run.run_attempt,
            status: run.status,
            conclusion: run.conclusion,
            observed_at_ms: crate::run_journal::now_ms(),
        },
    ))
}

pub(crate) async fn fetch_workflow(
    repository: &str,
    id: u64,
) -> Result<(String, WorkflowObservation), String> {
    let endpoint = format!("repos/{repository}/actions/runs/{id}");
    decode_workflow(repository, id, &api_get(&endpoint).await?)
}

pub(crate) async fn fetch(repository: String, commit: &str) -> Result<CheckEvidence, String> {
    const PAGE_SIZE: usize = 100;
    const MAX_PAGES: usize = 5;
    let mut checks = Vec::new();
    let mut truncated = true;
    for page in 1..=MAX_PAGES {
        let endpoint = format!("repos/{repository}/commits/{commit}/check-runs?filter=latest&per_page={PAGE_SIZE}&page={page}");
        let output = api_get(&endpoint).await?;
        let page = serde_json::from_slice(&output)
            .map_err(|_| "GitHub returned an unreadable check response.")?;
        let (count, total) = append_page(&mut checks, commit, page)?;
        if count < PAGE_SIZE || checks.len() >= total {
            truncated = checks.len() < total;
            break;
        }
    }
    checks.sort_by_key(|check| check.id);
    let before = checks.len();
    checks.dedup_by_key(|check| check.id);
    truncated |= before != checks.len();
    let observed_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "The system clock is before the Unix epoch.")?
        .as_millis()
        .try_into()
        .map_err(|_| "The system clock is out of range.")?;
    Ok(CheckEvidence {
        repository,
        observed_at_ms,
        truncated,
        checks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "requires an authenticated GitHub CLI and a readable workflow run"]
    async fn live_workflow_observation() {
        let repo = std::env::var("CARET_SMOKE_GITHUB_REPOSITORY").unwrap();
        let repo = slug(&format!("https://github.com/{repo}"))
            .unwrap()
            .to_owned();
        let run_id = std::env::var("CARET_SMOKE_GITHUB_RUN_ID")
            .unwrap()
            .parse()
            .unwrap();
        let (revision, observation) = fetch_workflow(&repo, run_id).await.unwrap();
        assert_eq!(revision.len(), 40);
        assert_eq!(observation.repository, repo);
        assert_eq!(observation.run_id, run_id);
    }

    #[test]
    fn workflow_evidence_is_bound_to_the_repository_run_and_exact_commit() {
        let response = serde_json::json!({
            "id": 42, "run_attempt": 2, "head_sha": "a".repeat(40),
            "status": "completed", "conclusion": "failure", "repository": {"full_name": "Owner/Repo"}
        }).to_string();
        let (_, evidence) = decode_workflow("owner/repo", 42, response.as_bytes()).unwrap();
        assert_eq!(evidence.attempt, 2);
        assert_eq!(evidence.conclusion.as_deref(), Some("failure"));
        assert!(decode_workflow("owner/other", 42, response.as_bytes()).is_err());
        assert!(decode_workflow("owner/repo", 41, response.as_bytes()).is_err());
    }

    #[test]
    fn limits_credentialed_requests_to_github_repository_slugs() {
        assert_eq!(slug("git@github.com:team/repo.git").unwrap(), "team/repo");
        assert_eq!(slug("https://github.com/team/repo").unwrap(), "team/repo");
        assert!(slug("https://github.com.example/team/repo").is_err());
        assert!(slug("https://github.com/team/repo?x=1").is_err());
        assert!(slug("https://github.com/../repo").is_err());
    }

    #[test]
    fn rejects_entire_page_when_a_check_has_the_wrong_revision() {
        let mut checks = Vec::new();
        let page = serde_json::from_value(serde_json::json!({
            "total_count": 1, "check_runs": [
                {"id": 1, "head_sha": "other", "name": "test", "status": "completed", "conclusion": "success"}
            ]
        })).unwrap();
        assert!(append_page(&mut checks, "expected", page).is_err());
        assert!(checks.is_empty());
    }
}
