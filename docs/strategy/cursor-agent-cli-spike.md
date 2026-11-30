# Cursor `agent` CLI — manual verification checklist

> **Official reference:** [Cursor CLI overview](https://cursor.com/docs/cli/overview) — canonical flags, subcommands, and update instructions.

Durable, copy-paste friendly steps for a **terminal-only** baseline of the Cursor `agent` binary: thread listing, help surface, and **stream-json** stdout shapes. Use this to close the strategic-plan **“CLI capability spike”** gap and to reason about the same protocol the app consumes (`--output-format stream-json`); it does not replace the full app path in [g1-cursor-e2e-runbook](./g1-cursor-e2e-runbook.md).

## Purpose

- Confirm the **`agent`** on `PATH` matches expectations (`--version`).
- Capture **authoritative** CLI help and listing output for docs and diffs over time.
- Record **one redacted example line per `type`** you observe on stdout (stream-json) so unmapped or new types are visible before they hit the Tauri bridge.
- Note thread-related subcommands (resume, send, fork) if your installed `agent` exposes them.

**Do not** paste API keys, tokens, workspace paths you care about, or raw transcripts from private repos. Use placeholders like `thread_…`, `ws_…`, and synthetic paths.

## Prerequisites

1. **Version**

   ```bash
   agent --version
   ```

   Note the build or channel if printed (stable vs nightly, etc.).

2. **PATH**

   ```bash
   command -v agent
   which agent
   ```

   Ensure this is the same binary the Caret / Cursor integration is meant to use (not an unrelated `agent` on PATH).

## Commands to capture

Run and save output (e.g. to a local notes file, not committed) or paste into a scratch buffer:

| Command | Why |
|--------|-----|
| `agent ls` | Session/thread inventory the app may align with `cwd`. |
| `agent --help` | Top-level flags and subcommands. |
| `agent <subcommand> --help` | For any subcommand you rely on (e.g. `resume`, `send`), if present. |

If your build documents other entry points (e.g. `agent about`), capture those the same way.

## Redacted sample **stream-json** lines (per `type`)

When running an agent with **`--output-format stream-json`** (and any flags you normally pair with it, e.g. partial streaming), each stdout line should be a JSON object with a top-level **`type`**.

For each distinct **`type`** you see, keep **one** example line in your notes, with **secrets and paths redacted**. Illustrative shape only (not real output):

```json
{"type":"system","subtype":"init", "...":"..."}
{"type":"user","...":"..."}
{"type":"assistant", "...":"..."}
{"type":"tool_call","subtype":"started", "...":"..."}
{"type":"tool_call","subtype":"completed", "...":"..."}
{"type":"result", "...":"..."}
```

If the CLI emits a type not listed in [app-server-events.md](../app-server-events.md#caret-cursor-cli-path-rust-emitter), note it explicitly — the app may surface it as `cursor/streamUnknown` after mapping.

## Spawn matrix

Flags that the Caret backend may pass when spawning a new `agent` process via `send_user_message` (new thread) or `resume_thread`. Capture what your installed binary actually accepts — this table is a **reference draft** based on help text; mark each as **present / absent / renamed** in your notes.

| Flag | Purpose | Notes |
|------|---------|-------|
| `-p` / `--print` | Non-interactive “print” mode (per [overview](https://cursor.com/docs/cli/overview)); structured output with `--output-format`. | **Caret always spawns with `-p`** plus `stream-json` so the Tauri bridge can parse stdout. Follow-up user turns are sent on **stdin** (line-based text + newline) on the long-lived process — same pattern as Cursor’s automation docs, but conversational. |
| `--output-format stream-json` | Emit one JSON object per line on stdout (`{"type":"…"}`). | **Required** by the Caret Rust reader. |
| `--stream-partial-output` | Emit assistant tokens incrementally (partial `assistant` lines) rather than only complete turns. | Pair with `stream-json`; enables live transcript updates. |
| `--model <id>` | Override the model for this session. | Applied on **new** CLI spawns when the composer supplies a model. See `cursor/threadIdRemap` when the CLI assigns a canonical chat id. |
| `--mode ask` \| `--mode plan` | Ask = read-only Q&A; Plan = planning without applying edits (per Cursor docs). | Caret maps composer **read-only** access to `--mode ask` (and `--sandbox enabled`). **Plan** is not yet a separate composer toggle; add when product exposes it. |
| `--trust` | Trust the workspace for headless `-p` runs (`agent --help`). | **Caret passes `--trust`** alongside `-p` so the agent can run without an interactive trust prompt. |
| `--sandbox enabled` \| `disabled` | Sandbox for command execution (per Cursor sandbox docs). | Caret maps composer **read-only** → `enabled`, **full-access** → `disabled`; **current** leaves CLI default. |
| `-f` / `--force` (alias `--yolo`) | “Force allow commands unless explicitly denied” ([Parameters](https://cursor.com/docs/cli/reference/parameters.md)). In print mode, also required for **applying** file changes instead of only proposing them ([Headless](https://cursor.com/docs/cli/headless.md)). | **Caret** passes **`--force`** when composer access is **full-access** (with `--sandbox disabled`). **read-only** and **current** do **not** add `--force`. |
| `--resume <chatId>` | Resume an existing session. | Used when continuing a chat id from `agent ls` or after id remap. Omitted for the first `send_user_message` after `start_thread` (pending key). |

## Headless approvals (what Cursor documents)

The public [Output format / stream-json](https://cursor.com/docs/cli/reference/output-format.md) spec lists `system`, `user`, `assistant`, `tool_call`, and `result` — it does **not** define per-line **server-request** or **y/n** approval events for `agent -p` (interactive TUI approval is a different surface than NDJSON). To get **unattended** headless runs without blocking on tool/file confirmation:

- Use **`-f` / `--force`** and **`--trust`** as appropriate ([Parameters](https://cursor.com/docs/cli/reference/parameters.md), [Headless](https://cursor.com/docs/cli/headless.md)). Caret adds **`--force`** for **full-access** spawns only; **read-only** and **default** do not.
- Use **`~/.cursor/cli-config.json`** (and project **`.cursor/cli.json`**) **permission** allow/deny rules ([Permissions](https://cursor.com/docs/cli/reference/permissions.md)) for stable automation.

Caret still implements **`respond_to_server_request`** by writing a **JSON-RPC 2.0** `result` line to the child’s stdin for parity with ACP-style clients; the **`agent` process for `stream-json` may never emit** matching request `id` lines. For a client that must handle **`session/request_permission`** with JSON-RPC, the documented entry point is **`agent acp`**, not `agent -p --output-format stream-json` ([ACP](https://cursor.com/docs/cli/acp.md)).

**Deferred (track 0b — evidence-based mapping):** If product prioritizes in-app **Approve/Decline** for a specific `stream-json` `type` from a pinned `agent` build, collect **one redacted sample line per `type`** in this document first, then add a `lib.rs` mapping with tests and a row in [app-server-events.md](../app-server-events.md#caret-cursor-cli-path-rust-emitter). Until that evidence exists, Caret’s ship bar stays **0a** (teaching copy + no synthetic approvals from `cursor/streamUnknown`).

### Keeping the CLI current

Run **`agent update`** (see [CLI overview](https://cursor.com/docs/cli/overview)) to update the Agent CLI. Caret also exposes **`runAgentCliUpdate`** / Tauri `agent_cli_update` using the workspace’s configured binary (same shim as `agent --version`). Re-check `agent --version` afterward.

### Stdin multi-turn

With **`-p` + `stream-json`** and a piped stdin, Caret writes each user message as UTF-8 text terminated by `\n` on the existing child process (`ConversationSession::write_prompt`). Confirm behavior matches your installed `agent` if you change CLI major versions.

## Thread operations

From `agent --help` and subcommand help, record whether your build supports, at minimum:

- **Resume** — e.g. `agent resume <id>` or equivalent.
- **Send** — how a new user turn is started from the shell (if distinct from the REPL).
- **Fork** — if documented, note flags and how `chatId` / thread id is passed.

The matrix row for threads in [ipc-adapter-matrix.md](./ipc-adapter-matrix.md) stays the source of truth for in-app vs CLI parity; this section is only what you observed in the **CLI** during the spike.

## Verbose / debug notes

- In the **app**, full raw stream lines on parse/unknown events are gated: see **`CARET_VERBOSE_STREAM_ERRORS`** (`1` / `true`) or a **debug** build, as described in [app-server-events.md](../app-server-events.md#caret-cursor-cli-path-rust-emitter). The CLI may have its own verbose flags; capture those in “Commands to capture” if they change stderr or stream shape.
- Prefer **redacted** samples in shared docs; use verbose locally only when debugging shape drift.
