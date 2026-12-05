# Caret end-to-end release verification

Use a disposable macOS user profile and repositories approved for live
testing. For each run, record the Caret commit, macOS and Node versions,
architecture, artifact signature, provider and observed outcome. Keep raw
credentials, transcripts and diagnostic payloads out of shared evidence.

## Desktop and continuity

1. Install the release artifact into Applications. Launch from Finder with
   Node.js 22.13 or later available. Confirm the map and composer load.
2. Add the fixture repository. Open Session options and explicitly save a
   valid Cursor API key. Confirm the Keychain status changes and models load
   without switching workspaces. Try an invalid key and verify recovery.
3. Start an isolated agent and send a short read-only prompt. Confirm live
   text and the exact candidate or turn identity. Run success and failure
   cases, then Stop a running turn twice. The stop must affect only that turn.
4. Quit during a run with a queued follow-up. Reopen and confirm the queued
   prompt stays held while the run is uncertain and the transcript restores
   when available. Document how the provider resolved the original turn.
5. Use an existing-profile copy for upgrade and rollback. Verify workspaces,
   Keychain migration, work items, decisions, external attempts, goals and
   assignments survive. Restore a backup on the copy and compare records.

## Isolation, review and recurring CI

1. Open two isolated checkouts of a fixture that also has a dirty source
   checkout. Edit the same file in both. Confirm the source and both
   candidates stay independent. Accept one exact commit, move the target
   branch, and confirm integration refuses the stale target.
2. Exercise review, rejection, integration, and cleanup with the keyboard and
   VoiceOver. Reopen Caret and reconstruct the decision from its evidence.
   Confirm an unregistered or dirty checkout survives a refused cleanup.
3. With `gh auth status` healthy, configure an assignment against the fixture.
   Fetch the failing commit locally and move local HEAD to another commit.
   Confirm the scheduled checkout uses the failing commit. Replay the same
   check, retry a failed repair, pause during a run and restart once with an
   unresolved dispatch. Publishing a repair remains a human action.
4. Import a GitHub Actions run by ID from the work item editor. Refresh it and
   confirm it retains identity and exact commit. Import a rerun and confirm
   its attempt is separate. Try a run ID from another repository.

## Team and goals

1. Start the loopback service. Issue separate repository-scoped credentials to
   two maintainers. Connect each client over a private tunnel. Pull the
   shared item, take ownership in one client, and confirm the other client’s
   stale revision is rejected. Revoke one token and exercise the next
   pending action. Verify decisions and handoffs in the audit log.
2. Restore a service backup on a separate copy of the profile. Preserve the
   administrator credential in the corresponding Keychain. Verify that a
   revoked identity has not been unintentionally reactivated by restoration.
3. Link two goals with a dependency. Confirm the dependent assignment waits
   until the prerequisite completes. Run within the observed token budget
   and verify new dispatches stop when usage is incomplete or the cap is met.
4. Measure human minutes per verified result, blocker-to-decision time,
   missed blockers, rework and observed tokens. Compare the same tasks with
   the team’s existing workflow before approving the next rollout tier.
