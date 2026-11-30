import type { ThemePreference } from "../types";

const CYCLE_ORDER: ThemePreference[] = ["system", "light", "dark"];

/** Migrates legacy stored values; preserves `system` as a real preference. */
export function normalizeThemePreference(raw: unknown): ThemePreference {
  if (raw === "light" || raw === "dark" || raw === "system") {
    return raw;
  }
  if (raw === "dim") {
    return "dark";
  }
  return "dark";
}

export function cycleThemePreference(current: ThemePreference): ThemePreference {
  const idx = CYCLE_ORDER.indexOf(current);
  const i = idx === -1 ? 0 : idx;
  return CYCLE_ORDER[(i + 1) % CYCLE_ORDER.length]!;
}

export function themePreferenceLabel(theme: ThemePreference): string {
  switch (theme) {
    case "light":
      return "Light";
    case "dark":
      return "Dark";
    case "system":
      return "System preference";
    default:
      return theme;
  }
}
