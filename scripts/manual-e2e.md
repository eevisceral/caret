# Manual E2E — Caret

Prerequisites: `bun install`, Cursor CLI `agent` on `PATH` (or `~/.cursor/bin`), workspace added in app, signed-in or `CURSOR_API_KEY` as you normally use.

## Flow: new thread → message → tool → interrupt

1. **Launch** `bun run tauri dev` (or the built `.app`).
2. **Workspace** — select or add a repo folder; wait until threads load (or empty list).
3. **New thread** — start a new agent thread (e.g. map context menu or **N** with a focused project); confirm a new card appears and the active thread updates (tests `start_thread` + `extractStartThreadId`).
4. **Message** — send a short prompt (e.g. “Reply with one word: ok”). Confirm assistant text streams (tests NDJSON → `item/agentMessage/delta`).
5. **Tool** — send a prompt that forces a tool (e.g. “Read README.md and quote the first line”). Confirm tool start/complete in UI (tests `call_id` / `item/toolCall/*`).
6. **Interrupt** — while a turn is running, trigger stop/interrupt (tests kill + `turn/completed` / UI cleanup).
7. **Debug panel** (if enabled) — skim for `cursor/parseError` or repeated `cursor/connected`; there should be no parse errors for valid CLI output.

**Pass criteria:** No blank thread after step 3; streaming visible in 4; tool rows in 5; agent stops in 6.
