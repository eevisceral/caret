/**
 * Viewport coordinates for the text caret in a `<textarea>` (wrapped lines aware).
 * The measurement mirror is aligned to the textarea’s on-screen box; otherwise
 * coordinates reflect wherever the mirror landed in document flow (wrong).
 */
export function getTextareaCaretViewportRect(
  element: HTMLTextAreaElement,
  position: number,
): { top: number; left: number; height: number } {
  const cs = window.getComputedStyle(element);
  const taRect = element.getBoundingClientRect();
  const borderTop = parseFloat(cs.borderTopWidth) || 0;
  const borderLeft = parseFloat(cs.borderLeftWidth) || 0;

  const mirror = document.createElement("div");
  mirror.style.position = "fixed";
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.wordWrap = "break-word";
  mirror.style.overflow = "hidden";
  mirror.style.boxSizing = cs.boxSizing;
  mirror.style.font = cs.font;
  mirror.style.lineHeight = cs.lineHeight;
  mirror.style.letterSpacing = cs.letterSpacing;
  mirror.style.textIndent = cs.textIndent;
  mirror.style.textTransform = cs.textTransform;
  mirror.style.tabSize = cs.tabSize;
  mirror.style.padding = cs.padding;
  mirror.style.border = cs.border;
  mirror.style.width = `${element.clientWidth}px`;
  mirror.style.height = `${element.clientHeight}px`;
  mirror.style.top = `${taRect.top + borderTop}px`;
  mirror.style.left = `${taRect.left + borderLeft}px`;
  mirror.style.margin = "0";
  mirror.scrollTop = element.scrollTop;
  mirror.scrollLeft = element.scrollLeft;

  const before = element.value.slice(0, position);
  const after = element.value.slice(position) || "\u200b";

  mirror.appendChild(document.createTextNode(before));
  const span = document.createElement("span");
  span.textContent = after[0] === "\n" ? " " : after[0] || ".";
  mirror.appendChild(span);

  document.body.appendChild(mirror);
  const spanRect = span.getBoundingClientRect();
  const lh = spanRect.height || parseFloat(cs.lineHeight) || 16;
  document.body.removeChild(mirror);

  return {
    top: spanRect.top,
    left: spanRect.left,
    height: lh,
  };
}
