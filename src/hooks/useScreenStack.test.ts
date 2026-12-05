import { describe, expect, it } from "vitest";
import { isTopScreen, visibleScreens } from "./useScreenStack";

describe("screen stack helpers", () => {
  it("the top screen owns input; below goes inert", () => {
    const stack = visibleScreens(["strategy", "assignments"]);
    expect(stack).toEqual(["strategy", "assignments"]);
    expect(isTopScreen(stack, "assignments")).toBe(true);
    expect(isTopScreen(stack, "strategy")).toBe(false);
  });

  it("an empty stack has no top", () => {
    expect(isTopScreen([], "strategy")).toBe(false);
    expect(visibleScreens([])).toEqual([]);
  });
});
