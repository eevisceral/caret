import { useEffect, useRef } from "react";

import { sendNotification } from "../services/tauri";

/**
 * When `systemNotificationsEnabled` is on, shows one OS notification when pending approvals
 * go from zero to positive (passive monitoring). Errors are swallowed (web/dev builds).
 */
export function usePendingApprovalDesktopNotify(pendingCount: number, enabled: boolean): void {
  const prevRef = useRef(pendingCount);
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = pendingCount;
    if (!enabled) {
      return;
    }
    if (prev === 0 && pendingCount > 0) {
      const body =
        pendingCount === 1
          ? "An agent needs your approval."
          : `${pendingCount} agents need your approval.`;
      void sendNotification("Caret", body, {
        group: "caret-approvals",
      }).catch(() => {
        /* non-Tauri or permission denied */
      });
    }
  }, [pendingCount, enabled]);
}
