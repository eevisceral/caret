import type { ThemePreference } from "../types";

/** Concrete `data-theme` / UI appearance: always `light` or `dark`. */
export function resolveDataTheme(
  preference: ThemePreference,
  prefersDark: boolean,
): "light" | "dark" {
  if (preference === "dark") {
    return "dark";
  }
  if (preference === "light") {
    return "light";
  }
  return prefersDark ? "dark" : "light";
}
