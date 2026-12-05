# Release and operations

How Caret ships, upgrades, rolls back, and what support does when something
breaks. The desktop workflow runs local agents; nothing in this document
requires a Caret-operated server.

## 1. Build and verify

```bash
bun install --frozen-lockfile
bun run build:release   # release .app in src-tauri/target/release/bundle/macos/
bash scripts/verify-release-bundle.sh src-tauri/target/release/bundle/macos/Caret.app
```

The verifier checks the app executable, embedded frontend, packaged sidecar
and its dependencies, and the signature. It also rejects executables that link
to libraries outside macOS system directories and sends the packaged sidecar
a local ping without a Cursor API key. The release workflow runs the same check.

Run `bun run release:local` to build, install, and launch on this Mac, or
`bun run install:caret` to install a bundle you already built. Quit Caret
before updating. For an installer image, run `bun run build:release:pretty`
and open the DMG under `src-tauri/target/release/bundle/dmg/`.

## 2. Sign and notarize

Run `scripts/sign-and-notarize.sh <Caret.app>` with:

| Secret | Content |
| --- | --- |
| `MACOS_CERTIFICATE` | base64 of a **Developer ID Application** `.p12` |
| `MACOS_CERTIFICATE_PASSWORD` | the `.p12` password |
| `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_SPECIFIC_PASSWORD` | App Store Connect credentials for `notarytool` |

The script signs the SDK executables and app with the hardened runtime, submits
a temporary ZIP to Apple, staples the ticket, and verifies the result.
For local use, `bun run build:release` produces an ad-hoc-signed app by default.
Use a Developer ID signature and notarization for copies distributed to other
users.

Without the secrets, the release workflow still builds and layout-verifies the
bundle and uploads it as a workflow artifact. Tag releases receive the ZIP
after notarization succeeds.

## 3. Staged rollout

1. **Tag a release** (`git tag v0.x.y && git push --tags`). The release workflow
   packages, verifies, attaches the zip to the GitHub release with generated
   notes.
2. **Canary install**: one machine of each pilot archetype installs from the
   release zip and runs the documented first-run flow (add a workspace, start an
   agent, open the Changes panel). Gate: no launch crash, sidecar connects,
   credentials resolve from the Keychain.
3. **Pilot wave**: remaining pilot machines. Gate for the next tier: a pilot
   demonstrates faster safe decisions than their previous setup on equivalent
   work (human minutes per verified result, blockers caught, rework).
4. **General availability**: README install instructions point at the release.

## 4. Upgrade and rollback

- The app data directory (`~/Library/Application Support/<bundle-id>/`) is
  uses versioned JSON stores. Check upgrade and rollback with a representative
  profile before distributing a release. Unknown store versions require a
  matching build or restoration from a verified backup.
- **Backups**: startup copies the durable workspace, work, run, assignment,
  worktree, provider-attempt, goal, usage, outcome, and team-service stores into
  private files under `backups/` (five generations per store). Upgrading after a
  bad migration means restoring the previous binary and the newest backup set.
- **Rollback**: install the previous `.app` (keep zips of the last two
  releases). Data written by the newer version that the older version cannot
  parse is ignored, never mutated; if that happens, support restores from
  `backups/` before reinstalling the old binary.
- **Recovery from partial installation**: the bundle verifier fails loudly on
  a torn copy; reinstalling the zip replaces the whole bundle. Launch
  diagnostics land in the debug panel and in `stderr` for sidecar failures.

## 5. Incident runbook (support without credentials or transcripts)

The local debug panel can show diagnostic payloads. For support, share the
metadata-only copy or redacted export. Review operator-entered text before
sharing an export.

- **Copy support log** in the Debug panel copies timestamps, sources and labels;
- the **redacted export** (`export_caret_data`, file → JSON): workspaces,
  work items, decisions, run outcomes, assignments — explicitly excluding
  credentials, transcripts, and model output;
- `cargo`/bun versions and the bundle verifier output.

Common failures and the first checks:

| Symptom | First checks |
| --- | --- |
| "CURSOR_API_KEY is not set" | Keychain locked? Credential status command in the session settings; env fallback for dev. |
| Sidecar exits immediately | Node 22.13+ on PATH; `bun run build:sidecar` ran; verifier's sidecar check. |
| Scheduler never dispatches | GitHub CLI authentication (`gh auth status`), repository origin is github.com, assignment not paused/escalated; scheduler status notes in the assignments panel. |
| Checks retrieval fails | `gh api repos/<owner>/<repo>` read access; commit pushed to GitHub. |
| Work item actions rejected | The store rejects stale revisions by design — reopen the item; do not hand-edit `work-items.json`. |

Pause/rollback of a service the app introduces: the recurring scheduler is
pausable per assignment (panel) and stops entirely when the app closes; the
local team service is a localhost host that `stop_caret_service` shuts down.
Neither runs outside the desktop unless the operator explicitly forwards the
port with a tunnel they own.

## 6. Observability

- `run-journal.json` records every turn start/outcome keyed by workspace and
  thread — the single source of truth for "what did the runtime say happened".
- `usage-ledger.json` records per-turn token usage; missing entries are
  **unknown**, never zero, and the assignments panel says so.
- `service-state.json` (team service) holds the append-only audit log; export
  it with `GET /v1/audit` for incident review.
