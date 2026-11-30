export function formatGitOperationError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : String(err);
  const lower = raw.toLowerCase();
  if (
    lower.includes("merge required - not implemented") ||
    (lower.includes("merge required") && lower.includes("not implemented"))
  ) {
    return "This workspace only supports fast-forward sync with the remote. A merge is required, which is not available here yet. Use a terminal to merge or rebase, then return to try again.";
  }
  return raw;
}
