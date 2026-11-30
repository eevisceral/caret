import { describe, expect, it } from "vitest";
import {
  normalizePaletteQuery,
  scorePaletteRow,
  scorePaletteText,
  shouldShowPaletteShortcutLegend,
} from "./commandPaletteModel";

describe("commandPaletteModel", () => {
  it("normalizePaletteQuery trims and lowercases", () => {
    expect(normalizePaletteQuery("  Foo ")).toBe("foo");
  });

  it("shouldShowPaletteShortcutLegend is true for empty query", () => {
    expect(shouldShowPaletteShortcutLegend("")).toBe(true);
    expect(shouldShowPaletteShortcutLegend("  ")).toBe(true);
  });

  it("shouldShowPaletteShortcutLegend matches help-like tokens", () => {
    expect(shouldShowPaletteShortcutLegend("keyboard")).toBe(true);
    expect(shouldShowPaletteShortcutLegend("show shortcuts")).toBe(true);
    expect(shouldShowPaletteShortcutLegend("hotkeys")).toBe(true);
    expect(shouldShowPaletteShortcutLegend("workspace foo")).toBe(false);
  });

  it("scorePaletteText returns 0 when no match and positive for empty query", () => {
    expect(scorePaletteText("hello", "")).toBe(1);
    expect(scorePaletteText("hello", "zzz")).toBe(0);
    expect(scorePaletteText("hello", "hel")).toBeGreaterThan(0);
    expect(scorePaletteText("hello", "hello")).toBe(1000);
  });

  it("scorePaletteRow picks best field", () => {
    expect(scorePaletteRow(["zzz", "alpha"], "alp")).toBeGreaterThan(0);
    expect(scorePaletteRow(["zzz", "alpha"], "nomatch")).toBe(0);
  });
});
