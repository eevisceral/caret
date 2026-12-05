# Codebase Map (Task-Oriented)

Canonical navigation for Caret: **if you need X, edit Y**.

**React shell:** `src/main.tsx` → `src/EntryRoot.tsx` → `src/App.tsx` (`CursorAppShell` composes hooks + `src/components/**`).

Related docs:

- Setup/build/release: `README.md`
- App-server protocol parity: [`docs/app-server-events.md`](./app-server-events.md)
- IPC surface vs Rust: [`docs/strategy/ipc-adapter-matrix.md`](./strategy/ipc-adapter-matrix.md), `scripts/ipc-inventory.mjs`
- Git ↔ Cursor Changes rail v1 scope: [`docs/strategy/git-cursor-integration-scope.md`](./strategy/git-cursor-integration-scope.md)
- Cursor shell decisions: [`docs/strategy/adr-cursor-shell-integration.md`](./strategy/adr-cursor-shell-integration.md)

## How changes flow (frontend → backend)

1. **UI / state:** `src/App.tsx`, `src/hooks/**`, `src/components/**`
2. **Invoke & typed helpers:** `src/services/tauri.ts`, `src/services/tauri/upstreamSurface.ts`, `src/services/tauri/cursorIpc.ts`, `src/services/tauri/shared.ts`
3. **Tauri command registration:** `src-tauri/src/lib.rs` (`invoke_handler`)
4. **Per-domain adapters:** `src-tauri/src/{codex,workspaces,git,files,settings,prompts}/*`
5. **Shared cores (app + daemon):** `src-tauri/src/shared/*`
6. **Daemon JSON-RPC:** `src-tauri/src/bin/codex_monitor_daemon/rpc.rs` (+ `rpc/*`)
7. **Daemon lifecycle CLI:** `src-tauri/src/bin/codex_monitor_daemonctl.rs`

If behavior must work in **both** app and daemon, implement in `src-tauri/src/shared/*` first.

## If you need X, edit Y

| Need | Primary files |
| --- | --- |
| App layout, panels, routing between chat / diff / command center | `src/App.tsx`, `src/components/**` (e.g. `command-center/CommandCenterView.tsx`, `MapPaneContextMenu.tsx`, `MapThreadContextMenu.tsx`, `MapWorkspaceContextMenu.tsx`, `GitDiffPanel.tsx`) |
| Thread list, messages, composer, app-server routing | `src/hooks/useThreads.ts`, `src/hooks/useAppServerEvents.ts`, `src/components/Messages.tsx`, `src/components/Composer.tsx` |
| Workspace connect / list / settings | `src/hooks/useWorkspaces.ts`, `src/App.tsx` (workspace callbacks), `src/types.ts` |
| Git status, diffs, log in UI | `src/hooks/useGitStatus.ts`, `useGitDiffs.ts`, `useGitLog.ts`, `useGitRemote.ts`, `src/components/GitDiffPanel.tsx`, `GitDiffViewer.tsx` |
| Models / skills | `src/hooks/useModels.ts`, `useSkills.ts` |
| Agents settings (IPC + types) | `src/services/tauri/upstreamSurface.ts` (`get_agents_settings`, etc.), `src/App.tsx` if UX is added; Rust: `src-tauri/src/shared/agents_config_core.rs` |
| App-server method lists & parsers | `src/utils/appServerEvents.ts`, `src/hooks/useAppServerEvents.ts` |
| Tauri command names / request shapes (JS) | `src/services/tauri.ts`, `src/services/tauri/upstreamSurface.ts` |
| Prompts CRUD (invoke surface) | `src/services/tauri/upstreamSurface.ts` (`prompts_*`), `src-tauri/src/prompts.rs`, `src-tauri/src/shared/prompts_core.rs` |
| File read/write for config | `src/services/tauri.ts` / `upstreamSurface.ts`, `src-tauri/src/files/mod.rs`, `src-tauri/src/shared/files_core.rs` |
| Settings persistence (Rust model) | `src-tauri/src/settings/mod.rs`, `src-tauri/src/shared/settings_core.rs`, `src-tauri/src/types.rs`, `src/types.ts` |
| Cursor credential (Keychain, migration, redaction) | `src-tauri/src/credentials.rs`, commands in `src-tauri/src/lib.rs` (`get_credential_status`, `set_cursor_credential`, `clear_cursor_credential`), UI: `src/components/Composer.tsx` session popover |
| Backups / retention / export / deletion | `src-tauri/src/storage_ops.rs`, `src-tauri/src/run_journal.rs` (`prune_resolved`), `maintain_storage` in `lib.rs` |
| Work items, candidates, decisions, check evidence | `src-tauri/src/work_items.rs`, `src-tauri/src/github_checks.rs`, UI: `src/components/WorkItemEditor.tsx` |
| Worktree registry + isolated-checkout cleanup | `src-tauri/src/isolated_workspace.rs` (`record_created`, `preview`, `cleanup`), `get_isolated_cleanup_preview` / `remove_workspace` in `lib.rs` |
| Recurring assignments + scheduler | `src-tauri/src/assignments.rs` (store), `src-tauri/src/scheduler.rs` (tick state machine), loop + `RuntimeDispatcher` in `lib.rs`, UI: `src/components/command-center/AssignmentsPanel.tsx` |
| Token usage ledger (cost, explicit unknowns) | `src-tauri/src/usage_ledger.rs`, recorded in `cursor_sdk_sidecar.rs`, report via `get_usage_report` |
| External attempts + provider capabilities | `src-tauri/src/external_attempts.rs`, UI in `WorkItemEditor.tsx` ("External attempts") |
| Team service (identities, scopes, decisions, audit) | `src-tauri/src/service_core.rs` (domain), `src-tauri/src/service_http.rs` (HTTP + client), commands in `lib.rs`, UI: `src/components/command-center/TeamServicePanel.tsx` |
| New daemon JSON-RPC method | `src-tauri/src/bin/codex_monitor_daemon/rpc.rs`, matching shared core, keep parity with `src/services/tauri.ts` |

## Frontend layout

| Area | Location |
| --- | --- |
| Entry | `src/main.tsx`, `src/EntryRoot.tsx`, `src/App.tsx` |
| Hooks | `src/hooks/*` — e.g. `useThreads`, `useWorkspaces`, `useAppServerEvents`, `useCommandCenterHotkeys` |
| Components | `src/components/*` — shell pieces + `command-center/*` (map is primary; project/thread CRUD is context menus + hotkeys, not a left sidebar list) |
| Styles | `src/styles/*.css` |
| Shared TS types | `src/types.ts` |

### Path aliases (Vite + `tsconfig`)

- `@/*` → `src/*`
- `@services/*` → `src/services/*`
- `@utils/*` → `src/utils/*`

(Older upstream monitor aliases `@app`, `@threads`, `@settings` are **not** configured.)

### Utilities (high signal)

- Thread items / normalization: `src/utils/threadItems.ts` (+ `threadItems.*.ts`)
- Formatting, keys, scrollback: `src/utils/formatting.ts`, `keys.ts`, `chatScrollback.ts`, etc.

## Backend (Tauri app)

| Concern | Location |
| --- | --- |
| Command registry | `src-tauri/src/lib.rs` |
| Event sink / emission | `src-tauri/src/event_sink.rs`, payload shapes `src-tauri/src/backend/events.rs` |
| Codex | `src-tauri/src/codex/mod.rs` |
| Workspaces / worktrees | `src-tauri/src/workspaces/commands.rs` |
| Git | `src-tauri/src/git/mod.rs` |
| Settings | `src-tauri/src/settings/mod.rs` |
| Prompts | `src-tauri/src/prompts.rs` |
| Files | `src-tauri/src/files/mod.rs` |

## Daemon

- Entry + wiring: `src-tauri/src/bin/codex_monitor_daemon.rs`
- RPC router: `src-tauri/src/bin/codex_monitor_daemon/rpc.rs`, handlers in `rpc/*`
- Transport: `src-tauri/src/bin/codex_monitor_daemon/transport.rs`

## Shared cores (`src-tauri/src/shared/*`)

Cross-runtime logic: `codex_core.rs`, `workspaces_core.rs`, `worktree_core.rs`, `settings_core.rs`, `files_core.rs`, `git_core.rs`, `git_ui_core.rs`, `prompts_core.rs`, `agents_config_core.rs`, `process_core.rs`, etc.

## Events: backend → frontend

- Backend emits JSON on Tauri event **`app-server-event`** (see `src-tauri/src/event_sink.rs`).
- Frontend listens in **`src/hooks/useAppServerEvents.ts`** and dispatches into **`useThreads`** (and other handlers you pass in).
- Supported method constants / parsing: **`src/utils/appServerEvents.ts`**.

## Type contracts

Keep Rust and TypeScript in sync:

- `src-tauri/src/types.rs`
- `src/types.ts`
