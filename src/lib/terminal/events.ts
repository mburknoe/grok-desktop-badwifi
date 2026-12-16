// What a hub event means for a session's transcript. Pure, and the same code for
// the live stream and for replaying the log, so the two cannot disagree.
import { parseCommands } from "./commands";
import { parseConfig } from "./config";
import { reduceUpdate, scrub, usageFromValue, type Block, type UsageSnapshot } from "./protocol";
import { mergeUsage } from "./usage";
import { CONTINUED_NOTE, DEFAULT_TITLE, isBlock, isContinuation, mergeReplay, titleFrom, wasContinued, type Session } from "./session";

export interface HubEvent {
  v: number;
  seq: number;
  ts: number;
  session: string;
  kind: string;
  chain?: string;
  data: Record<string, unknown>;
}

/** Updates an agent replays during `session/load`, held until the load succeeds. */
export interface Replay {
  blocks: Block[];
  keys: { n: number };
}

export interface Applied {
  session: Session;
  usage: UsageSnapshot | null;
}

/** F-081: agent, hop and limit from the structured event fields, each only when present. */
export function peerMeta(who: unknown, data: Record<string, unknown>): { agent?: string; hop?: number; limit?: number } {
  const meta: { agent?: string; hop?: number; limit?: number } = {};
  const agent = (who as { agent?: unknown } | undefined)?.agent;
  if (typeof agent === "string" && agent) meta.agent = agent;
  if (typeof data.hop === "number" && Number.isFinite(data.hop)) meta.hop = data.hop;
  if (typeof data.limit === "number" && Number.isFinite(data.limit)) meta.limit = data.limit;
  return meta;
}

/** `replays` carries load replays between calls. Anything unknown changes nothing. */
export function applyTranscript(session: Session, event: HubEvent, replays: Map<string, Replay>): Applied {
  const same: Applied = { session, usage: null };
  const data = event.data ?? {};
  if (event.kind === "session.state") {
    // A new start throws away a replay that never finished.
    if (data.state === "starting") replays.delete(session.id);
    // F-056: a new process says again what it offers.
    if (data.state === "starting" && (session.config?.length || session.commands?.length))
      return { session: { ...session, config: [], commands: [] }, usage: null };
    return same;
  }
  const add = (dir: "out" | "reply" | "denied", who: unknown, text: unknown): Applied => {
    const name = (who as { name?: unknown } | undefined)?.name;
    if (typeof name !== "string" || typeof text !== "string") return same;
    const keys = session.keys + 1;
    const block: Block = { key: `p${keys}`, kind: "peer", dir, name, text, ...peerMeta(who, data) };
    return { session: { ...session, keys, blocks: [...session.blocks, block] }, usage: null };
  };
  // F-042. The target's own view of a message is its "prompt" update.
  if (event.kind === "message.delivered") {
    const from = data.from as { id?: unknown } | undefined;
    return from?.id === session.id ? add("out", data.to, data.text) : same;
  }
  if (event.kind === "message.replied") return add("reply", data.from, data.reply || "(no text)");
  if (event.kind === "message.denied") return add("denied", data.to, data.reason);
  if (event.kind === "chain.stopped") {
    const keys = session.keys + 1;
    const block: Block = { key: `p${keys}`, kind: "status", text: "You stopped the agents' conversation." };
    return { session: { ...session, keys, blocks: [...session.blocks, block] }, usage: null };
  }
  if (event.kind !== "session.update") return same;
  const change = (partial: Partial<Session>, usage: UsageSnapshot | null = null): Applied => {
    const next = { ...session, ...partial };
    // F-063: the whole snapshot goes on, so the bar keeps what this report left out.
    if (usage) next.usage = mergeUsage(session.usage, usage);
    return { session: next, usage: usage ? next.usage : null };
  };
  switch (data.type) {
    case "update": {
      // F-062: the agent's commands, also when it says them during a load.
      const commands = parseCommands(data.update);
      if (commands) return change({ commands });
      // A continued session keeps its name; the new agent session only knows the tail.
      const keepTitle = session.scheduled || wasContinued(session.blocks);
      if (data.replay) {
        const held = replays.get(session.id) ?? { blocks: [], keys: { n: session.keys } };
        const reduced = reduceUpdate(held.blocks, data.update, held.keys);
        replays.set(session.id, { blocks: reduced.blocks, keys: held.keys });
        return change(reduced.title && !keepTitle ? { title: reduced.title } : {}, reduced.usage);
      }
      // An agent that echoes the prompt back would show another session's message twice.
      const last = session.blocks[session.blocks.length - 1];
      const echo = (data.update as { sessionUpdate?: unknown } | undefined)?.sessionUpdate === "user_message_chunk";
      if (echo && last?.kind === "peer" && last.dir === "in") return same;
      const keys = { n: session.keys };
      const reduced = reduceUpdate(session.blocks, data.update, keys);
      const partial: Partial<Session> = { blocks: reduced.blocks, keys: keys.n };
      if (reduced.title && !keepTitle) partial.title = reduced.title;
      return change(partial, reduced.usage);
    }
    case "loaded": {
      const held = replays.get(session.id);
      replays.delete(session.id);
      if (!held) return same;
      return change({ blocks: mergeReplay(session.blocks, held.blocks), keys: Math.max(session.keys, held.keys.n) });
    }
    case "prompt": {
      if (typeof data.text !== "string") return same;
      const title = session.title === DEFAULT_TITLE ? titleFrom(data.text) : session.title;
      const keys = session.keys + 1;
      const name = (data.from as { name?: unknown } | undefined)?.name;
      const block: Block =
        typeof name === "string"
          ? { key: `u${keys}`, kind: "peer", dir: "in", name, text: data.text, ...peerMeta(data.from, data) }
          : { key: `u${keys}`, kind: "user", text: data.text, ...(data.source === "chat" ? { from: "chat" as const } : {}) };
      return change({ title, keys, blocks: [...session.blocks, block] });
    }
    case "continued": {
      const last = session.blocks[session.blocks.length - 1];
      if (!last || isContinuation(last)) return same;
      const keys = session.keys + 1;
      // F-063: the new agent session has its own, empty context.
      return change({ keys, usage: null, blocks: [...session.blocks, { key: `cont${keys}`, kind: "status", text: CONTINUED_NOTE }] });
    }
    case "config":
      return change({ config: parseConfig(data.options) });
    case "result":
      return change({}, usageFromValue(data.result));
    case "notification": {
      // F-063: grok says it compacted in its own notification, not in ACP's.
      const done = (data.params as { update?: { sessionUpdate?: unknown } } | undefined)?.update?.sessionUpdate;
      if (done !== "auto_compact_completed") return change({}, usageFromValue(data.params));
      const keys = session.keys + 1;
      return change({ keys, blocks: [...session.blocks, { key: `p${keys}`, kind: "status", text: "Context compacted." }] });
    }
    case "notice": {
      const text = typeof data.text === "string" ? scrub(data.text).trim() : "";
      if (!text) return same;
      const blocks = session.blocks.filter((block) => block.key !== "notice");
      return change({ blocks: [...blocks, { key: "notice", kind: "status", text }] });
    }
    case "history": {
      // A transcript moved out of the old session file.
      if (!Array.isArray(data.blocks)) return same;
      const seen = new Set(session.blocks.map((block) => block.key));
      const moved = data.blocks.filter(isBlock).map((block) => (seen.has(block.key) ? { ...block, key: `h${event.seq}-${block.key}` } : block));
      const blocks = [...session.blocks, ...moved];
      const keys = typeof data.keys === "number" && Number.isFinite(data.keys) ? data.keys : 0;
      return change({ blocks, keys: Math.max(session.keys, keys, blocks.length + 1) });
    }
    default:
      return same;
  }
}
