import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { LogicalPosition } from "@tauri-apps/api/dpi";
import { Menu, MenuItem } from "@tauri-apps/api/menu";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  DictationModelStatus,
  DictationSessionState,
  QueuedMessage,
  SlashCatalogItem,
  ThreadTokenUsage,
  WorkspaceFileIndexEntry,
} from "../types";
import {
  filterWorkspaceFileIndex,
  getAtCompletion,
  pickActiveMention,
} from "../utils/atFileMentions";
import {
  filterSlashCatalog,
  getSlashCompletion,
  normalizeSlashSkillMentions,
} from "../utils/skillMentions";
import { getTextareaCaretViewportRect } from "../utils/textareaCaretCoords";
import { CaretDotLoader } from "./CaretDotLoader";
import { DictationPushToTalkControl } from "./DictationPushToTalkControl";

export type ComposerWorkspaceContext = {
  workspaceName: string;
  branchName: string;
  activeThreadName?: string | null;
};

export type ComposerLaunchContextPickers = {
  workspaces: { id: string; name: string }[];
  activeWorkspaceId: string;
  onSelectWorkspace: (workspaceId: string) => void;
  branches: string[];
  branchesLoading: boolean;
  onSelectBranch: (branch: string) => void;
};

/** Thread picker in composer footer (map thread dock). */
export type ComposerThreadPicker = {
  threads: { id: string; name: string }[];
  activeThreadId: string | null;
  threadTitle: string | null;
  listLoading: boolean;
  onSelectThread: (id: string) => void;
  onNewThread: () => void;
  newThreadDisabled?: boolean;
};

/** Session-options tooling row (`getAgentCliVersion`, `runAgentCliUpdate`; semver for the bundled `@cursor/sdk` sidecar). */
export type ComposerAgentCliTool = {
  versionLabel: string;
  updateRunning: boolean;
  feedback: string | null;
  onUpdate: () => void | Promise<void>;
};

type ComposerProps = {
  onSend: (text: string) => void;
  onStop: () => void;
  isStopping?: boolean;
  canStop: boolean;
  disabled?: boolean;
  models: { id: string; displayName: string; model: string }[];
  selectedModelId: string | null;
  onSelectModel: (id: string) => void;
  accessMode: "read-only" | "current" | "full-access";
  onSelectAccessMode: (mode: "read-only" | "current" | "full-access") => void;
  slashCatalog: SlashCatalogItem[];
  slashCatalogError?: string | null;
  /** Workspace-relative files for `@` picker (from Tauri `workspace_file_index`). */
  fileIndex?: WorkspaceFileIndexEntry[];
  /** Index hit the server-side file cap (very large trees). */
  fileIndexTruncated?: boolean;
  /** First index fetch in progress for the connected workspace. */
  fileIndexLoading?: boolean;
  /** Last index fetch failed (empty list; user can retry by reconnecting). */
  fileIndexLoadFailed?: boolean;
  fileIndexError?: string | null;
  /** Skill folder names from `.cursor/skills` (for `/name` → `$name` on send). */
  skillLabels: string[];
  /** When false, the context-usage ring stays hidden (empty new thread). */
  threadHasTranscript?: boolean;
  contextUsage?: ThreadTokenUsage | null;
  queuedMessages?: QueuedMessage[];
  onEditQueued?: (item: QueuedMessage) => void;
  onDeleteQueued?: (id: string) => void;
  sendLabel?: string;
  prefillDraft?: QueuedMessage | null;
  onPrefillHandled?: (id: string) => void;
  /** Workspace / branch / thread summary for map thread dock (bottom-right of composer bar). */
  workspaceContext?: ComposerWorkspaceContext | null;
  /** Pre-start only: same visual row as workspaceContext, with workspace + branch selectors. */
  launchContextPickers?: ComposerLaunchContextPickers | null;
  /** Active-workspace thread list; bottom-right of composer bar with context ring. */
  threadPicker?: ComposerThreadPicker | null;
  /** No models for the connected workspace; blocks send and shows login-style placeholder. */
  sendBlockedWithoutModels?: boolean;
  /** Shown only when a Cursor API key check or sign-in attempt actually failed. */
  authFailureWarning?: string | null;
  /** True when a Cursor API key is stored in the Keychain. */
  credentialConfigured?: boolean;
  /** Persist the new key, or clear the stored key with null. */
  onCommitCursorApiKey?: (value: string | null) => Promise<void>;
  /**
   * When false, the API key field is disabled and commits are skipped (e.g. app settings not loaded).
   * @default true
   */
  cursorApiKeySaveEnabled?: boolean;
  /** Bump `key` for each transcript segment to insert at the caret. */
  dictationInsert?: { key: number; text: string } | null;
  /** 0..1 input level (Tauri) while `listening` — powers the level meter. */
  dictationInputLevel?: number;
  dictationSessionState?: DictationSessionState;
  onDictationStart?: () => void | Promise<void>;
  onDictationStop?: () => void | Promise<void>;
  onDictationCancel?: () => void | Promise<void>;
  /** Session popover: voice model id, language, status (saved via `onDictationSettingsPatch`). */
  dictationModelId?: string;
  dictationPreferredLanguage?: string | null;
  onDictationSettingsPatch?: (patch: {
    dictationModelId?: string;
    dictationPreferredLanguage?: string | null;
  }) => void;
  dictationModelStatus?: DictationModelStatus | null;
  dictationModelStatusLoading?: boolean;
  onRefreshDictationModelStatus?: () => void | Promise<void>;
  onRemoveDictationModel?: () => void | Promise<void>;
  /** Workspace Agent CLI version + `agent update` (session gear popover). */
  agentCliTool?: ComposerAgentCliTool | null;
};

function ComposerBranchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <line x1="6" x2="6" y1="3" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </svg>
  );
}

function ComposerPlusIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

const ACCESS_MODE_LABEL: Record<
  ComposerProps["accessMode"],
  string
> = {
  "read-only": "Sandboxed",
  current: "On request",
  "full-access": "Full access",
};

function slashKindLabel(kind: SlashCatalogItem["kind"]): string {
  const labels: Record<SlashCatalogItem["kind"], string> = {
    rule: "Rule",
    command: "Cmd",
    skill: "Skill",
  };
  return labels[kind];
}

/** Single quiet meta line: kind and optional scope (design-system–aligned, low visual weight). */
function slashItemMetaLine(item: SlashCatalogItem): string {
  const kind = slashKindLabel(item.kind);
  if (item.scope === "workspace") {
    return `${kind} · Project`;
  }
  if (item.scope === "user") {
    return `${kind} · User`;
  }
  return kind;
}

const THREAD_DOCK_TEXTAREA_MAX_PX = 200;
/** ~1 line at 14px / 1.45 + padding; above → treat as multiline for shell alignment */
const THREAD_DOCK_ONE_LINE_HEIGHT_MAX_PX = 42;

const DEFAULT_DICTATION_MODEL_PLACEHOLDER = "parakeet-tdt-0.6b-v3-int8";

type DictationModelStatusDot = "ready" | "error" | "warning" | "pending" | "unknown";

function dictationModelStatusPresentation(
  status: DictationModelStatus | null,
  loading: boolean,
): { dot: DictationModelStatusDot; summary: string } {
  if (loading) {
    return { dot: "pending", summary: "Checking model…" };
  }
  if (!status) {
    return { dot: "unknown", summary: "—" };
  }
  if (status.state === "ready") {
    return { dot: "ready", summary: "Model ready" };
  }
  if (status.state === "missing") {
    return {
      dot: "error",
      summary: "Model not found (install bundle or use Handy path)",
    };
  }
  if (status.state === "downloading") {
    return { dot: "warning", summary: "Downloading…" };
  }
  if (status.state === "error") {
    return { dot: "error", summary: status.error?.trim() || "Error" };
  }
  return { dot: "unknown", summary: String(status.state) };
}

export function Composer({
  onSend,
  onStop,
  isStopping = false,
  canStop,
  disabled = false,
  models,
  selectedModelId,
  onSelectModel,
  accessMode,
  onSelectAccessMode,
  slashCatalog,
  slashCatalogError = null,
  fileIndex = [],
  fileIndexTruncated = false,
  fileIndexLoading = false,
  fileIndexLoadFailed = false,
  fileIndexError = null,
  skillLabels,
  threadHasTranscript = false,
  contextUsage = null,
  queuedMessages = [],
  onEditQueued,
  onDeleteQueued,
  sendLabel = "Send",
  prefillDraft = null,
  onPrefillHandled,
  workspaceContext = null,
  launchContextPickers = null,
  threadPicker = null,
  sendBlockedWithoutModels = false,
  authFailureWarning = null,
  credentialConfigured = false,
  onCommitCursorApiKey,
  cursorApiKeySaveEnabled = true,
  dictationInsert = null,
  dictationInputLevel = 0,
  dictationSessionState = "idle",
  onDictationStart,
  onDictationStop,
  onDictationCancel,
  dictationModelId = "",
  dictationPreferredLanguage = null,
  onDictationSettingsPatch,
  dictationModelStatus = null,
  dictationModelStatusLoading = false,
  onRefreshDictationModelStatus,
  onRemoveDictationModel,
  agentCliTool = null,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [slashActive, setSlashActive] = useState(0);
  const [atActive, setAtActive] = useState(0);
  const [messageOptionsOpen, setMessageOptionsOpen] = useState(false);
  const [dictationModelIdDraft, setDictationModelIdDraft] = useState(dictationModelId);
  const [dictationLangDraft, setDictationLangDraft] = useState(
    dictationPreferredLanguage ?? "",
  );
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [apiKeyPending, setApiKeyPending] = useState(false);
  const [apiKeyFeedback, setApiKeyFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [dockInputMultiline, setDockInputMultiline] = useState(false);
  const [mentionMenuLayout, setMentionMenuLayout] = useState<{
    bottom: number;
    left: number;
    maxHeight: number;
    width: number;
  } | null>(null);
  const [textareaScrollRev, setTextareaScrollRev] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const slashOptionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const atOptionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const messageOptionsWrapRef = useRef<HTMLDivElement>(null);
  const workspaceContextLabelId = useId();
  const messageOptionsMenuId = useId();
  const workspaceSelectRef = useRef<HTMLSelectElement>(null);
  const workspaceLabelRulerRef = useRef<HTMLSpanElement>(null);
  const [workspaceSelectWidthPx, setWorkspaceSelectWidthPx] = useState<number | null>(null);
  const branchSelectRef = useRef<HTMLSelectElement>(null);
  const branchLabelRulerRef = useRef<HTMLSpanElement>(null);
  const [branchSelectWidthPx, setBranchSelectWidthPx] = useState<number | null>(null);
  const modelSelectRef = useRef<HTMLSelectElement>(null);
  const modelLabelRulerRef = useRef<HTMLSpanElement>(null);
  const [modelSelectWidthPx, setModelSelectWidthPx] = useState<number | null>(null);
  const skillNameSet = useMemo(() => new Set(skillLabels), [skillLabels]);
  const blockSend = disabled || sendBlockedWithoutModels;
  const lastDictationInsertKeyRef = useRef(0);
  const dictationProcessing = dictationSessionState === "processing";
  const dictationModelBlocked =
    dictationModelStatus != null &&
    !dictationModelStatusLoading &&
    (dictationModelStatus.state === "missing" || dictationModelStatus.state === "error");

  useLayoutEffect(() => {
    if (!dictationInsert || dictationInsert.key === lastDictationInsertKeyRef.current) {
      return;
    }
    lastDictationInsertKeyRef.current = dictationInsert.key;
    const el = textareaRef.current;
    const ins = dictationInsert.text;
    const a = el ? el.selectionStart : caret;
    const b = el ? el.selectionEnd : caret;
    setText((prev) => {
      const s = Math.max(0, Math.min(a, prev.length));
      const e = Math.max(0, Math.min(b, prev.length));
      const from = Math.min(s, e);
      const to = Math.max(s, e);
      const next = prev.slice(0, from) + ins + prev.slice(to);
      const newPos = from + ins.length;
      queueMicrotask(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.setSelectionRange(newPos, newPos);
        }
        setCaret(newPos);
      });
      return next;
    });
    // `caret` is only a fallback when the textarea is missing; re-running on caret moves would be wrong.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync with dictationInsert batches only
  }, [dictationInsert]);

  const slashCompletion = useMemo(
    () => getSlashCompletion(text, caret),
    [text, caret],
  );
  const atCompletion = useMemo(() => getAtCompletion(text, caret), [text, caret]);
  const activeMention = useMemo(
    () => pickActiveMention(slashCompletion, atCompletion),
    [atCompletion, slashCompletion],
  );

  const slashOptions = useMemo(
    () =>
      slashCompletion
        ? filterSlashCatalog(slashCatalog, slashCompletion.query)
        : [],
    [slashCompletion, slashCatalog],
  );
  const atOptions = useMemo(
    () =>
      atCompletion ? filterWorkspaceFileIndex(fileIndex, atCompletion.query) : [],
    [atCompletion, fileIndex],
  );

  const slashPaletteOpen =
    activeMention === "slash" && Boolean(slashCompletion) && !disabled;
  const atPaletteOpen =
    activeMention === "at" && Boolean(atCompletion) && !disabled;
  const mentionPopoverOpen = slashPaletteOpen || atPaletteOpen;
  const hasSelectableSlash = slashOptions.length > 0;
  const hasSelectableAt = atOptions.length > 0;

  useEffect(() => {
    setSlashActive(0);
  }, [slashCompletion?.query, slashCompletion?.slashStart]);

  useEffect(() => {
    setSlashActive((i) =>
      slashOptions.length === 0 ? 0 : Math.min(i, slashOptions.length - 1),
    );
  }, [slashOptions.length]);

  useEffect(() => {
    setAtActive(0);
  }, [atCompletion?.query, atCompletion?.atStart]);

  useEffect(() => {
    setAtActive((i) =>
      atOptions.length === 0 ? 0 : Math.min(i, atOptions.length - 1),
    );
  }, [atOptions.length]);

  useLayoutEffect(() => {
    if (!mentionPopoverOpen || !textareaRef.current) {
      setMentionMenuLayout(null);
      return;
    }
    const el = textareaRef.current;
    const r = getTextareaCaretViewportRect(el, caret);
    const vw = window.innerWidth;
    const edge = 8;
    const gap = 6;
    /** Nudge menu right so its bottom-left sits slightly right of the caret. */
    const offsetRight = 5;
    const menuMaxW = 280;
    const menuWidth = Math.min(menuMaxW, vw - 2 * edge);
    // Viewport Y where the menu’s bottom edge should sit — above the caret line (never below typing).
    const menuBottomViewportY = r.top - gap;
    const availableAbove = Math.max(72, menuBottomViewportY - edge);
    const maxHeight = Math.min(220, availableAbove);
    let left = r.left + offsetRight;
    left = Math.max(edge, Math.min(left, vw - menuWidth - edge));
    // `position: fixed; bottom: B` anchors the menu’s bottom edge at `window.innerHeight - B` px from top.
    const bottom = window.innerHeight - menuBottomViewportY;
    setMentionMenuLayout({
      bottom,
      left,
      maxHeight,
      width: menuWidth,
    });
  }, [
    activeMention,
    atCompletion,
    atPaletteOpen,
    caret,
    disabled,
    mentionPopoverOpen,
    slashCompletion,
    slashPaletteOpen,
    text,
    textareaScrollRev,
  ]);

  useEffect(() => {
    if (!hasSelectableSlash) {
      return;
    }
    const el = slashOptionRefs.current[slashActive];
    el?.scrollIntoView({ block: "nearest" });
  }, [hasSelectableSlash, slashActive]);

  useEffect(() => {
    if (!mentionPopoverOpen) {
      return;
    }
    const onResize = () => setTextareaScrollRev((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [mentionPopoverOpen]);

  useEffect(() => {
    if (!hasSelectableAt) {
      return;
    }
    const el = atOptionRefs.current[atActive];
    el?.scrollIntoView({ block: "nearest" });
  }, [atActive, hasSelectableAt]);

  useEffect(() => {
    setDictationModelIdDraft(dictationModelId);
  }, [dictationModelId]);

  useEffect(() => {
    setDictationLangDraft(dictationPreferredLanguage ?? "");
  }, [dictationPreferredLanguage]);

  useEffect(() => {
    if (messageOptionsOpen && onRefreshDictationModelStatus) {
      void onRefreshDictationModelStatus();
    }
  }, [messageOptionsOpen, onRefreshDictationModelStatus]);

  useEffect(() => {
    if (!messageOptionsOpen) {
      return;
    }
    const onDocMouseDown = (e: MouseEvent) => {
      const el = messageOptionsWrapRef.current;
      if (el && !el.contains(e.target as Node)) {
        setMessageOptionsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMessageOptionsOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [messageOptionsOpen]);

  useEffect(() => {
    if (!workspaceContext) {
      setMessageOptionsOpen(false);
    }
  }, [workspaceContext]);

  const selectedModel = useMemo(
    () => models.find((m) => m.id === selectedModelId) ?? null,
    [models, selectedModelId],
  );

  const modelSummary = useMemo(() => {
    if (models.length === 0) {
      return "No models available";
    }
    return (
      selectedModel?.displayName ||
      selectedModel?.model ||
      "Choose a model"
    );
  }, [models.length, selectedModel]);

  /* Native <select> sizes from the *widest* option — width from the *active* label (thread dock). */
  useLayoutEffect(() => {
    const selectEl = modelSelectRef.current;
    const ruler = modelLabelRulerRef.current;
    if (!selectEl || !ruler) {
      return;
    }
    if (!selectEl.closest(".cc-thread-dock")) {
      setModelSelectWidthPx(null);
      return;
    }
    const st = getComputedStyle(selectEl);
    ruler.style.font = st.font;
    ruler.style.fontSize = st.fontSize;
    ruler.style.fontWeight = st.fontWeight;
    ruler.style.letterSpacing = st.letterSpacing;
    const pad =
      (parseFloat(st.paddingLeft) || 0) +
      (parseFloat(st.paddingRight) || 0) +
      4; /* caret glyphs + same slack as workspace sizer */
    const w = Math.ceil(ruler.getBoundingClientRect().width) + pad;
    setModelSelectWidthPx(Math.min(1200, Math.max(32, w)));
  }, [modelSummary]);


  async function commitApiKey(value: string | null) {
    if (!onCommitCursorApiKey || !cursorApiKeySaveEnabled || disabled || apiKeyPending) {
      return;
    }
    setApiKeyPending(true);
    setApiKeyFeedback(null);
    try {
      await onCommitCursorApiKey(value);
      setApiKeyDraft("");
      setApiKeyFeedback({
        error: false,
        text: value ? "Saved to Keychain." : "Removed from Keychain.",
      });
    } catch {
      setApiKeyFeedback({
        error: true,
        text: value ? "Could not save to Keychain. Try again." : "Could not remove the saved key. Try again.",
      });
    } finally {
      setApiKeyPending(false);
    }
  }

  useEffect(() => {
    if (!messageOptionsOpen) {
      setApiKeyDraft("");
      setApiKeyFeedback(null);
    }
  }, [messageOptionsOpen]);

  const contextFreePercent = useMemo(() => {
    const contextWindow = contextUsage?.modelContextWindow ?? null;
    if (!contextWindow || contextWindow <= 0) {
      return null;
    }
    const lastTokens = contextUsage?.last.totalTokens ?? 0;
    const totalTokens = contextUsage?.total.totalTokens ?? 0;
    const usedTokens = lastTokens > 0 ? lastTokens : totalTokens;
    if (usedTokens <= 0) {
      return null;
    }
    const usedPercent = Math.min(
      Math.max((usedTokens / contextWindow) * 100, 0),
      100,
    );
    return Math.max(0, 100 - usedPercent);
  }, [contextUsage]);

  const applySlashItem = useCallback(
    (item: SlashCatalogItem) => {
      const completion = getSlashCompletion(text, caret);
      if (!completion) {
        return;
      }
      const { slashStart } = completion;
      const ins = `${item.insertText.trimEnd()} `;
      const next = text.slice(0, slashStart) + ins + text.slice(caret);
      const pos = slashStart + ins.length;
      setText(next);
      setCaret(pos);
      queueMicrotask(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(pos, pos);
        }
      });
    },
    [caret, text],
  );

  const applyAtFile = useCallback(
    (relPath: string) => {
      const completion = getAtCompletion(text, caret);
      if (!completion) {
        return;
      }
      const { atStart } = completion;
      const normalized = relPath.replace(/\\/g, "/");
      const ins = `@${normalized} `;
      const next = text.slice(0, atStart) + ins + text.slice(caret);
      const pos = atStart + ins.length;
      setText(next);
      setCaret(pos);
      queueMicrotask(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(pos, pos);
        }
      });
    },
    [caret, text],
  );

  const handleSend = useCallback(() => {
    if (blockSend) {
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    onSend(normalizeSlashSkillMentions(trimmed, skillNameSet));
    setText("");
  }, [blockSend, onSend, skillNameSet, text]);

  const onComposerThreadChange = useCallback(
    (e: ChangeEvent<HTMLSelectElement>) => {
      const id = e.target.value;
      if (id && threadPicker) {
        threadPicker.onSelectThread(id);
      }
    },
    [threadPicker],
  );

  const handleQueueMenu = useCallback(
    async (event: React.MouseEvent, item: QueuedMessage) => {
      event.preventDefault();
      event.stopPropagation();
      const { clientX, clientY } = event;
      const editItem = await MenuItem.new({
        text: "Edit",
        action: () => onEditQueued?.(item),
      });
      const deleteItem = await MenuItem.new({
        text: "Delete",
        action: () => onDeleteQueued?.(item.id),
      });
      const menu = await Menu.new({ items: [editItem, deleteItem] });
      const window = getCurrentWindow();
      const position = new LogicalPosition(clientX, clientY);
      await menu.popup(position, window);
    },
    [onDeleteQueued, onEditQueued],
  );

  useEffect(() => {
    if (!prefillDraft) {
      return;
    }
    const t = prefillDraft.text;
    setText(t);
    setCaret(t.length);
    onPrefillHandled?.(prefillDraft.id);
  }, [prefillDraft, onPrefillHandled]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el?.closest(".cc-thread-dock")) {
      setDockInputMultiline(false);
      return;
    }
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, THREAD_DOCK_TEXTAREA_MAX_PX);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > THREAD_DOCK_TEXTAREA_MAX_PX ? "auto" : "hidden";
    setDockInputMultiline(next > THREAD_DOCK_ONE_LINE_HEIGHT_MAX_PX);
  }, [text, disabled, prefillDraft]);

  const workspaceCtx = workspaceContext;
  const workspaceTitle = workspaceCtx?.workspaceName?.trim() ?? "";
  const branchDisplay = workspaceCtx?.branchName?.trim()
    ? workspaceCtx.branchName
    : "unknown";
  const pickers = launchContextPickers;
  const activeWorkspaceDisplayLabel = useMemo(() => {
    if (!pickers) {
      return "";
    }
    const w = pickers.workspaces.find((x) => x.id === pickers.activeWorkspaceId);
    if (!w) {
      return "";
    }
    return w.name?.trim() || w.id.slice(0, 8);
  }, [pickers]);

  /* Native <select> uses the *widest* option for layout — size from the *active* label. */
  useLayoutEffect(() => {
    if (!pickers || !activeWorkspaceDisplayLabel) {
      setWorkspaceSelectWidthPx(null);
      return;
    }
    const selectEl = workspaceSelectRef.current;
    const ruler = workspaceLabelRulerRef.current;
    if (!selectEl || !ruler) {
      return;
    }
    const st = getComputedStyle(selectEl);
    ruler.style.font = st.font;
    ruler.style.fontSize = st.fontSize;
    ruler.style.fontWeight = st.fontWeight;
    ruler.style.letterSpacing = st.letterSpacing;
    const pad =
      (parseFloat(st.paddingLeft) || 0) +
      (parseFloat(st.paddingRight) || 0) +
      6; /* appearance: none; small slack for text metrics vs box */
    const w = Math.ceil(ruler.getBoundingClientRect().width) + pad;
    setWorkspaceSelectWidthPx(Math.min(1200, Math.max(40, w)));
  }, [pickers, activeWorkspaceDisplayLabel]);

  const branchOptionsForSelect = useMemo(() => {
    if (!pickers) {
      return [];
    }
    const s = new Set(pickers.branches);
    if (branchDisplay && branchDisplay !== "unknown") {
      s.add(branchDisplay);
    }
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [pickers, branchDisplay]);
  const branchSelectValue =
    branchDisplay !== "unknown" && branchOptionsForSelect.includes(branchDisplay)
      ? branchDisplay
      : branchOptionsForSelect[0] ?? "";

  const activeBranchDisplayLabel = useMemo(() => {
    if (!pickers) {
      return "";
    }
    if (pickers.branchesLoading && branchOptionsForSelect.length === 0) {
      return "…";
    }
    const v = (branchSelectValue || "").trim();
    if (v) {
      return v;
    }
    return (branchOptionsForSelect[0] ?? "").trim();
  }, [pickers, branchOptionsForSelect, branchSelectValue]);

  useLayoutEffect(() => {
    if (!pickers || !activeBranchDisplayLabel) {
      setBranchSelectWidthPx(null);
      return;
    }
    const selectEl = branchSelectRef.current;
    const ruler = branchLabelRulerRef.current;
    if (!selectEl || !ruler) {
      return;
    }
    const st = getComputedStyle(selectEl);
    ruler.style.font = st.font;
    ruler.style.fontSize = st.fontSize;
    ruler.style.fontWeight = st.fontWeight;
    ruler.style.letterSpacing = st.letterSpacing;
    const pad =
      (parseFloat(st.paddingLeft) || 0) +
      (parseFloat(st.paddingRight) || 0) +
      6; /* same slack as workspace sizer */
    const w = Math.ceil(ruler.getBoundingClientRect().width) + pad;
    setBranchSelectWidthPx(Math.min(1200, Math.max(40, w)));
  }, [pickers, activeBranchDisplayLabel]);

  const workspaceContextBlock =
    workspaceCtx && workspaceTitle ? (
      <div
        className="composer-workspace-context"
        role="group"
        aria-labelledby={workspaceContextLabelId}
      >
        <div className="composer-workspace-context__primary">
          {pickers ? (
            <>
              <div className="composer-workspace-context__workspace composer-workspace-select-sizer">
                <span
                  ref={workspaceLabelRulerRef}
                  className="composer-workspace-select-sizer__ruler"
                  aria-hidden
                >
                  {activeWorkspaceDisplayLabel}
                </span>
                <select
                  id={workspaceContextLabelId}
                  ref={workspaceSelectRef}
                  className="composer-workspace-context__select composer-workspace-context__select--workspace"
                  value={pickers.activeWorkspaceId}
                  onChange={(e) => pickers.onSelectWorkspace(e.target.value)}
                  aria-label="Workspace"
                  style={
                    workspaceSelectWidthPx != null
                      ? { width: workspaceSelectWidthPx, maxWidth: "100%" }
                      : { maxWidth: "100%" }
                  }
                  title={
                    pickers.workspaces.find((w) => w.id === pickers.activeWorkspaceId)
                      ?.name?.trim() || undefined
                  }
                >
                {pickers.workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name?.trim() || w.id.slice(0, 8)}
                  </option>
                ))}
                </select>
              </div>
              <span className="composer-workspace-context__sep" aria-hidden>
                ·
              </span>
              <span className="composer-workspace-context__branch-group">
                <span className="composer-workspace-context__branch-icon">
                  <ComposerBranchIcon />
                </span>
                <div className="composer-workspace-select-sizer composer-workspace-select-sizer--branch">
                  <span
                    ref={branchLabelRulerRef}
                    className="composer-workspace-select-sizer__ruler"
                    aria-hidden
                  >
                    {activeBranchDisplayLabel}
                  </span>
                  <select
                    ref={branchSelectRef}
                    className="composer-workspace-context__branch composer-workspace-context__select composer-workspace-context__select--branch"
                    value={branchSelectValue}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v) {
                        pickers.onSelectBranch(v);
                      }
                    }}
                    disabled={
                      pickers.branchesLoading && branchOptionsForSelect.length === 0
                    }
                    aria-label="Branch"
                    style={
                      branchSelectWidthPx != null
                        ? { width: branchSelectWidthPx, maxWidth: "100%" }
                        : { maxWidth: "100%" }
                    }
                    title={branchSelectValue || branchDisplay}
                  >
                    {pickers.branchesLoading && branchOptionsForSelect.length === 0 ? (
                      <option value="">…</option>
                    ) : null}
                    {branchOptionsForSelect.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </span>
            </>
          ) : (
            <>
              <span id={workspaceContextLabelId} className="composer-workspace-context__workspace">
                {workspaceTitle}
              </span>
              <span className="composer-workspace-context__sep" aria-hidden>
                ·
              </span>
              <span className="composer-workspace-context__branch-group">
                <span className="composer-workspace-context__branch-icon">
                  <ComposerBranchIcon />
                </span>
                <span
                  className="composer-workspace-context__branch cc-font-mono"
                  title={workspaceCtx.branchName?.trim() ? workspaceCtx.branchName : "unknown"}
                >
                  {workspaceCtx.branchName?.trim() ? workspaceCtx.branchName : "unknown"}
                </span>
              </span>
            </>
          )}
        </div>
      </div>
    ) : null;

  const messageOptionsHint = useMemo(() => {
    const apiSegment = credentialConfigured ? " · API" : "";
    return `${ACCESS_MODE_LABEL[accessMode]}${apiSegment} · Dictation`;
  }, [accessMode, credentialConfigured]);

  const hasCustomSavedDictationModel = (dictationModelId ?? "").trim() !== "";
  const showDictationModelSave =
    dictationModelIdDraft.trim() !== (dictationModelId ?? "").trim() &&
    dictationModelIdDraft.length > 0;

  const dictationModelStatusUI = useMemo(
    () =>
      dictationModelStatusPresentation(
        dictationModelStatus,
        dictationModelStatusLoading,
      ),
    [dictationModelStatus, dictationModelStatusLoading],
  );
  const dictationModelStatusTitle = useMemo(() => {
    const parts: string[] = [dictationModelStatusUI.summary];
    if (dictationModelStatus?.path?.trim()) {
      parts.push(dictationModelStatus.path.trim());
    }
    return parts.filter(Boolean).join(" · ");
  }, [dictationModelStatus, dictationModelStatusUI.summary]);

  const contextRing = (
    <div
      className="composer-context-ring"
      data-tooltip={
        contextFreePercent === null
          ? "Context free --"
          : `Context free ${Math.round(contextFreePercent)}%`
      }
      aria-label={
        contextFreePercent === null
          ? "Context free --"
          : `Context free ${Math.round(contextFreePercent)}%`
      }
      style={
        {
          "--context-free": contextFreePercent ?? 0,
        } as React.CSSProperties
      }
    >
      <span className="composer-context-value">●</span>
    </div>
  );

  const showStop = canStop && !disabled;

  return (
    <footer className={`composer${disabled ? " is-disabled" : ""}`}>
      {queuedMessages.length > 0 && (
        <div className="composer-queue">
          <div className="composer-queue-title">Queued</div>
          <div className="composer-queue-list">
            {queuedMessages.map((item) => (
              <div key={item.id} className="composer-queue-item">
                <span className="composer-queue-text">{item.text}</span>
                <button
                  className="composer-queue-menu"
                  onClick={(event) => handleQueueMenu(event, item)}
                  aria-label="Queue item menu"
                >
                  ...
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="composer-input">
        <div
          className={`composer-input-shell${
            dockInputMultiline ? " composer-input-shell--dock-multiline" : ""
          }`}
        >
          {slashPaletteOpen && mentionMenuLayout ? (
            <div
              className="composer-slash-menu composer-slash-menu--fixed"
              style={{
                bottom: mentionMenuLayout.bottom,
                left: mentionMenuLayout.left,
                maxHeight: mentionMenuLayout.maxHeight,
                width: mentionMenuLayout.width,
              }}
              role="listbox"
              aria-label="User and project rules, commands, and skills"
            >
              {slashCatalogError ? (
                <div className="composer-slash-empty" role="alert">
                  {slashCatalogError}
                </div>
              ) : slashCatalog.length === 0 ? (
                <div className="composer-slash-empty" role="status">
                  Nothing in ~/.cursor or this project&apos;s .cursor folder.
                </div>
              ) : !hasSelectableSlash ? (
                <div className="composer-slash-empty" role="status">
                  No matches.
                </div>
              ) : (
                slashOptions.map((item, index) => (
                  <button
                    key={item.id}
                    ref={(el) => {
                      slashOptionRefs.current[index] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={index === slashActive}
                    className={
                      index === slashActive
                        ? "composer-slash-item is-active"
                        : "composer-slash-item"
                    }
                    onMouseDown={(event) => {
                      event.preventDefault();
                      applySlashItem(item);
                    }}
                    onMouseEnter={() => setSlashActive(index)}
                  >
                    <div className="composer-slash-item-main">
                      <span className="composer-slash-name">/{item.label}</span>
                      {item.description ? (
                        <span className="composer-slash-desc">{item.description}</span>
                      ) : item.relativePath ? (
                        <span className="composer-slash-desc">{item.relativePath}</span>
                      ) : null}
                    </div>
                    <span className="composer-slash-meta">{slashItemMetaLine(item)}</span>
                  </button>
                ))
              )}
            </div>
          ) : null}
          {atPaletteOpen && mentionMenuLayout ? (
            <div
              className="composer-slash-menu composer-slash-menu--fixed"
              style={{
                bottom: mentionMenuLayout.bottom,
                left: mentionMenuLayout.left,
                maxHeight: mentionMenuLayout.maxHeight,
                width: mentionMenuLayout.width,
              }}
              role="listbox"
              aria-label="Workspace files"
            >
              {fileIndexLoadFailed ? (
                <div className="composer-slash-empty" role="alert">
                  {fileIndexError?.trim() ||
                    "Could not index workspace files. Reconnect the workspace or check disk access."}
                </div>
              ) : fileIndexLoading && fileIndex.length === 0 ? (
                <div className="composer-slash-empty composer-slash-empty--loading" role="status">
                  <CaretDotLoader size="sm" label="Indexing workspace files…" />
                </div>
              ) : fileIndex.length === 0 ? (
                <div className="composer-slash-empty" role="status">
                  No files indexed yet. Connect a workspace to load files.
                </div>
              ) : !hasSelectableAt ? (
                <div className="composer-slash-empty" role="status">
                  No matches.
                </div>
              ) : (
                atOptions.map((item, index) => (
                  <button
                    key={item.path}
                    ref={(el) => {
                      atOptionRefs.current[index] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={index === atActive}
                    className={
                      index === atActive
                        ? "composer-slash-item is-active"
                        : "composer-slash-item"
                    }
                    onMouseDown={(event) => {
                      event.preventDefault();
                      applyAtFile(item.path);
                    }}
                    onMouseEnter={() => setAtActive(index)}
                  >
                    <div className="composer-slash-item-main">
                      <span className="composer-slash-name">@{item.name}</span>
                      <span className="composer-slash-desc cc-font-mono">{item.path}</span>
                    </div>
                  </button>
                ))
              )}
              {fileIndexTruncated && fileIndex.length > 0 ? (
                <div className="composer-slash-footnote" role="note">
                  Very large workspace — list may be incomplete. Keep typing to narrow results.
                </div>
              ) : null}
            </div>
          ) : null}
          <textarea
            ref={textareaRef}
            placeholder={
              disabled
                ? "Review in progress. Chat will re-enable when it completes."
                : sendBlockedWithoutModels && workspaceContext != null
                  ? "Add your CURSOR_API_KEY in settings to get started."
                  : workspaceContext == null
                    ? "Navigate somewhere to start working..."
                    : "Build or /plan something. Use / for commands, @ to add context"
            }
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setCaret(event.target.selectionStart ?? 0);
            }}
            onClick={(event) =>
              setCaret(event.currentTarget.selectionStart ?? 0)
            }
            onKeyUp={(event) =>
              setCaret(event.currentTarget.selectionStart ?? 0)
            }
            onSelect={(event) =>
              setCaret(event.currentTarget.selectionStart ?? 0)
            }
            onScroll={() => setTextareaScrollRev((n) => n + 1)}
            disabled={disabled}
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            onKeyDown={(event) => {
              if (disabled) {
                return;
              }
              if (event.key === "Escape" && mentionPopoverOpen) {
                if (activeMention === "at" && atCompletion) {
                  event.preventDefault();
                  const start = atCompletion.atStart;
                  const next = text.slice(0, start) + text.slice(caret);
                  setText(next);
                  setCaret(start);
                  queueMicrotask(() => {
                    const el = textareaRef.current;
                    el?.focus();
                    el?.setSelectionRange(start, start);
                  });
                  return;
                }
                if (activeMention === "slash" && slashCompletion) {
                  event.preventDefault();
                  const start = slashCompletion.slashStart;
                  const next = text.slice(0, start) + text.slice(caret);
                  setText(next);
                  setCaret(start);
                  queueMicrotask(() => {
                    const el = textareaRef.current;
                    el?.focus();
                    el?.setSelectionRange(start, start);
                  });
                  return;
                }
              }
              if (activeMention === "at" && hasSelectableAt && atCompletion) {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setAtActive((i) => Math.min(i + 1, atOptions.length - 1));
                  return;
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setAtActive((i) => Math.max(i - 1, 0));
                  return;
                }
                if (event.key === "Tab") {
                  event.preventDefault();
                  applyAtFile(atOptions[atActive].path);
                  return;
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  applyAtFile(atOptions[atActive].path);
                  return;
                }
              }
              if (
                activeMention === "slash" &&
                hasSelectableSlash &&
                slashCompletion
              ) {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setSlashActive((i) =>
                    Math.min(i + 1, slashOptions.length - 1),
                  );
                  return;
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setSlashActive((i) => Math.max(i - 1, 0));
                  return;
                }
                if (event.key === "Tab") {
                  event.preventDefault();
                  applySlashItem(slashOptions[slashActive]);
                  return;
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  applySlashItem(slashOptions[slashActive]);
                  return;
                }
              }
                if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (showStop) {
                  return;
                }
                handleSend();
              }
            }}
          />
          <div
            className="composer-send-cluster"
            data-tauri-drag-region="false"
          >
            {workspaceContext != null ? (
              <div
                className="composer-send-cluster__settings"
                role="group"
                aria-label="Max mode, access, dictation, and API key"
              >
                <div
                  className="composer-config-wrap composer-config-wrap--send-cluster"
                  ref={messageOptionsWrapRef}
                >
                  <button
                    type="button"
                    className={`composer-config-trigger--send-cluster${
                      messageOptionsOpen ? " is-active" : ""
                    }`}
                    onClick={() => setMessageOptionsOpen((o) => !o)}
                    aria-expanded={messageOptionsOpen}
                    aria-haspopup="true"
                    aria-controls={messageOptionsMenuId}
                    id={`${messageOptionsMenuId}-trigger`}
                    title={messageOptionsHint}
                    aria-label="Session options: max mode, access, dictation, API key"
                    disabled={disabled}
                  >
                    <svg viewBox="0 0 24 24" fill="none" aria-hidden>
                      <path
                        d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  {messageOptionsOpen ? (
                    <div
                      className="composer-config-popover"
                      id={messageOptionsMenuId}
                      role="group"
                      aria-label="Access, dictation, and API key"
                      data-tauri-drag-region="false"
                    >
                      <div
                        className="sidebar-settings-row composer-config-popover__section"
                        role="group"
                        aria-label="Agent access"
                      >
                        <span
                          className="sidebar-settings-row-label"
                          id={`${messageOptionsMenuId}-access`}
                        >
                          Access
                        </span>
                        <select
                          className="composer-config-select"
                          aria-labelledby={`${messageOptionsMenuId}-access`}
                          aria-describedby={`${messageOptionsMenuId}-access-hint`}
                          disabled={disabled}
                          value={accessMode}
                          onChange={(event) =>
                            onSelectAccessMode(
                              event.target
                                .value as "read-only" | "current" | "full-access",
                            )
                          }
                        >
                          <option value="read-only">
                            {ACCESS_MODE_LABEL["read-only"]}
                          </option>
                          <option value="current">{ACCESS_MODE_LABEL.current}</option>
                          <option value="full-access">
                            {ACCESS_MODE_LABEL["full-access"]}
                          </option>
                        </select>
                        <p
                          className="composer-config-popover__subline composer-config-popover__subline--access-hint"
                          id={`${messageOptionsMenuId}-access-hint`}
                        >
                          Access sets sandbox options for a new session. The Cursor SDK
                          controls permissions when resuming an existing session. This
                          runtime cannot accept tool approvals from Caret.
                        </p>
                      </div>
                      {onDictationSettingsPatch ? (
                        <div
                          className="sidebar-settings-row composer-config-popover__section"
                          role="group"
                          aria-label="Transcription and voice model"
                        >
                          <label
                            className="sidebar-settings-row-label composer-dictation-model-label"
                            htmlFor={`${messageOptionsMenuId}-dictation-model`}
                          >
                            <span className="composer-dictation-model-label-text">
                              Voice Model ID
                            </span>
                            <span
                              className="composer-dictation-model-status-dot"
                              data-state={dictationModelStatusUI.dot}
                              title={dictationModelStatusTitle}
                              role="img"
                              aria-label={dictationModelStatusUI.summary}
                            />
                          </label>
                          <div className="composer-dictation-model-input-row">
                            <input
                              id={`${messageOptionsMenuId}-dictation-model`}
                              type="text"
                              className="composer-config-api-key-input"
                              autoComplete="off"
                              spellCheck={false}
                              disabled={disabled}
                              placeholder={DEFAULT_DICTATION_MODEL_PLACEHOLDER}
                              value={dictationModelIdDraft}
                              onChange={(e) =>
                                setDictationModelIdDraft(e.target.value)
                              }
                              onBlur={() => {
                                if (
                                  dictationModelIdDraft.trim() ===
                                  (dictationModelId ?? "").trim()
                                ) {
                                  return;
                                }
                                onDictationSettingsPatch({
                                  dictationModelId: dictationModelIdDraft.trim(),
                                });
                              }}
                            />
                            {showDictationModelSave ? (
                              <button
                                type="button"
                                className="composer-dictation-save"
                                disabled={disabled}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                  onDictationSettingsPatch({
                                    dictationModelId: dictationModelIdDraft.trim(),
                                  });
                                }}
                              >
                                Save
                              </button>
                            ) : null}
                          </div>
                          {hasCustomSavedDictationModel &&
                          (onRefreshDictationModelStatus ||
                            (onRemoveDictationModel &&
                              dictationModelStatus?.state === "ready")) ? (
                            <div className="composer-config-popover__subline composer-config-popover__subline--actions">
                              {onRefreshDictationModelStatus ? (
                                <button
                                  type="button"
                                  className="composer-dictation-linkbtn"
                                  disabled={disabled || dictationModelStatusLoading}
                                  onClick={() => void onRefreshDictationModelStatus()}
                                >
                                  Refresh
                                </button>
                              ) : null}
                              {onRemoveDictationModel &&
                              dictationModelStatus?.state === "ready" ? (
                                <button
                                  type="button"
                                  className="composer-dictation-linkbtn composer-dictation-linkbtn--danger"
                                  disabled={disabled}
                                  onClick={() => void onRemoveDictationModel()}
                                >
                                  Remove
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                          <div hidden aria-hidden="true">
                            <label
                              className="sidebar-settings-row-label"
                              htmlFor={`${messageOptionsMenuId}-dictation-lang`}
                            >
                              Language
                            </label>
                            <input
                              id={`${messageOptionsMenuId}-dictation-lang`}
                              type="text"
                              className="composer-config-api-key-input"
                              autoComplete="off"
                              spellCheck={false}
                              disabled={disabled}
                              placeholder="Default"
                              value={dictationLangDraft}
                              onChange={(e) => setDictationLangDraft(e.target.value)}
                              onBlur={() => {
                                const next =
                                  dictationLangDraft.trim() === ""
                                    ? null
                                    : dictationLangDraft.trim();
                                if (next !== (dictationPreferredLanguage ?? null)) {
                                  onDictationSettingsPatch({
                                    dictationPreferredLanguage: next,
                                  });
                                }
                              }}
                            />
                          </div>
                        </div>
                      ) : null}
                      {onCommitCursorApiKey ? (
                        <div
                          className="sidebar-settings-row composer-config-popover__section"
                          role="group"
                          aria-label="Cursor API key"
                        >
                          <label
                            className="sidebar-settings-row-label"
                            htmlFor={`${messageOptionsMenuId}-apikey-input`}
                            id={`${messageOptionsMenuId}-apikey`}
                          >
                            Cursor API key
                          </label>
                          <input
                            id={`${messageOptionsMenuId}-apikey-input`}
                            type="password"
                            className="composer-config-api-key-input"
                            name="cursor-api-key"
                            autoComplete="off"
                            autoCapitalize="off"
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder={credentialConfigured ? "Saved in Keychain" : "Paste your API key"}
                            disabled={disabled || !cursorApiKeySaveEnabled || apiKeyPending}
                            value={apiKeyDraft}
                            onChange={(e) => {
                              setApiKeyDraft(e.target.value);
                              setApiKeyFeedback(null);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && apiKeyDraft.trim()) {
                                event.preventDefault();
                                void commitApiKey(apiKeyDraft.trim());
                              }
                            }}
                            data-1p-ignore
                            data-lpignore="true"
                            data-bwignore="true"
                          />
                          <div className="composer-config-popover__subline--actions">
                            <button
                              type="button"
                              className="composer-dictation-save"
                              disabled={disabled || !cursorApiKeySaveEnabled || apiKeyPending || !apiKeyDraft.trim()}
                              onClick={() => void commitApiKey(apiKeyDraft.trim())}
                            >
                              Save key
                            </button>
                            {credentialConfigured ? (
                              <button
                                type="button"
                                className="composer-dictation-linkbtn composer-dictation-linkbtn--danger"
                                disabled={disabled || !cursorApiKeySaveEnabled || apiKeyPending}
                                onClick={() => void commitApiKey(null)}
                              >
                                Remove saved key
                              </button>
                            ) : null}
                          </div>
                          {apiKeyFeedback ? (
                            <p className="composer-config-popover__subline" role={apiKeyFeedback.error ? "alert" : "status"}>
                              {apiKeyFeedback.text}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                      {agentCliTool ? (
                        <div
                          className="sidebar-settings-row composer-config-popover__section"
                          role="group"
                          aria-label="Cursor SDK runtime"
                        >
                          <span
                            className="sidebar-settings-row-label"
                            id={`${messageOptionsMenuId}-agent-cli`}
                          >
                            Cursor SDK
                          </span>
                          <div className="composer-agent-cli-line">
                            <span
                              className="composer-agent-cli-version cc-font-mono"
                              aria-labelledby={`${messageOptionsMenuId}-agent-cli`}
                              title={agentCliTool.versionLabel}
                            >
                              {agentCliTool.versionLabel}
                            </span>
                            <button
                              type="button"
                              className="composer-agent-cli-update"
                              disabled={disabled || agentCliTool.updateRunning}
                              onClick={() => void agentCliTool.onUpdate()}
                            >
                              {agentCliTool.updateRunning ? "Updating…" : "Update"}
                            </button>
                          </div>
                          {agentCliTool.feedback ? (
                            <p
                              className="composer-config-popover__subline"
                              role="status"
                            >
                              {agentCliTool.feedback}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
            <div className="composer-send-cluster__tail">
              <div className="composer-send-cluster__model" title={modelSummary}>
                <span
                  ref={modelLabelRulerRef}
                  className="composer-send-cluster__model-ruler"
                  aria-hidden
                >
                  {modelSummary}
                </span>
                <select
                  ref={modelSelectRef}
                  className="composer-send-cluster__select"
                  aria-label="Model"
                  value={selectedModelId ?? ""}
                  onChange={(event) => onSelectModel(event.target.value)}
                  disabled={disabled || models.length === 0}
                  style={
                    modelSelectWidthPx != null
                      ? { width: modelSelectWidthPx, maxWidth: "100%" }
                      : { maxWidth: "100%" }
                  }
                >
                  {models.length === 0 && (
                    <option value="">No models available</option>
                  )}
                  {models.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.displayName || model.model}
                    </option>
                  ))}
                </select>
              </div>
              {workspaceContext != null &&
              onDictationStart &&
              onDictationStop &&
              onDictationCancel ? (
                <div className="composer-send-cluster__dictation composer-send-cluster__dictation--inline">
                  <DictationPushToTalkControl
                    sessionState={dictationSessionState}
                    inputLevel={dictationInputLevel}
                    modelBlocked={dictationModelBlocked}
                    disabled={disabled || dictationProcessing}
                    onStart={onDictationStart}
                    onStop={onDictationStop}
                    onCancel={onDictationCancel}
                  />
                </div>
              ) : null}
              <button
                type="button"
                className={
                  showStop
                    ? "composer-submit composer-submit--stop composer-submit--in-cluster"
                    : "composer-submit composer-submit--send composer-submit--in-cluster"
                }
                onClick={showStop ? onStop : handleSend}
                disabled={showStop ? isStopping : blockSend || !text.trim()}
                aria-label={showStop ? (isStopping ? "Stopping" : "Stop") : sendLabel}
                title={showStop && isStopping ? "Waiting for cancellation confirmation" : undefined}
              >
                {showStop ? (
                  <span className="composer-stop-square" aria-hidden />
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path
                      d="M12 5l6 6m-6-6L6 11m6-6v14"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </button>
            </div>
          </div>
        </div>
        {authFailureWarning ? (
          <p className="composer-auth-failure" role="alert">
            {authFailureWarning}
          </p>
        ) : null}
      </div>
      {workspaceContext != null ? (
        <div className="composer-bar">
          {workspaceContextBlock ? (
            <div className="composer-bar-start">{workspaceContextBlock}</div>
          ) : null}
          {threadPicker != null || threadHasTranscript ? (
            <div
              className="composer-bar-end"
              data-testid="composer-dock-agent"
              role="group"
              aria-label="Thread and context usage"
            >
              {threadPicker != null ? (
                <div className="composer-thread-dock-cluster">
                  <div className="composer-thread-context">
                    <select
                      className="composer-thread-context__select composer-workspace-context__select composer-workspace-context__select--branch cc-font-mono"
                      value={threadPicker.activeThreadId ?? ""}
                      onChange={onComposerThreadChange}
                      disabled={threadPicker.listLoading}
                      aria-busy={threadPicker.listLoading}
                      aria-label="Select conversation"
                      title={
                        threadPicker.threadTitle?.trim() ||
                        (threadPicker.activeThreadId
                          ? "New thread"
                          : "No thread")
                      }
                    >
                      {threadPicker.threads.length > 0 &&
                      !threadPicker.activeThreadId ? (
                        <option value="">Select…</option>
                      ) : null}
                      {threadPicker.threads.length === 0 &&
                      !threadPicker.listLoading &&
                      !threadPicker.activeThreadId ? (
                        <option value="">No threads</option>
                      ) : null}
                      {threadPicker.activeThreadId &&
                      !threadPicker.threads.some(
                        (t) => t.id === threadPicker.activeThreadId,
                      ) ? (
                        <option value={threadPicker.activeThreadId}>
                          {threadPicker.threadTitle?.trim() ||
                            threadPicker.activeThreadId.slice(0, 8)}
                        </option>
                      ) : null}
                      {threadPicker.threads.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name.trim() || t.id.slice(0, 8)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    className="composer-dock-new-thread"
                    onClick={() => void threadPicker.onNewThread()}
                    disabled={
                      threadPicker.newThreadDisabled || threadPicker.listLoading
                    }
                    title="New thread"
                    aria-label="New thread"
                  >
                    <ComposerPlusIcon />
                  </button>
                </div>
              ) : null}
              {threadHasTranscript ? (
                <div className="composer-context">{contextRing}</div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </footer>
  );
}
