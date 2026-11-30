import {
  UNIT_SITUATION_ARIA,
  UNIT_SITUATION_TACTICAL_LABEL,
} from "./commandCenterA11y";
import type { UnitSituation } from "./commandCenterTypes";

/** Consistent order for help text (roughly by urgency / frequency). */
const HUD_STATUS_LEGEND_ORDER: readonly UnitSituation[] = [
  "attention",
  "error",
  "busy",
  "review",
  "unread",
  "stale",
  "idle",
  "offline",
] as const;

/** Tactical HUD chip → plain meaning (keep in sync with the map; sourced from a11y labels). */
export const HUD_STATUS_CHIP_LEGEND_PAIRS: ReadonlyArray<
  Readonly<{ chip: string; meaning: string }>
> = HUD_STATUS_LEGEND_ORDER.map((s) => ({
  chip: UNIT_SITUATION_TACTICAL_LABEL[s],
  meaning: UNIT_SITUATION_ARIA[s],
}));

export type HotkeyShortcutRow = {
  kind: "shortcut";
  kbd: string;
  desc: string;
};

export type HotkeyStatusRow = {
  kind: "status";
  pairs: ReadonlyArray<Readonly<{ chip: string; meaning: string }>>;
};

export type HotkeyRow = HotkeyShortcutRow | HotkeyStatusRow;

export type HotkeySection = {
  id: string;
  title: string;
  rows: HotkeyRow[];
};

function sc(kbd: string, desc: string): HotkeyShortcutRow {
  return { kind: "shortcut", kbd, desc };
}

function status(
  pairs: ReadonlyArray<Readonly<{ chip: string; meaning: string }>>,
): HotkeyStatusRow {
  return { kind: "status", pairs };
}

/** Single source of truth for command-center keyboard help (⌘K palette legend + docs). */
export const COMMAND_CENTER_HOTKEY_SECTIONS: HotkeySection[] = [
  {
    id: "agent-status",
    title: "Agent status",
    rows: [status(HUD_STATUS_CHIP_LEGEND_PAIRS)],
  },
  {
    id: "deck",
    title: "Deck",
    rows: [
      sc(
        "Right-click empty map (outside a zone)",
        "Focus, reset layout, add workspace, new agent, remove project…",
      ),
      sc(
        "Right-click in zone",
        "New agent, recent agents, connect, path, focus, remove project…",
      ),
      sc(
        "Right-click agent card",
        "Connect, new agent, focus, copy ID, archive…",
      ),
      sc("Right-click pin", "Delete pin"),
      sc("⌘F · Ctrl+F", "Fit view — show all workspaces (same as the map Fit control)"),
      sc("⌘+ · Ctrl+Plus", "Zoom in (map: also ⌘=, numpad +)"),
      sc("⌘− · Ctrl+Minus", "Zoom out (map: also numpad −)"),
      sc("⌘R · Ctrl+R", "Reset layout"),
      sc("⌘/ · Ctrl+/", "Cycle focused workspace"),
      sc("⌘← · Ctrl+Left", "Previous workspace in map order"),
      sc("⌘→ · Ctrl+Right", "Next workspace in map order"),
      sc(
        "⌘⇧W · Ctrl+Shift+W",
        "Remove active workspace from map (when map / island / flow / agent dock is focused — not Changes or Triage)",
      ),
      sc(
        "⌘N · Ctrl+N",
        "Compose — open Agent and focus the composer when a map agent is selected; otherwise start a new agent in the focused workspace",
      ),
      sc("⌘G · Ctrl+G", "Agent — open or close the dock (map shell)"),
      sc("⌘L · Ctrl+L", "Triage — open or close the panel (all map agents)"),
      sc("⌥⌘L · Alt+Ctrl+L", "Cycle Active · Waiting · Done (while Triage is open)"),
      sc("⌘D · Ctrl+D", "Changes — open or close the panel (working tree)"),
      sc("⌥⌘D · Alt+Ctrl+D", "Cycle Diff / Commits (while Changes is open)"),
      sc("⌘T · Ctrl+T", "Debug — open (Terminal) or close the strip"),
      sc("⌥⌘T · Alt+Ctrl+T", "Debug Terminal ↔ Log (opens strip if needed)"),
      sc("Esc", "Hide debug first if it is open, then context menus / map pick mode"),
    ],
  },
  {
    id: "inspect",
    title: "Inspect",
    rows: [sc("⌘O · Ctrl+O", "Focus Agent (composer)")],
  },
  {
    id: "approvals",
    title: "Approvals",
    rows: [
      sc("⌘J · Ctrl+J", "Jump to pending agent"),
      sc("Enter", "Approve"),
      sc("Backspace", "Reject"),
    ],
  },
  {
    id: "workspaces",
    title: "Workspaces",
    rows: [sc("⌘1 – ⌘9 · Ctrl+1 – Ctrl+9", "Jump to workspace by order")],
  },
];
