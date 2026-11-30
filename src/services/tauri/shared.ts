export function isMissingTauriInvokeError(error: unknown) {
  return (
    error instanceof TypeError &&
    (error.message.includes("reading 'invoke'") ||
      error.message.includes('reading "invoke"'))
  );
}

/**
 * Patterns for invoke failures that mean "no usable native bridge / command" in dev or
 * misconfigured builds — safe to fall back (e.g. web preview, missing handler, capability deny).
 * Tuned for Tauri v2 IPC / runtime authority wording.
 */
const BENIGN_TAURI_INVOKE_MESSAGE_PATTERNS: ReadonlyArray<RegExp> = [
  /command\b.*\bnot found\b/i,
  /\bunknown command\b/i,
  /\bno such command\b/i,
  /not allowed by (?:the )?capabilities/i,
  /not allowed on window\b/i,
];

function messageMatchesBenignTauriInvokeFailure(message: string): boolean {
  return BENIGN_TAURI_INVOKE_MESSAGE_PATTERNS.some((re) => re.test(message));
}

export function isBenignTauriInvokeFailure(error: unknown): boolean {
  if (isMissingTauriInvokeError(error)) {
    return true;
  }
  if (error instanceof Error && messageMatchesBenignTauriInvokeFailure(error.message)) {
    return true;
  }
  return false;
}
