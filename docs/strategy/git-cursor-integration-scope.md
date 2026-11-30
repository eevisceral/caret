# Git ↔ Cursor shell integration — v1 scope

Strategy note for aligning the Changes / git UX with the Tauri shell: one canonical JS surface, Rust-backed invokes only, and honest gating for operations that mutate remotes.

## Principles

1. **Canonical IPC:** All app code that talks to Rust for git must go through **`cursorIpc`** (re-exported from `@services/tauri`). Do not add new direct `invoke("…")` git calls from UI or hooks outside that module.
2. **Rust is the contract:** If there is no `generate_handler!` entry for an invoke name, it must not remain in the JS tree as a live code path. Remove dead **`upstreamSurface`** git/GitHub helpers that invoke commands with no Rust handlers (or replace them with `cursorIpc` + real commands).
3. **User-visible semantics:** Network-touching flows (pull, sync, push, fetch) must be understandable in-product—copy and entry points should say what will run and when it is restricted (see below).

## v1 feature set

### File list and line deltas (Changes rail)

- **v1 product:** The Changes panel shows **changed files and per-file +/- line counts** (from the same source as the working-tree status in Rust). A **unified patch viewer** in-app is **not** part of the rail — open files in the editor to inspect hunks.
- **Optional API note:** `get_git_diffs` / **`getGitDiffs`** remain available for a future in-editor or drill-down path; the **Deck** rail stays **list + deltas** only.

### Status, history, and local mutations

- Continue to use existing **`cursorIpc`** wrappers for status, log, remote, stage, unstage, discard, commit, and related flows that already map to Rust commands.

### Remote: one **Sync** in the product UI

- **Primary control:** **Sync** calls **`git_sync`**, which fetches, fast-forwards when the graph allows, and pushes — a single action instead of three separate panel buttons.
- **IPC still exposes** `git_fetch` / `git_pull` / `git_push` on **`cursorIpc`** for tests and any future entry points; the **Changes rail** does not add Fetch/Pull/Push as separate primary controls in v1.
- **Fast-forward only** for the pull leg inside sync: the Rust path returns an error when a **merge** is required. The UI must surface a clear message, not a raw stack.

### Legacy cleanup

- **Remove** dead **`upstreamSurface`** git/GitHub-related invokes that have **no** Rust handlers, so inventory and runtime paths do not imply parity that does not exist.
- After cleanup, remote push/pull/fetch should be reachable only through **`cursorIpc`** (and any thin barrel re-exports), not duplicate upstream-only names.

## References

- [Changes panel manual E2E](./git-changes-manual-e2e.md) — QA/release checklist (file list, stage/commit, Sync, non-FF messaging).
- [IPC adapter matrix](./ipc-adapter-matrix.md) — Git row and gap notes.
- `src/services/tauri/cursorIpc.ts` — canonical git invoke wrappers.
- `src-tauri/src/lib.rs` — `generate_handler!` registration for git commands.
