import type { GitFileDiff, GitLogEntry } from "../types";
import type { MouseEvent as ReactMouseEvent } from "react";
import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Menu, MenuItem, PredefinedMenuItem } from "@tauri-apps/api/menu";
import { LogicalPosition } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  joinWorkspacePath,
  openInDefaultEditorLabel,
  revealInFileManagerLabel,
} from "../utils/platformPaths";
import { formatGitOperationError } from "../utils/formatGitOperationError";
import {
  getGitDiffs,
  gitCommit,
  gitDiscard,
  gitPublish,
  gitStage,
  gitSync,
  gitUnstage,
} from "../services/tauri";
import { CaretDotLoader } from "./CaretDotLoader";

type GitDiffPanelProps = {
  mode: "diff" | "log";
  onModeChange: (mode: "diff" | "log") => void;
  /** When true, Diff/Log is controlled by a parent (e.g. Changes panel tabs); branch and refresh sit in the file-list toolbar, not a separate header. */
  hideModeToggle?: boolean;
  branchName: string;
  totalAdditions: number;
  totalDeletions: number;
  fileStatus: string;
  error?: string | null;
  logError?: string | null;
  logLoading?: boolean;
  logHasMore?: boolean;
  logLoadingMore?: boolean;
  onLogLoadMore?: () => void;
  gitRemoteUrl?: string | null;
  selectedPath?: string | null;
  onSelectFile?: (path: string) => void;
  workspaceId?: string | null;
  /** Refresh working tree status (branch, file list, ahead/behind). */
  onRefresh?: () => void;
  /** Refresh commit log list. */
  onRefreshLog?: () => void;
  /** Absolute workspace root; used for Reveal / Open in editor on changed files. */
  workspaceRootPath?: string | null;
  files: {
    path: string;
    status: string;
    additions: number;
    deletions: number;
    staged: boolean;
  }[];
  logEntries: GitLogEntry[];
  ahead?: number;
  behind?: number;
  hasUpstream?: boolean;
};

type TreeNode = {
  type: "folder" | "file";
  name: string;
  path: string;
  depth: number;
  children?: TreeNode[] | Record<string, TreeNode>;
  fileData?: {
    status: string;
    additions: number;
    deletions: number;
    staged: boolean;
  };
};

function pathsEqualGit(a: string, b: string) {
  return a.replace(/\\/g, "/") === b.replace(/\\/g, "/");
}

function diffViewStateForPath(diffs: GitFileDiff[], selectedPath: string): {
  text: string | null;
  error: string | null;
} {
  const entry = diffs.find((d) => pathsEqualGit(d.path, selectedPath)) ?? null;
  if (!entry) {
    return { text: null, error: "No patch returned for this file." };
  }
  if (entry.isBinary) {
    return { text: "Binary file — patch not shown.", error: null };
  }
  return { text: entry.diff ?? "", error: null };
}

function splitPath(path: string) {
  const parts = path.split("/");
  if (parts.length === 1) {
    return { name: path, dir: "" };
  }
  return { name: parts[parts.length - 1], dir: parts.slice(0, -1).join("/") };
}

function splitNameAndExtension(name: string) {
  const lastDot = name.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === name.length - 1) {
    return { base: name, extension: "" };
  }
  return {
    base: name.slice(0, lastDot),
    extension: name.slice(lastDot + 1).toLowerCase(),
  };
}

/** Single-letter codes aligned with `git status --short` (familiar in IDEs). */
function getStatusSymbol(status: string) {
  switch (status) {
    case "A":
      return "A";
    case "M":
      return "M";
    case "D":
      return "D";
    case "R":
      return "R";
    case "T":
      return "T";
    default:
      return "U";
  }
}

function getStatusClass(status: string) {
  switch (status) {
    case "A":
      return "diff-icon-added";
    case "M":
      return "diff-icon-modified";
    case "D":
      return "diff-icon-deleted";
    case "R":
      return "diff-icon-renamed";
    case "T":
      return "diff-icon-typechange";
    default:
      return "diff-icon-unknown";
  }
}

function getStatusAriaLabel(status: string) {
  switch (status) {
    case "A":
      return "Added";
    case "M":
      return "Modified";
    case "D":
      return "Deleted";
    case "R":
      return "Renamed";
    case "T":
      return "Type changed";
    default:
      return "Untracked";
  }
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

function ArrowDownIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 5v14M19 12l-7 7-7-7" />
    </svg>
  );
}

function ArrowUpIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  );
}

function SyncIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

function CloudUploadIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
      <path d="M12 12v9" />
      <path d="M8 17l4-4 4 4" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function MinusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12h14" />
    </svg>
  );
}

function ListTextIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 5H3"/>
      <path d="M15 12H3"/>
      <path d="M17 19H3"/>
    </svg>
  );
}

function ListTreeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 5h13"/>
      <path d="M13 12h8"/>
      <path d="M13 19h8"/>
      <path d="M3 10a2 2 0 0 0 2 2h3"/>
      <path d="M3 5v12a2 2 0 0 0 2 2h3"/>
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function GitBranchIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="6" x2="6" y1="3" y2="15"/>
      <circle cx="18" cy="6" r="3"/>
      <circle cx="6" cy="18" r="3"/>
      <path d="M18 9a9 9 0 0 1-9 9"/>
    </svg>
  );
}

function RefreshCwIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

function ExternalLinkIcon() {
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
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <path d="M15 3h6v6" />
      <path d="M10 14L21 3" />
    </svg>
  );
}

function buildFileTree(files: GitDiffPanelProps["files"]): TreeNode[] {
  const root: Record<string, TreeNode> = {};

  for (const file of files) {
    const parts = file.path.split("/");
    let current = root;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isFile = i === parts.length - 1;
      const path = parts.slice(0, i + 1).join("/");

      if (!current[part]) {
        current[part] = {
          type: isFile ? "file" : "folder",
          name: part,
          path,
          depth: i,
          children: isFile ? undefined : ({} as Record<string, TreeNode>),
        } as TreeNode;
      }

      if (isFile) {
        current[part].fileData = {
          status: file.status,
          additions: file.additions,
          deletions: file.deletions,
          staged: file.staged,
        };
      } else {
        current = current[part].children as Record<string, TreeNode>;
      }
    }
  }

  function convertToArray(node: Record<string, TreeNode>): TreeNode[] {
    return Object.values(node).map((n) => {
      if (n.type === "folder" && n.children) {
        return {
          ...n,
          children: convertToArray(n.children as Record<string, TreeNode>),
        };
      }
      return n;
    });
  }

  function collapseSingleChildFolders(nodes: TreeNode[]): TreeNode[] {
    if (!nodes || !Array.isArray(nodes)) {
      return [];
    }
    return nodes
      .filter((node) => node != null)
      .map((node) => {
      if (node.type === "folder" && node.children && Array.isArray(node.children)) {
        const children = collapseSingleChildFolders(node.children);
        
        // If this folder has exactly one child and that child is also a folder, collapse them
        if (children.length === 1 && children[0] && children[0].type === "folder") {
          const child = children[0];
          const childChildren = Array.isArray(child.children) ? child.children : [];
          return {
            ...child,
            name: `${node.name}/${child.name}`,
            path: child.path,
            depth: node.depth,
            children: childChildren,
          };
        }
        
        return {
          ...node,
          children,
        };
      }
      return node;
    });
  }

  return collapseSingleChildFolders(convertToArray(root));
}

function GitDiffPanelInner({
  mode,
  onModeChange,
  branchName,
  fileStatus: _fileStatus,
  error,
  logError,
  logLoading = false,
  logHasMore = false,
  logLoadingMore = false,
  onLogLoadMore,
  gitRemoteUrl = null,
  selectedPath,
  onSelectFile,
  workspaceId,
  workspaceRootPath = null,
  onRefresh,
  onRefreshLog,
  files,
  logEntries,
  ahead = 0,
  behind = 0,
  hasUpstream = false,
  hideModeToggle = false,
}: GitDiffPanelProps) {
  const [viewMode, setViewMode] = useState<"list" | "tree">("list");
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [commitMessage, setCommitMessage] = useState("");
  const [operationLoading, setOperationLoading] = useState(false);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [fileDiffLoading, setFileDiffLoading] = useState(false);
  const [fileDiffError, setFileDiffError] = useState<string | null>(null);
  const [fileDiffText, setFileDiffText] = useState<string | null>(null);
  const fileRowSelectable = Boolean(onSelectFile);
  const ipcBusy = operationLoading;

  const filesPathsKey = useMemo(
    () =>
      files
        .map((f) => `${f.path}\t${f.staged ? "1" : "0"}\t${f.status}\t${f.additions}\t${f.deletions}`)
        .sort()
        .join("\n"),
    [files],
  );

  const gitDiffsCacheRef = useRef<{ key: string; diffs: GitFileDiff[] } | null>(null);

  useEffect(() => {
    const folders = new Set<string>();
    for (const file of files) {
      const parts = file.path.split("/");
      for (let i = 0; i < parts.length - 1; i++) {
        folders.add(parts.slice(0, i + 1).join("/"));
      }
    }
    setExpandedFolders(folders);
  }, [filesPathsKey, files]);

  const githubBaseUrl = useMemo(() => {
    if (!gitRemoteUrl) {
      return null;
    }
    const trimmed = gitRemoteUrl.trim();
    if (!trimmed) {
      return null;
    }
    let path = "";
    if (trimmed.startsWith("git@github.com:")) {
      path = trimmed.slice("git@github.com:".length);
    } else if (trimmed.startsWith("ssh://git@github.com/")) {
      path = trimmed.slice("ssh://git@github.com/".length);
    } else if (trimmed.includes("github.com/")) {
      path = trimmed.split("github.com/")[1] ?? "";
    }
    path = path.replace(/\.git$/, "").replace(/\/$/, "");
    if (!path) {
      return null;
    }
    return `https://github.com/${path}`;
  }, [gitRemoteUrl]);

  const fileByPath = useMemo(() => {
    const m = new Map<string, GitDiffPanelProps["files"][number]>();
    for (const f of files) {
      m.set(f.path, f);
    }
    return m;
  }, [files]);

  const {
    stagedFiles,
    unstagedFiles,
    hasStagedFiles,
    hasUnstagedFiles,
    stagedTotals,
    unstagedTotals,
  } = useMemo(() => {
    const staged = files.filter((f) => f.staged);
    const unstaged = files.filter((f) => !f.staged);
    const stagedT = staged.reduce(
      (acc, f) => ({
        additions: acc.additions + f.additions,
        deletions: acc.deletions + f.deletions,
      }),
      { additions: 0, deletions: 0 },
    );
    const unstagedT = unstaged.reduce(
      (acc, f) => ({
        additions: acc.additions + f.additions,
        deletions: acc.deletions + f.deletions,
      }),
      { additions: 0, deletions: 0 },
    );
    return {
      stagedFiles: staged,
      unstagedFiles: unstaged,
      hasStagedFiles: staged.length > 0,
      hasUnstagedFiles: unstaged.length > 0,
      stagedTotals: stagedT,
      unstagedTotals: unstagedT,
    };
  }, [files]);

  const stagedFileTree = useMemo(() => buildFileTree(stagedFiles), [stagedFiles]);
  const unstagedFileTree = useMemo(() => buildFileTree(unstagedFiles), [unstagedFiles]);

  async function showLogMenu(event: ReactMouseEvent<HTMLDivElement>, entry: GitLogEntry) {
    event.preventDefault();
    event.stopPropagation();
    const copyItem = await MenuItem.new({
      text: "Copy SHA",
      action: async () => {
        await navigator.clipboard.writeText(entry.sha);
      },
    });
    const items = [copyItem];
    if (githubBaseUrl) {
      const openItem = await MenuItem.new({
        text: "Open on GitHub",
        action: async () => {
          await openUrl(`${githubBaseUrl}/commit/${entry.sha}`);
        },
      });
      items.push(openItem);
    }
    const menu = await Menu.new({ items });
    const window = getCurrentWindow();
    const position = new LogicalPosition(event.clientX, event.clientY);
    await menu.popup(position, window);
  }
  useEffect(() => {
    if (!workspaceId) {
      setFileDiffLoading(false);
      setFileDiffError(null);
      setFileDiffText(null);
      return;
    }
    if (!selectedPath) {
      setFileDiffLoading(false);
      setFileDiffError(null);
      setFileDiffText(null);
      return;
    }

    const cacheKey = `${workspaceId}\0${filesPathsKey}`;
    const cached = gitDiffsCacheRef.current;
    if (cached?.key === cacheKey) {
      const { text, error } = diffViewStateForPath(cached.diffs, selectedPath);
      setFileDiffLoading(false);
      setFileDiffError(error);
      setFileDiffText(text);
      return;
    }

    let cancelled = false;
    setFileDiffLoading(true);
    setFileDiffError(null);
    setFileDiffText(null);
    void getGitDiffs(workspaceId)
      .then((diffs) => {
        if (cancelled) {
          return;
        }
        gitDiffsCacheRef.current = { key: cacheKey, diffs };
        const { text, error } = diffViewStateForPath(diffs, selectedPath);
        setFileDiffError(error);
        setFileDiffText(text);
      })
      .catch((err) => {
        if (!cancelled) {
          setFileDiffError(formatGitOperationError(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setFileDiffLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, selectedPath, filesPathsKey]);

  const logCountLabel = (() => {
    if (logHasMore) {
      return logEntries.length > 0
        ? `${logEntries.length}+ commits`
        : "Loading…";
    }
    if (logLoading && !logEntries.length) {
      return "Loading…";
    }
    if (logEntries.length > 0) {
      return `${logEntries.length} commit${logEntries.length === 1 ? "" : "s"}`;
    }
    return "No commits";
  })();

  function toggleFolder(path: string) {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }

  const hasRemote = gitRemoteUrl !== null && gitRemoteUrl !== "";

  const logListRef = useRef<HTMLDivElement | null>(null);
  const logSentinelRef = useRef<HTMLDivElement | null>(null);
  /** Intersection / underfill read current props without re-subscribing on every flag change. */
  const logHistoryControlRef = useRef({
    onLogLoadMore,
    hasMore: logHasMore,
    loading: logLoading,
    loadingMore: logLoadingMore,
  });
  logHistoryControlRef.current = {
    onLogLoadMore,
    hasMore: logHasMore,
    loading: logLoading,
    loadingMore: logLoadingMore,
  };

  const runLogHistoryLoad = useCallback(() => {
    const c = logHistoryControlRef.current;
    if (!c.onLogLoadMore || !c.hasMore || c.loading || c.loadingMore) {
      return;
    }
    c.onLogLoadMore();
  }, []);

  useLayoutEffect(() => {
    if (mode !== "log") {
      return;
    }
    const root = logListRef.current;
    if (!root) {
      return;
    }
    const c = logHistoryControlRef.current;
    if (!c.onLogLoadMore || !c.hasMore || c.loading || c.loadingMore) {
      return;
    }
    if (root.scrollHeight > root.clientHeight + 2) {
      return;
    }
    c.onLogLoadMore();
  }, [mode, logEntries.length, logHasMore, logLoading, logLoadingMore, onLogLoadMore]);

  useEffect(() => {
    if (mode !== "log" || !onLogLoadMore) {
      return;
    }
    const root = logListRef.current;
    const sentinel = logSentinelRef.current;
    if (!root || !sentinel) {
      return;
    }
    const ob = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) {
          return;
        }
        runLogHistoryLoad();
      },
      { root, rootMargin: "160px 0px 0px 0px", threshold: 0 },
    );
    ob.observe(sentinel);
    return () => {
      ob.disconnect();
    };
  }, [mode, onLogLoadMore, runLogHistoryLoad, logHasMore, logEntries.length]);

  /** After stage / unstage / discard: only working tree (no new commits). */
  function refreshAfterWorkingTreeAction() {
    onRefresh?.();
  }

  /**
   * After commit, sync, or publish: working tree and remote tracking change; commit log may change too.
   */
  function refreshAfterHistoryMutation() {
    onRefresh?.();
    onRefreshLog?.();
  }

  async function handleCommit() {
    if (!workspaceId || !commitMessage.trim() || !hasStagedFiles) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      await gitCommit(workspaceId, commitMessage.trim());
      setCommitMessage("");
      refreshAfterHistoryMutation();
    } catch (err) {
      setOperationError(formatGitOperationError(err));
    } finally {
      setOperationLoading(false);
    }
  }

  async function handlePublish() {
    if (!workspaceId || !hasRemote || !branchName) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      await gitPublish(workspaceId, branchName);
      refreshAfterHistoryMutation();
    } catch (err) {
      setOperationError(formatGitOperationError(err));
    } finally {
      setOperationLoading(false);
    }
  }

  async function handleSync() {
    if (!workspaceId || !hasRemote) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      await gitSync(workspaceId);
      refreshAfterHistoryMutation();
    } catch (err) {
      setOperationError(formatGitOperationError(err));
    } finally {
      setOperationLoading(false);
    }
  }

  async function handleStage(path: string, event?: ReactMouseEvent) {
    if (event) {
      event.stopPropagation();
    }
    if (!workspaceId) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      await gitStage(workspaceId, [path]);
      refreshAfterWorkingTreeAction();
    } catch (err) {
      setOperationError(err instanceof Error ? err.message : String(err));
    } finally {
      setOperationLoading(false);
    }
  }

  async function handleUnstage(path: string, event?: ReactMouseEvent) {
    if (event) {
      event.stopPropagation();
    }
    if (!workspaceId) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      await gitUnstage(workspaceId, [path]);
      refreshAfterWorkingTreeAction();
    } catch (err) {
      setOperationError(err instanceof Error ? err.message : String(err));
    } finally {
      setOperationLoading(false);
    }
  }

  async function handleDiscard(path: string, event?: ReactMouseEvent) {
    if (event) {
      event.stopPropagation();
    }
    if (!workspaceId) {
      return;
    }
    if (!confirm(`Discard changes to ${path}?`)) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      await gitDiscard(workspaceId, [path]);
      refreshAfterWorkingTreeAction();
    } catch (err) {
      setOperationError(err instanceof Error ? err.message : String(err));
    } finally {
      setOperationLoading(false);
    }
  }

  async function handleStageAll() {
    if (!workspaceId || !hasUnstagedFiles) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      const paths = unstagedFiles.map((f) => f.path);
      await gitStage(workspaceId, paths);
      refreshAfterWorkingTreeAction();
    } catch (err) {
      setOperationError(err instanceof Error ? err.message : String(err));
    } finally {
      setOperationLoading(false);
    }
  }

  async function handleUnstageAll() {
    if (!workspaceId || !hasStagedFiles) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      const paths = stagedFiles.map((f) => f.path);
      await gitUnstage(workspaceId, paths);
      refreshAfterWorkingTreeAction();
    } catch (err) {
      setOperationError(err instanceof Error ? err.message : String(err));
    } finally {
      setOperationLoading(false);
    }
  }

  function getFilesInFolder(folderPath: string, fileList: GitDiffPanelProps["files"]): string[] {
    return fileList
      .filter((file) => file.path.startsWith(folderPath + "/") || file.path === folderPath)
      .map((file) => file.path);
  }

  async function handleStageFolder(folderPath: string, event?: ReactMouseEvent) {
    if (event) {
      event.stopPropagation();
    }
    if (!workspaceId) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      const paths = getFilesInFolder(folderPath, unstagedFiles);
      if (paths.length > 0) {
        await gitStage(workspaceId, paths);
        refreshAfterWorkingTreeAction();
      }
    } catch (err) {
      setOperationError(err instanceof Error ? err.message : String(err));
    } finally {
      setOperationLoading(false);
    }
  }

  async function handleUnstageFolder(folderPath: string, event?: ReactMouseEvent) {
    if (event) {
      event.stopPropagation();
    }
    if (!workspaceId) {
      return;
    }
    setOperationLoading(true);
    setOperationError(null);
    try {
      const paths = getFilesInFolder(folderPath, stagedFiles);
      if (paths.length > 0) {
        await gitUnstage(workspaceId, paths);
        refreshAfterWorkingTreeAction();
      }
    } catch (err) {
      setOperationError(err instanceof Error ? err.message : String(err));
    } finally {
      setOperationLoading(false);
    }
  }

  async function showFileMenu(event: ReactMouseEvent<HTMLDivElement>, file: GitDiffPanelProps["files"][0]) {
    event.preventDefault();
    event.stopPropagation();
    const items = [];
    
    if (file.staged) {
      const unstageItem = await MenuItem.new({
        text: "Unstage",
        action: async () => {
          await handleUnstage(file.path);
        },
      });
      items.push(unstageItem);
    } else {
      const stageItem = await MenuItem.new({
        text: "Stage",
        action: async () => {
          await handleStage(file.path);
        },
      });
      items.push(stageItem);
    }

    if (file.status === "M" || file.status === "A" || file.status === "D") {
      const discardItem = await MenuItem.new({
        text: "Discard Changes",
        action: async () => {
          await handleDiscard(file.path);
        },
      });
      items.push(discardItem);
    }

    const root = workspaceRootPath?.trim() ?? "";
    if (root) {
      const absolutePath = joinWorkspacePath(root, file.path);
      items.push(await PredefinedMenuItem.new({ item: "Separator" }));
      items.push(
        await MenuItem.new({
          text: revealInFileManagerLabel(),
          action: async () => {
            try {
              await revealItemInDir(absolutePath);
            } catch (err) {
              setOperationError(err instanceof Error ? err.message : String(err));
            }
          },
        }),
      );
      items.push(
        await MenuItem.new({
          text: openInDefaultEditorLabel(),
          action: async () => {
            try {
              await openPath(absolutePath);
            } catch (err) {
              setOperationError(err instanceof Error ? err.message : String(err));
            }
          },
        }),
      );
    }

    if (items.length > 0) {
      const menu = await Menu.new({ items });
      const window = getCurrentWindow();
      const position = new LogicalPosition(event.clientX, event.clientY);
      await menu.popup(position, window);
    }
  }

  function renderSectionHeader(
    title: string,
    fileCount: number,
    additions: number,
    deletions: number,
    onBulkAction?: () => void,
    bulkActionIcon?: React.ReactNode,
    bulkActionDisabled?: boolean,
    bulkActionTitle?: string,
  ) {
    return (
      <div className="diff-section-header">
        <div className="diff-section-header-info">
          <div className="diff-section-title-row">
            <span className="diff-section-title">{title}</span>
            {onBulkAction && bulkActionIcon && (
              <button
                type="button"
                className="git-section-action-button"
                onClick={onBulkAction}
                disabled={bulkActionDisabled || ipcBusy}
                title={bulkActionTitle}
              >
                {bulkActionIcon}
              </button>
            )}
          </div>
          <div className="diff-section-meta">
            <span className="diff-section-count">
              {fileCount} file{fileCount === 1 ? "" : "s"}
            </span>
            {(additions > 0 || deletions > 0) && (
              <span className="diff-section-totals">
                <span className="diff-add">+{additions}</span>
                <span className="diff-sep">/</span>
                <span className="diff-del">-{deletions}</span>
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  function renderTreeView(nodes: TreeNode[], isStaged: boolean): React.JSX.Element[] {
    if (!nodes || !Array.isArray(nodes)) {
      return [];
    }
    return nodes
      .filter((node) => node != null)
      .map((node) => {
      if (node.type === "file") {
        if (!node.fileData) {
          return null;
        }
        const file = fileByPath.get(node.path);
        const isSelected = Boolean(onSelectFile) && node.path === selectedPath;
        const statusSymbol = getStatusSymbol(node.fileData.status);
        const statusClass = getStatusClass(node.fileData.status);
        
        // Show just the filename (path hierarchy shown via indentation)
        const pathParts = node.path.split("/");
        const fileName = pathParts[pathParts.length - 1];
        const { base, extension } = splitNameAndExtension(fileName);
        
        return (
          <div
            key={node.path}
            className={`diff-tree-node diff-tree-file ${isSelected ? "active" : ""} ${file?.staged ? "staged" : ""}`}
            style={{ paddingLeft: `${node.depth * 16 + 6}px` }}
            title={node.path}
            role={fileRowSelectable ? "button" : undefined}
            tabIndex={fileRowSelectable ? 0 : undefined}
            onClick={fileRowSelectable ? () => onSelectFile?.(node.path) : undefined}
            onContextMenu={(e) => workspaceId && file && showFileMenu(e, file)}
            onKeyDown={
              fileRowSelectable
                ? (event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectFile?.(node.path);
                    }
                  }
                : undefined
            }
          >
            <div className="diff-file">
              <div className="diff-path">
                <span className="diff-name">
                  <span className="diff-name-core">
                    <span className="diff-name-base">{base}</span>
                    {extension && (
                      <span className="diff-name-ext">.{extension}</span>
                    )}
                  </span>
                  <span
                    className={`diff-status-inline ${statusClass}`}
                    aria-label={getStatusAriaLabel(node.fileData.status)}
                  >
                    {statusSymbol}
                  </span>
                </span>
              </div>
            </div>
            {workspaceId && file && (
              <div className="git-file-actions" onClick={(e) => e.stopPropagation()}>
                {file.staged ? (
                  <button
                    type="button"
                    className="git-file-action-button"
                    onClick={(e) => handleUnstage(file.path, e)}
                    disabled={ipcBusy}
                    title="Unstage"
                  >
                    <MinusIcon />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="git-file-action-button"
                    onClick={(e) => handleStage(file.path, e)}
                    disabled={ipcBusy}
                    title="Stage"
                  >
                    <PlusIcon />
                  </button>
                )}
                {(file.status === "M" || file.status === "A" || file.status === "D") && (
                  <button
                    type="button"
                    className="git-file-action-button git-file-action-discard"
                    onClick={(e) => handleDiscard(file.path, e)}
                    disabled={ipcBusy}
                    title="Discard changes"
                  >
                    ×
                  </button>
                )}
              </div>
            )}
            <span className="diff-counts-inline">
              <span className="diff-add">+{node.fileData.additions}</span>
              <span className="diff-sep">/</span>
              <span className="diff-del">-{node.fileData.deletions}</span>
            </span>
          </div>
        );
      } else {
        const isExpanded = expandedFolders.has(node.path);
        const childrenArray = Array.isArray(node.children) ? node.children : [];
        const hasChildren = childrenArray.length > 0;
        
        // Check if folder has files that can be staged/unstaged
        const folderFiles = isStaged
          ? getFilesInFolder(node.path, stagedFiles)
          : getFilesInFolder(node.path, unstagedFiles);
        const hasActionableFiles = folderFiles.length > 0;
        
        return (
          <div key={node.path}>
            <div
              className={`diff-tree-node diff-tree-folder ${hasChildren ? "" : "empty"}`}
              style={{ paddingLeft: `${node.depth * 16 + 6}px` }}
              role="button"
              tabIndex={hasChildren ? 0 : -1}
              onClick={() => hasChildren && toggleFolder(node.path)}
              onKeyDown={(event) => {
                if (hasChildren && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  toggleFolder(node.path);
                }
              }}
            >
              <span className="diff-tree-chevron" aria-hidden>
                {hasChildren ? (isExpanded ? <ChevronDownIcon /> : <ChevronRightIcon />) : null}
              </span>
              <span className="diff-tree-folder-name">{node.name}</span>
              {workspaceId && hasActionableFiles && (
                <div className="git-folder-actions" onClick={(e) => e.stopPropagation()}>
                  {isStaged ? (
                    <button
                      type="button"
                      className="git-file-action-button"
                      onClick={(e) => handleUnstageFolder(node.path, e)}
                      disabled={ipcBusy}
                      title="Unstage folder"
                    >
                      <MinusIcon />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="git-file-action-button"
                      onClick={(e) => handleStageFolder(node.path, e)}
                      disabled={ipcBusy}
                      title="Stage folder"
                    >
                      <PlusIcon />
                    </button>
                  )}
                </div>
              )}
            </div>
            {hasChildren && isExpanded && (
              <div className="diff-tree-children">
                {renderTreeView(childrenArray, isStaged)}
              </div>
            )}
          </div>
        );
      }
    })
    .filter((item) => item != null) as React.JSX.Element[];
  }

  function renderFileList(fileList: GitDiffPanelProps["files"]) {
    if (fileList.length === 0) {
      return null;
    }
    return (
      <>
        {fileList.map((file) => {
          const { name } = splitPath(file.path);
          const { base, extension } = splitNameAndExtension(name);
          const isSelected = Boolean(onSelectFile) && file.path === selectedPath;
          const statusSymbol = getStatusSymbol(file.status);
          const statusClass = getStatusClass(file.status);
          return (
            <div
              key={file.path}
              className={`diff-row ${isSelected ? "active" : ""} ${file.staged ? "staged" : ""}`}
              title={file.path}
              role={fileRowSelectable ? "button" : undefined}
              tabIndex={fileRowSelectable ? 0 : undefined}
              onClick={fileRowSelectable ? () => onSelectFile?.(file.path) : undefined}
              onContextMenu={(e) => workspaceId && showFileMenu(e, file)}
              onKeyDown={
                fileRowSelectable
                  ? (event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectFile?.(file.path);
                      }
                    }
                  : undefined
              }
            >
              <div className="diff-file">
                <div className="diff-path">
                  <span className="diff-name">
                    <span className="diff-name-core">
                      <span className="diff-name-base">{base}</span>
                      {extension && (
                        <span className="diff-name-ext">.{extension}</span>
                      )}
                    </span>
                    <span
                      className={`diff-status-inline ${statusClass}`}
                      aria-label={getStatusAriaLabel(file.status)}
                    >
                      {statusSymbol}
                    </span>
                  </span>
                </div>
              </div>
              {workspaceId && (
                <div className="git-file-actions" onClick={(e) => e.stopPropagation()}>
                  {file.staged ? (
                    <button
                      type="button"
                      className="git-file-action-button"
                      onClick={(e) => handleUnstage(file.path, e)}
                      disabled={ipcBusy}
                      title="Unstage"
                    >
                      <MinusIcon />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="git-file-action-button"
                      onClick={(e) => handleStage(file.path, e)}
                      disabled={ipcBusy}
                      title="Stage"
                    >
                      <PlusIcon />
                    </button>
                  )}
                  {(file.status === "M" || file.status === "A" || file.status === "D") && (
                    <button
                      type="button"
                      className="git-file-action-button git-file-action-discard"
                      onClick={(e) => handleDiscard(file.path, e)}
                      disabled={ipcBusy}
                      title="Discard changes"
                    >
                      ×
                    </button>
                  )}
                </div>
              )}
              <span className="diff-counts-inline">
                <span className="diff-add">+{file.additions}</span>
                <span className="diff-sep">/</span>
                <span className="diff-del">-{file.deletions}</span>
              </span>
            </div>
          );
        })}
      </>
    );
  }

  const canRefresh = Boolean(workspaceId && (onRefresh || onRefreshLog));
  const branchToolbarInfo = (
    <div className="git-panel-branch-info">
      <span className="diff-branch-icon" aria-hidden>
        <GitBranchIcon />
      </span>
      <span className="diff-branch">{branchName || "unknown"}</span>
    </div>
  );

  const refreshButton = canRefresh ? (
    <button
      type="button"
      className="git-panel-refresh git-panel-refresh--compact"
      onClick={() => {
        onRefresh?.();
        onRefreshLog?.();
      }}
      disabled={mode === "log" && (logLoading || logLoadingMore)}
      title="Refresh working tree, branch info, and commit history"
      aria-label="Refresh working tree, branch info, and commit history"
    >
      <span className="git-panel-refresh-icon" aria-hidden>
        <RefreshCwIcon />
      </span>
    </button>
  ) : null;

  const filesChangedPhrase =
    files.length > 0
      ? `${files.length} file${files.length === 1 ? "" : "s"} changed`
      : "";

  const fileCountLabel = filesChangedPhrase
    ? filesChangedPhrase
    : hideModeToggle
      ? ""
      : "Working tree clean";

  const viewModeToggle = (
    <div className="git-panel-toggle git-panel-view-toggle" role="tablist" aria-label="View mode">
      <button
        type="button"
        role="tab"
        aria-selected={viewMode === "list"}
        className={viewMode === "list" ? "active" : ""}
        onClick={() => setViewMode("list")}
        title="List view"
      >
        <span className="diff-view-icon">
          <ListTextIcon />
        </span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={viewMode === "tree"}
        className={viewMode === "tree" ? "active" : ""}
        onClick={() => setViewMode("tree")}
        title="Tree view"
      >
        <span className="diff-view-icon">
          <ListTreeIcon />
        </span>
      </button>
    </div>
  );

  return (
    <div
      className="diff-panel"
      role={hideModeToggle ? undefined : "region"}
      aria-label={hideModeToggle ? undefined : "Working tree and history"}
    >
      {!hideModeToggle ? (
        <div className="git-panel-header">
          <div className="git-panel-header-top">
            <div className="git-panel-toggle" role="tablist" aria-label="Git panel">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "diff"}
                className={mode === "diff" ? "active" : ""}
                onClick={() => onModeChange("diff")}
              >
                Diff
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "log"}
                className={mode === "log" ? "active" : ""}
                onClick={() => onModeChange("log")}
              >
                Commits
              </button>
            </div>
            {branchToolbarInfo}
            {mode === "log" ? (
              <div className="git-panel-header-meta">
                <div className="diff-file-count">{logCountLabel}</div>
                {refreshButton}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {mode === "diff" && workspaceId && (hasStagedFiles || hasRemote) && (
        <div className="git-commit-section">
          {hasStagedFiles && (
            <div className="git-commit-input-wrapper">
              <textarea
                className="git-commit-input"
                placeholder="Message (⌘+Enter to commit)…"
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    if (commitMessage.trim() && hasStagedFiles) {
                      void handleCommit();
                    }
                  }
                }}
                disabled={ipcBusy}
                rows={2}
              />
            </div>
          )}
          <div className="git-actions">
            <div className="git-actions-sync" role="toolbar" aria-label="Commit or sync with remote">
            {(() => {
              // Like VS Code / Cursor: one primary action — Commit when there is staged work, else remote Sync / Publish.
              const hasCommits = logHasMore || logEntries.length > 0;
              const syncHelp =
                "Pull then push to match the remote when a fast-forward is possible. Use a terminal if a merge is required.";

              if (hasStagedFiles) {
                const canCommit = Boolean(commitMessage.trim());
                return (
                  <button
                    type="button"
                    className="git-sync-button git-sync-button-primary"
                    onClick={() => {
                      void handleCommit();
                    }}
                    disabled={ipcBusy || !canCommit}
                    title={
                      canCommit
                        ? "Commit staged changes (⌘+Enter)"
                        : "Enter a commit message (⌘+Enter)"
                    }
                    aria-busy={ipcBusy}
                  >
                    <span className="git-sync-icon">
                      <CheckIcon />
                    </span>
                    <span>Commit</span>
                  </button>
                );
              }

              if (behind > 0 && ahead > 0) {
                return (
                  <button
                    type="button"
                    className="git-sync-button"
                    onClick={handleSync}
                    disabled={ipcBusy || !hasRemote}
                    title={`${behind} behind, ${ahead} ahead — ${syncHelp}`}
                    aria-busy={ipcBusy}
                  >
                    <span className="git-sync-icon">
                      <SyncIcon />
                    </span>
                    <span>Sync</span>
                    <span className="git-sync-badge git-sync-badge-down">{behind}</span>
                    <span className="git-sync-badge git-sync-badge-up">{ahead}</span>
                  </button>
                );
              }

              if (behind > 0) {
                return (
                  <button
                    type="button"
                    className="git-sync-button"
                    onClick={handleSync}
                    disabled={ipcBusy || !hasRemote}
                    title={`${behind} commit${behind === 1 ? "" : "s"} behind — ${syncHelp}`}
                    aria-busy={ipcBusy}
                  >
                    <span className="git-sync-icon">
                      <ArrowDownIcon />
                    </span>
                    <span>Sync</span>
                    <span className="git-sync-badge git-sync-badge-down">{behind}</span>
                  </button>
                );
              }

              if (ahead > 0 && hasUpstream) {
                return (
                  <button
                    type="button"
                    className="git-sync-button"
                    onClick={handleSync}
                    disabled={ipcBusy || !hasRemote}
                    title={`${ahead} commit${ahead === 1 ? "" : "s"} ahead — ${syncHelp}`}
                    aria-busy={ipcBusy}
                  >
                    <span className="git-sync-icon">
                      <ArrowUpIcon />
                    </span>
                    <span>Sync</span>
                    <span className="git-sync-badge git-sync-badge-up">{ahead}</span>
                  </button>
                );
              }

              if (!hasUpstream && hasCommits && hasRemote) {
                return (
                  <button
                    type="button"
                    className="git-sync-button"
                    onClick={handlePublish}
                    disabled={ipcBusy || !hasRemote || !branchName}
                    title="Set upstream and push this branch to the remote"
                    aria-busy={ipcBusy}
                  >
                    <span className="git-sync-icon">
                      <CloudUploadIcon />
                    </span>
                    <span>Publish Branch</span>
                  </button>
                );
              }

              if (hasRemote && hasUpstream && behind === 0 && ahead === 0) {
                return (
                  <p className="git-sync-idle" role="status" title="Local branch matches the remote">
                    Up to date
                  </p>
                );
              }

              if (!hasUpstream && !hasCommits && hasRemote) {
                return (
                  <p className="git-sync-idle" role="status" title="Commit first, then you can publish the branch">
                    No commits to publish
                  </p>
                );
              }

              return null;
            })()}
            </div>
          </div>
        </div>
      )}
      {mode === "log" && hideModeToggle && (
        <div className="diff-view-controls diff-view-controls--embed-branch">
          <div className="diff-view-controls-start">{branchToolbarInfo}</div>
          <div className="diff-view-controls-end">
            <div className="diff-file-count">{logCountLabel}</div>
            {refreshButton}
          </div>
        </div>
      )}
      {mode === "diff" && (
        <div
          className={`diff-view-controls${hideModeToggle ? " diff-view-controls--embed-branch" : ""}`}
        >
          {hideModeToggle ? <div className="diff-view-controls-start">{branchToolbarInfo}</div> : null}
          {hideModeToggle ? (
            <div className="diff-view-controls-end">
              {files.length > 0 ? (
                <div
                  className="diff-file-count diff-file-count--delta"
                  title={filesChangedPhrase}
                  aria-label={filesChangedPhrase}
                >
                  <span className="diff-file-count__delta" aria-hidden>
                    △
                  </span>
                  <span className="diff-file-count__n">{files.length}</span>
                </div>
              ) : null}
              {refreshButton}
              {viewModeToggle}
            </div>
          ) : (
            <>
              <div className="diff-file-count">{fileCountLabel}</div>
              <div className="diff-view-controls-end">
                {refreshButton}
                {viewModeToggle}
              </div>
            </>
          )}
        </div>
      )}
      {mode === "diff" && operationError ? (
        <div
          className="diff-error diff-error--toolbar-adjacent"
          role="status"
          aria-live="polite"
        >
          {operationError}
        </div>
      ) : null}
      {mode === "diff" ? (
        <div
          className={`git-diff-body${onSelectFile ? " git-diff-body--split" : ""}`}
        >
          <div className="git-diff-file-list-column">
            {viewMode === "list" ? (
              <div className="diff-list">
                {error && <div className="diff-error">{error}</div>}
                {!error && !files.length && (
                  <div className="diff-empty">No changes detected.</div>
                )}
                {!error && files.length > 0 && (
                  <>
                    {hasStagedFiles && (
                      <>
                        {renderSectionHeader(
                          "Staged Changes",
                          stagedFiles.length,
                          stagedTotals.additions,
                          stagedTotals.deletions,
                          handleUnstageAll,
                          <MinusIcon />,
                          !hasStagedFiles,
                          "Unstage All",
                        )}
                        <div className="diff-section-content">
                          {renderFileList(stagedFiles)}
                        </div>
                      </>
                    )}
                    {hasStagedFiles && hasUnstagedFiles && (
                      <div className="diff-section-divider" />
                    )}
                    {hasUnstagedFiles && (
                      <>
                        {renderSectionHeader(
                          "Unstaged Changes",
                          unstagedFiles.length,
                          unstagedTotals.additions,
                          unstagedTotals.deletions,
                          handleStageAll,
                          <PlusIcon />,
                          !hasUnstagedFiles,
                          "Stage All",
                        )}
                        <div className="diff-section-content">
                          {renderFileList(unstagedFiles)}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="diff-tree">
                {error && <div className="diff-error">{error}</div>}
                {!error && !files.length && (
                  <div className="diff-empty">No changes detected.</div>
                )}
                {!error && files.length > 0 && (
                  <>
                    {hasStagedFiles && (
                      <>
                        {renderSectionHeader(
                          "Staged Changes",
                          stagedFiles.length,
                          stagedTotals.additions,
                          stagedTotals.deletions,
                          handleUnstageAll,
                          <MinusIcon />,
                          !hasStagedFiles,
                          "Unstage All",
                        )}
                        <div className="diff-section-content">
                          {renderTreeView(stagedFileTree, true)}
                        </div>
                      </>
                    )}
                    {hasStagedFiles && hasUnstagedFiles && (
                      <div className="diff-section-divider" />
                    )}
                    {hasUnstagedFiles && (
                      <>
                        {renderSectionHeader(
                          "Unstaged Changes",
                          unstagedFiles.length,
                          unstagedTotals.additions,
                          unstagedTotals.deletions,
                          handleStageAll,
                          <PlusIcon />,
                          !hasUnstagedFiles,
                          "Stage All",
                        )}
                        <div className="diff-section-content">
                          {renderTreeView(unstagedFileTree, false)}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          {onSelectFile ? (
            <div
              className="git-diff-preview-column"
              aria-label="Selected file patch"
            >
              {!selectedPath ? (
                <div className="git-file-diff-preview-empty">
                  Select a file to preview the patch.
                </div>
              ) : (
                <>
                  <div
                    className="git-file-diff-preview-path"
                    title={selectedPath}
                  >
                    {selectedPath}
                  </div>
                  {fileDiffLoading ? (
                    <div className="git-file-diff-preview-loading diff-viewer-loading">
                      <CaretDotLoader
                        layout="block"
                        size="md"
                        label="Loading diff…"
                        className="caret-dot-loader--hero"
                      />
                    </div>
                  ) : fileDiffError ? (
                    <div className="diff-error git-file-diff-preview-error" role="alert">
                      {fileDiffError}
                    </div>
                  ) : (
                    <pre
                      className="git-file-diff-pre"
                      tabIndex={0}
                    >
                      {fileDiffText ?? ""}
                    </pre>
                  )}
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : (
        <div
          ref={logListRef}
          className="git-log-list"
          aria-label="Commit history"
          aria-busy={logLoading || logLoadingMore}
        >
          {logError && <div className="diff-error">{logError}</div>}
          {!logError && logLoading && !logEntries.length && (
            <div className="diff-viewer-loading">
              <CaretDotLoader
                layout="block"
                size="md"
                label="Loading commits…"
                className="caret-dot-loader--hero"
              />
            </div>
          )}
          {!logError && !logLoading && !logEntries.length && (
            <div className="diff-empty">No commits yet.</div>
          )}
          {logEntries.map((entry) => (
            <div
              key={entry.sha}
              className="git-log-entry"
              onContextMenu={(event) => showLogMenu(event, entry)}
            >
              <div className="git-log-summary">{entry.summary || "No message"}</div>
              <div className="git-log-meta">
                {githubBaseUrl ? (
                  <a
                    className="git-log-github-link"
                    href={`${githubBaseUrl}/commit/${entry.sha}`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void openUrl(`${githubBaseUrl}/commit/${entry.sha}`);
                    }}
                    aria-label={`View commit ${entry.sha.slice(0, 7)} on GitHub`}
                  >
                    <span className="git-log-sha-text">{entry.sha.slice(0, 7)}</span>
                    <span className="git-log-external-icon-wrap" aria-hidden>
                      <ExternalLinkIcon />
                    </span>
                  </a>
                ) : (
                  <span className="git-log-sha">{entry.sha.slice(0, 7)}</span>
                )}
                <span className="git-log-sep">·</span>
                <span className="git-log-author">
                  {entry.author || "Unknown"}
                </span>
                <span className="git-log-sep">·</span>
                <span className="git-log-date">
                  {new Date(entry.timestamp * 1000).toLocaleDateString()}
                </span>
              </div>
            </div>
          ))}
          {!logError && logLoadingMore ? (
            <div className="git-log-load-more" role="status" aria-live="polite">
              <CaretDotLoader size="sm" label="Loading older commits…" />
            </div>
          ) : null}
          {logHasMore ? (
            <div
              ref={logSentinelRef}
              className="git-log-sentinel"
              aria-hidden
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

export const GitDiffPanel = memo(GitDiffPanelInner);
