/**
 * Latest terminal usage for F-003.
 * Call `getTerminalUsage()` or `subscribeTerminalUsage()`. This is not the bar.
 * Figures come from ACP (`session/prompt` `_meta.usage` and usage updates).
 * Null fields were absent. Never invented.
 */
import type { UsageSnapshot } from "./protocol";

export type { UsageSnapshot };

export interface TerminalUsage extends UsageSnapshot {
  sessionId: string | null;
}

type Listener = (usage: TerminalUsage | null) => void;

let current: TerminalUsage | null = null;
const listeners = new Set<Listener>();

export function getTerminalUsage(): TerminalUsage | null {
  return current;
}

export function setTerminalUsage(usage: TerminalUsage | null): void {
  current = usage;
  for (const listener of listeners) listener(usage);
}

export function subscribeTerminalUsage(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const TOKEN_FIELDS = ["inputTokens", "outputTokens", "totalTokens", "cachedReadTokens", "reasoningTokens", "costUsdTicks"] as const;

/**
 * F-063: a session's usage after one more report. A usage_update only knows the
 * context and a prompt result only knows the turn, so neither erases the other.
 * Token counts move as one set, so figures of two turns are never mixed.
 */
export function mergeUsage(before: UsageSnapshot | null | undefined, next: UsageSnapshot): UsageSnapshot {
  if (!before) return next;
  const out: UsageSnapshot = { ...next, used: next.used ?? before.used, size: next.size ?? before.size };
  if (TOKEN_FIELDS.every((field) => next[field] === null)) {
    for (const field of TOKEN_FIELDS) out[field] = before[field];
  }
  const cost = next.cost ?? before.cost;
  if (cost) out.cost = cost;
  return out;
}

export const COMPACT_AT = 80;
export const FULL_AT = 95;

export interface ContextMeter {
  used: number;
  size: number;
  percent: number;
  level: "ok" | "warn" | "danger";
}

/** F-063: how full the context is. Null unless the agent said both how much and of what. */
export function contextMeter(usage: UsageSnapshot | null | undefined): ContextMeter | null {
  const used = usage?.used;
  const size = usage?.size;
  if (typeof used !== "number" || typeof size !== "number" || !Number.isFinite(used) || !Number.isFinite(size) || used < 0 || size <= 0) return null;
  const percent = Math.round((used / size) * 100);
  return { used, size, percent, level: percent >= FULL_AT ? "danger" : percent >= COMPACT_AT ? "warn" : "ok" };
}
