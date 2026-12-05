//! Shared control-plane core: authenticated identities, repository scopes,
//! work items, decisions with expiry and expected versions, and an
//! append-only audit log. Pure domain logic; the HTTP layer is a thin shell.
//!
//! Authority model:
//! - Every mutation is authorized where it happens, against the acting
//!   identity's repository scopes.
//! - Decisions carry actor, authority (identity), target (work item +
//!   revision + commit), basis, and an optional expiry.
//! - A stale expected revision or a conflicting accepted decision is
//!   rejected; history preserves both attempts.
//! - Revocation takes effect on the next authorization check.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::Path;

pub(crate) const SERVICE_FILE: &str = "service-state.json";
const MAX_HISTORY: usize = 50_000;
static SERVICE_WRITES: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Identity {
    pub(crate) id: String,
    pub(crate) label: String,
    pub(crate) kind: IdentityKind,
    /// SHA-256 of the bearer token; the raw token is never stored.
    pub(crate) token_hash: String,
    /// Repository scopes: either `*` or `owner/repo` entries.
    pub(crate) scopes: Vec<String>,
    #[serde(default)]
    pub(crate) revoked: bool,
    #[serde(default)]
    pub(crate) administrator: bool,
    pub(crate) created_at_ms: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum IdentityKind {
    Human,
    Service,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkItem {
    pub(crate) id: String,
    pub(crate) repository: String,
    pub(crate) revision: u32,
    pub(crate) title: String,
    pub(crate) owner: String,
    pub(crate) acceptance: String,
    #[serde(default)]
    pub(crate) decisions: Vec<DecisionRecord>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DecisionRecord {
    pub(crate) actor: String,
    /// Identity id that carried the authority for this decision.
    pub(crate) authority: String,
    pub(crate) accepted: bool,
    pub(crate) rationale: String,
    pub(crate) commit: String,
    pub(crate) expected_revision: u32,
    pub(crate) at_ms: u64,
    /// After this instant the decision can no longer be acted on.
    #[serde(default)]
    pub(crate) expires_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AuditEntry {
    pub(crate) at_ms: u64,
    pub(crate) actor: String,
    pub(crate) action: String,
    pub(crate) target: String,
    pub(crate) detail: String,
    /// Was the action allowed?
    pub(crate) allowed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ServiceState {
    pub(crate) version: u32,
    #[serde(default)]
    pub(crate) identities: Vec<Identity>,
    #[serde(default)]
    pub(crate) work_items: BTreeMap<String, WorkItem>,
    #[serde(default)]
    pub(crate) audit: Vec<AuditEntry>,
}

pub(crate) fn hash_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    format!("{:x}", hasher.finalize())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn load(path: &Path) -> Result<ServiceState, String> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let state: ServiceState = serde_json::from_slice(&bytes)
                .map_err(|error| format!("Service store is unreadable: {error}"))?;
            if state.version != 1 {
                return Err("Unsupported service store version.".to_owned());
            }
            Ok(state)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(ServiceState {
            version: 1,
            ..Default::default()
        }),
        Err(error) => Err(format!("Could not read the service store: {error}")),
    }
}

pub(crate) fn persist(path: &Path, state: &ServiceState) -> Result<(), String> {
    let parent = path.parent().ok_or("Service store has no parent folder")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut staged, state).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    staged.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

fn audit(state: &mut ServiceState, entry: AuditEntry) {
    state.audit.push(entry);
    if state.audit.len() > MAX_HISTORY {
        let overflow = state.audit.len() - MAX_HISTORY;
        state.audit.drain(0..overflow);
    }
}

fn authorize<'a>(
    state: &'a ServiceState,
    token: &str,
    repository: Option<&str>,
) -> Result<&'a Identity, String> {
    let hash = hash_token(token);
    let identity = state
        .identities
        .iter()
        .find(|identity| identity.token_hash == hash)
        .ok_or_else(|| "Unknown credential.".to_owned())?;
    if identity.revoked {
        return Err("This credential has been revoked.".to_owned());
    }
    if let Some(repository) = repository {
        if !has_scope(identity, repository) {
            return Err(format!("{} has no scope for {repository}.", identity.label));
        }
    }
    Ok(identity)
}

pub(crate) fn with_board_actor<T>(
    path: &Path,
    token: &str,
    repository: &str,
    operation: impl FnOnce(crate::board::Author) -> Result<T, String>,
) -> Result<T, String> {
    let _guard = SERVICE_WRITES.lock();
    let state = load(path)?;
    let identity = authorize(&state, token, Some(repository))?;
    operation(crate::board::Author {
        id: identity.id.clone(),
        label: identity.label.clone(),
    })
}

fn has_scope(identity: &Identity, repository: &str) -> bool {
    identity
        .scopes
        .iter()
        .any(|scope| scope == "*" || scope.eq_ignore_ascii_case(repository))
}

pub(crate) fn administrator(state: &ServiceState) -> Option<&Identity> {
    // Earlier versions created the local bootstrap identity first without a role.
    state
        .identities
        .iter()
        .find(|identity| identity.administrator)
        .or_else(|| {
            state.identities.first().filter(|identity| {
                identity.kind == IdentityKind::Human
                    && identity.label == "Caret Admin"
                    && identity.scopes.iter().any(|scope| scope == "*")
            })
        })
}

fn authorize_admin<'a>(state: &'a ServiceState, token: &str) -> Result<&'a Identity, String> {
    let identity = authorize(state, token, None)?;
    if administrator(state).is_some_and(|admin| admin.id == identity.id) {
        Ok(identity)
    } else {
        Err("Administrator authorization is required.".to_owned())
    }
}

/// Creates an identity and returns the raw token once; it cannot be shown again.
pub(crate) fn create_identity(
    path: &Path,
    label: &str,
    kind: IdentityKind,
    scopes: Vec<String>,
    admin_token: &str,
) -> Result<(Identity, String), String> {
    let _guard = SERVICE_WRITES.lock();
    let mut state = load(path)?;
    let admin = authorize_admin(&state, admin_token)?.label.clone();
    let label = label.trim();
    if label.is_empty() || label.len() > 160 {
        return Err("Identity label must be 1-160 characters.".to_owned());
    }
    if scopes.is_empty() {
        return Err("An identity needs at least one repository scope.".to_owned());
    }
    let token = format!("cst_{}", uuid::Uuid::new_v4().simple());
    let identity = Identity {
        id: uuid::Uuid::new_v4().to_string(),
        label: label.to_owned(),
        kind,
        token_hash: hash_token(&token),
        scopes,
        revoked: false,
        administrator: false,
        created_at_ms: now_ms(),
    };
    state.identities.push(identity.clone());
    audit(
        &mut state,
        AuditEntry {
            at_ms: now_ms(),
            actor: admin,
            action: "identity.created".to_owned(),
            target: identity.id.clone(),
            detail: format!("{} ({:?})", identity.label, identity.kind),
            allowed: true,
        },
    );
    persist(path, &state)?;
    Ok((identity, token))
}

pub(crate) fn revoke_identity(
    path: &Path,
    identity_id: &str,
    admin_token: &str,
) -> Result<(), String> {
    let _guard = SERVICE_WRITES.lock();
    let mut state = load(path)?;
    let admin = authorize_admin(&state, admin_token)?;
    if admin.id == identity_id {
        return Err("The service administrator cannot revoke its own credential.".to_owned());
    }
    let admin = admin.label.clone();
    let identity = state
        .identities
        .iter_mut()
        .find(|identity| identity.id == identity_id)
        .ok_or("No identity with this ID.")?;
    identity.revoked = true;
    audit(
        &mut state,
        AuditEntry {
            at_ms: now_ms(),
            actor: admin,
            action: "identity.revoked".to_owned(),
            target: identity_id.to_owned(),
            detail: String::new(),
            allowed: true,
        },
    );
    persist(path, &state)
}

/// Upserts a work item snapshot from a client. The expected revision guards
/// against lost updates; `None` creates.
pub(crate) fn upsert_work_item(
    path: &Path,
    token: &str,
    input: WorkItemUpsert,
    now: u64,
) -> Result<WorkItem, String> {
    let _guard = SERVICE_WRITES.lock();
    let mut state = load(path)?;
    let identity = authorize(&state, token, Some(&input.repository))?;
    let label = identity.label.clone();
    let existing = state.work_items.get(&input.id).cloned();
    let item = match existing {
        Some(existing) => {
            authorize(&state, token, Some(&existing.repository))?;
            if !existing.repository.eq_ignore_ascii_case(&input.repository) {
                return Err("The work item repository cannot change.".to_owned());
            }
            if input.expected_revision != Some(existing.revision) {
                audit_conflict(&mut state, &label, "work-item.upsert.conflict", &input.id);
                persist(path, &state)?;
                return Err("The work item changed; reload it before saving.".to_owned());
            }
            WorkItem {
                id: existing.id,
                repository: input.repository,
                revision: existing.revision + 1,
                title: input.title,
                owner: input.owner,
                acceptance: input.acceptance,
                decisions: existing.decisions,
            }
        }
        None if input.expected_revision.is_some() => {
            return Err("The work item changed; reload it before saving.".to_owned());
        }
        None => WorkItem {
            id: input.id.clone(),
            repository: input.repository,
            revision: 1,
            title: input.title,
            owner: input.owner,
            acceptance: input.acceptance,
            decisions: Vec::new(),
        },
    };
    audit(
        &mut state,
        AuditEntry {
            at_ms: now,
            actor: label,
            action: "work-item.upsert".to_owned(),
            target: item.id.clone(),
            detail: format!("revision {}", item.revision),
            allowed: true,
        },
    );
    state.work_items.insert(item.id.clone(), item.clone());
    persist(path, &state)?;
    Ok(item)
}

fn audit_conflict(state: &mut ServiceState, actor: &str, action: &str, target: &str) {
    audit(
        state,
        AuditEntry {
            at_ms: now_ms(),
            actor: actor.to_owned(),
            action: action.to_owned(),
            target: target.to_owned(),
            detail: "stale version".to_owned(),
            allowed: false,
        },
    );
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkItemUpsert {
    pub(crate) id: String,
    pub(crate) repository: String,
    #[serde(default)]
    pub(crate) expected_revision: Option<u32>,
    pub(crate) title: String,
    pub(crate) owner: String,
    pub(crate) acceptance: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DecisionInput {
    pub(crate) work_item_revision: u32,
    pub(crate) commit: String,
    pub(crate) accepted: bool,
    pub(crate) rationale: String,
    /// When the decision's authority lapses.
    #[serde(default)]
    pub(crate) expires_ms: Option<u64>,
}

/// Records a decision against an exact work item revision and commit.
/// Concurrent conflicting decisions are both recorded and the loser rejected.
pub(crate) fn record_decision(
    path: &Path,
    token: &str,
    work_item_id: &str,
    input: DecisionInput,
    now: u64,
) -> Result<WorkItem, String> {
    if input.rationale.trim().is_empty() || input.rationale.chars().count() > 4000 {
        return Err("Rationale must be 1-4000 characters.".to_owned());
    }
    if let Some(expires) = input.expires_ms {
        if expires <= now {
            return Err("The decision expiry must be in the future.".to_owned());
        }
    }
    let _guard = SERVICE_WRITES.lock();
    let mut state = load(path)?;
    let repository = state
        .work_items
        .get(work_item_id)
        .map(|item| item.repository.clone());
    let Some(repository) = repository else {
        return Err("No work item with this ID.".to_owned());
    };
    let identity = authorize(&state, token, Some(&repository))?;
    if identity.kind != IdentityKind::Human {
        return Err("A human identity is required to record a decision.".to_owned());
    }
    let actor = identity.label.clone();
    let authority = identity.id.clone();
    let item = state
        .work_items
        .get_mut(work_item_id)
        .expect("checked above");
    if item.decisions.iter().any(|decision| {
        decision.authority == authority
            && decision.accepted == input.accepted
            && decision.commit == input.commit
            && decision.rationale == input.rationale.trim()
            && decision.expires_ms == input.expires_ms
            && !decision_is_expired(decision, now)
    }) {
        return Ok(item.clone());
    }
    if item.revision != input.work_item_revision {
        let detail = format!(
            "expected {} got {}",
            input.work_item_revision, item.revision
        );
        audit(
            &mut state,
            AuditEntry {
                at_ms: now,
                actor,
                action: "decision.rejected".to_owned(),
                target: work_item_id.to_owned(),
                detail,
                allowed: false,
            },
        );
        persist(path, &state)?;
        return Err("The work item changed; reload it before deciding.".to_owned());
    }
    if let Some(conflicting) = item
        .decisions
        .iter()
        .find(|decision| input.accepted && decision.accepted && !decision_is_expired(decision, now))
    {
        let conflicting = conflicting.actor.clone();
        audit(
            &mut state,
            AuditEntry {
                at_ms: now,
                actor,
                action: "decision.rejected".to_owned(),
                target: work_item_id.to_owned(),
                detail: format!("already accepted by {conflicting}"),
                allowed: false,
            },
        );
        persist(path, &state)?;
        return Err(format!(
            "This work item already has an accepted decision by {conflicting}."
        ));
    }
    let record = DecisionRecord {
        actor: actor.clone(),
        authority,
        accepted: input.accepted,
        rationale: input.rationale.trim().to_owned(),
        commit: input.commit.clone(),
        expected_revision: input.work_item_revision,
        at_ms: now,
        expires_ms: input.expires_ms,
    };
    item.decisions.push(record);
    item.revision += 1;
    let updated = item.clone();
    audit(
        &mut state,
        AuditEntry {
            at_ms: now,
            actor,
            action: if input.accepted {
                "decision.accepted"
            } else {
                "decision.declined"
            }
            .to_owned(),
            target: work_item_id.to_owned(),
            detail: format!("commit {}", input.commit),
            allowed: true,
        },
    );
    persist(path, &state)?;
    Ok(updated)
}

pub(crate) fn take_ownership(
    path: &Path,
    token: &str,
    id: &str,
    expected_revision: u32,
    now: u64,
) -> Result<WorkItem, String> {
    let _guard = SERVICE_WRITES.lock();
    let mut state = load(path)?;
    let existing = state
        .work_items
        .get(id)
        .ok_or("No work item with this ID.")?;
    let identity = authorize(&state, token, Some(&existing.repository))?;
    if identity.kind != IdentityKind::Human {
        return Err("A human identity is required to take ownership.".to_owned());
    }
    let actor = identity.label.clone();
    if existing.revision != expected_revision {
        return Err("The work item changed; reload it before taking ownership.".to_owned());
    }
    if existing
        .decisions
        .iter()
        .any(|decision| decision.accepted && !decision_is_expired(decision, now))
    {
        return Err("This work item already has an active acceptance.".to_owned());
    }
    let mut item = existing.clone();
    let previous = std::mem::replace(&mut item.owner, actor.clone());
    item.revision = item
        .revision
        .checked_add(1)
        .ok_or("Work item revision limit reached.")?;
    state.work_items.insert(item.id.clone(), item.clone());
    audit(
        &mut state,
        AuditEntry {
            at_ms: now,
            actor,
            action: "work-item.takeover".to_owned(),
            target: id.to_owned(),
            detail: format!("Previous owner: {previous}"),
            allowed: true,
        },
    );
    persist(path, &state)?;
    Ok(item)
}

pub(crate) fn list_work_items(
    path: &Path,
    token: &str,
    repository: Option<&str>,
) -> Result<Vec<WorkItem>, String> {
    let state = load(path)?;
    let identity = authorize(&state, token, repository)?;
    Ok(state
        .work_items
        .values()
        .filter(|item| has_scope(identity, &item.repository))
        .filter(|item| repository.is_none_or(|repo| item.repository.eq_ignore_ascii_case(repo)))
        .cloned()
        .collect())
}

/// A decision whose authority has expired is flagged for callers.
pub(crate) fn decision_is_expired(decision: &DecisionRecord, now: u64) -> bool {
    decision.expires_ms.is_some_and(|expires| expires <= now)
}

pub(crate) fn audit_log(path: &Path, token: &str, limit: usize) -> Result<Vec<AuditEntry>, String> {
    let state = load(path)?;
    authorize_admin(&state, token)?;
    let start = state.audit.len().saturating_sub(limit.clamp(1, 1000));
    Ok(state.audit[start..].to_vec())
}

/// Drops resolved audit entries older than the retention window.
pub(crate) fn prune(path: &Path, now: u64, retention_ms: u64) -> Result<usize, String> {
    let _guard = SERVICE_WRITES.lock();
    let mut state = load(path)?;
    let cutoff = now.saturating_sub(retention_ms);
    let before = state.audit.len();
    state.audit.retain(|entry| entry.at_ms >= cutoff);
    let removed = before - state.audit.len();
    if removed > 0 {
        persist(path, &state)?;
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Fixture {
        _dir: tempfile::TempDir,
        path: PathBuf,
        admin: String,
        human: String,
        human_id: String,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SERVICE_FILE);
        let admin = format!("cst_admin_{}", uuid::Uuid::new_v4().simple());
        // Bootstrap: create the admin identity directly with a known hash.
        let state = ServiceState {
            version: 1,
            identities: vec![Identity {
                id: "admin-id".to_owned(),
                label: "Admin".to_owned(),
                kind: IdentityKind::Human,
                token_hash: hash_token(&admin),
                scopes: vec!["*".to_owned()],
                revoked: false,
                administrator: true,
                created_at_ms: 0,
            }],
            ..Default::default()
        };
        persist(&path, &state).unwrap();
        let (identity, human) = create_identity(
            &path,
            "Maintainer",
            IdentityKind::Human,
            vec!["owner/repo".to_owned()],
            &admin,
        )
        .unwrap();
        Fixture {
            _dir: dir,
            path,
            admin,
            human,
            human_id: identity.id,
        }
    }

    fn upsert_input() -> WorkItemUpsert {
        serde_json::from_value(serde_json::json!({
            "id": "wi-1",
            "repository": "owner/repo",
            "expectedRevision": null,
            "title": "Fix failing tests",
            "owner": "Maintainer",
            "acceptance": "CI passes"
        }))
        .unwrap()
    }

    #[test]
    fn tokens_never_stored_in_the_clear_and_scopes_gating_works() {
        let fx = fixture();
        let text = std::fs::read_to_string(&fx.path).unwrap();
        assert!(!text.contains(&fx.human));
        assert!(text.contains(&hash_token(&fx.human)));

        // Out-of-scope repository.
        let mut out_of_scope = upsert_input();
        out_of_scope.repository = "other/repo".to_owned();
        assert!(upsert_work_item(&fx.path, &fx.human, out_of_scope, 100).is_err());
        // In-scope works.
        assert!(upsert_work_item(&fx.path, &fx.human, upsert_input(), 100).is_ok());
        // Unknown token fails.
        assert!(upsert_work_item(&fx.path, "cst_bogus", upsert_input(), 100).is_err());
    }

    #[test]
    fn scoped_identities_cannot_read_or_change_another_repository_or_administer() {
        let fx = fixture();
        let mut private = upsert_input();
        private.repository = "other/repo".to_owned();
        upsert_work_item(&fx.path, &fx.admin, private, 100).unwrap();
        assert!(list_work_items(&fx.path, &fx.human, None)
            .unwrap()
            .is_empty());
        let mut move_item = upsert_input();
        move_item.expected_revision = Some(1);
        assert!(upsert_work_item(&fx.path, &fx.human, move_item, 101).is_err());
        assert!(create_identity(
            &fx.path,
            "Other",
            IdentityKind::Human,
            vec!["*".into()],
            &fx.human
        )
        .is_err());
        assert!(revoke_identity(&fx.path, "admin-id", &fx.human).is_err());
        assert!(audit_log(&fx.path, &fx.human, 100).is_err());
    }

    #[test]
    fn unreadable_service_state_is_preserved() {
        let fx = fixture();
        let corrupt = b"{";
        std::fs::write(&fx.path, corrupt).unwrap();
        assert!(upsert_work_item(&fx.path, &fx.admin, upsert_input(), 100).is_err());
        assert_eq!(std::fs::read(&fx.path).unwrap(), corrupt);
    }

    #[test]
    fn decisions_require_matching_revision_and_single_acceptance() {
        let fx = fixture();
        upsert_work_item(&fx.path, &fx.human, upsert_input(), 100).unwrap();
        let decision = |revision: u32, accepted: bool| DecisionInput {
            work_item_revision: revision,
            commit: "abc123".to_owned(),
            accepted,
            rationale: "Reviewed the committed patch".to_owned(),
            expires_ms: None,
        };
        // Stale revision.
        assert!(record_decision(&fx.path, &fx.human, "wi-1", decision(2, true), 110).is_err());
        // Accept works and bumps the revision.
        let updated = record_decision(&fx.path, &fx.human, "wi-1", decision(1, true), 110).unwrap();
        assert_eq!(updated.revision, 2);
        // A second acceptance races and loses, but both are recorded in audit.
        assert!(record_decision(&fx.path, &fx.human, "wi-1", decision(1, true), 120).is_ok());
        let mut competing = decision(2, true);
        competing.commit = "def456".to_owned();
        assert!(record_decision(&fx.path, &fx.human, "wi-1", competing, 120).is_err());
        let audit = audit_log(&fx.path, &fx.admin, 10).unwrap();
        assert!(audit
            .iter()
            .any(|entry| entry.action == "decision.rejected"));
        assert!(audit
            .iter()
            .any(|entry| entry.action == "decision.accepted"));
    }

    #[test]
    fn handoff_uses_the_authenticated_actor_and_rejects_stale_or_revoked_authority() {
        let fx = fixture();
        let mut pending = upsert_input();
        pending.owner = "Previous owner".into();
        upsert_work_item(&fx.path, &fx.admin, pending, 100).unwrap();
        let result = take_ownership(&fx.path, &fx.human, "wi-1", 1, 110).unwrap();
        assert_eq!(result.owner, "Maintainer");
        assert_eq!(result.revision, 2);
        assert!(take_ownership(&fx.path, &fx.human, "wi-1", 1, 111).is_err());
        revoke_identity(&fx.path, &fx.human_id, &fx.admin).unwrap();
        assert!(take_ownership(&fx.path, &fx.human, "wi-1", 2, 120).is_err());
        assert!(audit_log(&fx.path, &fx.admin, 10)
            .unwrap()
            .iter()
            .any(|entry| entry.action == "work-item.takeover"));
    }

    #[test]
    fn revocation_takes_effect_immediately() {
        let fx = fixture();
        revoke_identity(&fx.path, &fx.human_id, &fx.admin).unwrap();
        assert!(upsert_work_item(&fx.path, &fx.human, upsert_input(), 100).is_err());
        // Audit records the revocation.
        let audit = audit_log(&fx.path, &fx.admin, 10).unwrap();
        assert!(audit.iter().any(|entry| entry.action == "identity.revoked"));
    }

    #[test]
    fn expired_decisions_are_flagged_and_expiry_must_be_future() {
        let fx = fixture();
        upsert_work_item(&fx.path, &fx.human, upsert_input(), 100).unwrap();
        let late = DecisionInput {
            work_item_revision: 1,
            commit: "abc123".to_owned(),
            accepted: true,
            rationale: "ok".to_owned(),
            expires_ms: Some(50),
        };
        assert!(record_decision(&fx.path, &fx.human, "wi-1", late, 100).is_err());
        let input = DecisionInput {
            work_item_revision: 1,
            commit: "abc123".to_owned(),
            accepted: true,
            rationale: "ok".to_owned(),
            expires_ms: Some(200),
        };
        record_decision(&fx.path, &fx.human, "wi-1", input, 100).unwrap();
        let items = list_work_items(&fx.path, &fx.human, Some("owner/repo")).unwrap();
        assert!(decision_is_expired(&items[0].decisions[0], 300));
        assert!(!decision_is_expired(&items[0].decisions[0], 150));
    }

    #[test]
    fn retention_prunes_old_audit_entries() {
        let fx = fixture();
        let mut state = load(&fx.path).unwrap();
        state.audit.push(AuditEntry {
            at_ms: 1_000,
            actor: "old".to_owned(),
            action: "old".to_owned(),
            target: "t".to_owned(),
            detail: String::new(),
            allowed: true,
        });
        state.audit.push(AuditEntry {
            at_ms: 500_000,
            actor: "new".to_owned(),
            action: "new".to_owned(),
            target: "t".to_owned(),
            detail: String::new(),
            allowed: true,
        });
        persist(&fx.path, &state).unwrap();
        let removed = prune(&fx.path, 600_000, 100_000).unwrap();
        assert_eq!(removed, 1);
        let audit = audit_log(&fx.path, &fx.admin, 10).unwrap();
        assert!(audit.iter().all(|entry| entry.at_ms >= 500_000));
    }
}
