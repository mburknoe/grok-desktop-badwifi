// Asks Rust to pull history. The grok.com page is never given a way to call us.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  botIndex,
  emptyHistory,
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
const CACHE_DAYS = 30;

function loadCache(): HistoryView {
  const empty = emptyHistory();
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return empty;
    const saved = JSON.parse(raw) as { at?: number; list?: string; pinned?: string; projects?: string; entries?: string };
    if (typeof saved.at !== "number" || Date.now() - saved.at > CACHE_DAYS * 86_400_000) return empty;
    const list = parseHistoryPayload(saved.list ?? "");
    if (list.status !== "ok") return empty;
    return {
      ...empty,
      ...list,
      nextPageToken: "",
      pinned: parsePinned(saved.pinned ?? ""),
      projects: parseProjects(saved.projects ?? ""),
      entries: parseInventory(saved.entries ?? "").filter((entry) => entry.section === "bots"),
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
        at: Date.now(),
        list,
        pinned: JSON.stringify({ status: "ok", conversations: view.pinned }),
        projects: JSON.stringify({ status: "ok", projects: view.projects }),
        entries: JSON.stringify({ entries: view.entries.filter((entry) => entry.section === "bots") }),
      }),
    );
  } catch {
    // A full or blocked store only costs the instant start.
  }
}

let view: HistoryView = loadCache();
// Bot ids the last complete list pull named (F-049); null until one did.
let listed: Set<string> | null = null;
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
      view = mergeHistory(view, parsed, pageToken);
      // F-049: a complete pull is the one thing that drops a deleted bot at once.
      if (signedOutReply(parsed)) listed = null;
      else if (parsed.status === "ok" && !pageToken && !nextSearch) listed = listedBots(parsed, pageToken, nextSearch);
      view = { ...view, entries: dropUnlistedBots(view.entries, listed) };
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
      view = mergeHistory(
        view,
        { status: "unavailable", source: "none", reason: "error", httpStatus: 0, items: [], groups: [], nextPageToken: "" },
        pageToken,
      );
      emit();
    }
  });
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
    const entries = dropUnlistedBots(mergeInventory(view.entries, parseInventory(raw)), listed);
    if (!same(view.entries, entries)) {
      view = { ...view, entries };
      emit();
    }
  } catch {
    // Fixed entries still show. A miss falls back to Show grok.com sidebar.
  }
  scheduleBotRetry();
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
      view = { ...view, projects };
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
