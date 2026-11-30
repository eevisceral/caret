import { useSyncExternalStore } from "react";

/** Subscribes to `document.documentElement[data-theme]` for xterm / canvas surfaces. */
export function useDataTheme(): "light" | "dark" {
  return useSyncExternalStore(
    (onStoreChange) => {
      const el = document.documentElement;
      const mo = new MutationObserver(onStoreChange);
      mo.observe(el, { attributes: true, attributeFilter: ["data-theme"] });
      return () => mo.disconnect();
    },
    () => {
      const v = document.documentElement.getAttribute("data-theme");
      return v === "light" ? "light" : "dark";
    },
    () => "dark",
  );
}
