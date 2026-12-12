// F-058: which session changes are worth a notification, what it says, and what
// is switched off. No Tauri imports: the rules are tested on their own.
import { hideAgentTags } from "../markdown";
import { scrub, type Block } from "./protocol";
import type { Status } from "./status";
import type { Phase } from "./session";

export type NotifyKind = "needs" | "done" | "error";

export const NOTIFY_LABEL: Record<NotifyKind, string> = { needs: "Needs input", done: "Done", error: "Stopped" };

/** What the rules look at, for one session. */
export interface Subject {
  id: string;
  phase: Phase;
  status: Status;
  /** One key per open question: an agent permission or another session's ask. */
  pending: readonly string[];
}

export type Memory = ReadonlyMap<string, Subject>;

export interface NotifyEvent {
  id: string;
  kind: NotifyKind;
  /** For `needs`: the question this is about. */
  key: string;
}

/**
 * Compare with what was seen last. A session seen for the first time is only
 * remembered, so restoring saved sessions and their logs says nothing.
 */
export function evaluate(memory: Memory, subjects: readonly Subject[]): { memory: Memory; events: NotifyEvent[] } {
  const next = new Map<string, Subject>();
  const events: NotifyEvent[] = [];
  for (const subject of subjects) {
    next.set(subject.id, subject);
    const before = memory.get(subject.id);
    if (!before) continue;
    const { id } = subject;
    const asked = subject.pending.find((key) => !before.pending.includes(key));
    if (asked) events.push({ id, kind: "needs", key: asked });
    else if (subject.pending.length) continue;
    else if (subject.status === "error") {
      if (before.status !== "error") events.push({ id, kind: "error", key: "" });
    } else if (before.phase === "busy" && subject.phase === "ready") events.push({ id, kind: "done", key: "" });
  }
  return { memory: next, events };
}

const LINE_CAP = 160;

/** The first line with words in it, without Markdown marks. Scrubbed as a whole first. */
export function firstLine(text: string): string {
  const line =
    scrub(text)
      .split("\n")
      .map((part) =>
        part
          .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/, "")
          .replace(/\*\*|__|`/g, "")
          .replace(/[\u0000-\u001f\u007f]+/g, " ")
          .trim(),
      )
      .find((part) => part && !/^[-=*_|~]+$/.test(part)) ?? "";
  return line.length > LINE_CAP ? line.slice(0, LINE_CAP) + "…" : line;
}

/** The answer of the last turn. Tool calls and their output are never read. */
function lastAnswer(blocks: readonly Block[]): string {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (block.kind === "user" || (block.kind === "peer" && block.dir === "in")) break;
    if (block.kind === "agent") {
      const line = firstLine(hideAgentTags(block.text));
      if (line) return line;
    }
  }
  return "";
}

/** The one line of a notification. `question` is the permission title or the ask. */
export function noticeLine(kind: NotifyKind, session: { blocks: readonly Block[]; note: string }, question = ""): string {
  if (kind === "needs") return firstLine(question) || "Waiting for your answer";
  if (kind === "error") return firstLine(session.note) || "The agent stopped";
  return lastAnswer(session.blocks) || "Finished";
}

const ON_KEY = "grok-desktop.notify";
const MUTED_KEY = "grok-desktop.notify-muted";
const listeners = new Set<() => void>();

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // It holds until the app closes only if it can be stored.
  }
  for (const listener of listeners) listener();
}

export function watchNotifyPrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** On unless switched off. */
export function notifyOn(): boolean {
  try {
    return localStorage.getItem(ON_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setNotifyOn(on: boolean): void {
  write(ON_KEY, on ? "on" : "off");
}

export function mutedSessions(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MUTED_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function isMuted(id: string): boolean {
  return mutedSessions().includes(id);
}

export function setMuted(id: string, muted: boolean): void {
  const others = mutedSessions().filter((other) => other !== id);
  write(MUTED_KEY, JSON.stringify((muted ? [...others, id] : others).slice(-200)));
}
