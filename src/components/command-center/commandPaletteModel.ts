/** Normalized query for palette filtering (trim + lowercase). */
export function normalizePaletteQuery(q: string): string {
  return q.trim().toLowerCase();
}

/**
 * Show the static keyboard-shortcuts block when the query is empty or looks like a help search.
 */
export function shouldShowPaletteShortcutLegend(query: string): boolean {
  const n = normalizePaletteQuery(query);
  if (n === "") {
    return true;
  }
  return /\b(shortcuts?|help|keys|keyboard|hotkey|hotkeys)\b/i.test(query);
}

/**
 * Score how well `text` matches `query`. Returns 0 if no match.
 * Higher is better. Empty query matches everything (score 1).
 */
export function scorePaletteText(text: string, query: string): number {
  const nq = normalizePaletteQuery(query);
  if (nq === "") {
    return 1;
  }
  const h = text.toLowerCase();
  if (h === nq) {
    return 1000;
  }
  if (h.startsWith(nq)) {
    return 500;
  }
  const idx = h.indexOf(nq);
  if (idx >= 0) {
    return 250 - Math.min(idx, 200);
  }
  return 0;
}

/** Best score across several searchable strings (title, subtitle, path, keywords). */
export function scorePaletteRow(fields: string[], query: string): number {
  let best = 0;
  for (const f of fields) {
    if (!f) {
      continue;
    }
    const s = scorePaletteText(f, query);
    if (s > best) {
      best = s;
    }
  }
  return best;
}
