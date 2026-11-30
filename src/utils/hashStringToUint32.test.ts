import { describe, expect, it } from "vitest";
import { hashStringToUint32 } from "./hashStringToUint32";

describe("hashStringToUint32", () => {
  it("is stable for the same input", () => {
    expect(hashStringToUint32("ws-abc")).toBe(hashStringToUint32("ws-abc"));
  });
  it("differs for different ids", () => {
    expect(hashStringToUint32("a")).not.toBe(hashStringToUint32("b"));
  });
});
