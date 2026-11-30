import type { SlashCatalogItem } from "../types";

/** Non-empty skill slug segment (for normalizing complete `/name` tokens). */
const SKILL_SLUG_BODY = "[-a-zA-Z0-9._]+";
/** Optional partial slug while typing after `/`. */
const SKILL_SLUG_PARTIAL = "[-a-zA-Z0-9._]*";

export type SkillRef = { name: string; description?: string };

/**
 * After send, rewrite `/skill-name` tokens that match a known skill label to `$skill-name`
 * so the agent receives the same mention shape as structured skill inputs.
 */
export function normalizeSlashSkillMentions(
  text: string,
  skillNames: Set<string> | string[],
): string {
  const names =
    skillNames instanceof Set
      ? skillNames
      : new Set(skillNames.filter(Boolean));
  if (names.size === 0) {
    return text;
  }
  return text.replace(
    new RegExp(`(^|[\\s])\\/(${SKILL_SLUG_BODY})(?=\\s|$)`, "g"),
    (full, prefix: string, name: string) => {
      if (names.has(name)) {
        return `${prefix}$${name}`;
      }
      return full;
    },
  );
}

export type SlashCompletionState =
  | {
      query: string;
      /** Index of the `/` that started this mention */
      slashStart: number;
    }
  | null;

/**
 * If the caret is immediately after a `/…` mention prefix (word-start or line-start),
 * return the in-progress query and slash position for autocomplete.
 */
export function getSlashCompletion(
  text: string,
  caret: number,
): SlashCompletionState {
  if (caret < 1) {
    return null;
  }
  const before = text.slice(0, caret);
  const re = new RegExp(`(^|[\\s])\\/(${SKILL_SLUG_PARTIAL})$`);
  const m = before.match(re);
  if (!m) {
    return null;
  }
  const query = m[2] ?? "";
  const slashStart = before.length - 1 - query.length;
  if (text.charAt(slashStart) !== "/") {
    return null;
  }
  const prev = slashStart > 0 ? text.charAt(slashStart - 1) : "";
  if (prev && !/\s/.test(prev)) {
    return null;
  }
  return { query, slashStart };
}

/** @deprecated use getSlashCompletion */
export const getSlashSkillCompletion = getSlashCompletion;

export function filterSlashCatalog(
  items: SlashCatalogItem[],
  query: string,
  limit = 24,
): SlashCatalogItem[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return items.slice(0, limit);
  }
  const prefix: SlashCatalogItem[] = [];
  const contains: SlashCatalogItem[] = [];
  for (const item of items) {
    if (!item.label) {
      continue;
    }
    const label = item.label.toLowerCase();
    if (label.startsWith(q)) {
      prefix.push(item);
    } else if (label.includes(q)) {
      contains.push(item);
    }
  }
  const scopeRank = (s: SlashCatalogItem["scope"]) =>
    s === "workspace" ? 0 : s === "user" ? 1 : 2;
  const byRank = (a: SlashCatalogItem, b: SlashCatalogItem) => {
    const sr = scopeRank(a.scope) - scopeRank(b.scope);
    if (sr !== 0) {
      return sr;
    }
    return a.label.length - b.label.length || a.label.localeCompare(b.label);
  };
  prefix.sort(byRank);
  contains.sort(byRank);
  return [...prefix, ...contains].slice(0, limit);
}

/** @deprecated use filterSlashCatalog */
export function filterSkillsForSlashQuery(
  skills: SkillRef[],
  query: string,
  limit = 20,
): SkillRef[] {
  const q = query.trim().toLowerCase();
  const ranked = skills
    .filter((s) => s.name)
    .filter((s) => (q === "" ? true : s.name.toLowerCase().startsWith(q)))
    .slice(0, limit);
  return ranked;
}
