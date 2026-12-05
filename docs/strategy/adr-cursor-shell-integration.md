# ADR: Cursor shell integration (strategic plan)

**Status:** Accepted (strategy)  
**Scope:** Integrating monitor-derived UI with Cursor’s CLI/stream protocol while keeping this fork shippable.

## Context

Caret inherits from the historical upstream monitor but targets Cursor’s agent/runtime. The **shipping** React shell is `src/EntryRoot.tsx` → `src/App.tsx` (the large vendored `src/features` tree was **removed** on `main`). The Rust shell and IPC must still align with Cursor’s process and JSON stream semantics. This ADR locks decisions from the strategic plan so implementation does not drift.

## Decision

1. **Canonical IPC until explicitly superseded**  
   **`@cursor/sdk`** (**`caret-agent-sdk`**) + **Rust `SdkBridge`** + **existing Tauri `invoke` commands** + **`app-server-event`** payloads (legacy **`method` strings** reused for UI/router parity) remain the integration surface unless a superseding ADR changes it wholesale.

2. **Single `App` shell**  
   New UI and hooks live under `src/components`, `src/hooks`, and shared `src/utils` / `src/types`. Port upstream ideas deliberately; do not reintroduce a second full shell without a written decision.

3. **Rust workspace layout**  
   This initiative **does not** adopt upstream’s full **multi-crate Rust** layout. The current `src-tauri` single-package (or equivalent) structure stays unless a future ADR scopes a migration.

4. **Gate G1**  
   Close **[ipc-adapter-matrix](./ipc-adapter-matrix.md)** rows only when **[g1-cursor-e2e-runbook](./g1-cursor-e2e-runbook.md)**-style flow is verified on the **default `App`** through the real stream + `invoke` stack.

## Consequences

- Adapter work is expected and first-class; “make upstream hook compile” without an adapter is not sufficient when contracts differ.
- E2E verification is a release gate for IPC/matrix rows, reducing half-integrated UX.
- Rust refactors stay smaller in scope; large upstream porting of crate boundaries is out of band.
- Cloud agents use the same `@cursor/sdk` sidecar as local agents (`Agent.create({ cloud })`, `bc-` ids). They do not call `api.cursor.com` from the webview.

## Integration posture (2026)

- **`caret-agent-sdk`** (**`node`** **`@cursor/sdk`**) + Rust **`SdkBridge`** + **`app-server-event`** emission + **`invoke` parity** (**`send_user_message`, `list_threads`, …**) = canonical **cwd** desktop orchestration.
- Cloud launch, follow-up, and stop are `list_cloud_agents`, `launch_cloud_agent`, `prompt_cloud_agent`, and `stop_cloud_agent`. Local turns stay on `send_user_message`.
- **`start_review`** sends the review instructions as a normal turn. **`respond_to_server_request`** reaches the sidecar as **`respondPermission`**, which returns an error. This runtime does not accept a tool-approval reply. The old **`stream-json`** stdin path is only in **`cursor-agent-cli-spike`**.
- **ACP** (`agent acp`) remains an alternate documented protocol vs **`@cursor/sdk`** approvals.
- References: `@cursor/sdk` **[TypeScript SDK](https://docs.grok.com/build/agents-window/sdk/typescript)**, Cursor **[Cloud Agents API](https://cursor.com/docs/cloud-agent/api/overview)**, **`agent`** CLI spike doc for terminal-only archaeology.

## Non-goals (this initiative)

- Replacing or redefining canonical IPC without a written decision.
- Blind copy-paste of upstream hooks into `App` or leaf components without clear adapter boundaries.
- Full parity with upstream’s Rust crate graph or build topology.
- Shipping IPC-dependent flows before G1 is satisfied for those surfaces.
- Committing to feature parity with Codex CLI semantics where Cursor does not expose equivalents (document gaps in the matrix instead).
- A second agent provider. t3code splits `provider-core` from many drivers because one shell drives Claude, Codex, and Cursor. Caret is the map for Cursor agents. New runtimes go through `sdkEventMirror` and `ipc-inventory`, not a copied provider matrix.
- A generated client package. OpenCode keeps `packages/protocol` above the server and regenerates the client. Caret's contract is the Rust `generate_handler` list checked by `scripts/ipc-inventory.mjs`.

**See also:** [codebase-map.md](../codebase-map.md) — where each feature lives today.
