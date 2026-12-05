import { describe, expect, it } from "vitest";
import { botIdentityFor, escalationNotification } from "./botIdentity";
import type { Assignment } from "../services/tauri";

const assignment = {
  id: "a1",
  revision: 1,
  name: "Repair CI",
  workspaceId: "w1",
  branch: "main",
  workflowFilter: "",
  prompt: "",
  owner: "Maintainer",
  acceptance: "",
  maxConcurrent: 1,
  maxRetriesPerRevision: 1,
  tokenBudget: null,
  paused: false,
  escalated: false,
  memory: [],
  createdAtMs: 0,
  updatedAtMs: 0,
  dispatches: [],
} satisfies Assignment;

describe("botIdentityFor", () => {
  it("derives a stable pirate name from the assignment id", () => {
    const first = botIdentityFor(assignment, "storefront");
    const second = botIdentityFor(assignment, "storefront");
    expect(second.name).toBe(first.name);
    expect(first.name.length).toBeGreaterThan(0);
    expect(first.assignmentId).toBe("a1");
  });

  it("changes when the assignment changes", () => {
    const first = botIdentityFor(assignment, "storefront");
    const other = botIdentityFor({ ...assignment, id: "a2" }, "storefront");
    expect(other.name).not.toBe(first.name);
  });
});

describe("escalationNotification", () => {
  it("names the bot and states the evidence in one message", () => {
    const note = escalationNotification("Boatswain Ada", "Repair CI", 2);
    expect(note.title).toContain("Boatswain Ada");
    expect(note.body).toContain("Repair CI");
    expect(note.body).toContain("2 dispatches");
    expect(note.body).toContain("resume");
  });
});
