use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, path::Path};

pub(crate) const LOCAL_FILE: &str = "board.json";
pub(crate) const TEAM_FILE: &str = "team-board.json";
const LEASE_MS: u64 = 15 * 60 * 1000;
const MAX_THREADS: usize = 500;
const MAX_REPLIES: usize = 100;
static WRITES: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
pub(crate) static CHANGED: tokio::sync::Notify = tokio::sync::Notify::const_new();

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Author {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Message {
    id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    request_id: Option<String>,
    author: Author,
    body: String,
    created_at_ms: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "state")]
enum Task {
    Ready,
    Claimed {
        author: Author,
        #[serde(rename = "expiresAtMs")]
        expires_at_ms: u64,
    },
    Completed {
        author: Author,
        summary: String,
        #[serde(rename = "completedAtMs")]
        completed_at_ms: u64,
    },
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Thread {
    id: String,
    revision: u32,
    title: String,
    root: Message,
    replies: Vec<Message>,
    task: Option<Task>,
    updated_at_ms: u64,
}

#[derive(Serialize, Deserialize)]
struct Document {
    version: u32,
    channels: BTreeMap<String, Vec<Thread>>,
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Action {
    Create {
        request_id: String,
        title: String,
        body: String,
        task: bool,
    },
    Reply {
        thread_id: String,
        request_id: String,
        body: String,
    },
    Claim {
        thread_id: String,
        revision: u32,
    },
    Renew {
        thread_id: String,
        revision: u32,
    },
    Release {
        thread_id: String,
        revision: u32,
    },
    Complete {
        thread_id: String,
        revision: u32,
        summary: String,
    },
}

fn load(path: &Path) -> Result<Document, String> {
    let document = match fs::read(path) {
        Ok(bytes) => serde_json::from_slice::<Document>(&bytes)
            .map_err(|error| format!("Board store is unreadable: {error}"))?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Document {
            version: 1,
            channels: BTreeMap::new(),
        },
        Err(error) => return Err(format!("Could not read the board: {error}")),
    };
    if document.version != 1 {
        return Err("Unsupported board store version.".to_owned());
    }
    Ok(document)
}

fn persist(path: &Path, document: &Document) -> Result<(), String> {
    let parent = path.parent().ok_or("Missing board directory.")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut staged, document).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    staged.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

fn text(value: String, label: &str, limit: usize) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > limit {
        return Err(format!(
            "{label} must contain between 1 and {limit} characters."
        ));
    }
    Ok(value.to_owned())
}

fn request_id(id: &str) -> Result<(), String> {
    uuid::Uuid::parse_str(id)
        .map(|_| ())
        .map_err(|_| "Invalid request ID.".to_owned())
}

impl Thread {
    fn refresh_claim(&mut self, now: u64) {
        if matches!(self.task, Some(Task::Claimed { expires_at_ms, .. }) if expires_at_ms <= now) {
            self.task = Some(Task::Ready);
        }
    }

    fn require_claim(&self, actor: &Author) -> Result<(), String> {
        if matches!(&self.task, Some(Task::Claimed { author, .. }) if author.id == actor.id) {
            Ok(())
        } else {
            Err("Claim this task before changing its disposition.".to_owned())
        }
    }

    fn require_revision(&self, revision: u32) -> Result<(), String> {
        if self.revision == revision {
            Ok(())
        } else {
            Err("The thread changed. Refresh it and try again.".to_owned())
        }
    }
}

pub(crate) fn list(path: &Path, channel: &str, now: u64) -> Result<Vec<Thread>, String> {
    let mut threads = load(path)?.channels.remove(channel).unwrap_or_default();
    for thread in &mut threads {
        thread.refresh_claim(now);
    }
    threads.sort_by(|a, b| {
        b.updated_at_ms
            .cmp(&a.updated_at_ms)
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(threads)
}

pub(crate) fn read(
    path: &Path,
    channel: &str,
    thread_id: Option<&str>,
    now: u64,
) -> Result<Vec<Thread>, String> {
    let mut threads = list(path, channel, now)?;
    if let Some(id) = thread_id {
        threads.retain(|thread| thread.id == id);
        if threads.is_empty() {
            return Err("Thread not found.".to_owned());
        }
    } else {
        for thread in &mut threads {
            thread.root.body.clear();
            thread.replies.clear();
            if let Some(Task::Completed { summary, .. }) = &mut thread.task {
                summary.clear();
            }
        }
    }
    Ok(threads)
}

pub(crate) fn replies_after(
    path: &Path,
    channel: &str,
    thread_id: &str,
    after: &str,
) -> Result<Vec<Message>, String> {
    let document = load(path)?;
    let thread = document
        .channels
        .get(channel)
        .into_iter()
        .flatten()
        .find(|thread| thread.id == thread_id)
        .ok_or("Thread not found.")?;
    let start = if thread.root.id == after {
        0
    } else {
        thread
            .replies
            .iter()
            .position(|message| message.id == after)
            .ok_or("The reply cursor is not part of this thread.")?
            + 1
    };
    Ok(thread.replies[start..].to_vec())
}

pub(crate) fn apply(
    path: &Path,
    channel: &str,
    actor: Author,
    action: Action,
    now: u64,
) -> Result<Thread, String> {
    let _guard = WRITES.lock();
    let mut document = load(path)?;
    let threads = document.channels.entry(channel.to_owned()).or_default();
    let result = match action {
        Action::Create {
            request_id: id,
            title,
            body,
            task,
        } => {
            request_id(&id)?;
            if let Some(previous) = threads.iter().find(|thread| {
                thread.root.request_id.as_deref().unwrap_or(&thread.root.id) == id
                    && thread.root.author.id == actor.id
            }) {
                return Ok(previous.clone());
            }
            if threads.len() >= MAX_THREADS {
                return Err("This channel reached its thread limit.".to_owned());
            }
            let thread = Thread {
                id: uuid::Uuid::new_v4().to_string(),
                revision: 1,
                title: text(title, "Title", 160)?,
                root: Message {
                    id: uuid::Uuid::new_v4().to_string(),
                    request_id: Some(id),
                    author: actor,
                    body: text(body, "Message", 4000)?,
                    created_at_ms: now,
                },
                replies: Vec::new(),
                task: task.then_some(Task::Ready),
                updated_at_ms: now,
            };
            threads.push(thread.clone());
            thread
        }
        action => {
            let id = match &action {
                Action::Reply { thread_id, .. }
                | Action::Claim { thread_id, .. }
                | Action::Renew { thread_id, .. }
                | Action::Release { thread_id, .. }
                | Action::Complete { thread_id, .. } => thread_id,
                Action::Create { .. } => unreachable!(),
            };
            let thread = threads
                .iter_mut()
                .find(|thread| &thread.id == id)
                .ok_or("Thread not found.")?;
            thread.refresh_claim(now);
            match action {
                Action::Reply {
                    request_id: id,
                    body,
                    ..
                } => {
                    request_id(&id)?;
                    if thread.replies.iter().any(|reply| {
                        reply.request_id.as_deref().unwrap_or(&reply.id) == id
                            && reply.author.id == actor.id
                    }) {
                        return Ok(thread.clone());
                    }
                    if thread.replies.len() >= MAX_REPLIES {
                        return Err(
                            "This thread reached its reply limit. Continue in a new thread."
                                .to_owned(),
                        );
                    }
                    thread.replies.push(Message {
                        id: uuid::Uuid::new_v4().to_string(),
                        request_id: Some(id),
                        author: actor,
                        body: text(body, "Reply", 4000)?,
                        created_at_ms: now,
                    });
                }
                Action::Claim { revision, .. } => {
                    thread.require_revision(revision)?;
                    if !matches!(thread.task, Some(Task::Ready)) {
                        return Err("This task is no longer available.".to_owned());
                    }
                    thread.task = Some(Task::Claimed {
                        author: actor,
                        expires_at_ms: now.saturating_add(LEASE_MS),
                    });
                }
                Action::Renew { revision, .. } => {
                    thread.require_revision(revision)?;
                    thread.require_claim(&actor)?;
                    thread.task = Some(Task::Claimed {
                        author: actor,
                        expires_at_ms: now.saturating_add(LEASE_MS),
                    });
                }
                Action::Release { revision, .. } => {
                    thread.require_revision(revision)?;
                    thread.require_claim(&actor)?;
                    thread.task = Some(Task::Ready);
                }
                Action::Complete {
                    revision, summary, ..
                } => {
                    thread.require_revision(revision)?;
                    thread.require_claim(&actor)?;
                    thread.task = Some(Task::Completed {
                        author: actor,
                        summary: text(summary, "Result", 4000)?,
                        completed_at_ms: now,
                    });
                }
                Action::Create { .. } => unreachable!(),
            }
            thread.revision = thread
                .revision
                .checked_add(1)
                .ok_or("Thread revision limit reached.")?;
            thread.updated_at_ms = now;
            thread.clone()
        }
    };
    persist(path, &document)?;
    CHANGED.notify_waiters();
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn actor(id: &str) -> Author {
        Author {
            id: id.to_owned(),
            label: id.to_owned(),
        }
    }

    #[test]
    fn duplicate_posts_and_competing_claims_survive_reopen() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join(LOCAL_FILE);
        let id = uuid::Uuid::new_v4().to_string();
        let create = || Action::Create {
            request_id: id.clone(),
            title: "Release".into(),
            body: "Verify bundle".into(),
            task: true,
        };
        let task = apply(&path, "project", actor("first"), create(), 1).unwrap();
        assert_eq!(
            apply(&path, "project", actor("first"), create(), 2)
                .unwrap()
                .id,
            task.id
        );
        let claim = |revision| Action::Claim {
            thread_id: task.id.clone(),
            revision,
        };
        let claimed = apply(&path, "project", actor("first"), claim(1), 3).unwrap();
        assert!(apply(&path, "project", actor("second"), claim(1), 4).is_err());
        assert!(apply(
            &path,
            "project",
            actor("second"),
            Action::Complete {
                thread_id: task.id.clone(),
                revision: claimed.revision,
                summary: "Done".into(),
            },
            4
        )
        .is_err());
        let renewed = apply(&path, "project", actor("second"), claim(2), LEASE_MS + 4).unwrap();
        apply(
            &path,
            "project",
            actor("second"),
            Action::Complete {
                thread_id: task.id.clone(),
                revision: renewed.revision,
                summary: "Bundle verified".into(),
            },
            LEASE_MS + 5,
        )
        .unwrap();
        assert!(matches!(
            list(&path, "project", LEASE_MS + 6).unwrap()[0].task,
            Some(Task::Completed { .. })
        ));
        assert!(list(&path, "another project", 1).unwrap().is_empty());
    }
}
