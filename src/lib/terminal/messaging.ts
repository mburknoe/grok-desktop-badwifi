// Sessions talking to each other (F-042): what the hub reports (queues, chains,
// open questions) and the commands a person can give. The hub decides; this
// only shows. Not logged, and it never carries a token or a grant pair.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface Peer {
  id: string;
  name: string;
}

export interface Chain {
  id: string;
  hops: number;
  limit: number;
  paused: boolean;
  sessions: string[];
}

export interface Ask {
  id: number;
  action: "message" | "read";
  from: Peer;
  to: Peer;
  /** One plain line of the incoming message (about 120 characters). Absent for reads. */
  preview?: string | null;
}

export interface Messaging {
  enabled: boolean;
  hopLimit: number;
  chains: Chain[];
  /** Messages waiting for each session. */
  queued: Record<string, number>;
  asks: Ask[];
  /** Sessions with an "Always" permission to or from them. */
  revocable: string[];
  /** Sessions holding a person's prompt ahead of the queue. */
  next: string[];
}

export type Choice = "once" | "always" | "deny";

export const MAX_HOPS = 32;
export const CONTINUE_HOPS = 8;

export const EMPTY: Messaging = { enabled: true, hopLimit: 8, chains: [], queued: {}, asks: [], revocable: [], next: [] };

let current: Messaging = EMPTY;
const listeners = new Set<() => void>();
let started = false;
/** A live update beats the reply to the first read. */
let heard = false;

function set(value: unknown): void {
  if (!value || typeof value !== "object") return;
  current = { ...EMPTY, ...(value as Partial<Messaging>) };
  for (const listener of listeners) listener();
}

export function messaging(): Messaging {
  return current;
}

export function watchMessaging(listener: () => void): () => void {
  listeners.add(listener);
  void init();
  return () => listeners.delete(listener);
}

async function init(): Promise<void> {
  if (started) return;
  started = true;
  try {
    await listen("hub-messaging", (event) => {
      heard = true;
      set(event.payload);
    });
    const first = await invoke("messaging_state");
    if (!heard) set(first);
  } catch {
    // Outside the shell there is nothing to show.
    started = false;
  }
}

async function command(name: string, args: Record<string, unknown> = {}): Promise<void> {
  try {
    await invoke(name, args);
  } catch (error) {
    console.warn(`${name} failed:`, error);
  }
}

export const answerAsk = (ask: number, choice: Choice) => command("messaging_answer", { ask, choice });
export const stopChain = (chain: string) => command("chain_stop", { chain });
export const continueChain = (chain: string) => command("chain_continue", { chain });
export const stopAll = () => command("chain_stop_all");
export const revoke = (session: string) => command("messaging_revoke", { session });

export function saveMessaging(enabled: boolean, hopLimit: number): Promise<void> {
  const limit = Math.min(MAX_HOPS, Math.max(1, Math.round(hopLimit)));
  set({ ...current, enabled, hopLimit: limit });
  return command("messaging_set", { enabled, hopLimit: limit });
}

/** Sessions whose row gets the link glyph. */
export function linked(state: Messaging): Set<string> {
  return new Set(state.chains.flatMap((chain) => chain.sessions));
}

export function askText(ask: Ask): string {
  return `${ask.from.name} wants to ${ask.action === "read" ? "read" : "message"} ${ask.to.name}`;
}

export function chainText(chain: Chain): string {
  if (chain.paused) return `Agents exchanged ${chain.hops} ${chain.hops === 1 ? "message" : "messages"}`;
  const count = chain.sessions.length;
  return `${count} agents talking · hop ${chain.hops}/${chain.limit}`;
}
