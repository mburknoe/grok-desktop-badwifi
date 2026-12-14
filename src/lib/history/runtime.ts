// Asks Rust to pull history. The grok.com page is never given a way to call us.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  applyBotStatus,
  botIndex,
  botKey,
  emptyHistory,
  dropProjectBots,
  dropUnlistedBots,
  listedBots,
  mergeHistory,
  mergeInventory,
  parseHistoryPayload,
  parseInventory,
  parsePinned,
  parseProjects,
  signedOutReply,
  type HistoryView,
} from "./model";

const listeners = new Set<() => void>();
// F-033: the last good sidebar is kept on this device, so it shows at once on
// launch and stays steady while grok.com pages load. Titles, ids and times only,
// the same fields the org store already keeps. A sign-out clears it.
const CACHE_KEY = "grok-desktop.sidebar-cache";
// F-070: a cache written by another build or layout is ignored. Raise the first
// number when the saved fields, or how they are read, change.
const CACHE_VERSION = `2|${__GD_VERSION__}|${__GD_COMMIT__}`;
const CACHE_DAYS = 30;

function loadCache(): HistoryView {
  const empty = emptyHistory();
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return empty;
    const saved = JSON.parse(raw) as { version?: string; at?: number; list?: string; pinned?: string; projects?: string; entries?: string };
    if (saved.version !== CACHE_VERSION) {
      localStorage.removeItem(CACHE_KEY);
      return empty;
    }
    if (typeof saved.at !== "number" || Date.now() - saved.at > CACHE_DAYS * 86_400_000) return empty;
    const list = parseHistoryPayload(saved.list ?? "");
    if (list.status !== "ok") return empty;
    const projects = parseProjects(saved.projects ?? "");
    return {
      ...empty,
      ...list,
      nextPageToken: "",
      pinned: parsePinned(saved.pinned ?? ""),
      projects,
      // F-074: a cached bot is never "working"; status comes from a live read.
      entries: applyBotStatus(dropProjectBots(parseInventory(saved.entries ?? "").filter((entry) => entry.section === "bots"), projects), []),
    };
  } catch {
    return empty;
  }
}

function saveCache(): void {
  try {
    if (view.status !== "ok") {
      if (view.reason === "http" && (view.httpStatus === 401 || view.httpStatus === 403)) localStorage.removeItem(CACHE_KEY);
      return;
    }
    const list = JSON.stringify({
      status: "ok",
      source: view.source,
      conversations: view.items.slice(0, 200).map((item) => ({ ...item, kind: item.kind })),
      groups: view.groups.map((group) => ({ ...group, ids: group.ids.slice(0, 200) })),
    });
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        version: CACHE_VERSION,
        at: Date.now(),
        list,
        pinned: JSON.stringify({ status: "ok", conversations: view.pinned }),
        projects: JSON.stringify({ status: "ok", projects: view.projects }),
        entries: JSON.stringify({ entries: applyBotStatus(view.entries.filter((entry) => entry.section === "bots"), []) }),
      }),
    );
  } catch {
    // A full or blocked store only costs the instant start.
  }
}

let view: HistoryView = loadCache();
// Bot ids the last complete list pull named (F-049); null until one did.
let listed: Set<string> | null = null;
// Every bot id any complete pull has named since sign-in (F-051).
const everListed = new Set<string>();
// F-051: one 401/403 can be a proxy challenge. Only a second one is a sign-out.
const AUTH_RETRY_MS = 3_000;
const AUTH_RETRY_MAX = 3;
let authStrikes = 0;
let authRetries = 0;
let authTimer: ReturnType<typeof setTimeout> | null = null;
let lastDrop: { reason: string; at: number } | null = null;
let chain: Promise<void> = Promise.resolve();
let search = "";

export function watchHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function historySnapshot(): HistoryView {
  return view;
}

export type { HistoryView };

export function refreshHistory(nextSearch: string, pageToken = "", reason = "startup"): Promise<void> {
  search = nextSearch;
  return enqueue(async () => {
    try {
      const raw = await invoke<string>("history_list", { search: nextSearch, pageToken, reason });
      if (!raw) return;
      if (nextSearch !== search) return;
      const parsed = parseHistoryPayload(raw);
      // With a list in hand Rust answers "ok", its cached items and the 401. A
      // list read from the page itself ("dom") shows we are still signed in.
      if (signedOutReply(parsed) && (parsed.status !== "ok" || parsed.source === "api")) {
        onAuthFailure(parsed, pageToken);
        // The signed-out page's own entries (menu links) are still read.
        if (reason === "startup" || reason === "route") await pullInventory();
        return;
      }
      if (parsed.status === "ok") clearAuthStrikes();
      else retryAuth();
      view = mergeHistory(view, parsed, pageToken);
      // F-049: a complete pull is the one thing that drops a deleted bot at once.
      if (parsed.status === "ok" && !pageToken && !nextSearch) {
        listed = listedBots(parsed, pageToken, nextSearch);
        listed?.forEach((id) => everListed.add(id));
      }
      const entries = dropUnlistedBots(view.entries, listed, everListed);
      noteDrop(view.entries, entries, "not in the full list");
      view = { ...view, entries };
      emit();
      if (reason === "startup" || reason === "route" || (parsed.status === "ok" && reason !== "page")) {
        await pullInventory();
      }
      if (parsed.status === "ok" && reason !== "page" && reason !== "search") {
        await pullPinned();
        await pullProjects();
      }
    } catch {
      if (nextSearch !== search) return;
      retryAuth();
      view = mergeHistory(
        view,
        { status: "unavailable", source: "none", reason: "error", httpStatus: 0, items: [], groups: [], nextPageToken: "" },
        pageToken,
      );
      emit();
    }
  });
}

function onAuthFailure(parsed: ReturnType<typeof parseHistoryPayload>, pageToken: string): void {
  authStrikes++;
  const refused = { ...parsed, status: "unavailable" as const, source: "none" as const, items: [], groups: [], nextPageToken: "" };
  if (authStrikes < 2) {
    retryAuth();
    // Nothing on screen to protect: say "signed out" at once.
    if (view.status !== "ok" && botKeys(view.entries).length === 0) view = mergeHistory(view, refused, "");
    // Keep everything, cache included. A page that failed must not ask again at once.
    else if (pageToken) view = { ...view, nextPageToken: "" };
    else return;
    emit();
    return;
  }
  stopAuthRetry();
  listed = null;
  everListed.clear();
  const before = view.entries;
  view = mergeHistory(view, refused, "");
  noteDrop(before, view.entries, "signed out");
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    // saveCache tries again.
  }
  emit();
}

/** After a first 401/403, ask again shortly. A few tries, in case the page is busy. */
function retryAuth(): void {
  if (authStrikes !== 1 || authTimer || authRetries >= AUTH_RETRY_MAX) return;
  authRetries++;
  authTimer = setTimeout(() => {
    authTimer = null;
    void refreshHistory(search, "", "retry");
  }, AUTH_RETRY_MS);
}

function stopAuthRetry(): void {
  if (authTimer) clearTimeout(authTimer);
  authTimer = null;
}

function clearAuthStrikes(): void {
  stopAuthRetry();
  authStrikes = 0;
  authRetries = 0;
}

function botKeys(entries: HistoryView["entries"]): string[] {
  return entries.filter((entry) => entry.section === "bots").map((entry) => botKey(entry.label));
}

function noteDrop(before: HistoryView["entries"], after: HistoryView["entries"], reason: string): void {
  const left = new Set(botKeys(after));
  if (botKeys(before).some((key) => !left.has(key))) lastDrop = { reason, at: Date.now() };
}

/** Counts only, for Settings > History diagnostics (F-051). */
export function botDiagnostics(): string {
  const api = [...view.items, ...view.pinned].filter((item) => item.kind === "bot");
  const drop = lastDrop ? `${lastDrop.reason} at ${new Date(lastDrop.at).toLocaleTimeString()}` : "none";
  return `${botKeys(view.entries).length} in roster · ${botKeys(loadCache().entries).length} cached · ${new Set(api.map((item) => item.id)).size} API bot chats · last drop: ${drop}`;
}

// grok.com fills its bot list over a websocket after the page is ready, so a
// slow page (software rendering on Linux, bad Wi-Fi) can be read before the
// bots arrive. Without bots, read the sidebar again a few times.
const BOT_RETRY_MS = [2_500, 6_000, 15_000, 30_000];
let botTimer: ReturnType<typeof setTimeout> | null = null;
let botTries = 0;

async function pullInventory(fromRetry = false): Promise<void> {
  if (!fromRetry) botTries = 0;
  try {
    const raw = await invoke<string>("history_inventory");
    const fresh = parseInventory(raw);
    const merged = mergeInventory(view.entries, fresh);
    noteDrop(view.entries, merged, botKeys(fresh).length < botKeys(view.entries).length ? "missing from several reads" : "replaced by a new set");
    const unlisted = dropUnlistedBots(merged, listed, everListed);
    noteDrop(merged, unlisted, "not in the full list");
    const kept = dropProjectBots(unlisted, view.projects);
    noteDrop(unlisted, kept, "a project, not a bot");
    const entries = applyBotStatus(kept, fresh);
    if (!same(view.entries, entries)) {
      view = { ...view, entries };
      emit();
    }
  } catch {
    // Fixed entries still show. A miss falls back to Show grok.com sidebar.
    showStatus([]);
  }
  scheduleBotRetry();
}

/** F-074: listeners only. Status is not cached, so there is nothing to save. */
function showStatus(fresh: HistoryView["entries"]): void {
  const entries = applyBotStatus(view.entries, fresh);
  if (entries === view.entries) return;
  view = { ...view, entries };
  for (const listener of listeners) listener();
}

let statusQueued = false;

/** F-074: the page's bot rows changed. Reads their status; the roster stays. */
export function refreshBotStatus(): Promise<void> {
  if (statusQueued) return chain;
  statusQueued = true;
  return enqueue(async () => {
    statusQueued = false;
    try {
      const fresh = parseInventory(await invoke<string>("history_inventory"));
      // Bots that only just rendered go through the usual roster merge.
      if (botKeys(view.entries).length === 0 && botKeys(fresh).length > 0) await pullInventory();
      else showStatus(fresh);
    } catch {
      showStatus([]);
    }
  });
}

function scheduleBotRetry(): void {
  if (botTimer) clearTimeout(botTimer);
  botTimer = null;
  const hasBots = view.entries.some((entry) => entry.section === "bots");
  if (hasBots || view.status !== "ok" || botTries >= BOT_RETRY_MS.length) return;
  const wait = BOT_RETRY_MS[botTries++];
  botTimer = setTimeout(() => {
    botTimer = null;
    void enqueue(() => pullInventory(true));
  }, wait);
}

let clearing: Promise<void> | null = null;

/**
 * F-070: "Reload and clear app cache". Drops our sidebar and list caches, reloads
 * the grok.com pane and reads the lists again. Cookies, the sign-in and settings
 * (theme, zoom, pins, folders) are not touched.
 */
export function clearAppCache(): Promise<void> {
  clearing ??= runClear().finally(() => {
    clearing = null;
  });
  return clearing;
}

async function runClear(): Promise<void> {
  // Queued behind any running pull, so that pull cannot bring the old lists back.
  await enqueue(async () => {
    stopAuthRetry();
    if (botTimer) clearTimeout(botTimer);
    botTimer = null;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    authStrikes = 0;
    authRetries = 0;
    botTries = 0;
    listed = null;
    everListed.clear();
    lastDrop = null;
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch {
      // The next save overwrites it.
    }
    view = emptyHistory();
    for (const listener of listeners) listener();
    // Rust drops its lists, reloads grok.com and answers once the page is back.
    // With no pane to reload, the lists are still read again.
    await invoke("history_reset").catch(() => {});
  });
  await refreshHistory(search, "", "retry");
}

/** Clicks a button-only bot where it is now. Throws when this page has no such row. */
export async function openBot(label: string): Promise<void> {
  const index = botIndex(parseInventory(await invoke<string>("history_inventory")), label);
  if (index === null) throw new Error("bot not on this page");
  await invoke("history_click", { index });
}

async function pullPinned(): Promise<void> {
  try {
    const raw = await invoke<string>("history_pinned");
    const pinned = parsePinned(raw);
    if (raw && parseStatus(raw) === "ok" && !same(view.pinned, pinned)) {
      view = { ...view, pinned };
      emit();
    }
  } catch {
    // The chat list still shows. Pins stay as they were.
  }
}

async function pullProjects(): Promise<void> {
  try {
    const raw = await invoke<string>("history_projects");
    const projects = raw && parseStatus(raw) === "ok" ? parseProjects(raw) : null;
    if (projects && !same(view.projects, projects)) {
      const entries = dropProjectBots(view.entries, projects);
      noteDrop(view.entries, entries, "a project, not a bot");
      view = { ...view, projects, entries };
      emit();
    }
  } catch {
    // Imagine, Library and the project fallback stay reachable.
  }
}

function parseStatus(raw: string): string {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return "";
    const status = (value as { status?: unknown }).status;
    return typeof status === "string" ? status : "";
  } catch {
    return "";
  }
}

export function loadMoreHistory(): Promise<void> {
  if (!view.nextPageToken) return Promise.resolve();
  return refreshHistory(search, view.nextPageToken, "page");
}

export function reloadHistory(): Promise<void> {
  return refreshHistory(search, "", "retry");
}

let retryListening = false;

/** Rust emits this only when the retry policy wants a pull. */
export function listenForHistoryRetry(): void {
  if (retryListening) return;
  retryListening = true;
  void listen("gd-history-retry", (event) => {
    const reason = typeof event.payload === "string" ? event.payload : "ready";
    void refreshHistory(search, "", reason);
  }).catch(() => {
    retryListening = false;
  });
  void listen("gd-bot-status", () => void refreshBotStatus()).catch(() => {});
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const job = chain.then(task, task);
  chain = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}

/** Pulled lists are plain data. An unchanged one must not wake the sidebar again. */
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function emit(): void {
  for (const listener of listeners) listener();
  // A search result is not the sidebar; only the plain list is kept.
  if (search) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveCache, 1000);
}
