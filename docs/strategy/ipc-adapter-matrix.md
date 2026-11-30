# IPC adapter matrix

Living checklist: **upstream UI/hook expectations** vs **Cursor shell** (`src-tauri/src/lib.rs`, `src/services/tauri.ts`). Update as contracts are verified or implemented.

The app barrel (`src/services/tauri.ts`) re-exports **only**:
- `cursorIpc.ts` — Rust `generate_handler!` parity commands (including **workspace** invokes: this is the public JS surface for workspace IPC, alongside the matching Rust commands)
- `supportedSurface.ts` — small vetted subset (including re-exports whose implementations still live in `upstreamSurface.ts` where Rust parity is pending)
- `cloudAgents.ts` — cloud agent helpers aligned with the Cursor shell

**Workspace (public API).** The supported contract is **`cursorIpc` + registered Rust commands** for workspace operations. The barrel does **not** expose a separate re-export of upstream-only workspace utilities; clone/worktree/IDE-style helpers live outside this path (deferred or Track B) unless and until they are wrapped in `cursorIpc` or the barrel’s three modules.

`upstreamSurface.ts` is **not** re-exported by the barrel. It remains a legacy compatibility module for upstream-only APIs; new app code must not import it directly (use the barrel, which surfaces vetted names through `supportedSurface.ts` where applicable).

**Inventory:** run `bun run ipc:inventory` or `node scripts/ipc-inventory.mjs` (`--json` for CI/automation). That lists commands registered in **`generate_handler![…]`** vs distinct **`invoke("…")`** names across **`src/services/tauri/**/*.ts`** and the `tauri.ts` barrel — **in JS not in Rust** is expected for large upstream-only surfaces until adapters or Rust commands land. The inventory script matches `invoke<…>(` with **balanced angle brackets** so nested generics (e.g. `getGitLog`) are counted correctly. Rust handler entries written as **`dictation::dictation_start`** are normalized to **`dictation_start`** for the comparison.

**Legend — Gap status**

- **Implemented (Cursor):** Rust command(s) exist and default shell path is aligned for this area.
- **Partial:** some invokes match Rust; others are JS-only stubs or upstream names not in `lib.rs`, or Rust behavior is placeholder.
- **Not in Rust (JS only):** area is still service/API calls with no matching `generate_handler` entry (or only tangential overlap).

| Hook or feature area | Upstream expectation (short) | Cursor `lib.rs` / `tauri.ts` (if any) | Gap | Notes |
|---------------------|------------------------------|----------------------------------------|-----|-------|
| **Threads** | List, start/resume, archive threads; stream drives transcript updates. | Rust: **`cursor_sdk_sidecar::SdkBridge`** launches the **`caret-agent-sdk`** Node sidecar (`@cursor/sdk`): `list_threads` → sidecar **`listAgents`**, **`send_user_message`** / **`resume_thread`** → **`attachAgent`** + **`sendPrompt`**, **`turn_interrupt`** → **`cancelRun`**, **`archive_thread`** → **`closeAgent`**. Public commands: **`list_threads`**, **`start_thread`**, **`resume_thread`**, **`archive_thread`**, **`send_user_message`**, **`turn_interrupt`**, **`start_review`** (stub). **`start_thread`** mints a local id; **`list_threads`** accepts optional **`cursor`**, **`limit`**, **`sortKey`**. **`send_user_message`** returns **`{ threadId, turnId, turn }`** (+ **`app-server-event`** lifecycle). **`cursor/threadIdRemap`** emitted when SDK assigns a canonical id differing from **`start_thread`**. **`respond_to_server_request`** → sidecar **`respondPermission`** (follow-up **`SDKAgent.send`** — not legacy CLI stdin). Barrel re-exports vetted invokes only—not full Codex/upstream **`fork_*`** parity. | **Partial** | G1/deck path is **`@cursor/sdk`** streams adapted to **`app-server-event`**; wider upstream parity still missing. Inventory may show unrelated thread-adjacent names as **JS only**. |
| **Workspaces** | Add/remove/connect workspaces; persisted settings. | **Public (Track A):** JS via **`cursorIpc`** + Rust: `list_workspaces`, `add_workspace`, `list_git_roots`, `remove_workspace`, `update_workspace_settings`, `connect_workspace`. The barrel is **`cursorIpc` + `supportedSurface` + `cloudAgents` only**—not a second export surface for workspace helpers. Clone-from-URL, worktrees-as-product-flows, open-in-IDE, and **`list_workspace_files`‑style** browsing are out of that contract unless they land in `cursorIpc` or Track B. | **Partial** | **Scope (Track A) — in-scope:** folder picker, **`add_workspace`** (incl. nested primary-repo cap **5**), persist, **map** context menus, connect / remove / settings, **`list_git_roots`** where the UI needs nested roots. **Deferred (Track A):** clone-from-URL, worktree-first flows, open-in-IDE, repo-wide file browsing like **`list_workspace_files`** unless Track B. **`add_workspace`**: one row for any checkout at path (incl. linked worktree) or non-git folder; **≤5** primary nested repos (`.git` dirs only; skips worktrees/submodules/repos inside another repo). **`list_git_roots`**: same primary-repo rules; uncapped. Other Codex-era workspace utilities remain **Not in Rust (JS only)** until ported or gated. |
| **Git** | Status, line-delta file list, log, stage/commit, `git_sync`, etc. | Rust: `get_git_status`, `get_git_diffs`, `get_git_log`, `get_git_remote`, `git_commit`, `git_stage`, `git_unstage`, `git_discard`, `git_push`, `git_pull`, `git_fetch`, `git_publish`, `git_sync`. JS: **`cursorIpc.ts`** — panel uses **list + per-file +/-** from status; **`getGitDiffs`**, **`gitFetch`**, **`gitPull`**, **`gitPush`** are wrapped for parity, tests, and (when the UI wires them) diff preview / secondary remotes. **Sync** = `git_sync` and stays the **primary** one-click remote; **Fetch / Pull / Push** may appear in the **Changes** toolbar as **secondary** actions alongside **Sync**, not as competing primaries. Legacy **`upstreamSurface`** git/GitHub dead paths removed. | **Partial** | **v1:** optional patch preview when wired; **FF-only** inside sync with user-facing merge message. See [git-cursor-integration-scope](./git-cursor-integration-scope.md). |
| **Models** | List/select models; rate limits / account hints. | Rust: **`model_list`** via sidecar **`listModels`** (`Cursor.models`-equivalent RPC). **`account_rate_limits`**: placeholder / honest “unavailable” JSON. **`agent_about`**: static copy pointing at **`@cursor/sdk`** docs + API key wiring. **`agent_cli_version`** reads **`caret-agent-sdk/package.json`** for the **`@cursor/sdk`** semver. Barrel: **`cursorIpc`** etc. | **Partial** | **No** **`agent models`** subprocess; **`@cursor/sdk`** only. Structured rate-limit windows still **TBD**. |
| **Auth** | Account/session for API; **`CURSOR_API_KEY`**. | Rust: **`check_auth_status`** → sidecar **`checkApiKey`** (+ env fallback); **`login_agent`** /** **`logout_agent`** UX messages (paste key / remove from settings). Barrel wraps same. | **Partial** | No interactive **`agent login`**; key comes from Cursor Dashboard / app settings. |
| **Composer slash palette** | Thread composer `/` picker for rules, commands, skills. | Rust: `workspace_slash_catalog` merges **user** `~/.cursor` with **project** `{workspace}/.cursor`; `skills_list` uses the same merge. JS: `getWorkspaceSlashCatalog`, `useWorkspaceSlashCatalog`. | **Implemented (Cursor)** | Bounded file walk; user rules use absolute `@` paths; project rules use `@.cursor/...`. |
| **Composer @ file context** | Thread composer `@` picker for workspace-relative file paths; inserts `@path` into prompt text for the **`@cursor/sdk`** workspace run. | Rust: `workspace_file_index` (`files` + `truncated` when the file cap is hit). JS: `getWorkspaceFileIndex`, `useWorkspaceFileIndex`, `Composer` + `atFileMentions` helpers. | **Implemented (Cursor)** | Plain-text `@path` in the message body (not structured `appMentions`). UI: loading / error empty states, cap footnote, **Escape** dismisses an open `@` or `/` mention. Manual E2E: send `@src/...` and confirm the agent uses it. |
| **Debug terminal** | PTY-backed shell in the **Debug** panel (**Log** / **Terminal**). | Rust: `src-tauri/src/terminal.rs` — `terminal_open`, `terminal_write`, `terminal_resize`, `terminal_close`; Tauri events **`terminal_data`**, **`terminal_session`**. JS: **`cursorIpc.ts`** — `openTerminalSession`, `writeTerminalSession`, `resizeTerminalSession`, `closeTerminalSession`; UI: `DebugPanel` + `TerminalXtermView` (`@xterm/xterm`, `@xterm/addon-fit`). | **Implemented (Cursor)** | Working directory is the **validated workspace root** for the selected map workspace; multi-tab; not available when `is_mobile_build` is true. Full trust model matches local shell on the user’s machine (see root **AGENTS.md**). |
| **Dictation (local Parakeet)** | In-process Parakeet TDT (ONNX) + mic capture; model status, start/stop/cancel, optional download/remove hooks. | Rust: `src-tauri/src/dictation/` — `dictation_model_status`, `dictation_download_model` (error string in MVP: download not implemented), `dictation_cancel_download`, `dictation_remove_model`, `dictation_request_permission`, `dictation_start`, `dictation_stop`, `dictation_cancel`. Tauri event **`dictation`** (payload: `DictationEvent` in `src/types.ts`). JS: **`cursorIpc.ts`** — `getDictationModelStatus`, `downloadDictationModel`, `cancelDictationDownload`, `removeDictationModel`, `requestDictationPermission`, `startDictation`, `stopDictation`, `cancelDictation`. UI: **`useDictationTauriEvents`**, **`useDictationHoldKey`** (hotkey scoped to **`.cc-thread-dock`**), **Composer** session popover (gear): enable, model id, language, hotkey, status + refresh/remove; **mic** hold + **processing** spinner. macOS: **`src-tauri/Info.plist`** (`NSMicrophoneUsageDescription`) + **`Entitlements.plist`** (`com.apple.security.device.audio-input`); `bundle.macOS.entitlements` in `tauri.conf.json`. | **Partial** | **MVP:** models on disk (app data and/or Handy/Axel bundle path in `model_paths.rs`); **on-demand download** not implemented yet. |

## SDK / runtime gaps (honest)

| Surface | Status | Notes |
|---------|--------|-------|
| **`start_review`** | Stub | In-app GitHub-style **review** is not implemented for **`@cursor/sdk`** builds. User-facing guidance: **Changes** panel, git diff, composer follow-ups. |
| **`respond_to_server_request`** | **Wired** | Invokes **`SdkBridge`** → sidecar **`respondPermission`**. **`caret-agent-sdk`** turns approval / user-input payloads into **`SDKAgent.send({ text })`** (e.g. **`approve`** / **`decline`** or JSON for **`answers`**). Historical **`agent`** stdin NDJSON (`stream-json`) is obsolete—see [cursor-agent-cli-spike](./cursor-agent-cli-spike.md). |
| **Cloud Agents (`cloudAgents.ts`)** | **Partial (opt-in UI)** | HTTP client to **`api.cursor.com`**. When **`VITE_ENABLE_CLOUD_AGENTS=1`**, the gear popover exposes **Cloud agents** plus app settings (`getAppSettings` / `updateAppSettings`). **Local** orchestration runs through the **`caret-agent-sdk`** sidecar, not the legacy `agent` CLI. |
| **`agent_cli_version`** | Implemented | Returns the pinned **`@cursor/sdk`** semver (from **`caret-agent-sdk/package.json`**). JS **`getAgentCliVersion`** unchanged by name—UI shows SDK version instead of **`agent --version`**. |
| **`agent_cli_update`** | Stub | Bump **`@cursor/sdk`** in **`caret-agent-sdk/package.json`**, reinstall bundle; no **`agent update`** subprocess. |

## Adding rows

Copy the header row into a new section or extend the table for areas such as: skills, MCP, notifications, updater, terminal, file picker.

## Gate G1 linkage

Per [adr-cursor-shell-integration](./adr-cursor-shell-integration.md), at least **one** row here must be **complete** (no blocking **TBD** in Gap for that flow) with **E2E verification** on a **Cursor-backed** path before mounting full `MainApp`. Use [g1-cursor-e2e-runbook](./g1-cursor-e2e-runbook.md) for manual steps. For CLI-era reference (**`agent`** binary, **`stream-json`**) see [cursor-agent-cli-spike](./cursor-agent-cli-spike.md)—local runtime is now **`@cursor/sdk`** in **`caret-agent-sdk`**.

## Locked G1 vertical (high-value / G1-only)

**Definition.** The **locked G1 vertical** is the minimal Cursor-backed user journey:

**workspace add/connect → list threads → start or resume a thread → send a user message → observe transcript/stream updates driven by app-server-style events** (connection, deltas, completion, or surfaced parse/stream errors in debug UI).

**Ship bar for the features shell (behind a flag).** Treating the **features shell** as shippable behind a flag requires **E2E verification of only this vertical** on real workspace + agent + stream hardware—not full upstream parity. Wider matrix rows (Git panel depth, MCP, fork/review shortcuts, etc.) can remain **Partial** or **JS only** as long as they do not block this path and gaps are honestly labeled.

**Primary IPC touchpoints** on this journey (frontend export names as used by thread hooks; all are available from `@services/tauri`, which re-exports `cursorIpc.ts`, `supportedSurface.ts`, and `cloudAgents.ts` — **not** `upstreamSurface.ts`):

| Step | Role | Exports (JS) | Rust / invoke name (where applicable) |
|------|------|----------------|----------------------------------------|
| Add / pick path | Dialog + register workspace | `pickWorkspacePath` (optional UX), **`addWorkspace`** | `add_workspace` → **`WorkspaceInfo[]`**: one for any checkout or empty non-git folder; **≤5** primary nested repos if non-git (see Workspaces row) |
| Connect / activate | Attach runtime to workspace | **`connectWorkspace`**, **`listWorkspaces`** (refresh / path alignment during list) | `connect_workspace`, `list_workspaces` |
| List threads | Map / thread list (no separate sidebar) | **`listThreads`**, **`listWorkspaces`** (used while resolving thread `cwd` → workspace) | `list_threads`, `list_workspaces` |
| Start thread | New session | **`startThread`** | `start_thread` |
| Resume thread | Load session + hydrate | **`resumeThread`** | `resume_thread` |
| Send message | Composer → agent turn | **`sendUserMessage`** (`supportedSurface.ts` re-export; **not** in `cursorIpc.ts`) | `send_user_message` |
| Stream / transcript | Event-driven UI (not a single invoke) | Hooks consume app-server notifications via the existing Tauri/event bridge that feeds thread state after **`sendUserMessage`** / **`resumeThread`** | — |

**Related hooks and composition** (shipping shell):

- `src/hooks/useThreads.ts` imports from `@services/tauri`: **`listThreads`**, **`startThread`**, **`resumeThread`**, **`archiveThread`**, **`sendUserMessage`**, **`interruptTurn`** (Rust `turn_interrupt`), plus **`startReview`**, **`getAccountRateLimits`**, and server-request **`respondToServerRequest`** where used. Thread listing and send/resume/archive/interrupt live on this hook—not split across legacy `useThreadActions` / `useThreadMessaging` modules.
- `src/hooks/useThreads.ts` calls **`useAppServerEvents`** internally with handlers built from the same hook, so **stream / transcript updates** after **`sendUserMessage`** / **`resumeThread`** flow: Rust `app-server-event` emit → `useAppServerEvents` → reducer updates in `useThreads`.
- `src/App.tsx` is the default composition root: it invokes **`useThreads(...)`** and passes the returned props into the main layout (map, composer, messages). Prefer tracing G1 from `App.tsx` → `useThreads` → `@services/tauri` exports when verifying invokes.

For manual steps, use [g1-cursor-e2e-runbook](./g1-cursor-e2e-runbook.md).
