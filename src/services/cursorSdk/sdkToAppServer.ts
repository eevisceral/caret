/**
 * Bridges Cursor `@cursor/sdk` stream shapes to legacy Caret **`app-server-event`** payloads.
 * Implemented in the Node sidecar (`caret-agent-sdk/src/sdkEventMirror.ts`); exported here so
 * the web bundle and Vitest share one mapping definition.
 */

export {
  sidecarEvent,
  caretConnected,
  caretStderrLine,
  caretThreadRemap,
  emitAssistantDelta,
  emitTurnCompleted,
  freshDeltaScratch,
  interceptDeltaToEvent,
  toolCallToEvent,
  usageToEvent,
} from "@cursorSdk/sdkEventMirror";
