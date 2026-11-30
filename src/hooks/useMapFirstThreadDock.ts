import { useEffect, useState } from "react";

const STORAGE_KEY = "caret.threadDockCollapsed.v1";

function readThreadDockInitial(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === null) {
      return false;
    }
    return v === "1";
  } catch {
    return false;
  }
}

export function useMapFirstThreadDock(): [
  threadDockCollapsed: boolean,
  setThreadDockCollapsed: (value: boolean | ((prev: boolean) => boolean)) => void,
] {
  const [threadDockCollapsed, setThreadDockCollapsed] = useState<boolean>(readThreadDockInitial);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        threadDockCollapsed ? "1" : "0",
      );
    } catch {
      /* ignore */
    }
  }, [threadDockCollapsed]);

  return [threadDockCollapsed, setThreadDockCollapsed];
}
