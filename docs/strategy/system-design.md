# System design plan

Caret stays a map of Cursor agents. This plan is how the process is split so a second runtime can be added later without a second app. It does not port t3code or OpenCode.

## Outcome

A maintainer can trace one turn from the composer to a terminal event without reading `src-tauri/src/lib.rs` (4719 lines) or `src/hooks/useThreads.ts` (2453 lines) end to end.

This fails if a new sidecar operation still has to be typed in three places by hand and `node scripts/ipc-inventory.mjs` can stay green while the event method is unknown to the thread reducer.

## What already does this job

- `caret-agent-sdk/src/sdkEventMirror.ts` is the event contract. The UI reducer does not import `@cursor/sdk`.
- `scripts/ipc-inventory.mjs` checks that every `invoke` name is a Rust command and the reverse. Last run: 107 names, none on only one side.
- `docs/strategy/production-roadmap.md` already sequences a second execution source as step 6, after lifecycle, storage, worktrees, triage, and one CI assignment.

## What this is not

t3code (`packages/provider-core/src/server/driver.ts`) is a shell for many products. `ProviderInstance` carries auth, model refresh, slash commands, text generation, and ACP session management because Claude, Codex, and Cursor are peers there. Caret has one runtime. Copying that interface now would be a single implementation with a dozen optional methods.

OpenCode keeps `packages/protocol` above the server and regenerates the client. Its own `AGENTS.md` says not to extract a helper with one caller. Caret's command list is already checked by the inventory script. A generated client is a later replacement for that script, not a new package to add beside it.

## Steps

### 1. One runtime module for cloud, one for local

Files: `caret-agent-sdk/src/sidecar.ts`, new `caret-agent-sdk/src/localRuntime.ts`, new `caret-agent-sdk/src/cloudRuntime.ts`.

Move `Agent.create` / `Agent.resume` for a workspace cwd into `localRuntime.ts`. Move `bc-` resume, `listCloudAgents`, and `launchCloudAgent` into `cloudRuntime.ts`. `sidecar.ts` keeps stdin, the run map, and the stream loop.

Why: the cloud branch inside `getOrAttachAgent` is the second runtime already, hidden in a local function. A later provider should add a file, not another `startsWith` check.

Can break: a `bc-` follow-up attaching as a local agent, or a local new-thread taking the cloud path.

Check: `bun run test src/services/cursorSdk/sidecar.vitest.ts`. The https launch test and the local success, failure, and cancel tests must stay green.

### 2. Rust commands for the sidecar live next to the bridge

Files: `src-tauri/src/lib.rs`, `src-tauri/src/cursor_sdk_sidecar.rs` (or a new `src-tauri/src/agent_commands.rs` registered from `lib.rs`).

Move `model_list`, `list_cloud_agents`, `launch_cloud_agent`, `prompt_cloud_agent`, `stop_cloud_agent`, `send_user_message`, and `turn_interrupt` out of `lib.rs`. Leave git, board, and team service where they are.

Why: OpenCode's rule is that the client does not reach into the server. Here the desktop shell's `lib.rs` is both the server and the agent client. The bridge file already owns stdio.

Can break: a command dropped from `generate_handler!`, or a turn id minted in two places.

Check: `node scripts/ipc-inventory.mjs` still reports equal sets. `cargo check --manifest-path src-tauri/Cargo.toml`.

### 3. Name the event methods in one list

Files: `caret-agent-sdk/src/sdkEventMirror.ts`, `src/hooks/useAppServerEvents.ts`.

Export the method strings the mirror emits. The hook handles those strings and no others that the sidecar claims to send. Approval methods stay in the hook as legacy input, with the existing fact that `respondPermission` returns an error.

Why: the inventory checks command names, not event methods. A cloud text delta could be emitted and dropped, which is how the panel missed early tokens before it listened itself.

Can break: a method rename that the reducer still matches as a raw string.

Check: `bun run test src/services/cursorSdk/sdkEventMirror.vitest.ts src/utils/appServerEvents.test.ts`.

### 4. Do not add a provider package until roadmap step 6

No new package. When step 6 starts, the second source implements the same two functions as `cloudRuntime.ts` (`list`, `launch` or `resume`) and emits the same mirror events. `get_provider_capabilities` in `lib.rs` already describes local, external, and GitHub Actions attempts. That list is the capability record. It is not a driver interface.

Failure of this step is starting an Effect `ProviderDriver` port, or an OpenCode protocol package, before a second runtime exists.

Check: `docs/strategy/production-roadmap.md` step 6 is still the gate. This file does not move it earlier.

## Blind spots

- A cloud launch that returns an id and then fails the first prompt must leave the panel on that id with the error, which `CloudAgentsPanel` does. Do not regress that when splitting files.
- Stop must stay turn-scoped. The sidecar test "rejects a stale Stop" is the check.
- `CURSOR_API_KEY` stays in the keychain path. Do not thread the key through the new modules' logs.
- Empty repository URL and non-https URL stay rejected in `cloudRuntime.ts` before `Agent.create`.

## Done

Steps 1–3 are in the tree: `localRuntime.ts`, `cloudRuntime.ts`, `src-tauri/src/agent_commands.rs`, and `sidecarEvent`. Step 4 stays a refusal. The roadmap, not this file, decides when a second product runtime exists.
