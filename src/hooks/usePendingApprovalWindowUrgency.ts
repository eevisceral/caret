import { useEffect } from "react";

import { setMainWindowUrgency } from "../services/tauri/cursorIpc";

export function usePendingApprovalWindowUrgency(pendingCount: number): void {
  useEffect(() => {
    if (pendingCount > 0) {
      void setMainWindowUrgency(true);
    } else {
      void setMainWindowUrgency(false);
    }
    return () => {
      void setMainWindowUrgency(false);
    };
  }, [pendingCount]);
}
