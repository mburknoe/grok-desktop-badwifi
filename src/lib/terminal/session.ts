// Saved Terminal sessions: shape, naming, and the on-disk round trip.
// Pure data (no Tauri, no DOM). A bad entry is skipped, never thrown.
import { stripLinkEcho, type SlashCommand } from "./commands";
import type { ConfigOption } from "./config";
import type { Block, UsageSnapshot } from "./protocol";

export type Phase = "draft" | "saved" | "starting" | "ready" | "busy" | "ended" | "readonly" | "error";

export interface Session {
  id: string;
  /** Which registry agent this session talks to (F-040). */
  agentId: string;
  procId: string | null;
  acpSessionId: string | null;
  title: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
  phase: Phase;
  note: string;
  blocks: Block[];
  usage: UsageSnapshot | null;
  keys: number;
  /** Started by a schedule. Permission prompts still wait for a person. */
  scheduled: boolean;
  /** The user asked for this session, so it is kept until deleted, even if empty. */
  userCreated: boolean;
  /** F-056: what the agent offers. Rebuilt from the log, never saved. */
  config?: ConfigOption[];
  /** F-062: the agent's slash commands. Rebuilt from the log, never saved. */
  commands?: SlashCommand[];
  /** F-064: the session this one was handed off from, and the one it was handed to. */
  handoffFrom?: string;
  handoffTo?: string;
  /** A turn ended while the session was not in view, and it has not been opened since (F-057). */
  unseen?: boolean;
  /** The agent process stopped on its own (F-057). Not kept across a restart. */
  crashed?: boolean;
}

/** Stored title of a session nobody has named yet. Never shown in the list. */
export const DEFAULT_TITLE = "New session";
export const UNTITLED_SESSION = "Untitled session";
export const CONTINUED_NOTE = "Continued in a new agent session. The agent does not see the messages above.";


export function titleFrom(text: string): string {
  const line = text.split("\n").find((part) => part.trim())?.trim() ?? "";
  if (!line) return DEFAULT_TITLE;
  return line.length > 48 ? line.slice(0, 48) + "…" : line;
}

/** The agent's title (kept in `title`), else the first prompt, else "Untitled session". */
export function sessionName(session: Pick<Session, "title" | "blocks">): string {
  const title = session.title.trim();
  if (title && title !== DEFAULT_TITLE) return title;
  const first = session.blocks.find((block) => block.kind === "user");
  const prompt = first && first.kind !== "tool" ? titleFrom(first.text) : DEFAULT_TITLE;
  return prompt === DEFAULT_TITLE ? UNTITLED_SESSION : prompt;
}

export function isContinuation(block: Block): boolean {
  return block.key.startsWith("cont");
}

export function wasContinued(blocks: readonly Block[]): boolean {
  return blocks.some(isContinuation);
}

/** The header the hub puts in front of another session's message (F-042). */
const MESSAGE_HEADER =
  /^\[Message from "([^"]*)" \([^)]*\) via Grok Desktop · chain \S+ · hop (\d+)\/(\d+)\. Your final answer this turn goes back to the sender\.\]\s*/;

const startsTurn = (block: Block) => block.kind === "user" || (block.kind === "peer" && block.dir === "in");

/**
 * The agent replays another session's message as a user prompt: give it its chip
 * back. Chips for what this session sent are the app's own, so the agent never
 * replays them; each goes back at the end of the turn it was in.
 */
function withPeers(saved: Block[], replayed: Block[]): Block[] {
  // F-081: the saved incoming messages, in order, carry the agent the hub recorded.
  const savedIn = saved.filter((block) => block.kind === "peer" && block.dir === "in");
  let incoming = 0;
  const out: Block[] = replayed.map((block) => {
    const found = block.kind === "user" ? MESSAGE_HEADER.exec(block.text) : null;
    if (!found || block.kind !== "user") return block;
    const kept = savedIn[incoming++];
    const meta: { agent?: string; hop?: number; limit?: number } = {};
    if (kept?.kind === "peer") {
      if (kept.agent) meta.agent = kept.agent;
      if (kept.hop !== undefined) meta.hop = kept.hop;
      if (kept.limit !== undefined) meta.limit = kept.limit;
    }
    // The header is only a fallback for the hop count when nothing saved has it.
    if (meta.hop === undefined && found[2] && found[3]) {
      meta.hop = Number(found[2]);
      meta.limit = Number(found[3]);
    }
    return { key: block.key, kind: "peer", dir: "in", name: found[1], text: block.text.slice(found[0].length), ...meta };
  });
  let turn = 0;
  for (const block of saved) {
    if (startsTurn(block)) turn += 1;
    // F-043: the agent does not know a prompt came from the chat; the same turn gets the label back.
    if (block.kind === "user" && block.from === "chat") {
      const same = out.filter(startsTurn)[turn - 1];
      if (same?.kind === "user" && same.text === block.text) out[out.indexOf(same)] = { ...same, from: "chat" };
    }
    if (block.kind !== "peer" || block.dir === "in") continue;
    let seen = 0;
    let at = out.findIndex((other) => startsTurn(other) && ++seen > turn);
    if (at < 0) at = out.length;
    out.splice(at, 0, block);
  }
  return out;
}

/**
 * Transcript after `session/load`. The agent replays only its own session, so
 * anything saved before the last "Continued" line is kept in front of it.
 */
export function mergeReplay(saved: Block[], replayed: Block[]): Block[] {
  if (replayed.length === 0) return saved;
  let cut = 0;
  saved.forEach((block, index) => {
    if (isContinuation(block)) cut = index + 1;
  });
  // F-062: linked files come back as links on the end of the prompt.
  const typed = replayed.map((block) => (block.kind === "user" ? { ...block, text: stripLinkEcho(block.text) } : block));
  return [...saved.slice(0, cut), ...withPeers(saved.slice(cut), typed)];
}

export function isBlock(value: unknown): value is Block {
  if (!value || typeof value !== "object") return false;
  const block = value as Block;
  if (typeof block.key !== "string" || typeof block.kind !== "string") return false;
  if (block.kind === "tool") return !!block.tool && typeof block.tool.id === "string";
  return typeof (block as { text?: unknown }).text === "string";
}

function revive(value: unknown, now: string): Session | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<Session>;
  if (typeof raw.id !== "string" || typeof raw.cwd !== "string") return null;
  const acpSessionId = typeof raw.acpSessionId === "string" ? raw.acpSessionId : null;
  // Nothing is running after a restart. Only "read-only" is worth remembering.
  const phase: Phase = raw.phase === "readonly" ? "readonly" : "saved";
  return {
    id: raw.id,
    // Sessions saved before there was a choice are grok sessions.
    agentId: typeof raw.agentId === "string" && /^[a-z0-9-]{1,40}$/.test(raw.agentId) ? raw.agentId : "grok",
    procId: null,
    acpSessionId,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : DEFAULT_TITLE,
    cwd: raw.cwd,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
    phase,
    note: phase === "readonly" && typeof raw.note === "string" ? raw.note : "",
    // The transcript comes from the hub's event log, which also rebuilds `keys`.
    blocks: [],
    usage: raw.usage && typeof raw.usage === "object" ? raw.usage : null,
    keys: 1,
    scheduled: raw.scheduled === true,
    userCreated: raw.userCreated === true,
    ...(typeof raw.handoffFrom === "string" ? { handoffFrom: raw.handoffFrom } : {}),
    ...(typeof raw.handoffTo === "string" ? { handoffTo: raw.handoffTo } : {}),
    ...(raw.unseen === true ? { unseen: true } : {}),
  };
}

/** A placeholder the app made and nobody used. Not worth keeping unless marked in the sidebar. */
function isEmpty(session: Session): boolean {
  return session.blocks.length === 0 && session.title === DEFAULT_TITLE && !session.scheduled && !session.userCreated;
}

/** What the sidebar needs to list a session. */
export function terminalRefs(sessions: readonly Session[]): { id: string; title: string; createdAt: string }[] {
  return sessions.map((session) => ({ id: session.id, title: sessionName(session), createdAt: session.createdAt }));
}

/** At rest: nothing running, so a session is saved if there is something to come back to. */
function atRest(session: Session): Session {
  if (session.phase === "readonly") return session;
  return { ...session, phase: session.acpSessionId || session.blocks.length ? "saved" : "draft" };
}

/**
 * Throws on text that is not JSON, so the caller does not overwrite what it could not read.
 * `keep` says which sessions the user renamed, pinned, or filed; those are never dropped.
 * `restore` puts each transcript back before anything is judged empty.
 */
export function parseSessions(
  raw: string,
  now: string,
  keep: (id: string) => boolean = () => false,
  restore: (session: Session) => Session = (session) => session,
): { sessions: Session[]; activeId: string | null; dropped: string[] } {
  const parsed = JSON.parse(raw) as { sessions?: unknown; activeId?: unknown };
  const list = Array.isArray(parsed.sessions) ? parsed.sessions : [];
  const all = list
    .map((value) => revive(value, now))
    .filter((session): session is Session => session !== null)
    .map((session) => atRest(restore(session)));
  const sessions = all.filter((session) => !isEmpty(session) || keep(session.id));
  const kept = new Set(sessions.map((session) => session.id));
  const dropped = all.filter((session) => !kept.has(session.id)).map((session) => session.id);
  const activeId = sessions.some((session) => session.id === parsed.activeId) ? (parsed.activeId as string) : null;
  return { sessions, activeId, dropped };
}

/** The file body: metadata only. Transcripts live in the hub's event log. */
export function serializeSessions(sessions: readonly Session[], activeId: string | null): string {
  const rows = sessions.map(({ blocks: _blocks, keys: _keys, procId: _proc, config: _config, crashed: _crashed, ...meta }) => ({ ...meta, procId: null }));
  return JSON.stringify({ version: 1, activeId, sessions: rows });
}
