//! Agent turns and cloud agents. The sidecar owns the Cursor SDK. This module
//! only mints turn ids and forwards the ops.

use serde_json::{json, Value};
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::AppState;

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn send_user_message(
    workspace_id: String,
    thread_id: String,
    text: String,
    model: Option<String>,
    access_mode: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    let entry = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&workspace_id)
            .cloned()
            .ok_or("workspace not found")?
    };

    state.sdk_bridge.ensure(&app).await?;

    let session_key = format!("{workspace_id}:{thread_id}");

    let pending_new_thread = {
        let pending = state.pending_sdk_first_send_skip_resume_keys.lock().await;
        pending.contains(&session_key)
    };

    let skip_resume =
        pending_new_thread || thread_id.trim().is_empty() || thread_id.eq_ignore_ascii_case("new");

    let turn_id = Uuid::new_v4().to_string();

    let accepted = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "sendPrompt",
            "workspaceId": workspace_id,
            "threadId": thread_id,
            "cwd": entry.path,
            "text": text,
            "model": model,
            "access_mode": access_mode,
            "pending_new_thread": pending_new_thread,
            "skip_resume": skip_resume,
            "turn_id": turn_id,
        }))
        .await?;
    if let Some(err) = accepted.get("error").and_then(|value| value.as_str()) {
        return Err(err.to_string());
    }
    if pending_new_thread {
        state
            .pending_sdk_first_send_skip_resume_keys
            .lock()
            .await
            .remove(&session_key);
    }
    let active_thread = accepted
        .get("threadId")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .unwrap_or(thread_id.as_str())
        .to_string();
    state
        .attached_threads
        .lock()
        .await
        .insert(format!("{workspace_id}:{active_thread}"));

    Ok(json!({
        "turnId": turn_id,
        "threadId": active_thread,
        "turn": { "id": turn_id, "threadId": active_thread }
    }))
}

#[tauri::command]
pub(crate) async fn turn_interrupt(
    workspace_id: String,
    thread_id: String,
    turn_id: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    if turn_id.trim().is_empty() {
        return Err("Stop requires the ID of an active run.".to_string());
    }
    state
        .sdk_bridge
        .rpc_json(json!({
            "op": "cancelRun",
            "workspaceId": workspace_id,
            "threadId": thread_id,
            "turnId": turn_id,
        }))
        .await?;
    Ok(json!({"success": true}))
}

#[tauri::command]
pub(crate) async fn list_cloud_agents(
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    state.sdk_bridge.ensure(&app).await?;
    let payload = state
        .sdk_bridge
        .rpc_json(json!({"op": "listCloudAgents"}))
        .await?;
    if let Some(error) = payload.get("error").and_then(|value| value.as_str()) {
        return Err(error.to_string());
    }
    Ok(payload
        .get("result")
        .cloned()
        .unwrap_or_else(|| json!({"agents": []})))
}

#[tauri::command]
pub(crate) async fn launch_cloud_agent(
    repo_url: String,
    starting_ref: Option<String>,
    auto_create_pr: Option<bool>,
    model: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    state.sdk_bridge.ensure(&app).await?;
    let payload = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "launchCloudAgent",
            "repoUrl": repo_url,
            "startingRef": starting_ref,
            "autoCreatePR": auto_create_pr.unwrap_or(true),
            "model": model,
        }))
        .await?;
    if let Some(error) = payload.get("error").and_then(|value| value.as_str()) {
        return Err(error.to_string());
    }
    let agent_id = payload
        .get("agentId")
        .and_then(|value| value.as_str())
        .ok_or("Cloud launch did not return an agent id.")?;
    Ok(json!({"agentId": agent_id}))
}

#[tauri::command]
pub(crate) async fn prompt_cloud_agent(
    agent_id: String,
    text: String,
    model: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    if !agent_id.starts_with("bc-") {
        return Err("Cloud follow-up requires a cloud agent id.".to_string());
    }
    state.sdk_bridge.ensure(&app).await?;
    let turn_id = Uuid::new_v4().to_string();
    let payload = state
        .sdk_bridge
        .rpc_json(json!({
            "op": "sendPrompt",
            "workspaceId": "cloud",
            "threadId": agent_id,
            "cwd": "",
            "text": text,
            "model": model,
            "pending_new_thread": false,
            "turn_id": turn_id,
        }))
        .await?;
    if let Some(error) = payload.get("error").and_then(|value| value.as_str()) {
        return Err(error.to_string());
    }
    Ok(json!({"turnId": turn_id, "threadId": agent_id}))
}

#[tauri::command]
pub(crate) async fn stop_cloud_agent(
    agent_id: String,
    turn_id: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .sdk_bridge
        .rpc_json(json!({
            "op": "cancelRun",
            "workspaceId": "cloud",
            "threadId": agent_id,
            "turnId": turn_id,
        }))
        .await?;
    Ok(json!({"success": true}))
}

#[tauri::command]
pub(crate) async fn model_list(
    workspace_id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Value, String> {
    let _ = workspace_id;
    state.sdk_bridge.ensure(&app).await?;
    match state.sdk_bridge.rpc_json(json!({"op": "listModels"})).await {
        Ok(payload) => {
            if let Some(error) = payload.get("error").and_then(|value| value.as_str()) {
                return Err(error.to_string());
            }
            let data = payload
                .pointer("/result/data")
                .cloned()
                .unwrap_or_else(|| json!([]));
            Ok(json!({ "result": { "data": data } }))
        }
        Err(error) => Err(error),
    }
}
