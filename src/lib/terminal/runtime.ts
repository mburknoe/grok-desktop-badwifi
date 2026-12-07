// Terminal sessions: spawn via the Rust supervisor, speak ACP in this process.
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  LOGIN_HINT,
  canLoadSession,
  encodeLine,
  errorMessage,
  isAuthError,
  permissionCancelled,
  permissionFromRequest,
  permissionResult,
  reduceUpdate,
  scrub,
  usageFromValue,
  type Block,
  type PermissionAsk,
  type UsageSnapshot,
} from "./protocol";
import { setTerminalUsage, type TerminalUsage } from "./usage";

export type { Block, PermissionAsk, UsageSnapshot };

export type Phase = "draft" | "saved" | "starting" | "ready" | "busy" | "ended" | "readonly" | "error";

export interface Session {
  id: string;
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
}

interface TermEvent {
  id: string;
  kind: string;
  line?: string | null;
  code?: number | null;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

interface Conn {
  procId: string;
  sessionId: string;
  nextId: number;
  pending: Map<number, Pending>;
  replaying: boolean;
  replay: Block[];
  replayKeys: { n: number };
  permission: PermissionAsk | null;
}

const MAX_LIVE = 3;
const READONLY_LOAD = "Saved transcript is read-only. The CLI could not resume this session.";
const READONLY_UNSUPPORTED = "Saved transcript is read-only. This CLI does not support session load.";

let sessions: Session[] = [];
let activeId: string | null = null;
let permissions: Record<string, PermissionAsk | null> = {};
const conns = new Map<string, Conn>();
const listeners = new Set<() => void>();
let unlisten: UnlistenFn | null = null;
let listenPromise: Promise<void> | null = null;
let saveTimer = 0;

function now(): string {
  return new Date().toISOString();
}

function emit(): void {
  for (const listener of listeners) listener();
  scheduleSave();
}

export function watch(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function snapshot(): { sessions: Session[]; activeId: string | null; permissions: Record<string, PermissionAsk | null> } {
  return { sessions: sessions.slice(), activeId, permissions: { ...permissions } };
}

function get(id: string): Session | undefined {
  return sessions.find((session) => session.id === id);
}

function patch(id: string, partial: Partial<Session>): void {
  sessions = sessions.map((session) => (session.id === id ? { ...session, ...partial, updatedAt: now() } : session));
  emit();
}

function publishUsage(sessionId: string, usage: UsageSnapshot): void {
  const session = get(sessionId);
  patch(sessionId, { usage });
  const pub: TerminalUsage = { ...usage, sessionId: session?.acpSessionId ?? null };
  setTerminalUsage(pub);
}

export async function initTerminal(): Promise<void> {
  await ensureListen();
  try {
    const raw = await invoke<string>("terminal_store_load");
    const parsed = JSON.parse(raw) as { sessions?: unknown };
    if (Array.isArray(parsed.sessions)) {
      sessions = parsed.sessions.map(revive).filter((session): session is Session => session !== null);
    }
  } catch {
    sessions = [];
  }
  const withUsage = sessions.find((session) => session.usage);
  if (withUsage?.usage) setTerminalUsage({ ...withUsage.usage, sessionId: withUsage.acpSessionId });
  emit();
}

function revive(value: unknown): Session | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<Session>;
  if (typeof raw.id !== "string" || typeof raw.cwd !== "string") return null;
  let phase: Phase = raw.phase ?? "saved";
  if (phase === "starting" || phase === "busy" || phase === "ready") phase = raw.acpSessionId ? "saved" : "draft";
  const blocks = Array.isArray(raw.blocks) ? raw.blocks.filter(isBlock) : [];
  return {
    id: raw.id,
    procId: null,
    acpSessionId: typeof raw.acpSessionId === "string" ? raw.acpSessionId : null,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "New session",
    cwd: raw.cwd,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now(),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now(),
    phase,
    note: typeof raw.note === "string" ? raw.note : "",
    blocks,
    usage: raw.usage && typeof raw.usage === "object" ? raw.usage : null,
    keys: blocks.length + 1,
    scheduled: raw.scheduled === true,
  };
}

function isBlock(value: unknown): value is Block {
  if (!value || typeof value !== "object") return false;
  const block = value as Block;
  if (typeof block.key !== "string" || typeof block.kind !== "string") return false;
  if (block.kind === "tool") return !!block.tool && typeof block.tool.id === "string";
  return typeof (block as { text?: unknown }).text === "string";
}

function scheduleSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    void persist();
  }, 400);
}

async function persist(): Promise<void> {
  const body = JSON.stringify({ version: 1, sessions: sessions.map(slim) });
  try {
    await invoke("terminal_store_save", { body });
  } catch {
    // The list stays in memory. A later change tries again.
  }
}

function slim(session: Session): Session {
  const blocks = session.blocks.slice(-200).map((block) => {
    if (block.kind === "tool") {
      return {
        ...block,
        tool: {
          ...block.tool,
          detail: block.tool.detail.slice(0, 4_000),
          output: block.tool.output.slice(0, 8_000),
        },
      };
    }
    return { ...block, text: block.text.slice(0, 8_000) };
  });
  let phase = session.phase;
  if (phase === "starting" || phase === "busy") phase = "ready";
  return { ...session, procId: null, phase, blocks, keys: session.keys };
}

async function ensureListen(): Promise<void> {
  if (unlisten || listenPromise) return listenPromise ?? Promise.resolve();
  listenPromise = listen<TermEvent>("terminal-output", (event) => onEvent(event.payload))
    .then((stop) => {
      unlisten = stop;
    })
    .catch(() => {
      listenPromise = null;
    });
  return listenPromise;
}

function onEvent(event: TermEvent): void {
  const conn = conns.get(event.id);
  if (!conn) return;
  if (event.kind === "stdout" && event.line) onLine(conn, event.line);
  else if ((event.kind === "stderr" || event.kind === "error") && event.line) onStderr(conn, event.line);
  else if (event.kind === "exit") onExit(conn, event.code ?? null);
}

function onLine(conn: Conn, line: string): void {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const record = message as { id?: unknown; method?: unknown; result?: unknown; error?: unknown; params?: unknown };
  const isResponse = record.id !== undefined && (record.result !== undefined || record.error !== undefined) && record.method === undefined;
  if (typeof record.method === "string" && record.id !== undefined && !isResponse) {
    if (record.method === "session/request_permission") {
      const ask = permissionFromRequest(message);
      if (!ask) {
        void write(conn, { jsonrpc: "2.0", id: record.id, error: { code: -32602, message: "invalid permission request" } });
        return;
      }
      conn.permission = ask;
      permissions = { ...permissions, [conn.sessionId]: ask };
      emit();
      return;
    }
    void write(conn, { jsonrpc: "2.0", id: record.id, error: { code: -32601, message: "Method not found" } });
    return;
  }
  if (typeof record.id === "number" && (record.result !== undefined || record.error !== undefined)) {
    const pending = conn.pending.get(record.id);
    if (!pending) return;
    conn.pending.delete(record.id);
    if (record.error !== undefined) pending.reject(record.error);
    else pending.resolve(record.result);
    return;
  }
  if (record.method === "session/update") {
    const params = record.params as { update?: unknown } | undefined;
    applySessionUpdate(conn, params?.update);
    return;
  }
  if (record.method === "_x.ai/session_notification" || record.method === "x.ai/session_notification") {
    const usage = usageFromValue(record.params);
    if (usage) publishUsage(conn.sessionId, usage);
  }
}

function applySessionUpdate(conn: Conn, update: unknown): void {
  const session = get(conn.sessionId);
  if (!session) return;
  if (conn.replaying) {
    const reduced = reduceUpdate(conn.replay, update, conn.replayKeys);
    conn.replay = reduced.blocks;
    if (reduced.title && !session.scheduled) patch(conn.sessionId, { title: reduced.title });
    if (reduced.usage) publishUsage(conn.sessionId, reduced.usage);
    return;
  }
  const reduced = reduceUpdate(session.blocks, update, { n: session.keys });
  const partial: Partial<Session> = { blocks: reduced.blocks, keys: session.keys + countNew(session.blocks, reduced.blocks) };
  if (reduced.title && !session.scheduled) partial.title = reduced.title;
  patch(conn.sessionId, partial);
  if (reduced.usage) publishUsage(conn.sessionId, reduced.usage);
}

function countNew(before: Block[], after: Block[]): number {
  return Math.max(0, after.length - before.length);
}

function onStderr(conn: Conn, line: string): void {
  const text = scrub(line).trim();
  if (!text || text === "[redacted]") return;
  const session = get(conn.sessionId);
  if (!session) return;
  const blocks = session.blocks.filter((block) => block.key !== "stderr");
  patch(conn.sessionId, {
    blocks: [...blocks, { key: "stderr", kind: "status", text }],
    keys: session.keys,
  });
}

function onExit(conn: Conn, _code: number | null): void {
  for (const pending of conn.pending.values()) pending.reject(new Error("session ended"));
  conn.pending.clear();
  conns.delete(conn.procId);
  if (conn.permission) {
    permissions = { ...permissions, [conn.sessionId]: null };
  }
  const session = get(conn.sessionId);
  if (!session) {
    emit();
    return;
  }
  if (session.phase === "readonly" || session.phase === "error" || session.phase === "ended") {
    patch(conn.sessionId, { procId: null });
    return;
  }
  patch(conn.sessionId, { phase: "ended", note: "Session ended.", procId: null });
}

function write(conn: Conn, value: unknown): Promise<void> {
  return invoke("terminal_write", { id: conn.procId, line: encodeLine(value) });
}

function request(conn: Conn, method: string, params: unknown, timeoutMs?: number): Promise<unknown> {
  const id = ++conn.nextId;
  return new Promise((resolve, reject) => {
    const timer = timeoutMs
      ? window.setTimeout(() => {
          conn.pending.delete(id);
          reject(new Error("timed out"));
        }, timeoutMs)
      : 0;
    conn.pending.set(id, {
      resolve: (value) => {
        if (timer) window.clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        if (timer) window.clearTimeout(timer);
        reject(error);
      },
    });
    write(conn, { jsonrpc: "2.0", id, method, params }).catch((error) => {
      if (timer) window.clearTimeout(timer);
      conn.pending.delete(id);
      reject(error);
    });
  });
}

function notify(conn: Conn, method: string, params: unknown): Promise<void> {
  return write(conn, { jsonrpc: "2.0", method, params });
}

function liveCount(): number {
  return sessions.filter((session) => session.procId && (session.phase === "starting" || session.phase === "ready" || session.phase === "busy")).length;
}

/** Open a new Terminal session and send a fixed prompt. The text is not a shell command. */
export async function runFixedPrompt(prompt: string): Promise<void> {
  if (typeof prompt !== "string") return;
  const text = prompt.trim();
  if (!text || text.length > 400) return;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127) return;
  }
  await newSession();
  if (!activeId) return;
  await sendPrompt(activeId, text);
}

export async function newSession(): Promise<void> {
  let cwd = "";
  try {
    cwd = await invoke<string>("terminal_default_cwd");
  } catch {
    cwd = "";
  }
  const session: Session = {
    id: crypto.randomUUID(),
    procId: null,
    acpSessionId: null,
    title: "New session",
    cwd,
    createdAt: now(),
    updatedAt: now(),
    phase: "draft",
    note: cwd ? "" : "Couldn't find a home directory to start in.",
    blocks: [],
    usage: null,
    keys: 1,
    scheduled: false,
  };
  sessions = [session, ...sessions];
  activeId = session.id;
  setTerminalUsage(null);
  emit();
}

export function openSession(id: string): void {
  activeId = id;
  const session = get(id);
  if (session?.usage) setTerminalUsage({ ...session.usage, sessionId: session.acpSessionId });
  else setTerminalUsage(null);
  emit();
  if (!session) return;
  if (session.procId && (session.phase === "starting" || session.phase === "ready" || session.phase === "busy")) return;
  if (session.phase === "draft") return;
  void connect(id, session.acpSessionId ? "load" : "new");
}

export function setCwd(id: string, cwd: string): void {
  const session = get(id);
  if (!session || (session.phase !== "draft" && session.phase !== "error")) return;
  patch(id, { cwd });
}

export async function sendPrompt(id: string, text: string): Promise<boolean> {
  return deliverPrompt(id, text, true);
}

async function deliverPrompt(id: string, text: string, wait: boolean): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed) return false;
  let session = get(id);
  if (!session) return false;
  if (session.phase === "readonly" || session.phase === "busy" || session.phase === "starting" || session.phase === "ended") return false;
  if (session.phase === "draft" || session.phase === "error" || !session.procId) {
    const mode = session.acpSessionId ? "load" : "new";
    await connect(id, mode);
    session = get(id);
    if (!session || session.phase !== "ready") return false;
  }
  session = get(id);
  if (!session?.procId || !session.acpSessionId) return false;
  const conn = conns.get(session.procId);
  if (!conn) return false;
  const title = session.title === "New session" ? titleFrom(trimmed) : session.title;
  const blocks: Block[] = [...session.blocks, { key: `u${session.keys + 1}`, kind: "user", text: trimmed }];
  patch(id, { phase: "busy", title, blocks, keys: session.keys + 1, note: "" });
  const finished = request(conn, "session/prompt", {
    sessionId: session.acpSessionId,
    prompt: [{ type: "text", text: trimmed }],
  }).then((result) => {
    const usage = usageFromValue(result);
    if (usage) publishUsage(id, usage);
    const stop = objStop(result);
    const current = get(id);
    if (current && current.phase !== "ended") {
      patch(id, {
        phase: "ready",
        note: stop && stop !== "end_turn" ? `Stopped: ${stop}` : "",
      });
    }
    return true;
  }).catch((error: unknown) => {
    const current = get(id);
    if (!current || current.phase === "ended") return true;
    patch(id, {
      phase: isAuthError(error) ? "error" : "ready",
      note: isAuthError(error) ? LOGIN_HINT : errorMessage(error),
    });
    return true;
  });
  if (!wait) {
    void finished;
    return true;
  }
  return finished;
}

let scheduledStart = false;

/** Start one scheduled Terminal session and send its prompt once. Never approves a permission. */
export async function beginScheduled(input: { name: string; prompt: string; cwd: string }): Promise<"ran" | "too many" | "failed"> {
  if (scheduledStart) return "too many";
  const activeScheduled = sessions.filter(
    (session) => session.scheduled && session.procId && (session.phase === "starting" || session.phase === "ready" || session.phase === "busy"),
  ).length;
  if (activeScheduled >= 3 || liveCount() >= MAX_LIVE) return "too many";
  scheduledStart = true;
  try {
    let cwd = input.cwd.trim();
    if (!cwd) {
      try {
        cwd = await invoke<string>("terminal_default_cwd");
      } catch {
        cwd = "";
      }
    }
    if (!cwd) return "failed";
    const name = input.name.trim() || "task";
    const session: Session = {
      id: crypto.randomUUID(),
      procId: null,
      acpSessionId: null,
      title: `Scheduled: ${name}`,
      cwd,
      createdAt: now(),
      updatedAt: now(),
      phase: "draft",
      note: "",
      blocks: [],
      usage: null,
      keys: 1,
      scheduled: true,
    };
    sessions = [session, ...sessions];
    emit();
    await connect(session.id, "new");
    const current = get(session.id);
    if (!current || current.phase !== "ready") {
      if (!current || current.phase === "draft") {
        sessions = sessions.filter((item) => item.id !== session.id);
        emit();
        return "too many";
      }
      return "failed";
    }
    const sent = await deliverPrompt(session.id, input.prompt, false);
    return sent ? "ran" : "failed";
  } finally {
    scheduledStart = false;
  }
}

function objStop(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const stop = (result as { stopReason?: unknown }).stopReason;
  return typeof stop === "string" ? stop : null;
}

function titleFrom(text: string): string {
  const line = text.split("\n")[0]?.trim() ?? "";
  if (!line) return "New session";
  return line.length > 48 ? line.slice(0, 48) + "…" : line;
}

async function connect(id: string, mode: "new" | "load"): Promise<void> {
  const session = get(id);
  if (!session) return;
  if (liveCount() >= MAX_LIVE) {
    patch(id, { note: "Close a running session first." });
    return;
  }
  patch(id, { phase: "starting", note: "Starting grok…" });
  let procId = "";
  try {
    procId = await invoke<string>("terminal_open", { cwd: session.cwd });
  } catch (error) {
    const message = errorMessage(error);
    patch(id, {
      phase: "error",
      procId: null,
      note: message.includes("not on PATH")
        ? `grok is not on PATH. Install it or set its path in Settings, then ${LOGIN_HINT}.`
        : message.includes("CLI path")
          ? "The grok CLI path in Settings is not usable. Fix or clear it."
          : message,
    });
    return;
  }
  const conn: Conn = {
    procId,
    sessionId: id,
    nextId: 0,
    pending: new Map(),
    replaying: false,
    replay: [],
    replayKeys: { n: 1 },
    permission: null,
  };
  conns.set(procId, conn);
  patch(id, { procId });
  await ensureListen();
  try {
    const init = await request(conn, "initialize", {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: "grok-desktop", title: "Grok Desktop", version: await appVersion() },
    }, 20_000);
    const loadSupported = canLoadSession(init);
    const current = get(id);
    if (mode === "load" && current?.acpSessionId) {
      if (!loadSupported) {
        await failReadonly(id, procId, READONLY_UNSUPPORTED);
        return;
      }
      conn.replaying = true;
      conn.replay = [];
      try {
        await request(conn, "session/load", {
          sessionId: current.acpSessionId,
          cwd: current.cwd,
          mcpServers: [],
        }, 30_000);
        const replayed = conn.replay;
        patch(id, {
          phase: "ready",
          note: "",
          blocks: replayed.length ? replayed : current.blocks,
          keys: Math.max(current.keys, conn.replayKeys.n),
        });
      } catch {
        await failReadonly(id, procId, READONLY_LOAD);
      } finally {
        conn.replaying = false;
      }
      return;
    }
    const created = await request(conn, "session/new", { cwd: session.cwd, mcpServers: [] }, 30_000);
    const acp = created && typeof created === "object" ? (created as { sessionId?: unknown }).sessionId : null;
    if (typeof acp !== "string" || !acp) throw new Error("the CLI did not return a session id");
    patch(id, { phase: "ready", acpSessionId: acp, note: "" });
  } catch (error) {
    const note = isAuthError(error) ? LOGIN_HINT : errorMessage(error);
    patch(id, { phase: "error", note, procId: null });
    conns.delete(procId);
    await invoke("terminal_close", { id: procId }).catch(() => {});
  }
}

async function failReadonly(id: string, procId: string, note: string): Promise<void> {
  patch(id, { phase: "readonly", note, procId: null });
  conns.delete(procId);
  await invoke("terminal_close", { id: procId }).catch(() => {});
}

export function answerPermission(id: string, optionId: string): void {
  const session = get(id);
  if (!session?.procId) return;
  const conn = conns.get(session.procId);
  const ask = conn?.permission;
  if (!conn || !ask) return;
  if (!ask.options.some((option) => option.optionId === optionId)) return;
  conn.permission = null;
  permissions = { ...permissions, [id]: null };
  emit();
  void write(conn, { jsonrpc: "2.0", id: ask.rpcId, result: permissionResult(optionId) });
}

export function stopTurn(id: string): void {
  const session = get(id);
  if (!session?.procId) return;
  const conn = conns.get(session.procId);
  if (!conn) return;
  if (conn.permission) {
    const ask = conn.permission;
    conn.permission = null;
    permissions = { ...permissions, [id]: null };
    void write(conn, { jsonrpc: "2.0", id: ask.rpcId, result: permissionCancelled() });
  }
  if (session.acpSessionId) void notify(conn, "session/cancel", { sessionId: session.acpSessionId });
  emit();
}

export async function endSession(id: string): Promise<void> {
  const session = get(id);
  if (!session) return;
  const conn = session.procId ? conns.get(session.procId) : undefined;
  if (conn?.permission) {
    const ask = conn.permission;
    conn.permission = null;
    permissions = { ...permissions, [id]: null };
    void write(conn, { jsonrpc: "2.0", id: ask.rpcId, result: permissionCancelled() });
  }
  if (conn && session.acpSessionId && session.phase === "busy") {
    void notify(conn, "session/cancel", { sessionId: session.acpSessionId });
  }
  if (conn && session.acpSessionId) {
    void request(conn, "session/close", { sessionId: session.acpSessionId }, 2_000).catch(() => {});
  }
  if (session.procId) {
    const procId = session.procId;
    await invoke("terminal_close", { id: procId }).catch(() => {});
  }
  patch(id, { phase: "ended", note: "Session ended.", procId: null });
}

let versionCache: Promise<string> | null = null;
/** The real app version for ACP clientInfo; "0.0.0" if it can't be read. */
function appVersion(): Promise<string> {
  versionCache ??= getVersion().catch(() => "0.0.0");
  return versionCache;
}
