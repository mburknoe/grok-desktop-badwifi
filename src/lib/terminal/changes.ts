// F-060: the file changes of a session, read from its tool calls, and the pure
// text work of the review pane: undoing the recorded edits, reverting one hunk,
// and writing the line comments as one prompt. No Tauri, no DOM.
import type { DiffLine } from "./diff.ts";
import type { Block } from "./protocol.ts";
import { addChanges, type FileChange } from "./toolChanges.ts";
import { toolStatus } from "./toolCard.ts";

/** One `diff` part of a tool call. The text is kept in memory only, never saved. */
export interface ToolEdit {
  path: string;
  /** Null when the agent says the file is new. */
  oldText: string | null;
  newText: string;
}

/** Longest side kept. Beyond it the file is listed but only git can revert it. */
const TEXT_CAP = 2_000_000;
const REDACTED = "[redacted]";

export function editsFrom(content: unknown): ToolEdit[] {
  if (!Array.isArray(content)) return [];
  const edits: ToolEdit[] = [];
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const { type, path, oldText, newText } = part as Record<string, unknown>;
    if (type !== "diff" || typeof path !== "string" || !path || typeof newText !== "string") continue;
    const before = typeof oldText === "string" ? oldText : null;
    if (newText.length > TEXT_CAP || (before?.length ?? 0) > TEXT_CAP) continue;
    edits.push({ path, oldText: before, newText });
  }
  return edits;
}

/** Files an edit, delete or move tool says it works on. */
export function touchedFrom(kind: string, locations: unknown): string[] {
  if (!["edit", "delete", "move"].includes(kind) || !Array.isArray(locations)) return [];
  return locations
    .map((location) => (location as { path?: unknown } | null)?.path)
    .filter((path): path is string => typeof path === "string" && !!path);
}

/** `path` under `cwd` as a relative path. `outside` when it is not under it. Rust checks again. */
export function relPath(cwd: string, path: string): { path: string; outside: boolean } {
  const slash = (text: string) => text.replace(/\\/g, "/");
  const root = slash(cwd).replace(/\/+$/, "");
  let rest = slash(path);
  if (rest.startsWith(`${root}/`)) rest = rest.slice(root.length + 1);
  const absolute = rest.startsWith("/") || /^[a-z]:\//i.test(rest);
  rest = rest.replace(/^(\.\/)+/, "");
  return { path: rest, outside: absolute || rest.split("/").includes("..") };
}

export interface FileEntry {
  path: string;
  outside: boolean;
  /** Edits of finished tool calls, oldest first. */
  edits: ToolEdit[];
  /** From the agent's diffs. Null when it sent none, or too large to compare. */
  added: number | null;
  removed: number | null;
  /** A tool call on it has not finished. */
  writing: boolean;
  /** Grows with every change, so "kept" lapses when the file changes again. */
  version: number;
}

/** One entry per file, in the order first changed. Failed calls change nothing. */
export function collectChanges(blocks: readonly Block[], cwd: string): FileEntry[] {
  const files = new Map<string, FileEntry>();
  const counts = new Map<string, FileChange>();
  for (const block of blocks) {
    if (block.kind !== "tool") continue;
    const tool = block.tool;
    const status = toolStatus(tool.status);
    if (status === "failed") continue;
    const entry = (raw: string): FileEntry => {
      const { path, outside } = relPath(cwd, raw);
      let found = files.get(path);
      if (!found) {
        found = { path, outside, edits: [], added: null, removed: null, writing: false, version: 0 };
        files.set(path, found);
      }
      return found;
    };
    const seen = new Set<FileEntry>();
    for (const change of tool.changes ?? []) {
      const file = entry(change.path);
      seen.add(file);
      addChanges(counts, [{ ...change, path: file.path }]);
    }
    for (const edit of tool.edits ?? []) {
      const file = entry(edit.path);
      seen.add(file);
      if (status === "done") file.edits.push(edit);
    }
    for (const path of tool.touched ?? []) seen.add(entry(path));
    for (const file of seen) {
      file.version += status === "done" ? 2 : 1;
      if (status === "running") file.writing = true;
    }
  }
  return [...files.values()].map((file) => ({
    ...file,
    added: counts.get(file.path)?.added ?? null,
    removed: counts.get(file.path)?.removed ?? null,
  }));
}

export interface Totals {
  files: number;
  added: number;
  removed: number;
}

export function totals(files: readonly { added: number | null; removed: number | null }[]): Totals {
  return {
    files: files.length,
    added: files.reduce((sum, file) => sum + (file.added ?? 0), 0),
    removed: files.reduce((sum, file) => sum + (file.removed ?? 0), 0),
  };
}

export interface TurnSummary extends Totals {
  paths: string[];
  writing: boolean;
}

/** Per turn with changes, keyed by the key of the turn's last block. */
export function turnSummaries(blocks: readonly Block[], cwd: string): Map<string, TurnSummary> {
  const out = new Map<string, TurnSummary>();
  let start = 0;
  for (let i = 1; i <= blocks.length; i++) {
    const next = blocks[i];
    if (next && !(next.kind === "user" || (next.kind === "peer" && next.dir === "in"))) continue;
    const files = collectChanges(blocks.slice(start, i), cwd);
    if (files.length) {
      out.set(blocks[i - 1].key, {
        ...totals(files),
        paths: files.map((file) => file.path),
        writing: files.some((file) => file.writing),
      });
    }
    start = i;
  }
  return out;
}

/** Match the line endings of `like`, when the agent or git sent bare newlines. */
export function matchEol(text: string, like: string | null): string {
  return like?.includes("\r\n") && !text.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text;
}

/**
 * The file as it was before these edits, found by undoing them newest first on
 * what is on disk now. Not ok when any of them cannot be placed exactly: the
 * file changed since, the text appears twice, or the saved log hid it.
 * A null `original` means the file did not exist.
 */
export function reverseEdits(
  current: string | null,
  edits: readonly ToolEdit[],
): { ok: true; original: string | null } | { ok: false } {
  let text = current;
  for (let i = edits.length - 1; i >= 0; i--) {
    const edit = edits[i];
    if (edit.oldText === REDACTED || edit.newText === REDACTED) return { ok: false };
    const after = matchEol(edit.newText, text);
    const before = edit.oldText === null ? null : matchEol(edit.oldText, text);
    if (text === null) {
      // Deleted since. Only an edit that emptied it explains that.
      if (after !== "" || before === null) return { ok: false };
      text = before;
    } else if (text === after) {
      text = before;
    } else if (before !== null && after !== "") {
      const at = text.indexOf(after);
      if (at < 0 || text.indexOf(after, at + 1) >= 0) return { ok: false };
      text = text.slice(0, at) + before + text.slice(at + after.length);
    } else {
      return { ok: false };
    }
  }
  return { ok: true, original: text };
}

/** `current` with one hunk of the original-to-current diff put back. */
export function revertHunk(original: string, current: string, hunk: readonly DiffLine[]): string {
  // Each line keeps its own ending.
  const split = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const range = (side: "old" | "new") => {
    const numbers = hunk.map((line) => line[side]).filter((n): n is number => n !== null);
    // No lines on a side only happens when that whole side is empty.
    return { from: numbers.length ? numbers[0] - 1 : 0, count: numbers.length };
  };
  const old = range("old");
  const now = range("new");
  const lines = split(current);
  lines.splice(now.from, now.count, ...split(original).slice(old.from, old.from + old.count));
  return lines.join("");
}

export interface LineComment {
  path: string;
  line: number;
  /** The line exists only in the old file. */
  removed: boolean;
  text: string;
}

export function formatComments(comments: readonly LineComment[]): string {
  const sorted = [...comments].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  const items = sorted.map((c) => `${c.path}:${c.line}${c.removed ? " (removed line)" : ""}: ${c.text.trim().replace(/\n/g, "\n  ")}`);
  return `Review comments on your changes:\n\n${items.join("\n")}`;
}
