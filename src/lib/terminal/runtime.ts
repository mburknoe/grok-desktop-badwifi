// Terminal sessions: spawn via the Rust supervisor, speak ACP in this process.
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { GROK, agentName, refreshAgents, signInHint } from "../agents";
import { initOrg, keepsTerminal } from "../org/runtime";
import {
  authHint,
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
import {
  CONTINUED_NOTE,
  DEFAULT_TITLE,
  isContinuation,
  mergeReplay,
  parseSessions,
  serializeSessions,
  titleFrom,
  wasContinued,
  type Phase,
  type Session,
} from "./session";
import { setTerminalUsage, type TerminalUsage } from "./usage";

export type { Block, PermissionAsk, UsageSnapshot, Phase, Session };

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
  /** What to say when this agent wants a sign-in. */
  signIn: string;
}

const MAX_LIVE = 3;
const READONLY_LOAD = "Saved transcript is read-only. The agent could not resume this session.";
const READONLY_UNSUPPORTED = "Saved transcript is read-only. This agent does not support session load.";
/** Longest a change waits before it is written. Not reset by further changes. */
const SAVE_MS = 500;

let sessions: Session[] = [];
let activeId: string | null = null;
let permissions: Record<string, PermissionAsk | null> = {};
const conns = new Map<string, Conn>();
const listeners = new Set<() => void>();
let unlisten: UnlistenFn | null = null;
let listenPromise: Promise<void> | null = null;
let saveTimer = 0;
/** True once the saved file has been read. Nothing is written before that. */
let loaded = false;
let loading: Promise<void> | null = null;
let savedBody = "";

function cliName(agentId: string): string {
  return agentId === GROK ? "grok CLI" : agentName(agentId);
}

function exitedNote(agentId: string): string {
  return `The ${cliName(agentId)} stopped. Details are in terminal-debug.log in the app's data folder.`;
}

function signInNote(agentId: string, offered = ""): string {
  const hint = signInHint(agentId, offered);
  return agentId === GROK ? hint : `${agentName(agentId)} needs a sign-in: ${hint}`;
}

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

export function snapshot(): {
  sessions: Session[];
  activeId: string | null;
  permissions: Record<string, PermissionAsk | null>;
  loaded: boolean;
} {
  return { sessions: sessions.slice(), activeId, permissions: { ...permissions }, loaded };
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
  await loadStore();
  if (typeof window !== "undefined") window.addEventListener("pagehide", () => void flushStore());
}

/** Read the saved sessions once. A failed read is retried before the next write. */
function loadStore(): Promise<void> {
  if (loaded) return Promise.resolve();
  loading ??= (async () => {
    try {
      const body = await invoke<string>("terminal_store_load");
      // Renames and pins live in organization.json. Read it before dropping anything.
      await initOrg();
      const stored = parseSessions(body, now(), keepsTerminal);
      // Anything started while the file was being read stays in front of it.
      const live = new Set(sessions.map((session) => session.id));
      sessions = [...sessions, ...stored.sessions.filter((session) => !live.has(session.id))];
      activeId ??= stored.activeId;
      loaded = true;
      const active = activeId ? get(activeId) : undefined;
      const shown = active?.usage ? active : sessions.find((session) => session.usage);
      if (shown?.usage) setTerminalUsage({ ...shown.usage, sessionId: shown.acpSessionId });
      emit();
    } catch {
      // The file stays as it is. Writing now would replace it with a partial list.
    } finally {
      loading = null;
    }
  })();
  return loading;
}

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = 0;
    void persist();
  }, SAVE_MS);
}

/** Write now: after a prompt, a finished turn, a delete, and when the window goes away. */
export function flushStore(): Promise<void> {
  window.clearTimeout(saveTimer);
  saveTimer = 0;
  return persist();
}

async function persist(): Promise<void> {
  await loadStore();
  if (!loaded) return;
  const body = serializeSessions(sessions, activeId);
  if (body === savedBody) return;
  savedBody = body;
  try {
    await invoke("terminal_store_save", { body });
  } catch (error) {
    savedBody = "";
    console.warn("terminal sessions were not saved:", errorMessage(error));
  }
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
  // "error" is the app's own notice. Agent stderr is never transcript text; the shell logs it.
  else if (event.kind === "error" && event.line) onNotice(conn, event.line);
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
  // A continued session keeps its name; the new agent session only knows the tail.
  const keepTitle = session.scheduled || wasContinued(session.blocks);
  if (conn.replaying) {
    const reduced = reduceUpdate(conn.replay, update, conn.replayKeys);
    conn.replay = reduced.blocks;
    if (reduced.title && !keepTitle) patch(conn.sessionId, { title: reduced.title });
    if (reduced.usage) publishUsage(conn.sessionId, reduced.usage);
    return;
  }
  const reduced = reduceUpdate(session.blocks, update, { n: session.keys });
  const partial: Partial<Session> = { blocks: reduced.blocks, keys: session.keys + countNew(session.blocks, reduced.blocks) };
  if (reduced.title && !keepTitle) partial.title = reduced.title;
  patch(conn.sessionId, partial);
  if (reduced.usage) publishUsage(conn.sessionId, reduced.usage);
}

function countNew(before: Block[], after: Block[]): number {
  return Math.max(0, after.length - before.length);
}

function onNotice(conn: Conn, line: string): void {
  const text = scrub(line).trim();
  const session = get(conn.sessionId);
  if (!session || !text) return;
  const blocks = session.blocks.filter((block) => block.key !== "notice");
  patch(conn.sessionId, { blocks: [...blocks, { key: "notice", kind: "status", text }] });
}

/** Forget a process: fail its requests and clear any permission card. */
function dropConn(conn: Conn): void {
  conns.delete(conn.procId);
  if (conn.permission) {
    conn.permission = null;
    permissions = { ...permissions, [conn.sessionId]: null };
  }
  for (const pending of conn.pending.values()) pending.reject(new Error("session ended"));
  conn.pending.clear();
}

function onExit(conn: Conn, _code: number | null): void {
  const before = get(conn.sessionId)?.phase;
  dropConn(conn);
  const session = get(conn.sessionId);
  if (!session) {
    emit();
    return;
  }
  if (session.phase === "readonly" || session.phase === "error" || session.phase === "ended") {
    patch(conn.sessionId, { procId: null });
    return;
  }
  if (before === "starting") {
    patch(conn.sessionId, { phase: "error", note: exitedNote(session.agentId), procId: null });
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

/**
 * `placeholder`: the app needed something to show; the user did not ask for a session.
 * `agent`: the one picked from the menu; without it, the default.
 */
export async function newSession({ placeholder = false, agent = "" } = {}): Promise<void> {
  const agentId = agent || (await refreshAgents()).default;
  let cwd = "";
  try {
    cwd = await invoke<string>("terminal_default_cwd");
  } catch {
    cwd = "";
  }
  const session: Session = {
    id: crypto.randomUUID(),
    agentId,
    procId: null,
    acpSessionId: null,
    title: DEFAULT_TITLE,
    cwd,
    createdAt: now(),
    updatedAt: now(),
    phase: "draft",
    note: cwd ? "" : "Couldn't find a home directory to start in.",
    blocks: [],
    usage: null,
    keys: 1,
    scheduled: false,
    userCreated: !placeholder,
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
  // Without an agent session to load, wait for a prompt before starting one.
  if (!session.acpSessionId) return;
  void connect(id, "load");
}

/** Read-only transcript: start a new agent session in the same folder, below the saved one. */
export async function continueSession(id: string): Promise<void> {
  const session = get(id);
  if (!session || session.procId) return;
  patch(id, { acpSessionId: null });
  await connect(id, "new");
}

/** Close the process if any, and remove the session and its saved transcript. */
export async function deleteSession(id: string): Promise<void> {
  await loadStore();
  const session = get(id);
  if (!session) return;
  const conn = session.procId ? conns.get(session.procId) : undefined;
  if (conn) dropConn(conn);
  sessions = sessions.filter((item) => item.id !== id);
  const { [id]: _gone, ...rest } = permissions;
  permissions = rest;
  if (activeId === id) {
    activeId = null;
    setTerminalUsage(null);
  }
  emit();
  if (session.procId) await invoke("terminal_close", { id: session.procId }).catch(() => {});
  await flushStore();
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
  const title = session.title === DEFAULT_TITLE ? titleFrom(trimmed) : session.title;
  const blocks: Block[] = [...session.blocks, { key: `u${session.keys + 1}`, kind: "user", text: trimmed }];
  patch(id, { phase: "busy", title, blocks, keys: session.keys + 1, note: "" });
  void flushStore();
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
      void flushStore();
    }
    return true;
  }).catch((error: unknown) => {
    const current = get(id);
    if (!current || current.phase === "ended") return true;
    patch(id, {
      phase: isAuthError(error) ? "error" : "ready",
      note: isAuthError(error) ? signInNote(session!.agentId, conn.signIn) : errorMessage(error),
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
      agentId: GROK,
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
      userCreated: false,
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

async function connect(id: string, mode: "new" | "load"): Promise<void> {
  const session = get(id);
  // "starting" is set before any await, so a second click cannot start a second process.
  if (!session || session.phase === "starting") return;
  const agentId = session.agentId;
  patch(id, { phase: "starting", note: `Starting ${agentId === GROK ? "grok" : agentName(agentId)}…` });
  if (liveCount() >= MAX_LIVE && !(await suspendIdle(id))) {
    patch(id, { phase: session.phase, note: "Close a running session first." });
    return;
  }
  let procId = "";
  try {
    procId = await invoke<string>("terminal_open", { agentId, cwd: session.cwd });
  } catch (error) {
    // Rust says which agent, what is missing and how to install it.
    patch(id, { phase: "error", procId: null, note: errorMessage(error) });
    return;
  }
  if (!get(id)) {
    // Deleted while the process was starting.
    await invoke("terminal_close", { id: procId }).catch(() => {});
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
    signIn: "",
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
    conn.signIn = authHint(init);
    const loadSupported = canLoadSession(init);
    const current = get(id);
    if (mode === "load" && current?.acpSessionId) {
      if (!loadSupported) {
        await failReadonly(id, procId, READONLY_UNSUPPORTED);
        return;
      }
      conn.replaying = true;
      conn.replay = [];
      conn.replayKeys = { n: current.keys };
      try {
        await request(conn, "session/load", {
          sessionId: current.acpSessionId,
          cwd: current.cwd,
          mcpServers: [],
        }, 30_000);
        patch(id, {
          phase: "ready",
          note: "",
          blocks: mergeReplay(current.blocks, conn.replay),
          keys: Math.max(current.keys, conn.replayKeys.n),
        });
      } catch (error) {
        if (isAuthError(error)) throw error;
        await failReadonly(id, procId, READONLY_LOAD);
      } finally {
        conn.replaying = false;
      }
      return;
    }
    const created = await request(conn, "session/new", { cwd: session.cwd, mcpServers: [] }, 30_000);
    const acp = created && typeof created === "object" ? (created as { sessionId?: unknown }).sessionId : null;
    if (typeof acp !== "string" || !acp) throw new Error("the agent did not return a session id");
    const fresh = get(id);
    if (!fresh) return;
    const last = fresh.blocks[fresh.blocks.length - 1];
    const marked: Partial<Session> =
      last && !isContinuation(last)
        ? { blocks: [...fresh.blocks, { key: `cont${fresh.keys + 1}`, kind: "status", text: CONTINUED_NOTE }], keys: fresh.keys + 1 }
        : {};
    patch(id, { ...marked, phase: "ready", acpSessionId: acp, note: "" });
    void flushStore();
  } catch (error) {
    const exited = errorMessage(error) === "session ended";
    const note = isAuthError(error) ? signInNote(agentId, conn.signIn) : exited ? exitedNote(agentId) : errorMessage(error);
    patch(id, { phase: "error", note, procId: null });
    conns.delete(procId);
    await invoke("terminal_close", { id: procId }).catch(() => {});
  }
}

/** Make room under the process limit by closing the longest-idle session. */
async function suspendIdle(keep: string): Promise<boolean> {
  const idle = sessions
    .filter((item) => item.id !== keep && item.procId && item.phase === "ready" && !item.scheduled && !permissions[item.id])
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
  if (!idle?.procId) return false;
  const procId = idle.procId;
  const conn = conns.get(procId);
  if (conn) dropConn(conn);
  sessions = sessions.map((item) => (item.id === idle.id ? { ...item, procId: null, phase: "saved" as const } : item));
  emit();
  await invoke("terminal_close", { id: procId }).catch(() => {});
  return true;
}

async function failReadonly(id: string, procId: string, note: string): Promise<void> {
  patch(id, { phase: "readonly", note, procId: null });
  conns.delete(procId);
  void flushStore();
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
