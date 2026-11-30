import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DebugEntry } from "../types";
import { shouldPersistDebugEntry } from "./debugLogFilter";

const MAX_DEBUG_ENTRIES = 200;

function entrySuggestsAlert(entry: DebugEntry): boolean {
  if (entry.source === "error" || entry.source === "stderr") {
    return true;
  }
  const label = entry.label.toLowerCase();
  if (label.includes("warn") || label.includes("warning")) {
    return true;
  }
  if (entry.label === "cursor/parseError" || entry.label.includes("parseError")) {
    return true;
  }
  if (typeof entry.payload === "string") {
    return entry.payload.toLowerCase().includes("warn");
  }
  return false;
}

function formatEntriesForClipboard(entries: DebugEntry[]): string {
  return entries
    .map((entry) => {
      const timestamp = new Date(entry.timestamp).toLocaleTimeString();
      const payload =
        entry.payload !== undefined
          ? typeof entry.payload === "string"
            ? entry.payload
            : JSON.stringify(entry.payload, null, 2)
          : "";
      return [entry.source.toUpperCase(), timestamp, entry.label, payload].filter(Boolean).join("\n");
    })
    .join("\n\n");
}

export function useDebugLog() {
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugEntries, setDebugEntries] = useState<DebugEntry[]>([]);
  const entriesRef = useRef(debugEntries);
  const pendingRef = useRef<DebugEntry[]>([]);
  const flushScheduledRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    entriesRef.current = debugEntries;
  }, [debugEntries]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingRef.current = [];
      flushScheduledRef.current = false;
    };
  }, []);

  const flushPending = useCallback(() => {
    const batch = pendingRef.current;
    pendingRef.current = [];
    flushScheduledRef.current = false;
    if (batch.length === 0 || !mountedRef.current) {
      return;
    }
    setDebugEntries((prev) => [...prev, ...batch].slice(-MAX_DEBUG_ENTRIES));
  }, []);

  const scheduleFlush = useCallback(() => {
    if (flushScheduledRef.current) {
      return;
    }
    flushScheduledRef.current = true;
    queueMicrotask(flushPending);
  }, [flushPending]);

  const hasDebugAlerts = useMemo(
    () => debugEntries.some((e) => entrySuggestsAlert(e)),
    [debugEntries],
  );

  const addDebugEntry = useCallback(
    (entry: DebugEntry) => {
      if (!shouldPersistDebugEntry(entry)) {
        return;
      }
      pendingRef.current.push(entry);
      scheduleFlush();
    },
    [scheduleFlush],
  );

  const handleCopyDebug = useCallback(async () => {
    const pending = pendingRef.current;
    const base = entriesRef.current;
    const merged = (pending.length > 0 ? [...base, ...pending] : base).slice(-MAX_DEBUG_ENTRIES);
    const text = formatEntriesForClipboard(merged);
    if (text) {
      await navigator.clipboard.writeText(text);
    }
  }, []);

  const clearDebugEntries = useCallback(() => {
    pendingRef.current = [];
    flushScheduledRef.current = false;
    setDebugEntries([]);
  }, []);

  return {
    debugOpen,
    setDebugOpen,
    debugEntries,
    hasDebugAlerts,
    addDebugEntry,
    handleCopyDebug,
    clearDebugEntries,
  };
}
