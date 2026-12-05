# Caret production roadmap

Caret should let a lead supervise concurrent work and accept the right result with less reconstruction. The first release target is a single maintainer supervising isolated Cursor runs across several repositories. The next targets are a recurring CI responsibility, a second execution source, and a teammate handoff.

## Operating model

A work item captures ownership, scope, and an acceptance condition. A run is one attempt, with its own identity, provider reference, environment, and lifecycle. Evidence records a claim and the exact candidate it describes. A decision records its actor, authority, target, and basis. A standing assignment can create work items over time.

Keep runtime, verification, and decision state independent. Use Git and CI as sources of truth for revisions and checks. Store enough local state to explain and reconcile a run after restart. Preserve the existing single-user workflow and saved workspaces through migrations. Use provider capabilities to decide which controls are available.

## Sequential delivery

Start each milestone after its predecessor's exit checks. Prefer small independently releasable changes within each milestone. Keep each new action available to operators only once its backend contract and failure states have been verified.

| Step | Change and implementation surface | Exit check |
| --- | --- | --- |
| 1 | Establish trustworthy lifecycle events through the Cursor sidecar, Rust bridge, and thread reducer. Track exact turn IDs, distinguish provider outcomes, and acknowledge Stop before showing cancellation. Fix Triage semantics and unsupported control copy. Reconcile bridge disconnects and stale events. Align onboarding and runtime requirements. Add fixture and debug-build checks for the desktop workflow. | Run successful, failed, interrupted, and disconnected sessions. Rapid and duplicate Stop requests cannot affect a later run. No disconnected or failed run appears as a successful result. The clean-machine setup launches the supported runtime. |
| 2 | Add a versioned local store behind Tauri commands for work items, runs, evidence, and decisions. Persist accepted transitions transactionally, keeping provider and Caret IDs distinct. Restore the thread transcript where the SDK exposes it. Add retention, redaction, backup and recovery rules. Migrate settings without exposing credentials through settings IPC. | Restart during a run and reconcile against provider state. Replay duplicates and out-of-order events. Exercise migration from a representative existing profile, interrupted migration, and storage failure. Verify that operator and debug exports exclude credentials. |
| 3 | Give concurrent write runs dedicated Git worktrees. Add an explicit base revision and an environment setup contract. Attach immutable candidate revisions and run-scoped diffs. Preserve user changes when selecting, promoting, discarding, or cleaning up candidates. | Two agents working on the same files produce independently reviewable candidates. A dirty original checkout is preserved. Simulate branch movement, conflicts, pinned worktrees, and interrupted cleanup. Promotion requires an explicit action against the candidate that was reviewed. |
| 4 | Add work-item ownership and acceptance criteria over the local run store. Build an evidence-backed triage queue with stable ordering, deduplication, and explicit resolution. Connect the map, list, keyboard workflow, and diff to the same work item and run. Mark evidence stale as soon as its revision changes. | A maintainer can find a blocker, inspect and compare candidates, and decide what moves forward without leaving Caret for missing context. Keyboard and screen reader paths can perform the same decisions. Reopen the app and reconstruct a recorded decision. |
| 5 | Ship one bounded recurring assignment for a CI workflow. Add a trusted GitHub/CI event source, deduplicated durable dispatch, leases, retry and concurrency bounds, verified check evidence, and pause controls. Use a supported host that runs independently of the desktop when the assignment requires it. Keep publication in the normal human review path. | Duplicate and reordered events, failed jobs, disconnects, and restart leave one authoritative work item per configured event. The operator can pause new work, inspect in-flight work, and verify the result against CI. Test a clean success and a failed repair on an authorized fixture repository. |
| 6 | Integrate one additional execution source against the same run and evidence model. Verify provider capabilities with contract fixtures and live sandbox smoke tests. Add cost reporting, concurrency and spending controls where the runtime can enforce them, and an explicit unknown state for unavailable usage. | Local and external attempts can be inspected in one workflow. Cloud agents are that additional source: the command palette launches them, and the work item lists what each source can stream, stop, and prove. Dollar cost stays unknown. Reconciliation after reconnect preserves identity and evidence. Unsupported actions have an explicit explanation. Duplicate delivery and quota failures leave the queue consistent. |
| 7 | Introduce team ownership and handoff using a shared service with authenticated human and service identities, repository scopes, policy checks, and decision history. Keep the desktop app a client of the shared control state. Add operational escalation, a record of permission changes, and export and retention controls. | A second maintainer can take over an unresolved item without inheriting unrelated authority. Revocation takes effect on pending actions. Test concurrent decisions, compromised or expired credentials, tenant isolation, audit reconstruction, and service recovery. |
| 8 | Extend standing assignments with visible accountable owners, supported budget enforcement, pause and escalation policy, and scoped, versioned operational memory. Add goal-level views, dependency links, and selection between isolated candidates. Use replay of real decisions before considering simulation of complex operations. | A multi-repo standing assignment runs repeatedly under a budget and can be reassigned, paused, or retired. Reviewers can see the result, guardrails, and why it was accepted. Failure recovery exercises include provider outage, budget exhaustion, outdated evidence, and partial execution. |
| 9 | Release and validate each capability tier. Maintain CI for lint, type checks, Rust and frontend tests, adapter contracts, packaged macOS smoke, and migrations. Provide signed and notarized bundles, onboarding, observability, recovery documentation, staged rollout, and an upgrade and rollback path. | A new user completes the documented workflow on a clean Mac. Upgrade and rollback preserve work, and support can diagnose failures without credentials or transcripts in routine logs. Pilot users can demonstrate faster safe decisions against their existing setup. |

## Implementation order within each milestone

### 1. Runtime and desktop truth

1. Verify the pinned Cursor SDK contract with the smallest real local run and fixtures for each supported outcome. Treat the provider as authoritative for terminal state. Treat transport loss independently from an agent failure.
2. Allocate the turn ID before dispatch at the Tauri boundary. Emit ordered start and terminal events from the sidecar and carry the exact ID through Stop. Make duplicate cancellation requests idempotent and reject requests that refer to a stale turn.
3. Make the thread reducer, composer, map, and triage use the same runtime state. Preserve pending Stop until a terminal event or a request error. Keep automatically queued follow-ups held if the previous outcome is unknown.
4. Confirm the packaged environment runs its compiled SDK and platform dependencies, and exercise the documented user flow on a clean macOS profile.

### 2. Local continuity and data ownership

1. Restore text from the SDK through the current resume command. Keep live messages authoritative if they arrive during restoration. Record diagnostics without copying the restored transcript into the debug log.
2. Introduce the local storage schema in Rust behind a typed repository. Store version, ownership IDs, provider handles, lifecycle transitions, revisions, and decisions. Use atomic migrations and constraints for duplicate provider events, one active writer per execution checkout, and a single accepted candidate per work-item generation.
3. Start with a compatibility read of existing workspace settings and SDK sessions. Backfill only facts confirmed by those sources. Preserve old IDs by mapping them to provider references. Migrations must be resumable and must never turn incomplete legacy states into verified results.
4. Reconcile unresolved runs on reconnect or restart. A stale observation remains visible until a fresh provider result, evidence, or explicit operator decision supersedes it. Keep a bounded local record and define export and deletion behavior.
5. Move credentials to macOS Keychain, keep environment credentials available for development, and migrate old settings in the order write, read back, remove the old field. Handle a locked or unavailable keychain without overwriting the old secret or exposing it through general settings.

### 3. Isolation and promotion

1. Resolve canonical repository identity and the selected base commit. Keep a worktree registry separate from the workspace map and track lease ownership through setup and cleanup.
2. Make a tracked worktree the default for concurrent edits. Pin its environment and inject only credentials needed for that run. Surface setup errors before sending a prompt. Leave manually opened worktrees under user control.
3. Capture a reviewable candidate with a commit or immutable patch and its base. Link validation to the candidate revision. Record staged, unstaged, and untracked artifacts under a defined policy with clear operator visibility.
4. Validate the candidate before promotion. Lock the target while updating it, detect a moved head, and protect both user changes and newer agent candidates. Keep conflicts resolvable through normal Git. Clean only Caret-owned worktrees that are unleased and safe to discard.

### 4. Work and decisions

1. Introduce work-item creation and link runs without forcing existing users to create a goal for every chat. Specify evidence requirements and an acceptance owner before enabling acceptance.
2. Drive the triage rail, map, and candidate review from one query model. Group related failures, surface freshness and certainty, and keep the explanation for ranking accessible.
3. Support open, retry, accept, and decline decisions using typed commands with the target revision and expected work-item version. Reject stale approvals and preserve the explanation and actor in history.
4. Test keyboard and screen reader paths alongside the visual map. Use the same seeded scenario to check update ordering, deep links, and usability with a crowded workspace.

### 5. One recurring assignment

1. Integrate one authorized CI event type and verify its source. Bind the assignment to repo, branch, workflow, acceptance check, owner, and limited scope.
2. Persist triggers before dispatch. Deduplicate by provider event and failing revision. Use a lease and idempotent launch to recover from worker restart and delivery retries. Route interrupted operations into reconciliation.
3. Enforce limits and escalation at scheduling time. Re-read check status from CI and associate it with the candidate commit. Hand candidate publication to the existing review process. Provide pause, retry limits, and a way to inspect what the scheduler decided.

### 6. Provider integration and economics

1. Define adapter operations only where both the domain and providers need them. Record supported launch, stream, history, cancellation, usage, and evidence individually.
2. Integrate the additional source with fixture contracts, a redacted live smoke, explicit reconnect behavior, and support for provider-originated attempts.
3. Surface estimated and billed cost distinctly. Add hard limits only through enforceable provider limits, admission rules, or an owned worker. Test partial data and delayed billing before aggregating a budget.

### 7. Shared ownership and governance

1. Add a shared service and migrate a pilot workspace through an explicit opt-in. Treat team membership, service principals, and repository or assignment roles as authoritative on the server.
2. Authorize each mutation where it occurs. Include target, actor, permission, expected version, and expiry for approval and takeover. Support revoke and reconcile when a user, credential, or host loses authority.
3. Establish data retention and redaction before exporting history. Test isolation across teams, race two conflicting decisions, and practice restoring from backup before enabling a live team.

### 8. Standing goals and organizational scale

1. Add standing assignments with scope, owner, trigger, budget, escalation, and versioned operational memory. Separate profile and assignment permissions from runtime credentials.
2. Add goal and dependency views over the same work records. Use reviewable comparisons for parallel candidates, with aggregate constraints on their cost and review capacity.
3. Verify repeated operation under failure and handoff. Expand to another class of goal only after the recurring CI assignment provides evidence that the system can reliably observe, act, and verify.

### 9. Release and operate

1. Verify production macOS packaging, signing, notarization, and first run. Test clean install, supported upgrades, downgrade behavior, and recovery from partial installation.
2. Exercise rollout and operational readiness with a small pilot. Establish ownership, monitoring, incident response, backups, and a tested pause or rollback path for each service introduced.
3. Release each tier with clearly described runtime and integration capabilities. Track real outcome measures and fall back to the prior supported workflow if a release fails its operating checks.

## Pilot and investment gates

Begin with technical leads already supervising several agent runs. Compare Caret and their usual tools on equivalent work, including recoveries and handoffs. Measure human minutes per verified result, time from blocker to decision, missed blockers, rework, and spend when it can be accounted for. Compare the queue with and without the map. Expand recurring work, provider coverage, or shared infrastructure when the corresponding pilot reveals a real demand.

Production readiness requires automated contract checks and a live verification of the workflow at each tier. A provider API capability, an available credential, a signed build, and a healthy pilot are distinct pieces of evidence.

## Production readiness audit

The table below records the current implementation, the evidence that can be repeated from this checkout, and the remaining exit checks. A fixture verifies Caret’s behavior under controlled inputs. Production release approval also requires the live checks above.

| Milestone | Implemented and exercised | Remaining exit checks |
| --- | --- | --- |
| 1. Runtime and desktop truth | The desktop holds new requests until the pinned SDK answers a credential-free startup ping. Turn IDs, confirmed Stop, terminal outcome, disconnect and thread remapping have fixture coverage. The rebuilt macOS DMG passed signature and runtime checks; its app launched with a disposable home directory. Keychain saves use explicit actions and reload model choices. On December 5, 2026 the freshly installed app launched with a disposable profile, and its packaged sidecar finished one live standard Composer 2.5 prompt with the exact reply `PROD_OK` and no tool calls. | Verify live Stop, failure and reconnect, and complete the full first-run scenario on a clean user account. |
| 2. Local continuity and data ownership | Versioned work items, evidence, decisions, bounded run history, Keychain migration, private atomic backups of the durable stores, and a redacted support export are implemented. The run journal retains uncertain outcomes and rejects replayed turns within its retained history. Unreadable stores in the audited paths are preserved. The packaged app reopened a legacy workspace fixture and preserved its identity. | Provider-authoritative reconciliation of unresolved historical runs across restart, long-lived multi-turn attempt history beyond the bounded journal, and an upgrade/rollback drill across two released versions using a representative profile. |
| 3. Isolation and promotion | Caret-owned worktrees record their repository and base. CI repairs pin the reported commit and keep the SDK sandbox enabled. Cleanup refuses unregistered worktrees and protects branch movement and dirty work. Local decisions, exact patch review and fast-forward integration check the source revision. | Run two live editing agents on a fixture repository, exercise environment setup failures, and drill interrupted cleanup and ref updates. The app still offers a deliberate choice to open a regular checkout. |
| 4. Work and decisions | Work-item ownership, acceptance criteria, exact candidate review, typed decisions, GitHub check evidence and historical decisions are wired into the desktop. Goal views and shared work provide more detail without requiring a goal for every chat. | A crowded-workspace keyboard and VoiceOver walkthrough, independent comparison of parallel candidates, and evidence that triage reduces missed blockers. |
| 5. Recurring CI assignment | The scheduler persists dispatches before launch, deduplicates completed repairs, escalates ambiguous launches after their lease, and pauses new work without halting reconciliation. It binds provider run identity to the work item and checks out the exact failing commit when available locally. | Authorized live GitHub failure and repair drills. An always-on worker, cross-process leases and provider idempotency or worker-side reconciliation remain open. The desktop is the current supported scheduler host. |
| 6. Provider coverage and economics | GitHub Actions can be queried as a read-only second execution source. Caret verifies repository, run, attempt and commit, and updates repeated observations without reopening terminal attempts. Manual external attempts are available. Goal token reporting uses linked threads and shows incomplete usage as unknown. Caret’s adapter retrieved an authenticated completed workflow from the Caret repository. | Live rerun refresh and quota-failure exercise. GitHub launch, cancellation, transcripts and billed spend remain outside this adapter’s capabilities. |
| 7. Shared ownership | The loopback service starts and stops without blocking the desktop. Repository scope applies to lists and mutations; identity management and audit require an administrator. Desktop clients can verify and store scoped credentials, load shared items, take ownership with a revision check, and share decisions recorded against local candidates. Local tests cover stale and revoked authority, role restrictions, storage failure and real sockets. | A two-maintainer pilot over a private tunnel, credential rotation and restore drills, and a separate shared host if needed. This service holds one team; multi-tenant hosting is not implemented. |
| 8. Standing goals | Goals support cycle-checked dependencies, linked work, observed token totals and budget-based dispatch admission. The scheduler holds an inactive goal, unfinished prerequisites, exhausted budgets and incomplete usage for capped goals. Assignment pause, escalation and versioned memory remain available. | Sustained multi-repository trials covering reassignment, outages, delayed usage and partial execution. Budgets gate new dispatches on observed usage; the runtime does not enforce a provider-side hard spending cap. |
| 9. Release and operate | Frontend, native and IPC checks are in CI. The Apple Silicon DMG was mounted and its app was copied, verified, and launched from a disposable profile; local builds use ad-hoc signing. GitHub publication requires successful Developer ID signing and notarization. Support logs copy event metadata, while the local debug panel retains its diagnostic details. | Apple signing and notarization credentials, a clean Mac, published-version upgrade and rollback drills, and the measured pilot gates above. |

Use the [end-to-end runbook](../../scripts/manual-e2e.md) for validation and the [release and operations guide](../operate/release.md) for artifact verification, support and recovery.
