import type { WorkspaceFileIndexEntry } from "../types";

export type AtCompletionState =
  | {
      query: string;
      /** Index of the `@` that started this mention */
      atStart: number;
    }
  | null;

/**
 * If the caret is immediately after an `@…` mention prefix (line-start or after whitespace),
 * return the in-progress query and `@` position. Query is path-like (no spaces; `@` in URLs
 * like `user@host` is ignored because the character before `@` is not whitespace/start).
 */
export function getAtCompletion(text: string, caret: number): AtCompletionState {
  if (caret < 1) {
    return null;
  }
  const before = text.slice(0, caret);
  const m = before.match(/(^|[\s])@([^\s@]*)$/);
  if (!m) {
    return null;
  }
  const query = m[2] ?? "";
  const atStart = before.length - 1 - query.length;
  if (text.charAt(atStart) !== "@") {
    return null;
  }
  const prev = atStart > 0 ? text.charAt(atStart - 1) : "";
  if (prev && !/\s/.test(prev)) {
    return null;
  }
  return { query, atStart };
}

const LIST_LIMIT = 24;

/**
 * Filter and rank files: basename prefix (case-insensitive), then path substring;
 * prefer shorter paths among ties.
 */
export function filterWorkspaceFileIndex(
  files: WorkspaceFileIndexEntry[],
  query: string,
  limit = LIST_LIMIT,
): WorkspaceFileIndexEntry[] {
  const q = query.trim().toLowerCase();
  type Scored = { entry: WorkspaceFileIndexEntry; tier: number; score: number };
  const scored: Scored[] = [];

  if (q === "") {
    return files.slice(0, limit);
  }

  for (const entry of files) {
    const path = entry.path;
    const name = entry.name;
    const pathL = path.toLowerCase();
    const nameL = name.toLowerCase();

    if (nameL.startsWith(q)) {
      scored.push({ entry, tier: 0, score: path.length });
    } else if (pathL.includes(q)) {
      const idx = pathL.indexOf(q);
      scored.push({ entry, tier: 1, score: idx * 10_000 + path.length });
    }
  }

  scored.sort((a, b) => {
    if (a.tier !== b.tier) {
      return a.tier - b.tier;
    }
    if (a.score !== b.score) {
      return a.score - b.score;
    }
    return a.entry.path.localeCompare(b.entry.path);
  });

  return scored.slice(0, limit).map((s) => s.entry);
}

export type ActiveMentionKind = "slash" | "at";

/** When both `/` and `@` could match, use the trigger closest to the caret (largest start index). */
export function pickActiveMention(
  slash: { slashStart: number } | null,
  at: { atStart: number } | null,
): ActiveMentionKind | null {
  if (!slash && !at) {
    return null;
  }
  if (slash && !at) {
    return "slash";
  }
  if (!slash && at) {
    return "at";
  }
  return slash!.slashStart > at!.atStart ? "slash" : "at";
}
