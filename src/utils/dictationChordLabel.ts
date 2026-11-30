/** Fixed product chord for dictation PTT; not user-configurable. */
export function dictationChordDisplayLabel(): string {
  if (typeof navigator === "undefined") {
    return "⌃⌥Space · ⌃⌥;";
  }
  if (/Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    return "⌃⌥Space · ⌃⌥;";
  }
  return "Ctrl+Alt+Space · Ctrl+Alt+;";
}
