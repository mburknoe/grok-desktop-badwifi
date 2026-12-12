// F-060: what the review pane remembers while the app runs, and its file work.
// Comments, "kept" marks and originals are in memory only.
import { invoke } from "@tauri-apps/api/core";
import { matchEol, reverseEdits, type FileEntry, type LineComment } from "./changes";

export interface FileRead {
  content: string | null;
  git: string | null;
  tracked: boolean;
}

export interface Resolved {
  /** Where `original` comes from: the agent's recorded text, git, or nowhere. */
  source: "session" | "git" | "none";
  original: string | null;
  current: string | null;
  /** The recorded edits no longer fit the file: `original` is the one found earlier. */
  stale: boolean;
}

/**
 * The file before the session and now. Recorded text wins, because git would
 * also drop uncommitted work from before the session.
 */
export function resolveFile(entry: FileEntry, read: FileRead, earlier?: { original: string | null }): Resolved {
  const current = read.content;
  const git: Resolved | null =
    read.git === null ? null : { source: "git", original: matchEol(read.git, current), current, stale: false };
  const none: Resolved = { source: "none", original: null, current, stale: false };
  if (!entry.edits.length) return git ?? none;
  const found = reverseEdits(current, entry.edits);
  // "New file" for one git already tracks means the agent overwrote it.
  if (found.ok && !(found.original === null && read.tracked)) {
    return { source: "session", original: found.original, current, stale: false };
  }
  if (!found.ok && earlier) return { source: "session", original: earlier.original, current, stale: true };
  return git ?? none;
}

/** What the confirm box says before a file is reverted. */
export function revertWarning(path: string, file: Resolved): string {
  if (file.source === "git") {
    return `Restore ${path} with git? Every uncommitted change in it is lost, including changes made before this session.`;
  }
  if (file.original === null) return `Delete ${path}? The agent created it in this session.`;
  const lost = file.stale ? " It changed after the agent's edits; those later changes are lost too." : "";
  return `Restore ${path} to how it was before this session's changes?${lost}`;
}

const originals = new Map<string, { original: string | null }>();

export async function loadFile(session: string, entry: FileEntry): Promise<Resolved> {
  const read = await invoke<FileRead>("review_read", { session, path: entry.path });
  const key = `${session}\0${entry.path}`;
  const file = resolveFile(entry, read, originals.get(key));
  if (file.source === "session") originals.set(key, { original: file.original });
  return file;
}

export async function revertFile(session: string, path: string, file: Resolved): Promise<void> {
  if (file.source === "git") await invoke("review_git_restore", { session, path, expected: file.current });
  else if (file.source === "session") await writeFile(session, path, file.current, file.original);
}

export async function writeFile(session: string, path: string, expected: string | null, content: string | null): Promise<void> {
  await invoke("review_write", { session, path, expected, content });
}

export const review = $state({
  open: false,
  /** The file to scroll to; `ask` changes each time, so asking twice works. */
  focus: "",
  ask: 0,
});

const comments = $state<Record<string, LineComment[]>>({});
/** Per session: path to the file's version when it was marked. */
const kept = $state<Record<string, Record<string, number>>>({});

export function openReview(path = ""): void {
  review.open = true;
  review.focus = path;
  review.ask += 1;
}

export function closeReview(): void {
  review.open = false;
}

export const commentsOf = (session: string): LineComment[] => comments[session] ?? [];

export function addComment(session: string, comment: LineComment): void {
  const rest = commentsOf(session).filter(
    (c) => !(c.path === comment.path && c.line === comment.line && c.removed === comment.removed),
  );
  comments[session] = comment.text.trim() ? [...rest, comment] : rest;
}

export function dropComments(session: string, sent: readonly LineComment[]): void {
  comments[session] = commentsOf(session).filter((c) => !sent.includes(c));
}

export const isKept = (session: string, entry: FileEntry): boolean => kept[session]?.[entry.path] === entry.version;

export function keep(session: string, entries: readonly FileEntry[], on = true): void {
  const marks = { ...kept[session] };
  for (const entry of entries) {
    if (on) marks[entry.path] = entry.version;
    else delete marks[entry.path];
  }
  kept[session] = marks;
}
