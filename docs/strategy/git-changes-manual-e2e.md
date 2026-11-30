# Changes panel — manual E2E (QA / release)

Short checklist for the **file list + line-delta** Changes experience (see [git-cursor-integration-scope](./git-cursor-integration-scope.md) and [ipc-adapter-matrix](./ipc-adapter-matrix.md)). Run on a real git workspace the app can open.

## Preconditions

- Workspace is **connected** so git status and remotes resolve.
- For remote: `origin` (or the tested remote) is reachable.

## Core UI

1. **Open Changes** the same way you ship (Deck rail, etc.).
2. **File list:** With local edits, paths appear in **staged** / **unstaged** as expected, with **+/-** line counts on each file — no in-panel **unified patch** (open the file in an editor to see hunks).
3. **Refresh** (if shown): list and counts stay in sync with disk after an external edit.

## Stage / commit (optional)

4. **Stage** one file; it moves to the staged section (or equivalent).
5. **Commit** with a message; working tree row clears or updates as expected.

## Remote — **Sync** only in the panel

6. **Sync** (when the UI offers it) runs **`git_sync`**: fetches, fast-forwards when the graph allows, and pushes if you are ahead. Tooltip copy should state **fetch + FF pull + push** intent.

| Check | Expect |
|--------|--------|
| **Fast-forward** | Sync finishes when a pure FF is possible. |
| **Non-FF / merge** | Fails with the **scoping** string (use terminal to merge/rebase) — not a raw libgit2 wall of text. |
| **Auth / reject** | Error is legible; no silent no-op. |

Ways to force merge-required: divergent `main` on two clones, or local + remote commits that are not an ancestor (see [scope doc](./git-cursor-integration-scope.md)).

## Sign-off

- [ ] List and **+/-** line deltas look right for typical edits.
- [ ] Optional stage + commit if your build shows them.
- [ ] **Sync** matches the table; non-FF shows the **intended** guidance.

## References

- [git-cursor-integration-scope](./git-cursor-integration-scope.md) — v1: list + deltas, one Sync, FF semantics.
- [ipc-adapter-matrix](./ipc-adapter-matrix.md) — Git row, `git_*` parity.
