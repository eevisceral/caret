import type { GitLogEntry } from "../types";

/** Appends a page, skipping SHAs already present (stable for overlapping requests). */
export function mergeGitLogEntries(previous: GitLogEntry[], page: GitLogEntry[]): GitLogEntry[] {
  if (page.length === 0) {
    return previous;
  }
  const seen = new Set(previous.map((e) => e.sha));
  const out = [...previous];
  for (const e of page) {
    if (!seen.has(e.sha)) {
      seen.add(e.sha);
      out.push(e);
    }
  }
  return out;
}
