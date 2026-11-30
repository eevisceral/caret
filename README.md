# Caret

[![CI](https://github.com/eevisceral/caret/actions/workflows/ci.yml/badge.svg)](https://github.com/eevisceral/caret/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A map-first macOS command center for running many Cursor agents at once. Each workspace is an island, each agent is a crew member standing on it, and a triage rail tells you which ones are working, which are waiting on you, and which are done. Open any agent to read its transcript, steer it from the composer, and review and commit its changes without leaving the app.

![Caret in dark mode: four workspace islands with agents marked READY, a git Changes panel with a unified diff on the left, the selected agent's transcript and composer at the bottom, and the Done triage list on the right](docs/screenshot.png)

## Why

Running four or five coding agents in parallel turns into tab management: which terminal finished, which one is blocked on a permission prompt, which repo has uncommitted changes. Caret puts all of that on one surface. You see every agent across every repo at a glance, jump to the one that needs you with a keystroke, and review its diff right next to the conversation that produced it.

## Features

- **Command map.** Workspaces render as procedurally shaped islands built from a 16 px tileset. Agents appear as figures with a status badge, placed and named deterministically from their thread id, so the layout stays stable between launches. Pan, zoom, minimap, fit-to-view and per-island details.
- **Triage rail.** Agents sorted into Active, Waiting and Done, with the latest reply previewed. Selecting one frames it on the map and opens its thread.
- **Agent dock and composer.** Full transcript with reasoning, commands and file changes, a model picker, access modes, `/` for commands and skills (scanned from `~/.cursor` and the project's `.cursor`), and `@` file mentions from a fast workspace index.
- **Changes panel.** Git status, unified diffs, stage, unstage, discard, commit, branch switching, history and one-click sync, all backed by `git2` in Rust.
- **Keyboard first.** `⌘K` command palette, `Ctrl+D` / `Ctrl+G` / `Ctrl+L` to toggle Changes, the agent dock and triage, `Ctrl+N` to start a new agent.
- **On-device dictation.** Hold-to-talk speech input running Parakeet TDT through ONNX Runtime inside the app, with no audio leaving the machine.
- **Built-in terminal.** A PTY-backed shell in the debug panel, next to a live log of every event the agent runtime emits.
- **Cloud agents (optional).** Set `VITE_ENABLE_CLOUD_AGENTS=1` to list and launch Cursor Cloud Agents through the Cursor API.

![Close-up of the command map: four islands named storefront, payments-api, design-system and docs-site, each with agent figures, task labels and READY badges](docs/map.png)

## How it works

```
React UI (Vite)  ──invoke / events──▶  Tauri 2 (Rust)  ──NDJSON over stdio──▶  caret-agent-sdk (Node)  ──▶  @cursor/sdk
  hooks + map                           git2, PTY, dictation,                    Agent.create / resume /
                                        file index, SdkBridge                    list, streaming deltas
```

| Part | Path | Role |
|---|---|---|
| Frontend | `src/` | React 19 + Vite. `useThreads` holds transcript state, `components/command-center/` draws the map, triage and palette |
| Desktop shell | `src-tauri/src/` | Tauri commands for workspaces, git, the workspace file index, slash-command catalog, PTY terminal and dictation |
| Agent bridge | `src-tauri/src/cursor_sdk_sidecar.rs` | Spawns the sidecar, correlates requests and responses, and forwards streamed events to the UI as `app-server-event` |
| Sidecar | `caret-agent-sdk/` | A small Node bundle that owns `@cursor/sdk`: creates and resumes agents, lists threads and models, relays permission answers |

Design decisions worth knowing:

- **One event shape.** SDK deltas are normalised into a single `method` + `params` event stream (`caret-agent-sdk/src/sdkEventMirror.ts`), so the UI's reducers stay the same whatever runtime sits behind them. The project moved from the Cursor CLI's `stream-json` output to `@cursor/sdk` without touching the transcript code.
- **Rust is the contract.** Every IPC call the frontend makes has a registered Rust handler. `bun run ipc:inventory` diffs the two sides.
- **Secrets stay out of the webview.** `CURSOR_API_KEY` is passed to the sidecar's environment only and is never logged.
- **Deterministic art.** Island shapes, agent sprites and names are derived from stable hashes, so screenshots and muscle memory survive restarts.

## Quickstart

Requirements: macOS, [Bun](https://bun.sh) 1.3+, Node.js 20+ on `PATH`, a stable Rust toolchain, and a Cursor API key (Cursor Dashboard → Integrations).

```bash
git clone https://github.com/eevisceral/caret.git && cd caret
bun install
export CURSOR_API_KEY=...   # or paste it into the app's session settings
bun run tauri dev
```

Add a workspace with the folder picker, then send a first message from the composer.

For dictation, place a Parakeet TDT 0.6B v3 int8 ONNX bundle in the app's `models/` folder (an existing [Handy](https://github.com/cjpais/Handy) install is picked up automatically).

## Development

```bash
bun run lint        # ESLint
bun run typecheck   # tsc --noEmit
bun run test        # Vitest (47 files, 328 tests)
bun run build       # sidecar bundle + tsc + Vite production build
cd src-tauri && cargo clippy --all-targets -- -D warnings && cargo test
bun run tauri build # release .app in src-tauri/target/release/bundle/macos/
```

More detail lives in [`docs/`](docs/): a [codebase map](docs/codebase-map.md), the [IPC adapter matrix](docs/strategy/ipc-adapter-matrix.md), the [event reference](docs/app-server-events.md), the [map tile spec](docs/map-kenney-island-tile-spec.md) and the [brand kit](docs/brand-kit.md).

## Credits

Caret began as a fork of [CodexMonitor](https://github.com/Dimillian/CodexMonitor) by Thomas Ricouard, a Tauri monitor for Codex agents, and was rebuilt around Cursor's agent runtime and a new map-first interface. Map art is Kenney's [Monochrome Pirates](https://kenney.nl/assets/monochrome-pirates) (CC0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the full list.

Caret is an independent project and is not affiliated with Cursor or Anysphere.

## License

[MIT](LICENSE), except the files listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
