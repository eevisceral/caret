import { useEffect, useRef, type ReactNode } from "react";

/**
 * OverlayPanel: the shared shell for map overlays (extract, game-loop-roadmap
 * §6). One component owns the overlay backdrop, the data-screen contract of
 * the screen stack, focus-on-open, inert-when-not-top, and the header row —
 * so AssignmentsPanel, TeamServicePanel and StrategyHud stay consistent by
 * construction instead of by copy-paste.
 */

export function OverlayPanel({
  screenId,
  title,
  subtitle,
  onClose,
  isTop = true,
  actions,
  wide = false,
  children,
}: {
  /** Screen-stack id; also the data-screen attribute for focus restore. */
  screenId: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
  /** False when another overlay opened above; non-top screens go inert. */
  isTop?: boolean;
  /** Extra header actions (left of Close). */
  actions?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (isTop) {
      sectionRef.current?.focus();
    }
  }, [isTop]);
  return (
    <div className="cc-overlay" role="presentation" onClick={onClose}>
      <section
        ref={sectionRef}
        data-screen={screenId}
        tabIndex={-1}
        inert={!isTop}
        className={`cc-overlay__panel${wide ? " cc-overlay__panel--wide" : ""}`}
        role="dialog"
        aria-label={title}
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="cc-overlay__header">
          <div className="cc-overlay__title-group">
            <h2 className="cc-overlay__title">{title}</h2>
            {subtitle ? <span className="cc-overlay__subtitle">{subtitle}</span> : null}
          </div>
          <div className="cc-overlay__actions">
            {actions}
            <button
              type="button"
              className="cc-cmd-btn"
              onClick={onClose}
              aria-label={`Close ${title}`}
            >
              Close
            </button>
          </div>
        </header>
        {children}
      </section>
    </div>
  );
}
