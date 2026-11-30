import type { ModelOption } from "../types";

/** Caret default: fast Cursor agent model first, then legacy Codex preference, then CLI default. */
export const PREFERRED_COMPOSER_MODELS = ["composer-2.5", "composer-2-fast", "gpt-5.2-codex"] as const;

/**
 * Resolves which model id to use after a model list fetch (or when saved settings load late).
 * Preserves the current selection when it still exists in the list; otherwise prefers
 * `PREFERRED_COMPOSER_MODELS`, then persisted id, then API default / first entry.
 */
export function pickComposerModelId(
  list: ModelOption[],
  previousId: string | null,
  savedId: string | null,
): string | null {
  if (!list.length) {
    return previousId;
  }
  if (previousId && list.some((m) => m.id === previousId)) {
    return previousId;
  }
  const saved = savedId?.trim();
  if (saved) {
    const bySaved = list.find((m) => m.id === saved || m.model === saved);
    if (bySaved) {
      return bySaved.id;
    }
  }
  for (const slug of PREFERRED_COMPOSER_MODELS) {
    const hit = list.find((m) => m.model === slug);
    if (hit) {
      return hit.id;
    }
  }
  const fallback = list.find((m) => m.isDefault) ?? list[0];
  return fallback?.id ?? null;
}
