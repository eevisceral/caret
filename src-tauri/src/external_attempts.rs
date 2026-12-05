//! External execution attempts and the provider capability matrix.
//!
//! Caret launches runs through the local `@cursor/sdk` runtime. Operators
//! also launch runs outside Caret (terminal, CI, another machine); recording
//! those attempts in the same evidence model lets one workflow inspect both.
//! Capabilities are declared per source so unsupported controls show an
//! explicit explanation instead of a silent no-op.

use serde::{Deserialize, Serialize};
use std::path::Path;

static ATTEMPT_WRITES: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

pub(crate) const ATTEMPTS_FILE: &str = "external-attempts.json";

/// What a runtime can do, with an explanation for anything it cannot.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderCapabilities {
    pub(crate) id: String,
    pub(crate) label: String,
    pub(crate) launch: String,
    pub(crate) stream: bool,
    pub(crate) history: bool,
    pub(crate) cancel: CancelCapability,
    pub(crate) usage: String,
    pub(crate) evidence: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CancelCapability {
    pub(crate) supported: bool,
    pub(crate) explanation: Option<String>,
}

/// The local runtime Caret drives end to end.
pub(crate) fn local_runtime_capabilities() -> ProviderCapabilities {
    ProviderCapabilities {
        id: "cursor-local".to_owned(),
        label: "Cursor agents (@cursor/sdk, local)".to_owned(),
        launch: "Caret and the operator".to_owned(),
        stream: true,
        history: true,
        cancel: CancelCapability {
            supported: true,
            explanation: None,
        },
        usage: "Token usage per turn, billed totals unknown".to_owned(),
        evidence: "GitHub check runs on the candidate commit".to_owned(),
    }
}

/// Attempts started outside Caret.
pub(crate) fn external_capabilities() -> ProviderCapabilities {
    ProviderCapabilities {
        id: "external".to_owned(),
        label: "External runs (recorded by the operator)".to_owned(),
        launch: "The operator launches these outside Caret".to_owned(),
        stream: false,
        history: false,
        cancel: CancelCapability {
            supported: false,
            explanation: Some(
                "This run is outside Caret's control. Stop it where it is running.".to_owned(),
            ),
        },
        usage: "Unknown unless the operator records it".to_owned(),
        evidence: "GitHub check runs on the revision".to_owned(),
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExternalAttempt {
    pub(crate) id: String,
    pub(crate) workspace_id: String,
    /// The revision the attempt worked on, when known.
    pub(crate) revision: String,
    pub(crate) provider: String,
    pub(crate) note: String,
    pub(crate) recorded_by: String,
    pub(crate) recorded_at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) workflow: Option<crate::github_checks::WorkflowObservation>,
}

#[derive(Serialize, Deserialize)]
struct Document {
    version: u32,
    attempts: Vec<ExternalAttempt>,
}

fn load(path: &Path) -> Result<Document, String> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let document: Document = serde_json::from_slice(&bytes)
                .map_err(|error| format!("Attempt store is unreadable: {error}"))?;
            if document.version != 1 {
                return Err("Unsupported attempt store version.".to_owned());
            }
            Ok(document)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Document {
            version: 1,
            attempts: Vec::new(),
        }),
        Err(error) => Err(error.to_string()),
    }
}

fn persist(path: &Path, document: &Document) -> Result<(), String> {
    let parent = path.parent().ok_or("Attempt store has no parent folder")?;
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

const NOTE_LIMIT: usize = 2000;
const REVISION_LIMIT: usize = 128;

fn field(value: &str, label: &str, limit: usize, required: bool) -> Result<String, String> {
    let trimmed = value.trim();
    if (trimmed.is_empty() && required) || trimmed.chars().count() > limit {
        return Err(format!(
            "{label} must be at most {limit} characters and not empty."
        ));
    }
    Ok(trimmed.to_owned())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AttemptInput {
    pub(crate) workspace_id: String,
    pub(crate) revision: String,
    pub(crate) provider: String,
    pub(crate) note: String,
    pub(crate) recorded_by: String,
}

pub(crate) fn record(path: &Path, input: AttemptInput) -> Result<ExternalAttempt, String> {
    let _guard = ATTEMPT_WRITES.lock();
    let revision = field(&input.revision, "Revision", REVISION_LIMIT, true)?;
    let provider = field(&input.provider, "Provider", 160, true)?;
    let note = field(&input.note, "Note", NOTE_LIMIT, true)?;
    let recorded_by = field(&input.recorded_by, "Recorder", 160, true)?;
    let mut document = load(path)?;
    let attempt = ExternalAttempt {
        id: uuid::Uuid::new_v4().to_string(),
        workspace_id: input.workspace_id,
        revision,
        provider,
        note,
        recorded_by,
        workflow: None,
        recorded_at_ms: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis() as u64)
            .unwrap_or(0),
    };
    push_attempt(&mut document, attempt.clone());
    persist(path, &document)?;
    Ok(attempt)
}

fn push_attempt(document: &mut Document, attempt: ExternalAttempt) {
    document.attempts.push(attempt);
    const MAX_ATTEMPTS: usize = 5_000;
    if document.attempts.len() > MAX_ATTEMPTS {
        let overflow = document.attempts.len() - MAX_ATTEMPTS;
        document.attempts.drain(0..overflow);
    }
}

pub(crate) fn observe_workflow(
    path: &Path,
    workspace_id: String,
    revision: String,
    evidence: crate::github_checks::WorkflowObservation,
) -> Result<ExternalAttempt, String> {
    let _guard = ATTEMPT_WRITES.lock();
    let mut document = load(path)?;
    let attempt = if let Some(existing) = document.attempts.iter_mut().find(|attempt| {
        attempt.workspace_id == workspace_id
            && attempt.workflow.as_ref().is_some_and(|old| {
                old.repository.eq_ignore_ascii_case(&evidence.repository)
                    && old.run_id == evidence.run_id
                    && old.attempt == evidence.attempt
            })
    }) {
        if existing.revision != revision {
            return Err("The same workflow attempt reported a different commit.".to_owned());
        }
        if existing.workflow.as_ref().is_some_and(|old| {
            old.observed_at_ms > evidence.observed_at_ms
                || (old.status == "completed" && evidence.status != "completed")
        }) {
            return Ok(existing.clone());
        }
        existing.workflow = Some(evidence);
        existing.clone()
    } else {
        let attempt = ExternalAttempt {
            id: uuid::Uuid::new_v4().to_string(),
            workspace_id,
            revision,
            provider: "GitHub Actions".to_owned(),
            note: String::new(),
            recorded_by: "GitHub Actions".to_owned(),
            recorded_at_ms: evidence.observed_at_ms,
            workflow: Some(evidence),
        };
        push_attempt(&mut document, attempt.clone());
        attempt
    };
    persist(path, &document)?;
    Ok(attempt)
}

pub(crate) fn cloud_runtime_capabilities() -> ProviderCapabilities {
    ProviderCapabilities {
        id: "cursor-cloud".to_owned(),
        label: "Cursor cloud agents (@cursor/sdk)".to_owned(),
        launch: "Cloud agents in the command palette".to_owned(),
        stream: true,
        history: false,
        cancel: CancelCapability {
            supported: true,
            explanation: Some(
                "Stop applies only to the turn that is running in the Cloud agents panel."
                    .to_owned(),
            ),
        },
        usage: "Token events from the run when reported. Dollar cost is unknown.".to_owned(),
        evidence: "A pull request when the launch asked for one. Not a local candidate commit."
            .to_owned(),
    }
}

pub(crate) fn github_actions_capabilities() -> ProviderCapabilities {
    ProviderCapabilities {
        id: "github-actions".to_owned(),
        label: "GitHub Actions workflow runs".to_owned(),
        launch: "GitHub Actions".to_owned(),
        stream: false,
        history: false,
        cancel: CancelCapability {
            supported: false,
            explanation: Some("Manage workflow runs in GitHub Actions.".to_owned()),
        },
        usage: "Billing and runner usage are unknown".to_owned(),
        evidence: "Verified workflow run, attempt, commit and conclusion".to_owned(),
    }
}

pub(crate) fn list(path: &Path, workspace_id: &str) -> Result<Vec<ExternalAttempt>, String> {
    Ok(load(path)?
        .attempts
        .into_iter()
        .filter(|attempt| attempt.workspace_id == workspace_id)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input(workspace: &str) -> AttemptInput {
        serde_json::from_value(json!({
            "workspaceId": workspace,
            "revision": "abc123",
            "provider": "terminal cursor agent",
            "note": "Launched from my terminal to try the same fix.",
            "recordedBy": "Maintainer"
        }))
        .unwrap()
    }

    #[test]
    fn workflow_updates_keep_identity_and_do_not_reopen_terminal_attempts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ATTEMPTS_FILE);
        let mut evidence = crate::github_checks::WorkflowObservation {
            repository: "owner/repo".to_owned(),
            run_id: 12,
            attempt: 1,
            status: "completed".to_owned(),
            conclusion: Some("failure".to_owned()),
            observed_at_ms: 10,
        };
        let first = observe_workflow(&path, "w".into(), "abc".into(), evidence.clone()).unwrap();
        evidence.status = "queued".into();
        evidence.conclusion = None;
        evidence.observed_at_ms = 11;
        let replay = observe_workflow(&path, "w".into(), "abc".into(), evidence.clone()).unwrap();
        assert_eq!(replay.id, first.id);
        assert_eq!(replay.workflow.unwrap().status, "completed");
        assert!(observe_workflow(&path, "w".into(), "wrong".into(), evidence.clone()).is_err());
        evidence.attempt = 2;
        let retry = observe_workflow(&path, "w".into(), "abc".into(), evidence).unwrap();
        assert_ne!(retry.id, first.id);
        assert_eq!(list(&path, "w").unwrap().len(), 2);
    }

    #[test]
    fn records_and_lists_per_workspace_with_validation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ATTEMPTS_FILE);
        record(&path, input("w1")).unwrap();
        record(&path, input("w2")).unwrap();
        let w1 = list(&path, "w1").unwrap();
        assert_eq!(w1.len(), 1);
        assert_eq!(w1[0].revision, "abc123");
        assert_eq!(list(&path, "w3").unwrap().len(), 0);
        let mut bad = input("w1");
        bad.note = "  ".to_owned();
        assert!(record(&path, bad).is_err());
    }

    #[test]
    fn capabilities_state_what_each_source_can_do() {
        let local = local_runtime_capabilities();
        assert!(local.stream);
        assert!(local.cancel.supported);
        let external = external_capabilities();
        assert!(!external.stream);
        assert!(!external.cancel.supported);
        assert!(external
            .cancel
            .explanation
            .as_deref()
            .is_some_and(|text| text.contains("outside Caret's control")));
        let cloud = cloud_runtime_capabilities();
        assert!(cloud.stream);
        assert!(cloud.cancel.supported);
        assert!(cloud.usage.contains("Dollar cost is unknown"));
    }
}
