//! Credential storage for the Cursor API key.
//!
//! The key lives in the macOS Keychain. Legacy plaintext copies inside
//! `app_settings.json` migrate on startup in the safe order: write to the
//! Keychain, read the value back, and only then remove the settings field.
//! A locked or unavailable Keychain never destroys the old secret and never
//! exposes the secret through the general settings IPC.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

pub(crate) const KEYCHAIN_SERVICE: &str = "Caret";
pub(crate) const KEYCHAIN_ACCOUNT: &str = "cursor-api-key";

/// Where the effective credential was found. Never carries the secret itself.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum CredentialSource {
    Keychain,
    LegacySettings,
    Environment,
    None,
}

/// Backing store for one secret. Implementations must persist the value
/// durably and must not log it.
pub(crate) trait CredentialStore: Send + Sync {
    fn save(&self, service: &str, account: &str, secret: &str) -> Result<(), String>;
    fn load(&self, service: &str, account: &str) -> Result<Option<String>, String>;
    fn delete(&self, service: &str, account: &str) -> Result<(), String>;
}

/// macOS Keychain through the `security` CLI. The secret travels on stdin
/// (`security -i`) or stdout, never on the command line. On other platforms
/// the CLI is simply absent and every operation fails with a clear message.
pub(crate) struct KeychainStore;

mod security {
    use std::io::Write;
    use std::process::{Command, Stdio};

    pub(crate) enum Outcome {
        Ok(String),
        NotFound,
        Locked,
        Failed(String),
    }

    /// Runs `security` with an optional stdin payload and a hard timeout so a
    /// wedged helper cannot hang the app. Returns stdout on success.
    pub(crate) fn run(args: &[&str], stdin: Option<&str>) -> Outcome {
        let child = Command::new("security")
            .args(args)
            .stdin(if stdin.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn();
        let mut child = match child {
            Ok(child) => child,
            Err(error) => return Outcome::Failed(format!("could not start security: {error}")),
        };
        if let Some(payload) = stdin {
            if let Some(mut handle) = child.stdin.take() {
                // A broken pipe here still leaves the command runnable; the
                // exit status decides the outcome.
                let _ = handle.write_all(payload.as_bytes());
            }
        }
        // wait_with_output may block on an open pipe; collect on a worker
        // thread so the caller can bail out after a bounded wait.
        let shared = std::sync::Arc::new(std::sync::Mutex::new(Some(child)));
        let worker = shared.clone();
        let (sender, receiver) = std::sync::mpsc::channel();
        let _ = std::thread::spawn(move || {
            let result = worker
                .lock()
                .map_err(|_| "security process lock failed".to_owned())
                .and_then(|mut slot| {
                    slot.take()
                        .ok_or_else(|| "security already collected".to_owned())
                })
                .and_then(|child| child.wait_with_output().map_err(|error| error.to_string()));
            let _ = sender.send(result);
        });
        let finish = |output: std::process::Output| {
            if output.status.success() {
                Outcome::Ok(
                    String::from_utf8_lossy(&output.stdout)
                        .trim_end()
                        .to_owned(),
                )
            } else {
                let text = String::from_utf8_lossy(&output.stderr);
                let combined = String::from_utf8_lossy(&output.stdout);
                let message = text.trim();
                let message = if message.is_empty() {
                    combined.trim()
                } else {
                    message
                };
                let code = output.status.code().unwrap_or(-1);
                match code {
                    // "SecKeychainSearch ... could not be found"
                    44 => Outcome::NotFound,
                    // auth failed / interaction not allowed / user cancelled
                    45 | 51 | 128 => Outcome::Locked,
                    _ => Outcome::Failed(format!(
                        "security exited {code}: {}",
                        message.split('\n').next().unwrap_or("").trim()
                    )),
                }
            }
        };
        match receiver.recv_timeout(std::time::Duration::from_secs(8)) {
            Ok(Ok(output)) => finish(output),
            Ok(Err(error)) => Outcome::Failed(format!("security failed: {error}")),
            Err(_) => {
                if let Ok(mut slot) = shared.lock() {
                    if let Some(mut child) = slot.take() {
                        let _ = child.kill();
                    }
                }
                Outcome::Failed("security timed out.".to_owned())
            }
        }
    }
}

impl CredentialStore for KeychainStore {
    fn save(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        if secret.is_empty() {
            return Err("The credential must not be empty.".to_owned());
        }
        let payload = format!(
            "add-generic-password -U -s '{}' -a '{}' -w '{}'\n",
            escape(service),
            escape(account),
            escape(secret)
        );
        match security::run(&["-i"], Some(&payload)) {
            security::Outcome::Ok(_) => Ok(()),
            security::Outcome::Locked => {
                Err("The Keychain is locked. Unlock it, then save the credential again.".to_owned())
            }
            security::Outcome::NotFound => {
                Err("Could not store the credential: security reported not-found.".to_owned())
            }
            security::Outcome::Failed(error) => {
                Err(format!("Could not store the credential: {error}"))
            }
        }
    }

    fn load(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        match security::run(
            &["find-generic-password", "-s", service, "-a", account, "-w"],
            None,
        ) {
            security::Outcome::Ok(stdout) => Ok(Some(stdout)),
            security::Outcome::NotFound => Ok(None),
            security::Outcome::Locked => {
                Err("The Keychain is locked, so the saved credential is unavailable.".to_owned())
            }
            security::Outcome::Failed(error) => Err(error),
        }
    }

    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
        match security::run(
            &["delete-generic-password", "-s", service, "-a", account],
            None,
        ) {
            security::Outcome::Ok(_) | security::Outcome::NotFound => Ok(()),
            security::Outcome::Locked => Err(
                "The Keychain is locked, so the saved credential could not be removed.".to_owned(),
            ),
            security::Outcome::Failed(error) => {
                Err(format!("Could not remove the credential: {error}"))
            }
        }
    }
}

fn escape(value: &str) -> String {
    value.replace('\\', "\\\\").replace('\'', "\\'")
}

/// File-backed store used on non-macOS builds and in tests. The file is
/// JSON with mode 0600 (best effort on platforms without Unix permissions).
#[allow(dead_code)]
pub(crate) struct FileStore(pub std::path::PathBuf);

impl CredentialStore for FileStore {
    fn save(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        let mut entries = self.load_all()?;
        entries.insert(format!("{service}:{account}"), secret.to_owned());
        persist(&self.0, &entries)
    }

    fn load(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        Ok(self
            .load_all()?
            .get(&format!("{service}:{account}"))
            .cloned())
    }

    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
        let mut entries = self.load_all()?;
        entries.remove(&format!("{service}:{account}"));
        persist(&self.0, &entries)
    }
}

#[allow(dead_code)]
impl FileStore {
    fn load_all(&self) -> Result<std::collections::HashMap<String, String>, String> {
        match std::fs::read(&self.0) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|error| format!("Credential file is unreadable: {error}")),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Default::default()),
            Err(error) => Err(error.to_string()),
        }
    }
}

#[allow(dead_code)]
fn persist(path: &Path, entries: &std::collections::HashMap<String, String>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut staged =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("credential file has no parent")?)
            .map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut staged, entries).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    staged.persist(path).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn read_settings(path: &Path) -> Result<Value, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).map_err(|error| error.to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(Value::Object(Default::default()))
        }
        Err(error) => Err(error.to_string()),
    }
}

fn write_settings(path: &Path, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let text = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    let mut staged =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("settings file has no parent")?)
            .map_err(|error| error.to_string())?;
    {
        use std::io::Write;
        staged
            .write_all(text.as_bytes())
            .map_err(|error| error.to_string())?;
        staged.flush().map_err(|error| error.to_string())?;
        staged
            .as_file()
            .sync_all()
            .map_err(|error| error.to_string())?;
    }
    staged.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

fn legacy_secret(settings: &Value) -> Option<String> {
    settings
        .get("cursorCloudApiKey")
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

/// Removes any `cursorCloudApiKey` field from a settings object in place.
pub(crate) fn strip_legacy_field(settings: &mut Value) {
    if let Some(object) = settings.as_object_mut() {
        object.remove("cursorCloudApiKey");
    }
}

/// Migrates a legacy plaintext settings key into the credential store.
///
/// Order: write to the store, read the value back, and only when the read
/// matches the original remove the settings field. Every failure keeps the
/// settings copy so no secret is lost.
pub(crate) fn migrate_plaintext(
    store: &dyn CredentialStore,
    settings_path: &Path,
) -> Result<(), String> {
    let settings = read_settings(settings_path)?;
    let Some(secret) = legacy_secret(&settings) else {
        return Ok(());
    };
    store
        .save(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, &secret)
        .map_err(|error| {
            format!("Credential migration stopped before removing the old copy: {error}")
        })?;
    let stored = store
        .load(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT)?
        .unwrap_or_default();
    if stored != secret {
        return Err(
            "Credential migration could not verify the stored copy; the settings copy is kept."
                .to_owned(),
        );
    }
    let mut updated = settings.clone();
    strip_legacy_field(&mut updated);
    write_settings(settings_path, &updated)
}

/// Reads the stored credential: Keychain first, then a legacy settings copy.
///
/// A locked Keychain is an error unless a legacy settings copy can still
/// answer: then the caller gets an explicit unavailable state instead of
/// silently falling back to the environment.
pub(crate) fn stored_credential(
    store: &dyn CredentialStore,
    settings_path: &Path,
) -> Result<(Option<String>, CredentialSource), String> {
    match store.load(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT) {
        Ok(Some(secret)) => return Ok((Some(secret), CredentialSource::Keychain)),
        Ok(None) => {}
        Err(error) => {
            if legacy_secret(&read_settings(settings_path)?).is_some() {
                return Ok((None, CredentialSource::LegacySettings));
            }
            return Err(error);
        }
    }
    if legacy_secret(&read_settings(settings_path)?).is_some() {
        return Ok((None, CredentialSource::LegacySettings));
    }
    Ok((None, CredentialSource::None))
}

/// Resolves the effective Cursor API key for the agent runtime:
/// Keychain, then legacy settings, then the process environment.
pub(crate) fn resolve_credential(
    store: &dyn CredentialStore,
    settings_path: &Path,
    environment_key: Option<String>,
) -> Result<(Option<String>, CredentialSource), String> {
    let (stored, source) = stored_credential(store, settings_path)?;
    if let Some(secret) = stored {
        return Ok((Some(secret), source));
    }
    if source == CredentialSource::LegacySettings {
        // A settings copy that the store could not read still exists; surface
        // the problem instead of silently falling back to the environment.
        return Ok((None, source));
    }
    let trimmed = environment_key.filter(|value| !value.trim().is_empty());
    if trimmed.is_some() {
        return Ok((trimmed, CredentialSource::Environment));
    }
    Ok((None, CredentialSource::None))
}

/// Saves a credential without ever writing it to the settings file.
pub(crate) fn save_credential(store: &dyn CredentialStore, secret: &str) -> Result<(), String> {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return Err("Paste a Cursor API key before saving it.".to_owned());
    }
    store.save(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, trimmed)
}

/// Removes the Keychain credential and any leftover legacy settings copy.
pub(crate) fn clear_credential(
    store: &dyn CredentialStore,
    settings_path: &Path,
) -> Result<(), String> {
    let mut failure: Option<String> = None;
    if let Err(error) = store.delete(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT) {
        failure = Some(error);
    }
    let settings = read_settings(settings_path)?;
    if legacy_secret(&settings).is_some() {
        let mut updated = settings.clone();
        strip_legacy_field(&mut updated);
        if let Err(error) = write_settings(settings_path, &updated) {
            failure.get_or_insert(format!("Could not update the settings file: {error}"));
        }
    }
    match failure {
        Some(error) => Err(error),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn file_store(dir: &Path) -> FileStore {
        FileStore(dir.join("credentials.json"))
    }

    fn settings_with_key(dir: &Path, key: Option<&str>) -> std::path::PathBuf {
        let path = dir.join("app_settings.json");
        let mut object = serde_json::Map::new();
        object.insert("theme".to_owned(), json!("dark"));
        if let Some(key) = key {
            object.insert("cursorCloudApiKey".to_owned(), json!(key));
        }
        std::fs::write(&path, serde_json::to_vec(&Value::Object(object)).unwrap()).unwrap();
        path
    }

    #[test]
    fn migrates_plaintext_in_the_safe_order_and_never_loses_the_secret() {
        let dir = tempfile::tempdir().unwrap();
        let store = file_store(dir.path());
        let settings = settings_with_key(dir.path(), Some("legacy-secret"));
        migrate_plaintext(&store, &settings).unwrap();
        let (resolved, source) = resolve_credential(&store, &settings, None).unwrap();
        assert_eq!(resolved.as_deref(), Some("legacy-secret"));
        assert_eq!(source, CredentialSource::Keychain);
        let on_disk = std::fs::read_to_string(&settings).unwrap();
        assert!(!on_disk.contains("legacy-secret"));
        assert!(read_settings(&settings).unwrap().get("theme").is_some());
    }

    #[test]
    fn keeps_the_settings_copy_when_the_store_cannot_verify() {
        struct FailingSave {
            inner: FileStore,
        }
        impl CredentialStore for FailingSave {
            fn save(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
                // Store a different value so the read-back check fails.
                self.inner
                    .save(service, account, &format!("{secret}-tampered"))
            }
            fn load(&self, service: &str, account: &str) -> Result<Option<String>, String> {
                self.inner.load(service, account)
            }
            fn delete(&self, service: &str, account: &str) -> Result<(), String> {
                self.inner.delete(service, account)
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let store = FailingSave {
            inner: file_store(dir.path()),
        };
        let settings = settings_with_key(dir.path(), Some("legacy-secret"));
        let error = migrate_plaintext(&store, &settings).unwrap_err();
        assert!(error.contains("kept"));
        assert!(std::fs::read_to_string(&settings)
            .unwrap()
            .contains("legacy-secret"));
    }

    #[test]
    fn a_locked_store_surfaces_and_keeps_the_legacy_copy() {
        struct LockedStore;
        impl CredentialStore for LockedStore {
            fn save(&self, _: &str, _: &str, _: &str) -> Result<(), String> {
                Err("The Keychain is locked. Unlock it, then save the credential again.".to_owned())
            }
            fn load(&self, _: &str, _: &str) -> Result<Option<String>, String> {
                Err("The Keychain is locked, so the saved credential is unavailable.".to_owned())
            }
            fn delete(&self, _: &str, _: &str) -> Result<(), String> {
                Err(
                    "The Keychain is locked, so the saved credential could not be removed."
                        .to_owned(),
                )
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let settings = settings_with_key(dir.path(), Some("legacy-secret"));
        let error = migrate_plaintext(&LockedStore, &settings).unwrap_err();
        assert!(error.contains("before removing"));
        // The locked store with a legacy copy reports an explicit unavailable
        // state; the environment key is not silently used.
        let (resolved, source) =
            resolve_credential(&LockedStore, &settings, Some("env-key".to_owned())).unwrap();
        assert_eq!(resolved, None);
        assert_eq!(source, CredentialSource::LegacySettings);
        // With no legacy copy the locked Keychain is an error, not "unset".
        let empty = tempfile::tempdir().unwrap();
        let bare = empty.path().join("app_settings.json");
        assert!(resolve_credential(&LockedStore, &bare, Some("env-key".to_owned())).is_err());
    }

    #[test]
    fn falls_back_to_the_environment_only_without_a_settings_copy() {
        let dir = tempfile::tempdir().unwrap();
        let store = file_store(dir.path());
        let settings = dir.path().join("app_settings.json");
        assert_eq!(
            resolve_credential(&store, &settings, Some("env".to_owned())).unwrap(),
            (Some("env".to_owned()), CredentialSource::Environment)
        );
        assert_eq!(
            resolve_credential(&store, &settings, Some("  ".to_owned())).unwrap(),
            (None, CredentialSource::None)
        );
    }

    #[test]
    fn save_and_clear_round_trip_without_touching_settings() {
        let dir = tempfile::tempdir().unwrap();
        let store = file_store(dir.path());
        let settings = dir.path().join("app_settings.json");
        save_credential(&store, "  sk-key  ").unwrap();
        assert_eq!(
            resolve_credential(&store, &settings, None).unwrap().0,
            Some("sk-key".to_owned())
        );
        assert!(save_credential(&store, "   ").is_err());
        clear_credential(&store, &settings).unwrap();
        assert_eq!(
            resolve_credential(&store, &settings, None).unwrap().1,
            CredentialSource::None
        );
    }

    #[test]
    fn clear_removes_a_leftover_legacy_copy_even_when_the_store_errors() {
        let dir = tempfile::tempdir().unwrap();
        let settings = settings_with_key(dir.path(), Some("legacy-secret"));
        struct LockedStore;
        impl CredentialStore for LockedStore {
            fn save(&self, _: &str, _: &str, _: &str) -> Result<(), String> {
                unreachable!()
            }
            fn load(&self, _: &str, _: &str) -> Result<Option<String>, String> {
                unreachable!()
            }
            fn delete(&self, _: &str, _: &str) -> Result<(), String> {
                Err(
                    "The Keychain is locked, so the saved credential could not be removed."
                        .to_owned(),
                )
            }
        }
        let error = clear_credential(&LockedStore, &settings).unwrap_err();
        assert!(error.contains("could not be removed"));
        assert!(!std::fs::read_to_string(&settings)
            .unwrap()
            .contains("legacy-secret"));
    }
}
