import { useEffect, useState } from "react";
import type { ThemePreference } from "../types";
import { resolveDataTheme } from "../utils/resolveDataTheme";

function prefersDarkNow(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * Resolved `light` | `dark` for components that cannot read CSS `data-theme` (e.g. React Flow `colorMode`).
 * Updates live while preference is `system`.
 */
export function useResolvedDataTheme(preference: ThemePreference | null): "light" | "dark" {
  const [resolved, setResolved] = useState<"light" | "dark">(() =>
    preference == null ? resolveDataTheme("dark", prefersDarkNow()) : resolveDataTheme(preference, prefersDarkNow()),
  );

  useEffect(() => {
    if (preference == null) {
      setResolved(resolveDataTheme("dark", prefersDarkNow()));
      return;
    }

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setResolved(resolveDataTheme(preference, media.matches));
    sync();

    if (preference !== "system") {
      return;
    }

    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [preference]);

  return resolved;
}
