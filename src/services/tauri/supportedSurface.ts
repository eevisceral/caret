/**
 * Supported frontend Tauri surface for the current Cursor-shell backend.
 *
 * Keep this file limited to invoke names registered in `src-tauri/src/lib.rs`
 * (plus safe wrappers around those commands). New app code should import from
 * `src/services/tauri` (barrel) instead of importing `upstreamSurface` directly.
 */
export {
  getAppSettings,
  sendNotification,
  sendUserMessage,
  updateAppSettings,
} from "./upstreamSurface";
