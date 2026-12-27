// Terminal sessions: a subscriber to the Rust session hub and the sender of its
// commands. The hub owns the processes and speaks ACP; this keeps what the views
// show, and `reduceUpdate` (through `applyTranscript`) renders it.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { GROK, agentName, refreshAgents, signInHint } from "../agents";
import { initOrg, keepsTerminal } from "../org/runtime";
import { inDanger, isDanger, type ConfigValue } from "./config";
import { applyTranscript, type HubEvent, type Replay } from "./events";
import {
  authHint,
  errorMessage,
  permissionFromRequest,
  scrub,
  type Block,
  type PermissionAsk,
  type UsageSnapshot,
} from "./protocol";
import { DEFAULT_TITLE, parseSessions, serializeSessions, type Phase, type Session } from "./session";
import { setTerminalUsage } from "./usage";
import { notRunning } from "../sessionText";
import { setDraft } from "./drafts.svelte";
import { handoffNote } from "./handoff";

export type { Block, PermissionAsk, UsageSnapshot, Phase, Session };

/** What the hub says is running, from `hub_subscribe`. */
interface HubSession {
  session: string;
  agent: string;
  cwd: string;
  title: string;
  scheduled: boolean;
  state: Phase;
  procId: string | null;
  acpSessionId: string | null;
  permission: { requestId: unknown; params: unknown } | null;
}

interface Subscription {
  seq: number;
  events: HubEvent[];
  sessions: HubSession[];
}

const READONLY_LOAD = "Saved transcript is read-only. The agent could not resume this session.";
const READONLY_UNSUPPORTED = "Saved transcript is read-only. This agent does not support session load.";
/** Longest a change waits before it is written. Not reset by further changes. */
const SAVE_MS = 500;
/** #195: streamed text is shown at most this often, however fast the chunks arrive. */
export const STREAM_MS = 50;

let sessions: Session[] = [];
let activeId: string | null = null;
/** True while the Terminal view is on screen (F-057). */
let inView = false;
/** F-065: the session in the split pane without focus. It is on screen too. */
let besideId: string | null = null;
let permissions: Record<string, PermissionAsk | null> = {};
/** F-069: sessions on Accept all. Never saved. `restore` is the mode we switched away from. */
let acceptAlls: Record<string, { restore?: { configId: string; from: string; to: string } }> = {};
const replays = new Map<string, Replay>();
const listeners = new Set<() => void>();
let unlisten: UnlistenFn | null = null;
let listenPromise: Promise<void> | null = null;
/** Events that arrive while the log is being read, to apply on top of it. */
let arriving: HubEvent[] | null = null;
let saveTimer = 0;
let streamTimer = 0;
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
  // Anything waiting from the stream goes out with this.
  window.clearTimeout(streamTimer);
  streamTimer = 0;
  for (const listener of listeners) listener();
  scheduleSave();
}

/**
 * #195: telling the views costs a render of the whole transcript, so doing it for
 * every chunk of a long reply freezes the window. The state is already up to date;
 * only the telling waits.
 */
function emitSoon(): void {
  streamTimer ||= window.setTimeout(emit, STREAM_MS);
}

export function watch(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function snapshot(): {
  sessions: Session[];
  activeId: string | null;
  permissions: Record<string, PermissionAsk | null>;
  acceptAll: Record<string, boolean>;
  loaded: boolean;
} {
  return { sessions: sessions.slice(), activeId, permissions: { ...permissions }, acceptAll: Object.fromEntries(Object.keys(acceptAlls).map((id) => [id, true])), loaded };
}

function get(id: string): Session | undefined {
  return sessions.find((session) => session.id === id);
}

function patch(id: string, partial: Partial<Session>, tell = emit): void {
  sessions = sessions.map((session) => (session.id === id ? { ...session, ...partial, updatedAt: now() } : session));
  tell();
}

/** Opening a session clears its "done" mark. Not an edit, so `updatedAt` stays. */
function markSeen(id: string | null): void {
  if (!id || !get(id)?.unseen) return;
  sessions = sessions.map((session) => (session.id === id ? { ...session, unseen: false } : session));
  emit();
}

export function setTerminalInView(visible: boolean): void {
  inView = visible;
  if (visible) {
    markSeen(activeId);
    markSeen(besideId);
  }
}

export function setSessionBeside(id: string | null): void {
  besideId = id;
  if (inView) markSeen(id);
}

function publishUsage(session: Session, usage: UsageSnapshot): void {
  setTerminalUsage({ ...usage, sessionId: session.acpSessionId });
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
      await ensureListen();
      // Old transcripts move into the hub's log here, before it is read.
      const body = await invoke<string>("terminal_store_load");
      // Renames and pins live in organization.json. Read it before dropping anything.
      await initOrg();
      arriving = [];
      const hub = await invoke<Subscription>("hub_subscribe", { sessions: null, fromSeq: 0 });
      restore(body, hub);
    } catch {
      // The file stays as it is. Writing now would replace it with a partial list.
    } finally {
      arriving = null;
      loading = null;
    }
  })();
  return loading;
}

/** Saved metadata, plus the transcript from the log, plus what is running now. */
function restore(body: string, hub: Subscription): void {
  const history = new Map<string, HubEvent[]>();
  for (const event of hub.events) {
    const list = history.get(event.session);
    if (list) list.push(event);
    else history.set(event.session, [event]);
  }
  // Anything started while the file was being read stays in front of it.
  const here = new Set(sessions.map((session) => session.id));
  const running = new Map(hub.sessions.map((session) => [session.session, session]));
  const replay = (session: Session): Session => {
    if (here.has(session.id)) return session;
    return (history.get(session.id) ?? []).reduce((current, event) => applyTranscript(current, event, replays).session, session);
  };
  // After a reload of the window alone, agents are still running.
  const busy = (id: string) => {
    const state = running.get(id)?.state;
    return !!state && state !== "draft" && state !== "saved";
  };
  const stored = parseSessions(body, now(), (id) => keepsTerminal(id) || busy(id), replay);
  const found = stored.sessions.filter((session) => !here.has(session.id)).map((session) => {
    const live = running.get(session.id);
    if (!live || !busy(session.id)) return session;
    if (live.permission) setPermission(session.id, live.permission);
    return { ...session, phase: live.state, procId: live.procId, acpSessionId: live.acpSessionId };
  });
  sessions = [...sessions, ...found];
  activeId ??= stored.activeId;
  loaded = true;
  for (const id of stored.dropped) if (!here.has(id)) void invoke("session_delete", { session: id }).catch(() => {});
  const added = new Set(found.map((session) => session.id));
  for (const event of arriving ?? []) if (event.seq > hub.seq && added.has(event.session)) onEvent(event);
  const active = activeId ? get(activeId) : undefined;
  const shown = active?.usage ? active : sessions.find((session) => session.usage);
  if (shown?.usage) publishUsage(shown, shown.usage);
  emit();
  if (inView) {
    markSeen(activeId);
    markSeen(besideId);
  }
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
  listenPromise = listen<HubEvent>("hub-event", (event) => {
    arriving?.push(event.payload);
    onEvent(event.payload);
  })
    .then((stop) => {
      unlisten = stop;
    })
    .catch(() => {
      listenPromise = null;
    });
  return listenPromise;
}

function setPermission(id: string, ask: { requestId?: unknown; params?: unknown }): void {
  const parsed = permissionFromRequest({ id: ask.requestId, method: "session/request_permission", params: ask.params });
  permissions = { ...permissions, [id]: parsed };
  if (parsed && acceptAlls[id]) autoAnswer(id);
}

function clearPermission(id: string): void {
  if (permissions[id]) permissions = { ...permissions, [id]: null };
}

function onEvent(event: HubEvent): void {
  const session = get(event.session);
  if (!session) return;
  if (event.kind === "permission.ask") {
    setPermission(session.id, event.data);
    emit();
    return;
  }
  if (event.kind === "permission.answered") {
    clearPermission(session.id);
    emit();
    return;
  }
  const applied = applyTranscript(session, event, replays);
  const stateChange = event.kind === "session.state" || event.kind === "session.ended";
  const next = stateChange ? withState(applied.session, event.data) : applied.session;
  if (next === session) return;
  if (!next.procId) clearPermission(next.id);
  // A new process, or none, starts without Accept all.
  if (acceptAlls[next.id] && (next.procId !== session.procId || (next.phase !== "ready" && next.phase !== "busy"))) {
    const { [next.id]: _off, ...rest } = acceptAlls;
    acceptAlls = rest;
  }
  // A turn that ends out of sight is "done" until the session is opened.
  if (stateChange && session.phase === "busy" && next.phase === "ready" && !(inView && (activeId === next.id || besideId === next.id))) next.unseen = true;
  patch(next.id, next, isTextChunk(event) ? emitSoon : emit);
  // F-063: each session keeps its own; the bar follows the one in focus.
  if (applied.usage && next.id === activeId) publishUsage(next, applied.usage);
  // A new agent session, a prompt and a finished turn are worth keeping at once.
  const turn = stateChange && next.phase !== session.phase && (next.phase === "ready" || next.phase === "busy" || next.phase === "readonly");
  if (turn) void flushStore();
}

/** A piece of a message or a thought. Everything else is shown at once. */
function isTextChunk(event: HubEvent): boolean {
  const kind = (event.data?.update as { sessionUpdate?: unknown } | undefined)?.sessionUpdate;
  return event.kind === "session.update" && typeof kind === "string" && kind.endsWith("_chunk");
}

/** The hub reports a state and a reason; the words for it are chosen here. */
function withState(session: Session, data: Record<string, unknown>): Session {
  const phase = data.state as Phase;
  const next: Session = {
    ...session,
    phase,
    procId: typeof data.procId === "string" ? data.procId : null,
    acpSessionId: typeof data.acpSessionId === "string" ? data.acpSessionId : null,
  };
  const detail = typeof data.detail === "string" ? data.detail : "";
  // An exit nobody asked for (a close says "closed") is a crash.
  next.crashed = phase === "ended" && data.reason === "exit" && (session.phase !== "ended" || session.crashed === true);
  switch (data.reason) {
    case "full":
      next.note = notRunning(true);
      break;
    case "auth":
      next.note = signInNote(session.agentId, authHint({ authMethods: data.authMethods }));
      break;
    case "exited":
      next.note = exitedNote(session.agentId);
      break;
    case "failed":
      next.note = detail === "session ended" ? exitedNote(session.agentId) : detail;
      break;
    case "unsupported":
      next.note = READONLY_UNSUPPORTED;
      break;
    case "loadFailed":
      next.note = READONLY_LOAD;
      break;
    // The process went away, or was set aside; what the session says does not change.
    case "suspended":
      break;
    case "exit":
      if (phase === "ended") next.note = "Session ended.";
      break;
    default:
      if (phase === "starting") next.note = `Starting ${session.agentId === GROK ? "grok" : agentName(session.agentId)}…`;
      else if (phase === "ended") next.note = "Session ended.";
      else if (typeof data.stopReason === "string" && data.stopReason !== "end_turn") next.note = `Stopped: ${data.stopReason}`;
      else next.note = "";
  }
  return next;
}

/** A hub command. A failure leaves the session as the events last described it. */
async function command<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  try {
    return await invoke<T>(name, args);
  } catch (error) {
    console.warn(`${name} failed:`, errorMessage(error));
    return null;
  }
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
  const before = activeId;
  await newSession();
  // Never into the session that was already open.
  if (!activeId || activeId === before) return;
  await sendPrompt(activeId, text);
}

async function defaultCwd(): Promise<string> {
  try {
    return await invoke<string>("terminal_default_cwd");
  } catch {
    return "";
  }
}

function blank(id: string, agentId: string, cwd: string): Session {
  return {
    id,
    agentId,
    procId: null,
    acpSessionId: null,
    title: DEFAULT_TITLE,
    cwd,
    createdAt: now(),
    updatedAt: now(),
    phase: "draft",
    note: "",
    blocks: [],
    usage: null,
    keys: 1,
    scheduled: false,
    userCreated: false,
  };
}

/**
 * `placeholder`: the app needed something to show; the user did not ask for a session.
 * `agent`: the one picked from the menu; without it, the default.
 */
export async function newSession({ placeholder = false, agent = "", folder = "" } = {}): Promise<string | null> {
  const agentId = agent || (await refreshAgents()).default;
  const cwd = folder || (await defaultCwd());
  await ensureListen();
  const id = await command<string>("session_create", { agent: agentId, cwd });
  if (!id) return null;
  const session: Session = {
    ...blank(id, agentId, cwd),
    note: cwd ? "" : "Couldn't find a home directory to start in.",
    userCreated: !placeholder,
  };
  sessions = [session, ...sessions];
  activeId = session.id;
  setTerminalUsage(null);
  emit();
  return id;
}

/**
 * F-064: a new session with another agent in the same folder, its composer holding
 * a note about this one. Nothing is sent. Null when it could not be started.
 */
export async function handoffTo(sessionId: string, agentId: string): Promise<string | null> {
  const from = get(sessionId);
  if (!from || from.phase === "busy" || from.phase === "starting") return null;
  const branch = (await command<string>("git_branch", { cwd: from.cwd })) ?? "";
  const note = handoffNote(get(sessionId) ?? from, agentName(from.agentId), branch);
  const id = await newSession({ agent: agentId, folder: from.cwd });
  if (!id) return null;
  setDraft(id, note, false);
  // Linking is not activity: neither session's `updatedAt` moves.
  sessions = sessions.map((session) => {
    if (session.id === id) return { ...session, handoffFrom: sessionId };
    if (session.id === sessionId) return { ...session, handoffTo: id };
    return session;
  });
  emit();
  await flushStore();
  return id;
}

export function openSession(id: string): void {
  activeId = id;
  markSeen(id);
  const session = get(id);
  if (session?.usage) publishUsage(session, session.usage);
  else setTerminalUsage(null);
  emit();
  if (!session) return;
  if (session.procId && (session.phase === "starting" || session.phase === "ready" || session.phase === "busy")) return;
  // Without an agent session to load, wait for a prompt before starting one.
  if (session.phase === "draft" || !session.acpSessionId) return;
  void command("session_open", { session: id, fresh: false });
}

/** Read-only transcript: start a new agent session in the same folder, below the saved one. */
export async function continueSession(id: string): Promise<void> {
  const session = get(id);
  if (!session || session.procId) return;
  await command("session_open", { session: id, fresh: true });
}

/** Close the process if any, and remove the session and its saved transcript. */
export async function deleteSession(id: string): Promise<void> {
  await loadStore();
  if (!get(id)) return;
  sessions = sessions.filter((item) => item.id !== id);
  replays.delete(id);
  const { [id]: _gone, ...rest } = permissions;
  permissions = rest;
  const { [id]: _off, ...others } = acceptAlls;
  acceptAlls = others;
  if (activeId === id) {
    activeId = null;
    setTerminalUsage(null);
  }
  emit();
  await command("session_delete", { session: id });
  await flushStore();
}

export function setCwd(id: string, cwd: string): void {
  const session = get(id);
  if (!session || (session.phase !== "draft" && session.phase !== "error")) return;
  patch(id, { cwd });
  void command("session_cwd", { session: id, cwd });
}

/** False means it was not sent, so the composer keeps the text. */
export async function sendPrompt(id: string, text: string, fromChat = false): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed || !get(id)) return false;
  if (fromChat) return (await sendFromChat(id, trimmed)) === "sent";
  return (await command<string>("session_prompt", { session: id, content: trimmed })) === "sent";
}

/** "Send now" from the grok.com chat (F-043): your prompt, labeled as brought over. */
export async function sendFromChat(id: string, text: string): Promise<"sent" | "full" | "no"> {
  const trimmed = text.trim();
  if (!trimmed || !get(id)) return "no";
  const sent = await command<"sent" | "full" | "no">("session_prompt", { session: id, content: trimmed, fromChat: true });
  return sent ?? "no";
}

let scheduledStart = false;

/** Start one scheduled Terminal session and send its prompt once. Never approves a permission. */
export async function beginScheduled(input: { name: string; prompt: string; cwd: string }): Promise<"ran" | "too many" | "failed"> {
  if (scheduledStart) return "too many";
  scheduledStart = true;
  try {
    const cwd = input.cwd.trim() || (await defaultCwd());
    if (!cwd) return "failed";
    await ensureListen();
    const title = `Scheduled: ${input.name.trim() || "task"}`;
    let id: string;
    try {
      id = await invoke<string>("session_create", { agent: GROK, cwd, title, scheduled: true });
    } catch (error) {
      return errorMessage(error) === "too many active" ? "too many" : "failed";
    }
    sessions = [{ ...blank(id, GROK, cwd), title, scheduled: true }, ...sessions];
    emit();
    const sent = await command<string>("session_prompt", { session: id, content: input.prompt });
    if (sent === "full") {
      sessions = sessions.filter((item) => item.id !== id);
      emit();
      await command("session_delete", { session: id });
      return "too many";
    }
    return sent === "sent" ? "ran" : "failed";
  } finally {
    scheduledStart = false;
  }
}

export function answerPermission(id: string, optionId: string): void {
  const ask = permissions[id];
  if (!ask || !ask.options.some((option) => option.optionId === optionId)) return;
  clearPermission(id);
  emit();
  void command("permission_answer", { session: id, requestId: ask.rpcId, optionId });
}

/** F-069: answer a waiting request with "always" (for this session) if offered, else "once". Never "reject". */
function autoAnswer(id: string): void {
  const options = permissions[id]?.options ?? [];
  const pick = options.find((o) => o.kind === "allow_always" && o.lifetime !== "longer") ?? options.find((o) => o.kind === "allow_once");
  if (pick) answerPermission(id, pick.optionId);
}

/** F-069: turn Accept all on or off for one session. On also switches a bypass mode, when the agent offers one. */
export function setAcceptAll(id: string, on: boolean): void {
  const session = get(id);
  if (!session || (session.phase !== "ready" && session.phase !== "busy")) return;
  const mode = session.config?.find((o) => o.category === "mode" && o.type === "select");
  if (on) {
    if (acceptAlls[id]) return;
    acceptAlls = { ...acceptAlls, [id]: {} };
    const bypass = mode?.type === "select" && !inDanger(mode) ? mode.groups.flatMap((g) => g.choices).find(isDanger) : undefined;
    if (mode && bypass) {
      acceptAlls[id].restore = { configId: mode.id, from: mode.current as string, to: bypass.value };
      void setConfig(id, mode.id, bypass.value);
    }
    emit();
    if (permissions[id]) autoAnswer(id);
    return;
  }
  const restore = acceptAlls[id]?.restore;
  const { [id]: _off, ...rest } = acceptAlls;
  acceptAlls = rest;
  emit();
  const now = session.config?.find((o) => o.id === restore?.configId);
  if (restore && now?.current === restore.to) void setConfig(id, restore.configId, restore.from);
}

/** F-056: change a setting. The chips follow what the agent answers, not the click. */
export async function setConfig(id: string, configId: string, value: ConfigValue): Promise<void> {
  if (!get(id)) return;
  try {
    await invoke("session_set_config", { session: id, configId, value });
  } catch (error) {
    patch(id, { note: `That setting was not changed: ${scrub(errorMessage(error))}` });
  }
}

export function stopTurn(id: string): void {
  if (!get(id)?.procId) return;
  void command("session_cancel", { session: id });
}

export async function endSession(id: string): Promise<void> {
  if (!get(id)) return;
  await command("session_close", { session: id });
}
