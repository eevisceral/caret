# App-Server Events Reference (Codex `19702e190ebf16f789617ca5f16bfc373c238fe7`)

This document helps agents quickly answer:
- Which app-server events Caret supports right now.
- Which app-server requests Caret sends right now.
- Where to look in Caret to add support.
- Where to look in `../Codex` to compare event lists and find emitters.

When updating this document:
1. Fetch latest refs with `git -C ../Codex fetch --all --prune`.
2. Update the Codex hash in the title using `git -C ../Codex rev-parse origin/main`.
3. Compare Codex events vs Caret routing.
4. Compare Codex client request methods vs Caret outgoing request methods.
5. Compare Codex server request methods vs Caret inbound request handling.
6. Update supported and missing lists below.

Related project skill:

## Where To Look In Caret

Primary app-server event source of truth (methods + typed parsing helpers):
- `src/utils/appServerEvents.ts`

Methods listed in `METHODS_ROUTED_IN_USE_APP_SERVER_EVENTS` split into dedicated `if (method === "...")` branches (`APP_SERVER_METHODS_WITH_EXPLICIT_IF_BRANCH`) versus everything else the hook still receives (`APP_SERVER_EVENT_ROUTER_PASSTHROUGH_METHODS`, sorted set difference). Use that when deciding whether a new method needs router logic or only passes through `onAppServerEvent`.

Primary event router (Tauri `listen` + stream handling for the shipping shell):
- `src/hooks/useAppServerEvents.ts`

Thread state and UI (shipping shell):
- `src/hooks/useThreads.ts`
- `src/components/Messages.tsx`, `src/components/Composer.tsx`, and related `src/components/*`

Item normalization / display shaping:
- `src/utils/threadItems.ts`

**Note:** Historical Caret used a larger `src/features/**` tree; the shipping shell routes via `src/hooks/useAppServerEvents.ts` → `src/hooks/useThreads.ts`.

Primary outgoing request layer:
- `src/services/tauri.ts` (IPC wrappers)
- `src/services/cursorSdk/sdkToAppServer.ts` (exports `caret-agent-sdk/src/sdkEventMirror.ts` for tests/UI parity docs)

Rust bridge for agent turns (shipping):
- `src-tauri/src/cursor_sdk_sidecar.rs` — spawns **`node caret-agent-sdk/dist/sidecar.cjs`** and emits **`app-server-event`**.

## Supported Notifications (Codex v2)

These are the current Codex v2 `ServerNotification` methods that Caret
supports in `src/utils/appServerEvents.ts` (`SUPPORTED_APP_SERVER_METHODS`) and
then either routes in `src/hooks/useAppServerEvents.ts` or handles in handlers
passed from `src/hooks/useThreads.ts` (and other call sites).

- `account/login/completed`
- `account/rateLimits/updated`
- `account/updated`
- `app/list/updated`
- `error`
- `hook/completed`
- `hook/started`
- `text-delta`
- `item/commandExecution/outputDelta`
- `item/commandExecution/terminalInteraction`
- `item/completed`
- `item/fileChange/outputDelta`
- `item/plan/delta`
- `item/reasoning/summaryPartAdded`
- `thinking-delta`
- `item/reasoning/textDelta`
- `item/started`
- `thread/archived`
- `thread/closed`
- `thread/name/updated`
- `thread/started`
- `thread/status/changed`
- `thread/tokenUsage/updated`
- `thread/unarchived`
- `turn-completed`
- `turn/diff/updated`
- `turn/plan/updated`
- `turn-started`

## Caret: `@cursor/sdk` Node sidecar (Rust bridge — shipping path)

Caret spawns **`@cursor/sdk`** inside **`caret-agent-sdk`**. **`src-tauri/src/cursor_sdk_sidecar.rs`** runs **`node`** on the bundle, sends JSON ops on stdin, and re-emits stdout events as **`app-server-event`**. Live **`method`** names are SDK-shaped: **`text-delta`**, **`thinking-delta`**, **`tool-started`**, **`tool-completed`**, **`turn-started`**, **`turn-completed`**, **`connected`**, **`thread-remap`**, **`stderr`**. Mapping lives in **`caret-agent-sdk/src/sdkEventMirror.ts`**.

**`connect_workspace`** starts the sidecar and calls **`listAgents`** for the workspace path before emitting **`connected`**. **`respond_to_server_request`** forwards to sidecar op **`respondPermission`**, which returns an error. The SDK stream does not carry a permission prompt to resolve.

---

## Historical reference: Cursor CLI `stream-json` path (Rust — pre‑SDK)

Older Caret backends (**removed on `main`**) spawned the **`agent`** binary with **`--output-format stream-json`** (plus **`--stream-partial-output`**). Each stdout line was JSON with a top-level **`type`** field (`StreamJsonEvent.event_type`). The Rust loop mapped selected types to **`app-server-event`** payloads with a JSON **`method`** string (same channel as Codex app-server notifications). This table is retained for comparison with **`cursor-agent-cli-spike`** and forensic debugging of legacy logs.

| stream-json `type` | Additional conditions | Emitted `method` | Notes |
|--------------------|------------------------|------------------|--------|
| *(line not valid JSON)* | — | `cursor/parseError` | `params.error` = serde error; `params.raw` = full line or truncated preview unless verbose (see below). |
| `system` | `subtype == "init"` | `cursor/connected` | `params` include `workspaceId`, `threadId`, optional `model`. **`sessionId`** is the first non-empty string among stream `session_id`, `chat_id`, and `chatId` (same priority as thread-id remap), or JSON **`null`** when none are set. |
| `system` | other `subtype` | *(none)* | Event skipped (no emit). |
| `user` | message text extracted | `item/userMessage` | `params.threadId`, generated `itemId`, `text`. Empty content → skipped. |
| `assistant` | streaming delta rules (`timestamp_ms` / `model_call_id`) | `item/agentMessage/delta` | Aligns with `--stream-partial-output` filtering in `lib.rs`; many assistant lines are intentionally skipped. |
| `tool_call` | `subtype == "started"` | `item/toolCall/started` | Shape depends on nested `tool_call` (write/read/function). Unsupported shape → skipped. |
| `tool_call` | `subtype == "completed"` | `item/toolCall/completed` | Requires `call_id`; optional `resultPreview`. |
| `tool_call` | other `subtype` | *(none)* | Skipped. |
| `result` | — | `turn/completed` | `params` include `threadId`, synthetic `turnId`, optional `duration` from `duration_ms`. |
| *(any other `type`)* | — | `cursor/streamUnknown` | `params.threadId`, `params.eventType`, optional `params.subtype`. **`params.preview`** (first 200 chars of the raw stdout line) is included only when `include_full_stream_raw_in_errors()` is true (same gate as full raw on `cursor/parseError`: debug build or `CARET_VERBOSE_STREAM_ERRORS`). |

**stderr:** Each non-empty agent stderr line is emitted as **`cursor/stderr`** with `params.message` (separate async task; not stream-json).

**Synthetic connect:** On successful session spawn, **`cursor/connected`** is also emitted once with `workspaceId` / `threadId` before stream lines are processed (bootstrap signal, not from a `system/init` line).

**Verbose / debug raw:** `CARET_VERBOSE_STREAM_ERRORS` (`1` / `true`), or a **debug** build, sets `include_full_stream_raw_in_errors()` so **`cursor/parseError`** can include the full raw line in `params.raw`, and **`cursor/streamUnknown`** includes a **preview** snippet of the line.

**Summary:** Unmapped stream-json types emit **`cursor/streamUnknown`** (metadata always; raw **preview** only when verbose/debug). The shipping React router does not special-case this method; it still appears on **`onAppServerEvent`** for the debug panel.

**Historical — Caret → `agent` stdin (approval / server-request responses):** In the **`agent` CLI emitter**, **`respond_to_server_request`** wrote a newline-delimited JSON-RPC **`result`** line. The **`stream-json`** stdout surface did **not** reliably pair with those ids ([cursor-agent-cli-spike — Headless approvals](./strategy/cursor-agent-cli-spike.md#headless-approvals-what-cursor-documents)). **`agent acp`** is distinct from **`agent -p` + stream-json**.

### Ship bar: session access + approvals (SDK + legacy notes)

**Shipping (`@cursor/sdk`):** Composer session options pass **`access_mode`** to Rust **`send_user_message`**. The SDK has no max-mode flag. **`respond_to_server_request`** does not send a follow-up chat line.

**Legacy CLI reference (tracks 0a / 0b):** Older material described **`--force`**, **`stream-json` approvals**, and evidence-based **`stream-json`** → **`requestApproval`** mapping. Treat [cursor-agent-cli-spike](./strategy/cursor-agent-cli-spike.md) as CLI-only reference; **`stream-json`** is **no longer emitted by Caret** on `main`.

**Acceptance criteria (product):**

1. Under **Session options → Access**, it is obvious what stronger permissions mean (**read-only** vs workspace-default vs **full-access**) and why **`CURSOR_API_KEY`** may be required.
2. **`per-step Approve/Decline` toasts** appear when **`app-server-event`** delivers a `method` ending in **`requestApproval`** with IDs **`useThreads`** can pair with **`respond_to_server_request`** (SDK emits these via **`run.stream()`** → **`item/permissions/requestApproval`** in **`sdkEventMirror.ts`**).
3. The product does **not** fabricate approvals from **`cursor/streamUnknown`** passthrough noise.
4. When approval surfaces *do* fire, summaries stay readable (**`ApprovalToasts.tsx`**).
5. Spike docs stay clearly labeled **CLI / historical** versus **SDK** **here** and in [cursor-agent-cli-spike](./strategy/cursor-agent-cli-spike.md).
## Additional Stream Methods Handled In Caret

These arrive on the same frontend event stream but are not Codex v2
`ServerNotification` methods:

- approval requests ending in `requestApproval`, including
  `item/commandExecution/requestApproval`,
  `item/fileChange/requestApproval`, and
  `item/permissions/requestApproval`, via suffix match in
  `isApprovalRequestMethod(method)`
- `item/tool/requestUserInput` (a Codex v2 server request, not a notification)
- `codex/backgroundThread` (Caret synthetic bridge event)
- `codex/connected` (Caret synthetic bridge event)
- `codex/event/skills_update_available` and `cursor/event/skills_update_available`:
  `isSkillsUpdateAvailableEvent(...)` lives in `src/utils/appServerEvents.ts` for protocol parity.
  The `useSkills` hook is not composed into the shipping app today, so nothing consumes this signal
  in-repo yet. Companion Rust may not emit `cursor/event/skills_update_available` on the Cursor path.

## Conversation Compaction Signals (Codex v2)

Codex currently exposes two compaction signals:

- Preferred: `item/started` + `item/completed` with `item.type = "contextCompaction"` (`ThreadItem::ContextCompaction`).
- Deprecated: `thread/compacted` (`ContextCompactedNotification`).

Caret status:

- It routes `item/started` and `item/completed`, so the preferred signal reaches the frontend event layer.
- It renders/stores `contextCompaction` items via the normal item lifecycle.
- It no longer routes deprecated `thread/compacted`.

## Missing Events (Codex v2 Notifications)

Compared against Codex app-server protocol v2 notifications, the following
events are currently not routed:

- `configWarning`
- `command/exec/outputDelta`
- `deprecationNotice`
- `fuzzyFileSearch/sessionCompleted`
- `fuzzyFileSearch/sessionUpdated`
- `item/mcpToolCall/progress`
- `item/autoApprovalReview/completed`
- `item/autoApprovalReview/started`
- `mcpServer/oauthLogin/completed`
- `mcpServer/startupStatus/updated`
- `model/rerouted`
- `rawResponseItem/completed`
- `serverRequest/resolved`
- `skills/changed`
- `thread/compacted` (deprecated; intentionally not routed)
- `thread/realtime/closed`
- `thread/realtime/error`
- `thread/realtime/itemAdded`
- `thread/realtime/outputAudio/delta`
- `thread/realtime/started`
- `thread/realtime/transcriptUpdated`
- `windows/worldWritableWarning`
- `windowsSandbox/setupCompleted`

## Supported Requests (Caret -> App-Server, v2)

These are v2 request methods Caret currently sends to Codex app-server:

- `thread/start`
- `thread/resume`
- `thread/fork`
- `thread/list`
- `thread/archive`
- `thread/compact/start`
- `thread/name/set`
- `turn/start`
- `turn/steer` (used for explicit steer follow-ups while a turn is active)
- `turn/interrupt`
- `review/start`
- `model/list`
- `experimentalFeature/list`
- `collaborationMode/list`
- `mcpServerStatus/list`
- `account/login/start`
- `account/login/cancel`
- `account/rateLimits/read`
- `account/read`
- `skills/list`
- `app/list`

Notes:
- `turn/start` now forwards the optional `serviceTier` override (`"fast"` for `/fast`, `null` for default/off) alongside `model`, `effort`, and `collaborationMode`.

## Missing Client Requests (Codex v2 ClientRequest Methods)

Compared against Codex v2 request methods, Caret currently does not send:

- `account/logout`
- `command/exec`
- `command/exec/resize`
- `command/exec/terminate`
- `command/exec/write`
- `config/batchWrite`
- `config/mcpServer/reload`
- `config/read`
- `config/value/write`
- `configRequirements/read`
- `externalAgentConfig/detect`
- `externalAgentConfig/import`
- `feedback/upload`
- `fs/copy`
- `fs/createDirectory`
- `fs/getMetadata`
- `fs/readDirectory`
- `fs/readFile`
- `fs/remove`
- `fs/writeFile`
- `fuzzyFileSearch/sessionStart`
- `fuzzyFileSearch/sessionStop`
- `fuzzyFileSearch/sessionUpdate`
- `mcpServer/oauth/login`
- `mock/experimentalMethod`
- `plugin/install`
- `plugin/list`
- `plugin/read`
- `plugin/uninstall`
- `skills/config/write`
- `thread/backgroundTerminals/clean`
- `thread/decrement_elicitation`
- `thread/increment_elicitation`
- `thread/loaded/list`
- `thread/metadata/update`
- `thread/read`
- `thread/realtime/appendAudio`
- `thread/realtime/appendText`
- `thread/realtime/start`
- `thread/realtime/stop`
- `thread/rollback`
- `thread/shellCommand`
- `thread/unarchive`
- `thread/unsubscribe`
- `windowsSandbox/setupStart`

## Server Requests (App-Server -> Caret, v2)

Supported server requests:

- `item/commandExecution/requestApproval`
- `item/fileChange/requestApproval`
- `item/permissions/requestApproval`
- `item/tool/requestUserInput`

Missing server requests:

- `item/tool/call`
- `account/chatgptAuthTokens/refresh`
- `mcpServer/elicitation/request`

## Where To Look In ../Codex

Start here for the authoritative v2 notification list:
- `../Codex/codex-rs/app-server-protocol/src/protocol/common.rs`

Useful follow-ups:
- Notification payload types:
  - `../Codex/codex-rs/app-server-protocol/src/protocol/v2.rs`
- Emitters / wiring from core events to server notifications:
  - `../Codex/codex-rs/app-server/src/bespoke_event_handling.rs`
- Human-readable protocol notes:
  - `../Codex/codex-rs/app-server/README.md`

## Quick Comparison Workflow

Use this workflow to update the lists above:

1. Get the current Codex hash:
   - `git -C ../Codex fetch --all --prune && git -C ../Codex rev-parse origin/main`
2. List Codex v2 notification methods:
   - `git -C ../Codex show origin/main:codex-rs/app-server-protocol/src/protocol/common.rs | awk '/server_notification_definitions! \\{/,/client_notification_definitions! \\{/' | rg -N -o '=>\\s*\"[^\"]+\"|rename = \"[^\"]+\"' | sed -E 's/.*\"([^\"]+)\".*/\\1/' | sort -u`
3. List Caret routed methods:
   - `rg -n \"SUPPORTED_APP_SERVER_METHODS\" src/utils/appServerEvents.ts`
4. Update the Supported and Missing sections.

## Quick Request Comparison Workflow

Use this workflow to update request support lists:

1. Get the current Codex hash:
   - `git -C ../Codex fetch --all --prune && git -C ../Codex rev-parse origin/main`
2. List Codex client request methods:
   - `git -C ../Codex show origin/main:codex-rs/app-server-protocol/src/protocol/common.rs | awk '/client_request_definitions! \\{/,/\\/\\/\\/ DEPRECATED APIs below/' | rg -N -o '=>\\s*\"[^\"]+\"\\s*\\{' | sed -E 's/.*\"([^\"]+)\".*/\\1/' | sort -u`
3. List Codex server request methods:
   - `git -C ../Codex show origin/main:codex-rs/app-server-protocol/src/protocol/common.rs | awk '/server_request_definitions! \\{/,/\\/\\/\\/ DEPRECATED APIs below/' | rg -N -o '=>\\s*\"[^\"]+\"\\s*\\{' | sed -E 's/.*\"([^\"]+)\".*/\\1/' | sort -u`
4. List Caret outgoing requests:
   - `perl -0777 -ne 'while(/send_request_for_workspace\\(\\s*&[^,]+\\s*,\\s*\"([^\"]+)\"/g){print \"$1\\n\"}' src-tauri/src/shared/codex_core.rs | sort -u`
5. Update the Supported Requests, Missing Client Requests, and Server Requests sections.

## Schema Drift Workflow (Best)

Use this when the method list is unchanged but behavior looks off.

1. Confirm the current Codex hash:
   - `git -C ../Codex fetch --all --prune && git -C ../Codex rev-parse origin/main`
2. Inspect the authoritative notification structs:
   - `git -C ../Codex show origin/main:codex-rs/app-server-protocol/src/protocol/v2.rs | rg -n \"struct .*Notification\"`
3. For a specific method, jump to its struct definition:
   - Example: `git -C ../Codex show origin/main:codex-rs/app-server-protocol/src/protocol/v2.rs | rg -n \"struct TurnPlanUpdatedNotification|struct ThreadTokenUsageUpdatedNotification|struct AccountRateLimitsUpdatedNotification|struct ItemStartedNotification|struct ItemCompletedNotification\"`
4. Compare payload shapes to the router expectations:
   - Parser/source of truth: `src/utils/appServerEvents.ts`
   - Router: `src/hooks/useAppServerEvents.ts`
   - Item shaping for display: `src/utils/threadItems.ts`
5. Verify the ThreadItem schema (many UI issues start here):
   - `git -C ../Codex show origin/main:codex-rs/app-server-protocol/src/protocol/v2.rs | rg -n \"enum ThreadItem|CommandExecution|FileChange|McpToolCall|EnteredReviewMode|ExitedReviewMode|ContextCompaction\"`
6. Check for camelCase vs snake_case mismatches:
   - The protocol uses `#[serde(rename_all = \"camelCase\")]`, but fields are often declared in snake_case.
   - The shipping shell generally defends against this in `useAppServerEvents.ts` and `useThreads.ts`, while centralizing method/type parsing in `appServerEvents.ts`.
7. If a schema change is found, fix it at the edges first:
   - Prefer updating `src/utils/appServerEvents.ts`, `src/hooks/useAppServerEvents.ts`, and `src/hooks/useThreads.ts` rather than spreading conditionals into components.

## Notes

- Not all missing events must be surfaced in the conversation view; some may
  be better as toasts, settings warnings, or debug-only entries.
- For conversation view changes, prefer:
  - Add method/type support in `src/utils/appServerEvents.ts`
  - Route in `src/hooks/useAppServerEvents.ts`
  - Update state in `src/hooks/useThreads.ts` (reducer and related logic)
  - Render in `src/components/Messages.tsx`
- `turn/diff/updated` and related methods are wired through the paths above (verify in `useAppServerEvents.ts` / `useThreads.ts`).
- Steering behavior while a turn is processing:
  - Caret attempts `turn/steer` only when steer capability is enabled, the thread is processing, and an active turn id exists.
  - If `turn/steer` fails, Caret does not fall back to `turn/start`; it clears stale processing/turn state when applicable, surfaces an error, and returns `steer_failed`.
  - Local queue fallback on `steer_failed` is handled in the composer queued-send flow (`useQueuedSend`), not by all direct `sendUserMessageToThread` callers.
- Feature toggles in Settings:
  - `experimentalFeature/list` is an app-server request.
  - Toggle writes use local/daemon command surfaces (`set_codex_feature_flag` and app settings update),
    which write `config.toml`; they are not app-server `ClientRequest` methods.
