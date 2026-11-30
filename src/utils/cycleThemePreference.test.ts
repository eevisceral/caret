import { describe, expect, it } from "vitest";
import { cycleThemePreference, normalizeThemePreference, themePreferenceLabel } from "./cycleThemePreference";
import { resolveDataTheme } from "./resolveDataTheme";

describe("normalizeThemePreference", () => {
  it("passes through light, dark, and system", () => {
    expect(normalizeThemePreference("light")).toBe("light");
    expect(normalizeThemePreference("dark")).toBe("dark");
    expect(normalizeThemePreference("system")).toBe("system");
  });

  it("maps legacy and invalid values", () => {
    expect(normalizeThemePreference("dim")).toBe("dark");
    expect(normalizeThemePreference(null)).toBe("dark");
    expect(normalizeThemePreference("nope")).toBe("dark");
  });
});

describe("resolveDataTheme", () => {
  it("honors explicit light and dark", () => {
    expect(resolveDataTheme("light", false)).toBe("light");
    expect(resolveDataTheme("light", true)).toBe("light");
    expect(resolveDataTheme("dark", false)).toBe("dark");
    expect(resolveDataTheme("dark", true)).toBe("dark");
  });

  it("maps system from prefersDark", () => {
    expect(resolveDataTheme("system", false)).toBe("light");
    expect(resolveDataTheme("system", true)).toBe("dark");
  });
});

describe("cycleThemePreference", () => {
  it("cycles system → light → dark → system", () => {
    expect(cycleThemePreference("system")).toBe("light");
    expect(cycleThemePreference("light")).toBe("dark");
    expect(cycleThemePreference("dark")).toBe("system");
  });
});

describe("themePreferenceLabel", () => {
  it("labels modes", () => {
    expect(themePreferenceLabel("light")).toBe("Light");
    expect(themePreferenceLabel("dark")).toBe("Dark");
    expect(themePreferenceLabel("system")).toBe("System preference");
  });
});
