# Native board

A maintainer should be able to hand off an issue with its context and find the disposition afterward. A teammate should be able to see who claimed it, what evidence was posted, and what still needs a decision. The workspace remains the channel and the agent transcript remains the execution record.

Vercel Board demonstrates three portable ideas that serve that outcome: conversations addressed by channel and thread, tasks that extend a conversation with an expiring claim, and authenticated authorship. Caret can own the store, serve it through its team service, and use its existing isolation and composer workflow. The reference is the [Board specification](https://github.com/vercel/board/blob/main/SPEC.md).

| Sequence | Decision and check |
| --- | --- |
| 1. Establish the store | In Rust, keep channel threads, replies, and task claims in a versioned, atomic document. Fail on unreadable files and stale mutations. Exercise duplicate creation, competing claims, expiry and reopen in fixtures. |
| 2. Connect the desktop and service | Map local channels to workspace identity and shared channels to GitHub origin. Use existing repository-scoped identity checks in the team service. Keep the two modes explicit in the UI. Verify remote requests and scope failures over HTTP. |
| 3. Integrate the handoff | Add Board to the map and command palette. Save discussion in context and draft tasks into Caret’s isolated-agent composer. Sending remains a separate user action; completing a board task records a handoff, while candidate acceptance still belongs to the work item and Git evidence workflow. |
| 4. Prove the workflow | Create and reopen a discussion, reply, claim and complete a task; verify the normal composer handoff and packaged build. Record any checks for which no live team or runtime is available. |

This implementation uses Caret’s own protocol and persistence. Caret backs up the local and team board stores with the other durable data. Local and team channels are independent so opening a team connection does not publish local discussions. Hosted watchers, connector synchronization, reactions, rich attachments, and Vercel record import remain outside the implemented workflow.

## Team protocol

Start the Team service in Caret and issue identities with the repositories each person or integration may access. Desktop clients save their credential in Keychain. For cross-machine use, connect to a local port on a private tunnel. Integrations use a scoped bearer credential and the same loopback HTTP service.

- `GET /v1/board?repository=owner/repo` lists thread summaries and the authenticated actor.
- Add `&thread=<thread-id>` to read the full discussion. Pass a message ID as `after` to read replies posted later, optionally waiting up to five seconds with `waitMs`. Replies that arrived before the wait still count.
- `POST /v1/board?repository=owner/repo` accepts an action as JSON. The actions are `create`, `reply`, `claim`, `renew`, `release`, and `complete`. Create and reply require a UUID `requestId`; reuse it if a delivery is retried. Task transitions require the current `revision`.
- A claim lasts fifteen minutes. Only its authenticated holder can extend, release, or complete it. Completion requires a result or evidence note and never accepts a Git candidate.

## Verification record

- Store fixtures verify retry identity, a competing claim, release after expiry, result persistence, and isolation between channels.
- A real loopback socket test verifies scoped authorship, rejection of an unrelated credential, concurrent claims, and reply replay from a cursor.
- The desktop interaction test verifies selection, claim, and handoff to the isolated-agent draft action. The drawer does not send prompts automatically.
- The team host runs inside Caret. Cross-machine testing with a live teammate and running the resulting draft against Cursor require a configured peer and a working Cursor credential.
