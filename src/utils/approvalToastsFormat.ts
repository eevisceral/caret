function firstString(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  return null;
}

/** Human headline from app-server method, e.g. `item/commandExecution/requestApproval` → "Command execution". */
export function approvalHeadlineFromMethod(method: string): string {
  const trimmed = method.replace(/\/requestApproval$/, "");
  const segments = trimmed.split("/").filter(Boolean);
  const tail = segments[segments.length - 1] ?? "Approval";
  const withSpaces = tail.replace(/([a-z])([A-Z])/g, "$1 $2");
  const words = withSpaces.replace(/[-_]+/g, " ").trim();
  if (!words) {
    return "Approval";
  }
  const sentence = words
    .split(/\s+/)
    .map((w) => w.toLowerCase())
    .join(" ");
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

export function summarizeApprovalParams(
  _method: string,
  params: Record<string, unknown>,
): string | null {
  const path = firstString(params.path) ?? firstString(params.filePath);
  const name = firstString(params.name) ?? firstString(params.title);
  const toolType = firstString(params.toolType) ?? firstString(params.tool_type);
  const text = firstString(params.text) ?? firstString(params.message);
  if (path) {
    return toolType ? `${toolType}: ${path}` : path;
  }
  if (name) {
    return name;
  }
  if (text) {
    return text.length > 200 ? `${text.slice(0, 197)}…` : text;
  }
  return firstString(params.description) ?? firstString(params.summary);
}
