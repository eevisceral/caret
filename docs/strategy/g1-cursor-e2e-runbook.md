# G1 — Cursor E2E runbook (manual)

Short manual verification for **gate G1** in [adr-cursor-shell-integration](./adr-cursor-shell-integration.md): prove at least one **Cursor-backed** path end-to-end through the **default `App`** composition root (`src/EntryRoot.tsx` → `src/App.tsx`) before treating a row in [ipc-adapter-matrix](./ipc-adapter-matrix.md) as closed. For the **locked G1 vertical**, see [ipc-adapter-matrix — Locked G1 vertical](./ipc-adapter-matrix.md#locked-g1-vertical-high-value--g1-only).

## Pre-close smoke (matrix + stubs)

- Run automated checks from [Automated checks (pre-manual)](#automated-checks-pre-manual): typecheck, tests, lint, and **`bun run ipc:inventory`** so core G1 invokes match Rust handlers.
- **Connect** a workspace and confirm **list threads** loads (empty or populated) without silent invoke failures.
- **Send** a short composer message on a thread and confirm stream / app-server events update the transcript (not a stuck “processing” with no feedback).
- Optional **`/review`** (or any UI path that calls **`start_review`**): expect a **handled** error surfaced in-thread or in UI—not a silent no-op.
- **Full-access / unattended tooling:** Composer **access modes** (**read-only** vs workspace-default vs **full-access**) serialize into **`send_user_message`** and map through **`caret-agent-sdk`** into **`@cursor/sdk`** runtime knobs (see **`sidecar.ts`**). Prefer SDK docs vs assuming **`agent -p`** CLI flags verbatim. **`respond_to_server_request`** is wired to **`SdkBridge`** / sidecar **`respondPermission`** (**`approve`**/**`decline`**/**`answers`** via **`SDKAgent.send`**); CLI-era **`stream-json`** + **`agent`** stdin JSON-RPC belong in history docs: [cursor-agent-cli-spike — Headless approvals](./cursor-agent-cli-spike.md#headless-approvals-what-cursor-documents).
- **Map settings / SDK version:** **`agent_cli_version`** shows the pinned **`@cursor/sdk`** semver from **`caret-agent-sdk/package.json`** (not **`agent --version`**). **`agent_cli_update`** returns guidance about bumping the SDK semver.

## Prerequisites

- **Bun** (see `package.json` / CI).
- **Rust** stable and **Tauri v2** CLI (`@tauri-apps/cli` via devDependencies).
- **`node`** on **`PATH`** (Rust spawns **`node caret-agent-sdk/dist/sidecar.cjs`** via **`SdkBridge`**).
- Optional workspace **`cursor_bin`** (still validated/persisted) if you customize tooling — **agent orchestration ignores it** unless future work re-introduces shimmed bins.
- Optional: `CURSOR_API_KEY` in the environment if your agent flow requires it.
- **macOS** matches the primary ship target; Linux/Windows may differ for paths and notifications.

## Setup

```bash
cd /path/to/caret
bun install
bun run tauri dev
```

## Automated checks (pre-manual)

From the Caret repo root (the path you use instead of `/path/to/caret` in [Setup](#setup)), run the commands below before the manual verification steps. They catch TypeScript, tests, lint, and IPC surface drift early.

Gate G1 still needs **manual** E2E: exercise a workspace with **`@cursor/sdk`** (**`caret-agent-sdk`** + **`CURSOR_API_KEY`** as needed); passing automation alone does not close a matrix row.

- `bun run typecheck`
- `bun run test`
- `bun run lint` (standard in this repo’s `package.json`)
- `bun run ipc:inventory` (or `node scripts/ipc-inventory.mjs`) — lists JS `invoke` vs Rust handler gaps; the G1 path you exercise should have **no** missing handlers for those core commands
- `cargo build` or `cd src-tauri && cargo build` (Rust / Tauri commands compile)

## Verify one workspace + thread path

1. **Add a workspace** pointing at a real local git repository (the directory you use day-to-day with Cursor).
2. **Connect** the workspace (or rely on auto-connect behavior) and confirm the UI shows it as active.
3. **List threads** — **`list_threads`** (SDK **`Agent.list`**) surfaces sessions for this workspace (**empty OK**).
4. **Start or resume a thread**, send a short user message:
   - The app emits **`app-server-event`** deltas (`item/*`, **`turn/completed`**, …).
   - **New thread** flow mirrors pending-key bookkeeping so the first **`send_user_message`** can **`attachAgent` without resume**.
   - **Resume** confirms **`resume_thread`** keyed the sidecar **`attachAgent`** for the **`agentId`**.
   - No unhandled **Tauri invoke** error for commands on the path you exercised (if the UI calls a command not registered in Rust, note it and link to `bun run ipc:inventory`).

## Workspace matrix checks

After the steps above, spot-check **workspace** behavior against the [IPC adapter matrix — Workspaces](ipc-adapter-matrix.md) Track A scope:

1. **Remove workspace** — From the **map** and from any **list** affordance, remove a workspace and confirm it disappears from persisted list/UI as expected.
2. **Settings round-trip** — Open workspace **settings**, change a value (e.g. agent/cursor path if applicable), save, relaunch or reconnect, and confirm the value **round-trips**.
3. **Multi-repo via add folder** — Add a **non–git-root folder** that contains **several** nested primary repos: expect **at most five** imported workspace rows (nested cap). Confirm behavior matches the matrix.
4. **`connect_workspace`** — Confirm that **connecting** a workspace only drives readiness via the **app-server event** path (`cursor/connected`); session/thread refresh and “ready to chat” behavior come from the **frontend** (see [AGENTS.md — Workspace Persistence](../../AGENTS.md#workspace-persistence)). Invoke success alone should not be mistaken for full thread hydration.

## Git / Changes checks (optional)

Manual spot-checks aligned with [git-cursor-integration-scope](./git-cursor-integration-scope.md) (canonical **`cursorIpc`** surface):

1. **Diffs** — **`cursorIpc`** wraps **`getGitDiffs`**, **`gitFetch`**, **`gitPull`**, and **`gitPush`** (all present in `cursorIpc.ts` alongside status/log/stage/commit). In **Changes**, the **Files** tab can show per-file list **and** an optional file-level **patch** preview when the UI wires it—there is no requirement for a second ad hoc diff source.
2. **Pull / sync — fast-forward** — On a branch that can fast-forward, **Pull** or **Sync** succeeds. With a **non–fast-forward** remote (merge required), the Rust path errors and the UI shows a **clear** message to merge/rebase in a terminal—not a raw stack trace.
3. **Sync vs Fetch / pull / push** — **`gitSync`** remains the **primary** one-click remote (fetch → fast-forward pull → push). **Fetch / Pull / Push** (where exposed) use the same **`cursorIpc`** helpers mapped to Rust **`git_fetch`**, **`git_pull`**, **`git_push`**; treat them as **optional** or secondary affordances, not a replacement for a clear **Sync** default. No user-visible path should rely on legacy **`upstreamSurface`** git invokes that have no Rust handler (“dead” invokes).

## What “done” means for closing a matrix row

Per the ADR and matrix:

- **Gap** for that row is **not** a blocking **TBD**: you have **concrete** status (implemented / partial / JS-only) backed by the **real** stack.
- At least one **user-visible** flow on that row was run on a **real** workspace with the **`caret-agent-sdk`** / **`@cursor/sdk`** runtime ( **`CURSOR_API_KEY`** configured as needed), not mocks alone.
- **IPC gaps** you hit are either fixed or explicitly documented (and ideally reflected in [ipc-adapter-matrix](./ipc-adapter-matrix.md) and `scripts/ipc-inventory.mjs` output).

## Beyond G1 (product thread hardening)

Use this as a backlog checklist after the locked vertical is proven; items are not required to call G1 “done.”

- [ ] **Session idle recovery** — when the SDK-backed stream terminates (**`turn/completed`** or sidecar teardown), Busy clears and the next **send**/resume attaches without a stranded **processing** spinner.
- [ ] **Thread list loading UX** — command center shows a loading affordance while `list_threads` runs for the active workspace; empty and error paths still feel intentional.
- [ ] **`turn/diff/updated` wired** — `useThreads` stores per-thread turn diff and clears it on `turn/started`; command bar shows a muted preview when present (Cursor path must emit the notification for it to appear).
- [ ] **`cursor/streamUnknown` coverage** — rare on **`@cursor/sdk`** (adapter emits known shapes); the **Historical** stream-json table lives in **`docs/app-server-events.md`** for regression checks if you revive CLI debugging alongside the SDK.
- [ ] **Matrix doc accuracy** — [ipc-adapter-matrix](./ipc-adapter-matrix.md) hook names and G1 table match the repo (`bun run ipc:inventory`, spot-check `useThreads` / `useAppServerEvents`).

## Related

- [ADR: Cursor shell integration](./adr-cursor-shell-integration.md)
- [Git/Cursor integration scope](./git-cursor-integration-scope.md) — Git/Changes v1 scope, **`cursorIpc`** canonical surface
- [IPC adapter matrix](./ipc-adapter-matrix.md)
- [IPC inventory snapshot](./ipc-inventory-snapshot.md) — regenerate when IPC changes
- [Cursor agent CLI spike](./cursor-agent-cli-spike.md) — manual CLI evidence
- `bun run ipc:inventory` — Rust vs JS invoke name diff
