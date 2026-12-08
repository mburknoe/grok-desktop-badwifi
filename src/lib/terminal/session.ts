// Saved Terminal sessions: shape, naming, and the on-disk round trip.
// Pure data (no Tauri, no DOM). A bad entry is skipped, never thrown.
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
}

/** Stored title of a session nobody has named yet. Never shown in the list. */
export const DEFAULT_TITLE = "New session";
export const UNTITLED_SESSION = "Untitled session";
export const CONTINUED_NOTE = "Continued in a new agent session. The agent does not see the messages above.";

/** Must match MAX_STORE in src-tauri/src/terminal.rs. */
export const MAX_STORE_BYTES = 8 * 1024 * 1024;
const MAX_BLOCKS = 200;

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
  return [...saved.slice(0, cut), ...replayed];
}

function isBlock(value: unknown): value is Block {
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
  // Older builds saved agent stderr as a status block with this key. Drop it.
  const blocks = Array.isArray(raw.blocks) ? raw.blocks.filter(isBlock).filter((block) => block.key !== "stderr") : [];
  const acpSessionId = typeof raw.acpSessionId === "string" ? raw.acpSessionId : null;
  // Nothing is running after a restart. Only "read-only" is worth remembering.
  const phase: Phase = raw.phase === "readonly" ? "readonly" : acpSessionId || blocks.length ? "saved" : "draft";
  const keys = typeof raw.keys === "number" && Number.isFinite(raw.keys) ? raw.keys : 0;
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
    blocks,
    usage: raw.usage && typeof raw.usage === "object" ? raw.usage : null,
    keys: Math.max(keys, blocks.length + 1),
    scheduled: raw.scheduled === true,
    userCreated: raw.userCreated === true,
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

/**
 * Throws on text that is not JSON, so the caller does not overwrite what it could not read.
 * `keep` says which sessions the user renamed, pinned, or filed; those are never dropped.
 */
export function parseSessions(
  raw: string,
  now: string,
  keep: (id: string) => boolean = () => false,
): { sessions: Session[]; activeId: string | null } {
  const parsed = JSON.parse(raw) as { sessions?: unknown; activeId?: unknown };
  const list = Array.isArray(parsed.sessions) ? parsed.sessions : [];
  const sessions = list
    .map((value) => revive(value, now))
    .filter((session): session is Session => session !== null && (!isEmpty(session) || keep(session.id)));
  const activeId = sessions.some((session) => session.id === parsed.activeId) ? (parsed.activeId as string) : null;
  return { sessions, activeId };
}

function slim(session: Session, maxBlocks: number, maxText: number): Session {
  const blocks = session.blocks.slice(Math.max(0, session.blocks.length - maxBlocks)).map((block): Block => {
    if (block.kind === "tool") {
      return {
        ...block,
        tool: { ...block.tool, detail: block.tool.detail.slice(0, maxText / 2), output: block.tool.output.slice(0, maxText) },
      };
    }
    return { ...block, text: block.text.slice(0, maxText) };
  });
  return { ...session, procId: null, blocks };
}

function bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * The file body. The shell refuses anything over its cap, which used to stop
 * every later save, so the oldest transcripts are shortened until it fits.
 */
export function serializeSessions(sessions: readonly Session[], activeId: string | null, cap = MAX_STORE_BYTES): string {
  const rows = sessions.map((session) => JSON.stringify(slim(session, MAX_BLOCKS, 8_000)));
  const sizes = rows.map(bytes);
  let total = sizes.reduce((sum, size) => sum + size + 1, 0) + 200;
  if (total > cap) {
    const oldestFirst = sessions
      .map((_, index) => index)
      .sort((a, b) => sessions[a].updatedAt.localeCompare(sessions[b].updatedAt));
    for (const [maxBlocks, maxText] of [[40, 2_000], [6, 500], [0, 0]]) {
      for (const index of oldestFirst) {
        if (total <= cap) break;
        rows[index] = JSON.stringify(slim(sessions[index], maxBlocks, maxText));
        const size = bytes(rows[index]);
        total += size - sizes[index];
        sizes[index] = size;
      }
    }
  }
  return `{"version":1,"activeId":${JSON.stringify(activeId)},"sessions":[${rows.join(",")}]}`;
}
