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
