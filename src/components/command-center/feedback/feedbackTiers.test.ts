import { describe, expect, it } from "vitest";
import {
  bundleFor,
  feedbackEventsFromTick,
  tierForOutcomeKind,
  tierForThreadEvent,
} from "./feedbackTiers";

describe("feedback tiers", () => {
  it("prices importance once, in one table", () => {
    expect(tierForOutcomeKind("run_finished")).toBe("small");
    expect(tierForOutcomeKind("checks_green")).toBe("medium");
    expect(tierForOutcomeKind("candidate_accepted")).toBe("large");
    expect(tierForOutcomeKind("goal_completed")).toBe("large");
    expect(tierForOutcomeKind("messages_sent")).toBeNull();
  });

  it("run outcomes map finished/error/unknown", () => {
    expect(tierForThreadEvent("turn-completed", "finished")).toBe("small");
    expect(tierForThreadEvent("turn-completed", "error")).toBe("medium");
    expect(tierForThreadEvent("turn-completed", "unknown")).toBe("small");
    expect(tierForThreadEvent("tool-started")).toBeNull();
  });

  it("bundles stay within budget: small never toasts, large always does", () => {
    const small = bundleFor("small", { kind: "run_finished" });
    expect(small.toast).toBe(false);
    expect(small.islandPulse).toBe("none");
    const large = bundleFor("large", { kind: "candidate_accepted" });
    expect(large.toast).toBe(true);
    expect(large.numberPop).toBe("+1 shipped");
    expect(large.announcement).toBeTruthy();
  });

  it("tick outcomes surface escalations as large events with the bot name", () => {
    const events = feedbackEventsFromTick("Boatswain Ada", {
      scheduled: [],
      dispatched: ["x"],
      resolved: [{ eventKey: "x", succeeded: false }],
      exhausted: ["x"],
      notes: [],
    });
    const kinds = events.map((event) => event.kind);
    expect(kinds).toContain("assignment_escalated");
    expect(events.find((event) => event.kind === "assignment_escalated")?.label).toContain(
      "Boatswain Ada",
    );
  });
});
