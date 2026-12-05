import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { launchSdkCloudAgent, listSdkCloudAgents, promptSdkCloudAgent } from "../../services/tauri";
import { CloudAgentsPanel } from "./CloudAgentsPanel";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../../services/tauri", () => ({
  listSdkCloudAgents: vi.fn(),
  launchSdkCloudAgent: vi.fn(),
  promptSdkCloudAgent: vi.fn(),
  stopSdkCloudAgent: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
});

test("a launch stays on screen when the account list omits the new agent", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(listSdkCloudAgents).mockResolvedValue([]);
  vi.mocked(launchSdkCloudAgent).mockResolvedValue("bc-new");
  vi.mocked(promptSdkCloudAgent).mockResolvedValue("turn-1");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const field = (label: string) => {
    const match = Array.from(host.querySelectorAll("label")).find((item) => item.textContent?.includes(label));
    const input = match?.querySelector("input, textarea");
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) {
      throw new Error(`Missing field: ${label}`);
    }
    return input;
  };
  try {
    await act(async () => root.render(<CloudAgentsPanel isTop onClose={vi.fn()} />));
    const setValue = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      const prototype = element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => {
      setValue(field("Repository"), "https://github.com/acme/api");
      setValue(field("Task"), "Fix the flaky test");
    });
    const launch = Array.from(host.querySelectorAll("button")).find((item) => item.textContent?.includes("Launch cloud agent"));
    await act(async () => launch?.click());
    expect(host.textContent).toContain("bc-new");
    expect(host.textContent).toContain("Fix the flaky test");
    expect(host.textContent).toContain("Working…");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
