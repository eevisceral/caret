import { useEffect } from "react";
import type { ThemePreference } from "../types";
import { resolveDataTheme } from "../utils/resolveDataTheme";

/**
 * Keeps `document.documentElement[data-theme]` in sync with the saved preference.
 * `system` follows `prefers-color-scheme` and updates when the OS/browser changes it.
 */
export function useDocumentTheme(preference: ThemePreference | null): void {
  useEffect(() => {
    if (preference == null) {
      return;
    }

    const media = window.matchMedia("(prefers-color-scheme: dark)");

    const apply = () => {
      const dataTheme = resolveDataTheme(preference, media.matches);
      document.documentElement.setAttribute("data-theme", dataTheme);
    };

    apply();

    if (preference !== "system") {
      return;
    }

    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [preference]);
}
