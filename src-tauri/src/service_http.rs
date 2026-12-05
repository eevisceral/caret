//! Minimal HTTP/1.1 shell over the shared control-plane core.
//!
//! Binds localhost only. Requests are bounded (header and body limits, read
//! deadlines) and every route authorizes through `service_core`, so the
//! transport layer holds no state of its own.

use crate::service_core::{self, DecisionInput, IdentityKind, ServiceState, WorkItemUpsert};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, Semaphore};

const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_BODY_BYTES: usize = 256 * 1024;
const READ_DEADLINE_MS: u64 = 10_000;
const MAX_CONNECTIONS: usize = 32;

pub(crate) struct ServiceHandle {
    pub(crate) port: u16,
    pub(crate) shutdown: watch::Sender<bool>,
    pub(crate) task: tokio::task::JoinHandle<()>,
}

#[derive(Debug)]
pub(crate) struct Request {
    pub(crate) method: String,
    pub(crate) path: String,
    query: BTreeMapLite,
    authorization: Option<String>,
    body: Vec<u8>,
}

#[derive(Debug, Default)]
struct BTreeMapLite(std::collections::BTreeMap<String, String>);

impl BTreeMapLite {
    fn get(&self, key: &str) -> Option<&str> {
        self.0.get(key).map(String::as_str)
    }
}

async fn read_request(stream: &mut TcpStream) -> Result<Option<Request>, String> {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(READ_DEADLINE_MS);
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 2048];
    let header_end = loop {
        if buffer.len() > MAX_HEADER_BYTES {
            return Err("Request headers are too large.".to_owned());
        }
        let read = tokio::time::timeout_at(deadline, stream.read(&mut chunk))
            .await
            .map_err(|_| "Timed out waiting for the request.".to_owned())?
            .map_err(|error| error.to_string())?;
        if read == 0 {
            if buffer.is_empty() {
                return Ok(None);
            }
            return Err("Connection closed mid-request.".to_owned());
        }
        buffer.extend_from_slice(&chunk[..read]);
        if let Some(position) = find_double_crlf(&buffer) {
            if position > MAX_HEADER_BYTES {
                return Err("Request headers are too large.".to_owned());
            }
            break position;
        }
    };
    let head = String::from_utf8_lossy(&buffer[..header_end]).into_owned();
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_ascii_uppercase();
    let target = parts.next().unwrap_or("");
    if method.is_empty() || target.is_empty() {
        return Err("Malformed request line.".to_owned());
    }
    let (path, query) = match target.split_once('?') {
        Some((path, query)) => (path.to_owned(), parse_query(query)),
        None => (target.to_owned(), BTreeMapLite::default()),
    };
    let mut content_length = 0usize;
    let mut authorization = None;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let name = name.trim().to_ascii_lowercase();
        let value = value.trim();
        match name.as_str() {
            "content-length" => {
                content_length = value
                    .parse::<usize>()
                    .map_err(|_| "Unreadable content-length.".to_owned())?;
                if content_length > MAX_BODY_BYTES {
                    return Err("Request body is too large.".to_owned());
                }
            }
            "authorization" => authorization = Some(value.to_owned()),
            _ => {}
        }
    }
    let mut body = buffer[header_end..].to_vec();
    while body.len() < content_length {
        let read = tokio::time::timeout_at(deadline, stream.read(&mut chunk))
            .await
            .map_err(|_| "Timed out waiting for the request body.".to_owned())?
            .map_err(|error| error.to_string())?;
        if read == 0 {
            return Err("Connection closed before the body finished.".to_owned());
        }
        body.extend_from_slice(&chunk[..read]);
    }
    body.truncate(content_length);
    Ok(Some(Request {
        method,
        path,
        query,
        authorization,
        body,
    }))
}

fn find_double_crlf(buffer: &[u8]) -> Option<usize> {
    buffer
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .map(|position| position + 4)
}

fn parse_query(query: &str) -> BTreeMapLite {
    let mut map = BTreeMapLite::default();
    for pair in query.split('&') {
        if let Some((key, value)) = pair.split_once('=') {
            map.0.insert(url_decode(key), url_decode(value));
        }
    }
    map
}

fn url_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => out.push(b' '),
            b'%' if index + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or("");
                if let Ok(byte) = u8::from_str_radix(hex, 16) {
                    out.push(byte);
                    index += 3;
                    continue;
                }
                out.push(b'%');
            }
            byte => out.push(byte),
        }
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn bearer(request: &Request) -> Result<String, String> {
    request
        .authorization
        .as_deref()
        .and_then(|value| value.strip_prefix("Bearer "))
        .map(|token| token.trim().to_owned())
        .filter(|token| !token.is_empty())
        .ok_or_else(|| "Send the credential as `Authorization: Bearer <token>`.".to_owned())
}

async fn respond(stream: &mut TcpStream, status: u16, body: &Value) {
    let reason = match status {
        200 => "OK",
        201 => "Created",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        500 => "Internal Server Error",
        _ => "Unknown",
    };
    let text = serde_json::to_string(body).unwrap_or_else(|_| "{}".to_owned());
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}",
        text.len()
    );
    let _ = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        stream.write_all(response.as_bytes()),
    )
    .await;
}

fn parse_body(request: &Request) -> Result<Value, String> {
    serde_json::from_slice(&request.body)
        .map_err(|error| format!("The request body is not valid JSON: {error}"))
}

/// Routes one request against the service state. Returns `(status, body)`.
pub(crate) async fn route(state_path: &Path, request: &Request) -> (u16, Value) {
    let status_and_body = route_inner(state_path, request).await;
    match status_and_body {
        Ok((status, body)) => (status, body),
        Err((status, message)) => (status, json!({ "error": message })),
    }
}

type RouteResult = Result<(u16, Value), (u16, String)>;

async fn route_inner(state_path: &Path, request: &Request) -> RouteResult {
    let segments: Vec<&str> = request.path.trim_matches('/').split('/').collect();
    match (request.method.as_str(), segments.as_slice()) {
        ("GET" | "POST", ["v1", "board"]) => {
            let token = bearer(request).map_err(|message| (401, message))?;
            let repository = request
                .query
                .get("repository")
                .ok_or((400, "Repository is required.".to_owned()))?;
            let remote = format!("https://github.com/{repository}");
            let repository = crate::github_checks::slug(&remote)
                .map_err(|error| (400, error))?
                .to_ascii_lowercase();
            let board_path = state_path.with_file_name(crate::board::TEAM_FILE);
            if request.method == "GET" {
                if let Some(after) = request.query.get("after") {
                    let thread = request.query.get("thread").ok_or((
                        400,
                        "A thread ID is required with a reply cursor.".to_owned(),
                    ))?;
                    let wait_ms = request
                        .query
                        .get("waitMs")
                        .and_then(|value| value.parse::<u64>().ok())
                        .unwrap_or(0)
                        .min(5_000);
                    let deadline =
                        tokio::time::Instant::now() + std::time::Duration::from_millis(wait_ms);
                    loop {
                        let notification = crate::board::CHANGED.notified();
                        tokio::pin!(notification);
                        notification.as_mut().enable();
                        let messages =
                            service_core::with_board_actor(state_path, &token, &repository, |_| {
                                crate::board::replies_after(&board_path, &repository, thread, after)
                            })
                            .map_err(|message| (message_status(&message), message))?;
                        if !messages.is_empty()
                            || tokio::time::timeout_at(deadline, notification)
                                .await
                                .is_err()
                        {
                            return Ok((200, json!({ "replies": messages })));
                        }
                    }
                }
            }
            let now = service_core_now();
            service_core::with_board_actor(state_path, &token, &repository, |actor| {
                if request.method == "POST" {
                    let action = serde_json::from_value(parse_body(request)?)
                        .map_err(|error| format!("Invalid board action: {error}"))?;
                    let thread = crate::board::apply(&board_path, &repository, actor, action, now)?;
                    Ok(json!({ "thread": thread }))
                } else {
                    let threads = crate::board::read(
                        &board_path,
                        &repository,
                        request.query.get("thread"),
                        now,
                    )?;
                    Ok(json!({ "actor": actor, "threads": threads }))
                }
            })
            .map(|body| (200, body))
            .map_err(|message| (message_status(&message), message))
        }
        ("GET", ["v1", "health"]) => Ok((200, json!({ "ok": true }))),
        ("POST", ["v1", "work-items"]) => {
            let token = bearer(request).map_err(|message| (401, message))?;
            let input: WorkItemUpsert =
                serde_json::from_value(parse_body(request).map_err(|message| (400, message))?)
                    .map_err(|error| (400, format!("Unreadable work item: {error}")))?;
            let now = service_core_now();
            service_core::upsert_work_item(state_path, &token, input, now)
                .map(|item| (200, serde_json::to_value(item).unwrap_or(json!({}))))
                .map_err(|message| (message_status(&message), message))
        }
        ("POST", ["v1", "work-items", id, "decision"]) => {
            let token = bearer(request).map_err(|message| (401, message))?;
            let input: DecisionInput =
                serde_json::from_value(parse_body(request).map_err(|message| (400, message))?)
                    .map_err(|error| (400, format!("Unreadable decision: {error}")))?;
            let now = service_core_now();
            service_core::record_decision(state_path, &token, id, input, now)
                .map(|item| (200, serde_json::to_value(item).unwrap_or(json!({}))))
                .map_err(|message| (message_status(&message), message))
        }
        ("POST", ["v1", "work-items", id, "takeover"]) => {
            let token = bearer(request).map_err(|message| (401, message))?;
            let revision = parse_body(request)
                .map_err(|message| (400, message))?
                .get("expectedRevision")
                .and_then(Value::as_u64)
                .and_then(|value| u32::try_from(value).ok())
                .ok_or((400, "Expected revision is required.".to_owned()))?;
            service_core::take_ownership(state_path, &token, id, revision, service_core_now())
                .map(|item| (200, serde_json::to_value(item).unwrap_or(json!({}))))
                .map_err(|message| (message_status(&message), message))
        }
        ("GET", ["v1", "work-items"]) => {
            let token = bearer(request).map_err(|message| (401, message))?;
            let repository = request.query.get("repository");
            service_core::list_work_items(state_path, &token, repository)
                .map(|items| (200, serde_json::to_value(items).unwrap_or(json!([]))))
                .map_err(|message| (message_status(&message), message))
        }
        ("GET", ["v1", "audit"]) => {
            let token = bearer(request).map_err(|message| (401, message))?;
            let limit = request
                .query
                .get("limit")
                .and_then(|limit| limit.parse::<usize>().ok())
                .unwrap_or(200);
            service_core::audit_log(state_path, &token, limit)
                .map(|entries| (200, serde_json::to_value(entries).unwrap_or(json!([]))))
                .map_err(|message| (message_status(&message), message))
        }
        ("POST", ["v1", "identities"]) => {
            let token = bearer(request).map_err(|message| (401, message))?;
            let body = parse_body(request).map_err(|message| (400, message))?;
            let label = body
                .get("label")
                .and_then(Value::as_str)
                .ok_or((400, "Missing label.".to_owned()))?
                .to_owned();
            let kind = match body.get("kind").and_then(Value::as_str) {
                Some("service") => IdentityKind::Service,
                _ => IdentityKind::Human,
            };
            let scopes: Vec<String> = body
                .get("scopes")
                .and_then(Value::as_array)
                .map(|scopes| {
                    scopes
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .ok_or((400, "Missing scopes.".to_owned()))?;
            service_core::create_identity(state_path, &label, kind, scopes, &token)
                .map(|(identity, token)| {
                    (
                        201,
                        json!({
                            "identity": { "id": identity.id, "label": identity.label, "kind": identity.kind, "scopes": identity.scopes, "revoked": identity.revoked },
                            // Shown exactly once; the server keeps only a hash.
                            "token": token,
                        }),
                    )
                })
                .map_err(|message| (message_status(&message), message))
        }
        ("POST", ["v1", "identities", id, "revoke"]) => {
            let token = bearer(request).map_err(|message| (401, message))?;
            service_core::revoke_identity(state_path, id, &token)
                .map(|_| (200, json!({ "ok": true })))
                .map_err(|message| (message_status(&message), message))
        }
        _ => Err((404, "Unknown route.".to_owned())),
    }
}

fn message_status(message: &str) -> u16 {
    if message.contains("Unknown credential") || message.contains("revoked") {
        401
    } else if message.contains("no scope")
        || message.contains("Administrator authorization")
        || message.contains("human identity is required")
    {
        403
    } else if message.contains("Thread not found") {
        404
    } else if message.contains("service store") || message.contains("Board store is unreadable") {
        500
    } else if message.contains("changed")
        || message.contains("already")
        || message.contains("no longer available")
    {
        409
    } else {
        400
    }
}

fn service_core_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// Binds the service and serves until the shutdown watch flips to true.
/// Returns the bound port (useful with `port = 0`).
pub(crate) async fn serve(state_path: PathBuf, port: u16) -> Result<ServiceHandle, String> {
    let listener = TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|error| format!("Could not bind the service on port {port}: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let (shutdown, receiver) = watch::channel(false);
    let task = tokio::spawn(accept_connections(listener, state_path, receiver));
    Ok(ServiceHandle {
        port,
        shutdown,
        task,
    })
}

async fn accept_connections(
    listener: TcpListener,
    state_path: PathBuf,
    shutdown: watch::Receiver<bool>,
) {
    let mut shutdown = shutdown;
    let connections = std::sync::Arc::new(Semaphore::new(MAX_CONNECTIONS));
    loop {
        // Accept and the shutdown signal race; either can end the loop, so a
        // parked accept never blocks a stop request.
        let accepted = tokio::select! {
            accepted = listener.accept() => accepted,
            _ = shutdown.changed() => return,
        };
        let (stream, _) = match accepted {
            Ok(pair) => pair,
            Err(error) => {
                eprintln!("[caret-service] accept failed: {error}");
                continue;
            }
        };
        let Ok(permit) = connections.clone().try_acquire_owned() else {
            continue;
        };
        let state_path = state_path.clone();
        let mut shutdown_for_task = shutdown.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let _ = handle_connection(stream, state_path, &mut shutdown_for_task).await;
        });
    }
}

async fn handle_connection(
    mut stream: TcpStream,
    state_path: PathBuf,
    shutdown: &mut watch::Receiver<bool>,
) -> Result<(), String> {
    if *shutdown.borrow_and_update() {
        return Ok(());
    }
    let request = match read_request(&mut stream).await {
        Ok(Some(request)) => request,
        Ok(None) => return Ok(()),
        Err(error) => {
            respond(&mut stream, 400, &json!({ "error": error })).await;
            return Ok(());
        }
    };
    if *shutdown.borrow_and_update() {
        return Ok(());
    }
    let (status, body) = route(&state_path, &request).await;
    respond(&mut stream, status, &body).await;
    // One request per connection keeps the transport simple and bounded.
    Ok(())
}

/// Service snapshot used by the status command.
pub(crate) fn state_summary(state_path: &Path) -> Result<Value, String> {
    let state: ServiceState = service_core::load(state_path)?;
    Ok(json!({
        "identities": state.identities.iter().map(|identity| json!({
            "id": identity.id,
            "label": identity.label,
            "kind": identity.kind,
            "revoked": identity.revoked,
            "scopes": identity.scopes,
        })).collect::<Vec<_>>(),
        "workItems": state.work_items.len(),
        "auditEntries": state.audit.len(),
    }))
}

/// Minimal HTTP client for the local service. Only `http://host:port` URLs.
pub(crate) async fn http_post_json(
    url: &str,
    token: &str,
    body: &Value,
) -> Result<(u16, Value), String> {
    http_request_json("POST", url, token, Some(body)).await
}

pub(crate) async fn http_get_json(url: &str, token: &str) -> Result<(u16, Value), String> {
    http_request_json("GET", url, token, None).await
}

async fn http_request_json(
    method: &str,
    url: &str,
    token: &str,
    body: Option<&Value>,
) -> Result<(u16, Value), String> {
    let rest = url.strip_prefix("http://").ok_or_else(|| {
        "The team service URL must be http://host:port (localhost only).".to_owned()
    })?;
    let (host_port, path) = rest
        .split_once('/')
        .map(|(host, path)| (host.to_owned(), format!("/{path}")))
        .unwrap_or((rest.to_owned(), "/".to_owned()));
    let address = if let Some(port) = host_port.strip_prefix("localhost:") {
        format!("127.0.0.1:{port}").parse::<std::net::SocketAddr>()
    } else {
        host_port.parse()
    }
    .ok()
    .filter(|address| address.ip().is_loopback() && address.port() != 0)
    .ok_or("The team service requires a loopback address and port. Use a local tunnel for a remote host.")?;
    if path
        .bytes()
        .any(|byte| byte.is_ascii_control() || byte == b' ')
        || token
            .bytes()
            .any(|byte| byte.is_ascii_control() || byte == b' ')
    {
        return Err("The team service URL or credential is invalid.".to_owned());
    }
    let stream = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        TcpStream::connect(address),
    )
    .await
    .map_err(|_| "Connecting to the team service timed out.".to_owned())?
    .map_err(|error| format!("Could not reach the team service: {error}"))?;
    let mut stream = stream;
    let payload = body
        .map(|body| serde_json::to_vec(body).unwrap_or_default())
        .unwrap_or_default();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nhost: {host_port}\r\nauthorization: Bearer {token}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
        payload.len()
    );
    stream
        .write_all(request.as_bytes())
        .await
        .map_err(|error| error.to_string())?;
    stream
        .write_all(&payload)
        .await
        .map_err(|error| error.to_string())?;
    let mut response = Vec::new();
    const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
    let mut reader = BufReader::new(&mut stream).take((MAX_RESPONSE_BYTES + 1) as u64);
    tokio::time::timeout(
        std::time::Duration::from_secs(10),
        reader.read_to_end(&mut response),
    )
    .await
    .map_err(|_| "The team service response timed out.".to_owned())?
    .map_err(|error| error.to_string())?;
    if response.len() > MAX_RESPONSE_BYTES {
        return Err("The team service response exceeds the size limit.".to_owned());
    }
    let text = String::from_utf8_lossy(&response).into_owned();
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((text.as_str(), ""));
    let status = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| "The team service sent an unreadable response.".to_owned())?;
    let parsed: Value = serde_json::from_str(body.trim())
        .map_err(|error| format!("The team service sent unreadable JSON: {error}"))?;
    Ok((status, parsed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service_core::{hash_token, Identity, ServiceState, SERVICE_FILE};
    use serde_json::json;

    fn bootstrapped(path: &Path, admin: &str) {
        let state = ServiceState {
            version: 1,
            identities: vec![Identity {
                id: "admin".to_owned(),
                label: "Admin".to_owned(),
                kind: IdentityKind::Human,
                token_hash: hash_token(admin),
                scopes: vec!["*".to_owned()],
                revoked: false,
                administrator: true,
                created_at_ms: 0,
            }],
            ..Default::default()
        };
        service_core::persist(path, &state).unwrap();
    }

    fn request(method: &str, path: &str, token: Option<&str>, body: Option<Value>) -> Request {
        // Split the query like the real reader does.
        let (path_part, query) = match path.split_once('?') {
            Some((path_part, query)) => (path_part.to_owned(), parse_query(query)),
            None => (path.to_owned(), BTreeMapLite::default()),
        };
        Request {
            method: method.to_owned(),
            path: path_part,
            query,
            authorization: token.map(|token| format!("Bearer {token}")),
            body: body
                .map(|body| serde_json::to_vec(&body).unwrap())
                .unwrap_or_default(),
        }
    }

    #[tokio::test]
    async fn health_works_without_auth_and_routes_require_bearer() {
        let dir = tempfile::tempdir().unwrap();
        let state_path = dir.path().join(SERVICE_FILE);
        let (status, _) = route(&state_path, &request("GET", "/v1/health", None, None)).await;
        assert_eq!(status, 200);
        let (status, body) = route(&state_path, &request("GET", "/v1/audit", None, None)).await;
        assert_eq!(status, 401);
        assert!(body["error"].as_str().unwrap().contains("Bearer"));
    }

    #[tokio::test]
    async fn end_to_end_decision_flow_over_routes() {
        let dir = tempfile::tempdir().unwrap();
        let state_path = dir.path().join(SERVICE_FILE);
        let admin = "cst_admin_token";
        bootstrapped(&state_path, admin);

        // Create a scoped human identity.
        let (status, created) = route(
            &state_path,
            &request(
                "POST",
                "/v1/identities",
                Some(admin),
                Some(json!({"label": "Maintainer", "kind": "human", "scopes": ["owner/repo"]})),
            ),
        )
        .await;
        assert_eq!(status, 201);
        let token = created["token"].as_str().unwrap().to_owned();

        // Upsert a work item snapshot.
        let (status, item) = route(
            &state_path,
            &request(
                "POST",
                "/v1/work-items",
                Some(&token),
                Some(json!({
                    "id": "wi-1", "repository": "owner/repo",
                    "title": "Fix tests", "owner": "Maintainer", "acceptance": "CI passes"
                })),
            ),
        )
        .await;
        assert_eq!(status, 200);
        assert_eq!(item["revision"], json!(1));

        // Record an acceptance decision.
        let (status, updated) = route(
            &state_path,
            &request(
                "POST",
                "/v1/work-items/wi-1/decision",
                Some(&token),
                Some(json!({
                    "workItemRevision": 1, "commit": "abc123",
                    "accepted": true, "rationale": "Reviewed the patch"
                })),
            ),
        )
        .await;
        assert_eq!(status, 200);
        assert_eq!(updated["revision"], json!(2));
        assert_eq!(updated["decisions"][0]["accepted"], json!(true));

        // A second acceptance conflicts.
        let (status, body) = route(
            &state_path,
            &request(
                "POST",
                "/v1/work-items/wi-1/decision",
                Some(&token),
                Some(json!({
                    "workItemRevision": 2, "commit": "abc123",
                    "accepted": true, "rationale": "again"
                })),
            ),
        )
        .await;
        assert_eq!(status, 409);
        assert!(body["error"].as_str().unwrap().contains("already"));

        // Out-of-scope repository is forbidden.
        let (status, _) = route(
            &state_path,
            &request(
                "GET",
                "/v1/work-items?repository=other/repo",
                Some(&token),
                None,
            ),
        )
        .await;
        assert_eq!(status, 403);

        // Audit records both decisions and the conflict.
        let (_, audit) = route(&state_path, &request("GET", "/v1/audit", Some(admin), None)).await;
        let actions: Vec<&str> = audit
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|entry| entry["action"].as_str())
            .collect();
        assert!(actions.contains(&"decision.accepted"));
        assert!(actions.contains(&"decision.rejected"));
    }

    #[tokio::test]
    async fn team_board_replies_and_claims_use_repository_scoped_identity() {
        let directory = tempfile::tempdir().unwrap();
        let state_path = directory.path().join(SERVICE_FILE);
        bootstrapped(&state_path, "admin");
        let (_, reporter) = service_core::create_identity(
            &state_path,
            "Reporter",
            IdentityKind::Service,
            vec!["owner/repo".into()],
            "admin",
        )
        .unwrap();
        let (_, reviewer) = service_core::create_identity(
            &state_path,
            "Reviewer",
            IdentityKind::Human,
            vec!["owner/repo".into()],
            "admin",
        )
        .unwrap();
        let (_, outsider) = service_core::create_identity(
            &state_path,
            "Outsider",
            IdentityKind::Human,
            vec!["owner/other".into()],
            "admin",
        )
        .unwrap();
        let server = serve(state_path, 0).await.unwrap();
        let url = format!(
            "http://127.0.0.1:{}/v1/board?repository=owner/repo",
            server.port
        );
        let create = json!({
            "action": "create", "requestId": uuid::Uuid::new_v4().to_string(),
            "title": "Inspect failed release", "body": "Native app launch failed", "task": true,
        });
        let (code, created) = http_post_json(&url, &reporter, &create).await.unwrap();
        assert_eq!(code, 200, "{created}");
        let thread = &created["thread"];
        assert_eq!(thread["root"]["author"]["label"], "Reporter");
        let id = thread["id"].as_str().unwrap();
        assert_eq!(http_get_json(&url, &outsider).await.unwrap().0, 403);
        let claim = json!({"action": "claim", "threadId": id, "revision": thread["revision"]});
        let (first, second) = tokio::join!(
            http_post_json(&url, &reviewer, &claim),
            http_post_json(&url, &reporter, &claim),
        );
        let (reviewer_code, _) = first.unwrap();
        let (reporter_code, _) = second.unwrap();
        assert_ne!(reviewer_code, reporter_code);
        assert!([reviewer_code, reporter_code].contains(&200));
        assert!([reviewer_code, reporter_code].contains(&409));
        let reply = json!({
            "action": "reply", "threadId": id, "requestId": uuid::Uuid::new_v4().to_string(),
            "body": "Verified the artifact",
        });
        assert_eq!(
            http_post_json(&url, &reviewer, &reply).await.unwrap().0,
            200
        );
        assert_eq!(
            http_post_json(&url, &reviewer, &reply).await.unwrap().0,
            200
        );
        let (_, snapshot) = http_get_json(&format!("{url}&thread={id}"), &reviewer)
            .await
            .unwrap();
        assert_eq!(
            snapshot["threads"][0]["replies"].as_array().unwrap().len(),
            1
        );
        assert_eq!(
            snapshot["threads"][0]["replies"][0]["author"]["label"],
            "Reviewer"
        );
        server.shutdown.send(true).unwrap();
        server.task.await.unwrap();
    }

    #[tokio::test]
    async fn oversized_headers_are_rejected_over_a_real_socket() {
        let dir = tempfile::tempdir().unwrap();
        let server = serve(dir.path().join(SERVICE_FILE), 0).await.unwrap();
        let mut stream = TcpStream::connect(("127.0.0.1", server.port))
            .await
            .unwrap();
        let request = format!(
            "GET /v1/health HTTP/1.1\r\nx-big: {}\r\n\r\n",
            "x".repeat(MAX_HEADER_BYTES)
        );
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        tokio::time::timeout(
            std::time::Duration::from_secs(2),
            stream.read_to_string(&mut response),
        )
        .await
        .unwrap()
        .unwrap();
        assert!(response.starts_with("HTTP/1.1 400 Bad Request"));
        assert!(response.contains("Request headers are too large"));
        server.shutdown.send(true).unwrap();
        server.task.await.unwrap();
    }

    #[tokio::test]
    async fn serve_binds_and_answers_health_over_a_real_socket() {
        let dir = tempfile::tempdir().unwrap();
        let state_path = dir.path().join(SERVICE_FILE);
        let server = tokio::time::timeout(std::time::Duration::from_secs(2), serve(state_path, 0))
            .await
            .expect("start must return without waiting for shutdown")
            .unwrap();
        let port = server.port;
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        stream
            .write_all(b"GET /v1/health HTTP/1.1\r\nhost: localhost\r\n\r\n")
            .await
            .unwrap();
        let mut response = Vec::new();
        let _ = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            stream.read_to_end(&mut response),
        )
        .await
        .unwrap();
        let text = String::from_utf8_lossy(&response);
        assert!(text.starts_with("HTTP/1.1 200 OK"), "{text}");
        assert!(text.contains("\"ok\":true"));
        // Shutdown must terminate the parked accept loop.
        server.shutdown.send(true).unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(2), server.task)
            .await
            .expect("serve must shut down promptly")
            .expect("serve task must not be cancelled");
        assert!(TcpStream::connect(("127.0.0.1", port)).await.is_err());
    }
}
