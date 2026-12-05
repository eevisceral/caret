# Caret — the strategy-game roadmap (SSOT)

Status: **SSOT for Caret's experience strategy and Level 6/7 product evolution.**
Composes with [`production-roadmap.md`](./production-roadmap.md), which stays the SSOT for
backend capability milestones (1–9, all checkpointed as delivered or gated on pilot
infrastructure). This document governs *how Caret feels* and *what the product becomes* as
the industry enters Cognition's Level 6 (persistent, proactive agents) and Level 7
(autonomous organizations).

Knowledge base (primary sources consulted before writing):

| Source | What we took |
| --- | --- |
| Cognition — "software development as a video game" (levels 1–7, core loop: set goal → allocate resources → watch stats → level up or respawn) | The target world model; the org chart of agents; budgets and stats as first-class UI |
| Kathy Sierra, *Badass: Making Users Awesome* (`badass-ux` skill, references in `~/.agents/skills/badass-ux/references/`) | Compelling context, Post-UX UX, cognitive-leak audit, suck/stuck/badass curve, WOFO, **default-reject gamification** with narrow capability-forward exceptions |
| `gamification-loops` skill (`omer-metin/skills-for-antigravity`, `references/patterns.md`, `sharp_edges.md`, `validations.md`) | Loop types and healthy-loop checklist; sharp edges: addiction-not-engagement, metric gaming, motivation crowding (overjustification), leaderboard demoralization |
| `game-ui-ux` skill (`gamedev-skills`, + `references/layout-and-flow.md`) | Anchors/containers, one scaling policy, safe areas, **focus on open**, **screen stack**, **event-driven HUD (never poll)**, accessibility floors (Xbox Guidelines 101/102), diegetic vs non-diegetic UI |
| `game-feel` skill (`gamedev-skills`, + `references/feedback-recipes.md`) | Event-tier feedback bundles (small/medium/large), trauma model, hit-stop budget, ease-everything, juice that always returns to rest, WCAG 2.3.1 flash limits, reduce-shake/flash toggles |

---

## 1. First principles: what 2027 actually changes

### 1.1 The mechanism behind the levels

Each autonomy level took off when a **form factor** met a newly-unlocked **model
capability**. The form factor is not decoration — it is the control surface for the new
failure mode each level introduces:

| Level | New capability | New failure mode the form factor must solve | Form factor |
| --- | --- | --- | --- |
| 1–2 autocomplete, chat | Generation | Latency to first useful output | Editor / tab |
| 3 IDE chat+edits | Multi-step edits inside context | Verification of diffs | Diff-centric IDE |
| 4 local agents | Long-running tool use | Orientation: what is running, what does it need | Terminal + watchdog UI |
| 5 cloud agents | Parallel durable execution | **Triage**: which of 12 threads needs me | Monitor/board |
| 6 persistent proactive agents | Identity, memory, first contact | **Trust & supervision over days**, not minutes | Bots with owners, standing orders, budget |
| 7 autonomous organizations | Departments of agents | **Governance**: who owns what, who pays, who answers when it breaks | Org chart + stats + allocation UI |

The pattern to internalize: **every level's UX problem is the previous level's failure
mode made manageable.** Level 5's problem was triage (Caret already built the triage
rail and the map). Level 6's problem is supervision-with-trust over days — standing
assignments, evidence, budgets, and a bot that messages you first. Level 7's problem is
governance — ownership, spend, stats, and deciding *what should exist*.

### 1.2 What becomes scarce

Not headcount, not compute: **judgment per unit of attention.** The player's bottleneck
is (a) which goals are worth setting and (b) where to put their hands next. Every design
decision in this document follows from one rule:

> **The product's job is to maximize the quality of the operator's next decision per
> second of their attention, while the machine does the rest.**

That is also Kathy Sierra's cognitive-resource argument restated for a supervisory
product: the operator has one pool of focus; everything that leaks it (ambiguity,
uncertainty, hunting for state, vanity noise) is a direct tax on that bottleneck.

### 1.3 Possible end-states and the bet

Three credible Level 7 shapes:

1. **Private swarm** (Aschenbrenner's HPMA): every person runs hundreds of agents;
   agents talk to agents.
2. **Agent org chart** (Cognition's bet): agents hold seats, scopes, budgets; humans and
   agents are peers in one structure.
3. **Marketplace of specialist depts**: measurable functions (dependency upgrades, test
   coverage, uptime) bought as services; humans keep judgment-heavy functions.

We bet on **2 with 3 as its purchasing layer**, for first-principles reasons:

- Accountability requires a legible ownership graph; a swarm is an accountability
  *destroyer* (who answers when it breaks?).
- Mixed orgs are the only realistic transition (no overnight conversion), and an org
  chart absorbs both humans and bots; a swarm does not.
- Measurable departments *are* the unit of automation — they fit inside an org chart as
  bot-run departments.

Caret's existing entities already encode this: workspace = territory/department,
agent = crew member, assignment = standing order, work item = objective, candidate +
decision = evidence-based acceptance, budget + usage ledger = resource allocation, team
service = governance records. **Caret is a Level 7 org-chart client wearing a Level 5
monitor's clothes.** The work is to surface it as the game it already is.

### 1.4 The form-factor ideation (evaluated)

| Form factor | Strengths | Failure mode | Verdict |
| --- | --- | --- | --- |
| Chat-first (post to the agent) | Lowest friction | No overview; scales terribly past ~3 threads | Keep as a *surface* (composer), never the frame |
| Dashboard (rows of cards) | Scannable | Unmemorable, no spatial memory, no fun | Reject as primary |
| Canvas/whiteboard | Free-form | High setup cost, weak state coupling | Reject |
| **Strategy-game map** (islands = repos, units = agents, RTS triage) | Spatial memory, instant "where is trouble", already built, fun by construction | Risk of style over substance if stats/loops are hollow | **Primary — evolve it** |
| Org-chart tree view | Governance legibility | Static, not fun alone | **Layer on the map** (zoom level), not a second app |
| Stats screen (city-builder taxes panel) | The "watch the stats" loop | Boring if it leaves the game | **Panel over the map** |

The chosen direction: **one game board with zoom levels** — world zoom (map), department
zoom (island detail), unit zoom (transcript/diff), plus a strategy HUD (goals, budget,
stats) that never leaves the board. This is the StarCraft model: you play the map, and
the menus are overlays, not destinations.

---

## 2. Where Caret already beats the curve

1. **Form factor ahead of the market.** Most Level 5 products are chat lists. Caret has
   a spatial board with procedural islands, persistent agent figures with status
   badges, minimap, and camera framing — the *shape* the industry is growing into.
2. **Triage is a solved core mechanic.** Mutually exclusive phases (active / waiting /
   completed), urgency ordering, keyboard-first jump-to-what-needs-you, approval
   targeting with Enter/Backspace. This is the Level 5 form factor done properly.
3. **Level 6 primitives already exist.** Recurring assignments are standing orders with
   an accountable owner, acceptance criteria, dedup, leases, retry bounds, escalation,
   pause, budget admission, and versioned operational memory. That *is* "a bot with a
   job, a scope, and a budget" — most of the industry has nothing like it.
4. **Evidence-based acceptance is the moat.** Candidates, immutable diffs, CI check
   evidence with staleness, named decisions against exact commits, fast-forward
   integration with dirty/moved-target protection. Trust is the currency of Level 6/7
   and Caret records it rather than asserts it.
5. **Deterministic world.** Sprites, names, and island shapes derive from stable hashes,
   so the map builds spatial memory across restarts — a game-design property most agent
   tools will have to retrofit.
6. **Governance records exist** (team service audit log, redacted export, keychain
   credentials) — the Level 7 "who did what" substrate.
7. **Keyboard-first + zero-cloud local runtime** — the operator's hands stay on the
   board, and the trust story (on-device dictation, local agents) matches the audience.

## 3. Gaps and blind spots (the honest list)

**Loop gaps (the game is missing its loop):**

- G1. **No goal object.** Work items exist per-thread, but there is no "goal" that a
  department owns, no objective banner, no parent for multiple agents/assignments
  contributing to one outcome. The core loop's step 1 has no noun.
- G2. **No stats surface.** Shipped / spent / stuck exist *as data* (journal, ledger,
  work items) but have no aggregated, glanceable presentation. "Watch the stats" is
  currently an exercise in opening four stores.
- G3. **No allocation view.** Budgets, concurrency, and standing orders are buried in
  panel forms. "Allocate resources" has no HUD.
- G4. **No respawn economics.** Retry exists for assignments, but the *feel* of "failure
  costs a restart, not a quarter" is not communicated (no cheap-retry affordance on
  failed candidates; decline→respawn requires re-learning the flow).
- G5. **No progression narrative.** Nothing tells a new operator "you are here, the next
  skill is X." Onboarding is a one-time tour, not a tutorial level with a first win.
- G6. **No moments.** Candidate accepted, CI green, agent blocked, goal complete — the
  highs and lows that make a game loop *felt* pass silently in lists and CSS blinks.

**Feel gaps:**

- G7. **Feedback is decorative, not tiered.** Keyframes exist (blinks, dot pulse) but
  there is no event-tier system: nothing distinguishes a routine event from a
  goal-completing one; no number pops, no eased pops, no camera responds.
- G8. **Accessibility toggles for juice don't exist** beyond `prefers-reduced-motion`
  (which is respected, but there is no user-facing strength control, no reduce-flash).

**UI-UX gaps:**

- G9. **No screen-stack model.** Panels are booleans (`treePanelOpen`, `logCollapsed`,
  `threadDockExpanded`, plus modal overlays) — exactly the "breaks on the third overlay"
  gotcha the game-ui-ux skill warns about.
- G10. **Focus-on-open is inconsistent** for overlays (assignments/service panels mount
  without explicit focus placement; focus traps are unmanaged).
- G11. **Some HUD elements poll** derived state on timers rather than subscribing to
  events (age tickers, periodic refreshes) — against the event-driven-HUD rule.
- G12. **Proactive-first-contact is weak.** Assignments dispatch, but the bot doesn't
  "message you first" in a digest form; notifications exist per-approval only.

**Strategic blind spots:**

- G13. **Post-UX UX is unmeasured.** Nothing tracks the operator's own capability curve
  (verified results per week, blocker→decision latency, missed blockers). Without it we
  cannot tell gamification from progress.
- G14. **The fun is unclaimed.** The pirate world is delightful but nothing in-product
  acknowledges the player is *running an org* — no title, no season framing, no "your
  fleet shipped N things this week."
- G15. **Multi-operator presence.** Team service has identities, but the map has no
  sense of "another maintainer is looking at this island" (Level 7 legibility).

---

## 4. Design pillars and guardrails

From the four sources, synthesized into five pillars. Each names its source and its
enforcement mechanism.

| # | Pillar | Source | Guardrail |
| --- | --- | --- | --- |
| P1 | **The map is the game board.** Panels overlay the map; nothing is a separate app. Zoom levels, not modes. | Cognition essay; StarCraft form | Any new surface must mount *over* the map with a screen-stack entry and a back action |
| P2 | **Judgment per second of attention is the bottleneck.** Remove leaks before adding shine. | badass-ux | Every addition passes the cake-vs-fruit test; cognitive-leak audit each milestone |
| P3 | **Stats are truth, not candy.** We gamify *capability and outcomes*, never activity. | badass-ux (default-reject gamification) + gamification-loops sharp edges | No XP, no points, no login streaks, no leaderboards. Metric-gaming check per stat |
| P4 | **Feedback you can feel, priced by importance.** Tiered bundles; always returns to rest. | game-feel | Tier table is code, not vibes; `reduce motion/flash/shake` toggles; WCAG 2.3.1 |
| P5 | **One loop, learnable in the first session.** Trigger → action → reward → investment. | gamification-loops + badass-ux 30-minute win | New-operator path must reach a first verified result in ≤30 min; healthy-loop checklist per mechanic |

**Red lines (never ship):** punishment for not engaging; FOMO for basic features;
streak-loss mechanics; engagement-for-engagement metrics; leaderboards across
individuals; hidden mechanics; juice on routine actions; motion that blocks input;
flashes beyond 3/s; color as the only signal; reward-only motivation.

---

## 5. The core loop, mapped to Caret nouns

The loop from the essay, translated into objects that exist (or will exist) in Caret:

| Loop step | Caret noun today | Evolution (this roadmap) |
| --- | --- | --- |
| 1. **Set a goal** | Work item (thread-scoped) | **Goal** object: outcome statement, owner (human or bot), acceptance, department (workspace/dept), evidence requirement. Threads, assignments, and candidates link to it |
| 2. **Allocate resources** | New agent, assignment, budget field | **Allocation HUD**: point agents/assignments/budget at a goal; concurrency + token budget visible as resource bars |
| 3. **Watch the stats** | Data in 4 stores, no surface | **Strategy HUD**: per-goal/per-department shipped, spent, stuck, freshness; scroll of notable events |
| 4a. **Level up** | Accepted candidate → integration branch | **Promote as a moment**: tiered celebration; then "turn this into a standing order" (goal→assignment upgrade) |
| 4b. **Respawn** | Declined candidate, assignment retries | **Cheap restart framing**: decline→re-dispatch one action; failed repair visibly costs minutes, not quarters |

Loop frequencies (from gamification-loops): session loop = triage + approve + read
diff (minutes); weekly loop = goal review + standing-order tuning; long-term loop =
operator capability curve + org expansion. No daily-login loop. Ever.

---

## 6. Workstreams (A–H), file-level

Each workstream: objective, changes (existing files touched, new modules), tests, exit
check. Rust lives in `src-tauri/src/`, UI in `src/`.

### A. Outcome ledger — the stats SSOT (data layer)

**Objective:** one queryable, versioned store that answers "what shipped, what did it
cost, where is it stuck, how fresh is it" per goal/department/period.

- New `src-tauri/src/outcome_ledger.rs` (mirrors `usage_ledger.rs` style):
  `OutcomeEvent { id, at_ms, kind, goal_id, workspace_id, thread_id, revision?, tokens?,
  decision? }` with kinds: `run_finished|run_failed|candidate_recorded|candidate_accepted|
  candidate_declined|checks_green|checks_red|assignment_dispatched|assignment_escalated|
  goal_completed`. Written from the existing choke points: the app-server event forwarder
  (`cursor_sdk_sidecar.rs`, where journal/usage hooks already live), `work_items.rs`
  transitions, and `scheduler.rs` outcomes. Atomic JSON store, bounded retention
  (configurable, default 180 days), exports included in the redacted export.
- Reuse, don't duplicate: token totals still come from `usage_ledger.rs`; run outcomes
  from `run_journal.rs`; the outcome ledger references, never re-records, them.
- Tests: event dedup (idempotent by id), bounded growth, aggregation per
  goal/department/period, "stuck" derivation (running > N minutes or waiting > M).

**Exit check:** reopening the app reconstructs "this week: 7 shipped, 2 stuck, 118k
tokens, 3 pending decisions" from the store alone, proven by fixtures.

### B. Strategy HUD — "watch the stats"

**Objective:** the city-builder stats panel as a map overlay: goals with progress,
resource bars, department rollups, notable-events scroll.

- New `src/components/command-center/StrategyHud.tsx` (screen-stack entry, per D) plus
  `strategyHudDerive.ts` (pure functions over outcome ledger + work items + assignments;
  unit-tested like `commandCenterDerive.ts`).
- Goal banner: a compact, always-visible top strip when goals exist (closable, remembers
  dismissal): goal title, progress (e.g. "3/5 acceptance criteria evidenced"), stuck
  count, spend vs budget bar. Endowed-progress rule (gamification-patterns): progress
  starts from what already exists, never 0%.
- Department rollup per workspace island: shipped/stuck/spend deltas, rendered into the
  existing `WorkspaceMapIslandData` (name already drawn as a task label; add the delta).
- Notable-events scroll: only tier-2/3 events (per C), sourced from the outcome ledger.
- **Metric-gaming fence:** every displayed stat must be an outcome (accepted candidate,
  green checks on a recorded candidate, decision made) — never an activity count
  (messages sent, minutes open). A stat's tooltip explains exactly how it is computed
  ("why/so-what/who-cares" filter).

**Exit check:** the whole loop is visible on one screen without opening a store; each
number has an explanation tooltip; keyboard-reachable (tab order + palette entry).

### C. Feedback tiers — game feel, priced by importance

**Objective:** a coded tier system (per game-feel) so important events *land* and
routine ones never over-juice.

- New `src/components/command-center/feedbackTiers.ts` — pure, unit-tested:
  `tierFor(event): "small" | "medium" | "large"` from the outcome-event kinds, and
  `bundleFor(tier)` returning a declarative bundle: map pulse strength, number-pop,
  toast-vs-silent, sound (optional, off by default), camera behavior.
- Channels (start conservative, 2–3 per tier, then tune by feel):
  - **small** (0–4 particles equivalent): subtle dot/status transitions only. Run
    finished routinely, tool events.
  - **medium**: eased status pop on the agent figure (scale 1.0→1.12→1.0, `TRANS_BACK`
    ease-out per recipes), one-shot island pulse, toast for "needs you" events
    (blocked, approval). Duration ≤200 ms, never blocks input.
  - **large** (rare: candidate accepted, goal completed, checks green after red):
    number pop ("+1 shipped"), island "reward" pulse in success color, brief camera
    nudge toward the island (respect focus: only when the island is on-screen;
    cancel on any user camera input). No screen shake — a supervisory product, not an
    action game; shake stays *available* behind an explicit toggle but defaults off
    (over-juicing guard, game-feel gotchas).
- All animation goes through CSS keyframes + the existing `--ds-ease-out` tokens;
  eased `cubic-bezier(0.34, 1.56, 0.64, 1)` (back-out) for pops; every effect has a
  rest-state guarantee (end value == initial, per game-feel "juice that never returns
  to rest stops reading").
- Accessibility: extend the existing theme/settings surface with
  `feedbackStrength: "full" | "reduced" | "off"` (user setting, not just OS media
  query), mapping to reduce-shake/flash/motion per the game-feel toggles rule;
  `usePrefersReducedMotion` remains the floor.
- Wire points: `useAppServerEvents.ts` (turn completed, tool events), `useThreads.ts`
  (transcript failures), work-item decision actions, scheduler tick outcomes (via a new
  Tauri event carrying the tick outcome, replacing polling).

**Exit check:** firing the same event twice 30 ms apart never stacks effects; every
effect ends at rest; `feedbackStrength: "off"` produces a fully static UI; flashes ≤3/s
(audited list in the test).

### D. Game UI/UX hardening — screen stack, focus, event-driven HUD

**Objective:** apply the game-ui-ux discipline to Caret's shell.

- New `src/hooks/useScreenStack.ts`: push/pop model for overlays (assignments, team
  service, strategy HUD, work item editor expanded, about) — top owns input+focus,
  pop restores focus to the opener; Escape pops. Replaces boolean juggling gradually;
  panels migrate one per milestone (no big-bang).
- Focus-on-open: every stack entry focuses a declared default control and traps Tab
  within the overlay (inert background via `inert` attribute); focus style distinct
  from hover (audit current CSS; Xbox 102 contrast for focus ring).
- Event-driven HUD: replace timer polls with subscriptions — age tickers still tick
  (they're clocks), but derived *state* (situation, counts, progress) recomputes only on
  events. `commandCenterDerive.ts` gets memoized selectors keyed by event stamps.
- HUD anchor rules: HUD corners anchored, decorative art may bleed; text floors per
  Xbox 101 (18 px @1080p PC floor for HUD text; scale to 200% without loss); contrast
  ≥4.5:1 for any gameplay-informational text (audit `styles/command-center.css` vars).
- Keyboard completeness: every action reachable by keyboard alone (Caret already
  keyboard-first; this makes it a test, not an accident — a "tab-order audit" script
  that walks each overlay).

**Exit check:** scripted checks pass (focus-on-open per overlay, Escape-pop stack
discipline, 1440p/2560×1440/ultrawide screenshots show no clipped/overlapping HUD);
screen-reader path can perform the same loop actions as the mouse.

### E. Progression & narrative — capability-forward only

**Objective:** the player feels themselves getting better at *running the org*, with
zero vanity mechanics.

- **Player path map** (badass-ux): a "You are here" self-assessment in settings/help:
  levels = *Deckhand* (first verified candidate) → *Quartermaster* (first standing
  order resumed after escalation) → *First Mate* (a goal completed end-to-end) →
  *Captain* (a week where a bot department shipped without your touch) → *Commodore*
  (handoff: another maintainer used your team-service records to take over). Each level
  is **evidence-based from the outcome ledger** — no points, no decay, no streak.
- **Personal bests, not leaderboards** (anti-pattern: leaderboard demoralization): "best
  decision latency: 4 min" compared only to yourself; org totals shown as team wins.
- **Milestone moments**: goal completion gets the large tier + a one-line "season"
  summary ("Your fleet shipped 12 things this week; 2 needed your hands; 0 escaped
  evidence"). Shareable as text (WOFO: the user can paste their week's stats).
- **Endowed progress** on new surfaces: the strategy HUD opens pre-populated from
  history, never blank.
- Onboarding upgrade (F below) delivers the first "level up" within the first session.

**Exit check:** every progression claim is reproducible from the outcome ledger; a
fresh profile shows the path map with honest "not yet" states; no mechanic survives a
"can I stop without penalty?" challenge failing.

### F. Tutorial level — the first 30 minutes

**Objective:** replace the one-time tour with a guided first loop that ends in a real
verified result (badass-ux: 30-minute meaningful win; JIT not JIC).

- Extend `MapOnboardingCoach.tsx` (it already has step targeting) into a **mission
  strip**: contextual, dismissable, driven by actual state, not a script:
  1. "Add a workspace" (existing flow) →
  2. "Start an agent and send one task" →
  3. "While it runs: read the triage rail" →
  4. "Review its diff in Changes" →
  5. "Create a work item and record a candidate/decision" (if isolated) →
  6. "Set a goal for this work" (introduces goals, step A/B) →
  7. "Optional: turn it into a recurring assignment."
  Each step highlights the relevant surface (JIT), names the struggle where users
  actually stall (anticipate & compensate: e.g. "first run needs a Cursor key — here's
  exactly where"), and completes with the medium feedback tier.
- The coach only advances on real state changes (event-driven), never timers; it can be
  reopened from the palette ("Resume tutorial") and skipped forever.

**Exit check:** a clean profile reaches a verified candidate or accepted decision in
≤30 minutes following only the coach; drop-off step is instrumented (local counter in
the outcome ledger — no telemetry leaves the machine unless the user opts in).

### G. Level 6 — the bot messages you first

**Objective:** assignments become *someone*: identity, memory, proactive first contact,
digests.

- **Bot identity:** assignment gets a generated name/avatar (reuse the deterministic
  sprite/name hashing) shown on its island pin, in dispatches, and in notifications —
  "Quartermaster 'Briney' finished repairing `abc123`."
- **Proactive digest:** when an assignment's tick or a goal's department has news
  (dispatched / resolved / escalated / checks red), emit one consolidated macOS
  notification + in-app event-log entry from the *bot's* identity, not a generic app
  notification. Digest grouping: ≥3 events within 10 min = one digest (notification
  anti-spam; healthy-loop "respects time" check).
- **Memory made visible:** the assignment panel already shows memory notes; add
  "last told you" (operator notes) at the top so the persistent relationship reads.
- **Escalation as a request, not an alarm:** escalated assignments ask for a decision
  ("two failed attempts; resume, raise the retry bound, or retire me?") with one-keystroke
  answers — the bot's *first message* is a request for judgment, which is exactly the
  scarce resource framing.
- Lease/dispatch plumbing already exists (M5); this is presentation + notification
  grouping on top of the outcome ledger.

**Exit check:** a standing order that fails twice produces exactly one notification
that names the bot, states the evidence, and offers three one-keystroke responses;
zero notifications fire for healthy silent runs beyond the chosen digest cadence.

### H. Level 7 — org chart on the map

**Objective:** make the mixed org legible: departments, seats, budgets, and handoff
without leaving the board.

- **Departments:** a workspace island can be *designated* a department (bot-run) when
  its work is measurable; its assignment(s) + goal(s) render as the department's
  standing orders. Dept view = zoomed island: seats (agents + bots), budget bar,
  shipped/stuck stats, escalation state.
- **Org overlay:** a map-layer toggle drawing ownership edges: goal → department →
  bots/humans, with scope and budget labels (the org chart as a map overlay, not a
  tree screen; P1).
- **Handoff:** the team-service records (audit + decisions) get a one-click
  "briefing" export per goal/department: what shipped, evidence links, open blockers,
  decision history — the artifact a second maintainer reads to take over (exit check
  of the original M7).
- **Presence (stretch):** when two maintainers share a team service, show a subtle
  flag on islands another maintainer currently has selected (local service knows via
  client heartbeat; privacy-preserving, opt-in).

**Exit check:** a second maintainer takes over an unresolved goal using only the
briefing + shared records, in ≤15 minutes, without inheriting unrelated authority
(original M7 exit, now with the in-product artifacts).

---

## 7. Sequencing (each milestone independently releasable)

| Step | Content | Exit check |
| --- | --- | --- |
| 1 | **A** (outcome ledger) + **C** (tier system core, reduced set) + D's event-driven-HUD fixes where they touch the same code | Stats reconstructable from store; two identical events never stack; reduced setting kills all motion |
| 2 | **B** (strategy HUD v1: goal banner, department rollups, events scroll) + first **Goal** object backed by A | The loop's "watch the stats" exists; every number has a tooltip; keyboard-reachable |
| 3 | **G** (bot identity + digests + escalation-as-request) | One notification per escalation naming the bot with 3 one-keystroke responses |
| 4 | **F** (mission-strip tutorial) + **E** path map v1 | Clean profile reaches a verified result ≤30 min guided only by the coach |
| 5 | **D** complete (screen stack + focus + HUD anchor/contrast audit) | Scripted focus/stack/size checks pass; screen-reader parity |
| 6 | **H** (departments, org overlay, briefing) + E personal bests | Second-maintainer takeover ≤15 min using in-product artifacts |
| 7 | Tune: playtest the feel (tier tuning, camera, sound opt-in), cognitive-leak audit, Post-UX metric review | A pilot operator demonstrably makes faster safe decisions vs. their old setup (the original M9 pilot gate, now measurable via A) |

Backward-compatibility rule (from production-roadmap discipline): every milestone keeps
existing saved workspaces/stores working; new stores are versioned JSON with atomic
writes; settings additions default to current behavior.

## 8. Measurement plan (Post-UX UX, local-first)

From the outcome ledger + settings, all local, exportable, never leaving the machine
without opt-in:

- Operator capability: verified results per week; blocker→decision latency (median);
  missed blockers (agent idle-waiting > 1 h after completion); rework (declined
  candidates per accepted); spend per verified result (tokens; billed $ stays unknown
  unless a provider reports it — unknown is honest).
- Product-loop health: first-goal completion rate (tutorial), tutorial drop-off step,
  strategy-HUD open→action rate, notification→action rate (are digests read?).
- Anti-gaming review each milestone: for every stat, "what behavior would maximize this
  number?" — if the answer isn't the behavior we want, the stat changes (sharp-edges
  metric-gaming rule).

## 9. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Gamification reads as unserious | P3 red lines; stats are outcomes with tooltips; pilot operators review copy before ship; professional tone study on all new copy |
| Juice fatigue / distraction during deep work | Tier system caps routine feedback at "small"; digest grouping; feedbackStrength settings; OS focus modes respected (no notification when Do Not Disturb) |
| Stats overwhelm (new cognitive leak) | Progressive disclosure: HUD hidden until goals exist; endowed, not empty; every number optional to expand |
| Scope creep into a second product | P1: everything overlays the map; anything that can't, gets cut |
| Hollow game ( visuals without loop) | Each milestone ships a loop step, never art alone; exit checks demand loop closure |

## 11. Delivery checkpoints

### Step 1 + 2 checkpoint (loop foundation + watch the stats)

The outcome ledger (`outcome_ledger.rs`) is live: every run outcome, candidate
transition, check result, assignment dispatch/resolution/escalation, and goal completion
records an idempotent event (stable dedup key, replay-safe), pruned at 180 days with the
other stores. Goals (`goals.rs`) hold the loop's step-1 noun with evidence requirements
and token budgets; work items and assignments link to them additively, and acceptance
auto-completes a goal exactly once. The strategy snapshot (`strategy.rs`) aggregates
shipped / spent / stuck per goal and department, states every unknown in plain language
("spend unknown — the runtime has not reported usage; unknown, never zero"), and derives
the operator's evidence-based rank (Deckhand → Quartermaster → First Mate → Captain →
Commodore). The strategy HUD ships: goal progress bars with endowed progress, department
rollups, an org section (goal → department → standing orders by bot name), notable
events with computation tooltips, and the rank card. A goal banner strip shows on the map
when goals exist and refreshes from real events through the feedback bus, never timers.

### Feedback + UI discipline checkpoint (workstreams C + D)

The tier table prices importance once in Rust (`OutcomeKind::tier`) and once in TS
(`KIND_TIERS`, with tests asserting both the shape and that activity-shaped kinds cannot
map to a tier). Bundles: small = status pop only; medium = pop + island pulse + toast +
aria announcement; large adds a "+1 shipped" number pop. All effects return to rest,
cap at ≤3 flashes/s, and never block input. The `feedbackStrength` setting
(full/reduced/off) keeps content (toasts + announcements) in reduced and drops all
motion in off; `prefers-reduced-motion` remains the floor. The screen stack replaced
panel booleans: push/pop with focus restore to the opener, inert non-top screens, Escape
pops. Emitters are wired at the real action sites: candidate record/decide, check
results, goal completion, run outcomes, scheduler ticks.

### Tutorial + Level 6 checkpoint (workstreams F + G)

The mission strip is a state-driven checklist (workspace → agent → work item editor →
candidate decision → goal) that completes on real state changes, never timers; the
standing-order step is optional and never gates; it is dismissable forever and resumable
from the palette. Assignments carry deterministic pirate bot identities; escalated
assignments ask for a judgment with one-keystroke responses (resume / raise the retry
bound / retire), and digest notifications group needs-you events (10-minute window,
≥3 → one digest) while healthy runs stay silent.

### Departments + personal bests checkpoint (workstream H)

Workspaces can be designated bot-run departments from the map context menu; the
designation flows through the snapshot into the HUD (department badge + org section).
Decision latency (candidate recorded → accepted, median) is recorded as a personal best
in the progression evidence — compared only with yourself. Goal briefings export as
markdown (shipped, evidence, spend with unknowns stated, blockers, decision-relevant
events) for the handoff path.

### Craft pass (badass-ux cognitive-leak audit + design critique)

Applied after the loop shipped: **extract** (the `OverlayPanel` shared shell — three
panels compose one reviewed component), **normalize** (hard-coded colors →
`--caret-*`/`--cc-accent-*` tokens, panel surfaces → `--surface-card-strong`, borders →
border tokens, and the toast's overshoot easing replaced with the design system's
`--ds-ease-out` — its motion philosophy is explicitly no overshoot), **distill** (one
primary action per item with ghost secondaries; the goal lifecycle teaches itself —
Delete appears only after Retire; decision rows pair Accept/Decline and
Integrate/Branch-only; descriptions tightened to scannable status lines), **optimize**
(overlay panels code-split on demand — ~23 kB off the main chunk, and the map's first
paint no longer waits on them; the feedback pulse animates opacity + transform only,
no per-frame box-shadow repaint), and **critique** (the panels now speak the command
center's visual language — Barlow Condensed display titles, tactical mono labels and
buttons — so the game-loop surfaces read as the same RTS HUD, not a generic admin
panel).

Cognitive-leak audit result: too-many-choices (fixed by distill), knowledge-in-head
(every stat's tooltip states its computation), Zeigarnik closure (the mission strip
closes itself; the banner's completed state sets the next trigger), uncertainty (errors
surface as `role="alert"`; unknown spend is stated, never silently zero).

### Honest boundaries

- Number pops and toasts are screen-anchored rather than island-anchored (the map's
  world layer is canvas-drawn; anchoring requires a coordinate bridge to the world
  layer, deferred until the playtest tuning pass says it matters).
- Map-edge org overlay (SVG ownership edges drawn over the map) is deferred; the org
  chart is legible in the HUD org section, which satisfies the takeover exit check.
- The size-sweep screenshot matrix for HUD layout is manual (the app is macOS-only);
  the scripted focus/stack checks cover the behavioral part.

## 10. Non-goals

No cloud dependency for the core loop; no cross-user leaderboards or social graph; no
mobile client in this roadmap; no repainting of the existing proven art system beyond
tuning (Kenney pirates stays; it is the brand); no replacement of the composer/chat —
it remains a surface inside the loop, not the loop itself.
