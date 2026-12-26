// Load and save organization.json. Terminal sessions stay in their own file;
// this only keeps pins, names, colors, and folders, plus chats the pane has visited.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  canonicalConversationUrl,
  canonicalSideUrl,
  conversationIdFromUrl,
  createFolder,
  findChat,
  deleteFolder,
  emptyStore,
  forgetItem,
  isMarkedTerminal,
  moveToFolder,
  noteChatVisit,
  parseStoreJson,
  removeTerminal,
  renameFolder,
  renameItem,
  serializeStore,
  setFolderCollapsed,
  setFolderColor,
  setItemColor,
  setPinned,
  syncTerminal,
  type LabelColor,
  type OrgItem,
  type OrgStore,
  type TerminalRef,
} from "./model";

interface VisitPayload {
  url?: string;
  title?: string | null;
  fallbackTitle?: string;
}

const listeners = new Set<() => void>();
let store: OrgStore = emptyStore();
let loaded = false;
/** False when the file could not be read. It is then never written over. */
let readable = false;
/** The conversation the sidebar shows as active. Moves on click (F-053). */
let currentChatUrl = "";
/** The conversation the chat pane last reported. */
let confirmedChatUrl = "";
/** A click the pane has not reported yet. Stale reports from the old page must not undo it. */
let pending: { url: string; at: number } | null = null;
/** How long a click outranks reports from the page it is leaving. */
export const PENDING_MS = 4000;
let starting: Promise<void> | null = null;
let saveTimer = 0;

export function watchOrg(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function orgSnapshot(): OrgStore {
  return store;
}

export function activeChatUrl(): string {
  return currentChatUrl;
}

export function initOrg(): Promise<void> {
  if (!starting) starting = doInit();
  return starting;
}

/** Must this saved session be kept? Yes if marked, or if the marks could not be read. */
export function keepsTerminal(id: string): boolean {
  return !readable || isMarkedTerminal(store, id);
}

export function applyTerminal(sessions: TerminalRef[], complete = false): void {
  if (!loaded) return;
  const next = syncTerminal(store, sessions, now(), complete);
  if (next === store) return;
  commit(next);
}

export function dropTerminalItem(id: string): void {
  commit(removeTerminal(store, id));
}

export function pinItem(id: string, pinned: boolean): void {
  commit(setPinned(store, id, pinned));
}

export function renameOrgItem(id: string, title: string): void {
  commit(renameItem(store, id, title));
}

export function colorItem(id: string, color: LabelColor | null): void {
  commit(setItemColor(store, id, color));
}

export function moveItem(id: string, folderId: string | null): void {
  commit(moveToFolder(store, id, folderId));
}

export function addFolder(name: string, id: string): void {
  commit(createFolder(store, name, id));
}

export function renameOrgFolder(id: string, name: string): void {
  commit(renameFolder(store, id, name));
}

export function colorFolder(id: string, color: LabelColor | null): void {
  commit(setFolderColor(store, id, color));
}

export function collapseFolder(id: string, collapsed: boolean): void {
  commit(setFolderCollapsed(store, id, collapsed));
}

export function removeFolder(id: string): void {
  commit(deleteFolder(store, id));
}

export function forgetOrgItem(id: string): void {
  commit(forgetItem(store, id));
}

/** Make sure a history row has a local org record, then return its id. */
/**
 * #118: the org item for a sidebar Bot or Project, created on first right-click. `key` is the
 * row's stable key. Returns the item id.
 */
export function ensureSideLink(kind: "bot" | "project", key: string, url: string | undefined, title: string): string | null {
  const id = `${kind}:${key}`.slice(0, 200);
  const existing = store.items.find((item) => item.id === id);
  if (existing) return existing.id;
  const link = canonicalSideUrl(url ?? "") ?? (kind === "bot" ? canonicalSideUrl(`https://grok.com/bot/name.${encodeURIComponent(key).replace(/%/g, "_")}`) : null);
  if (!link) return null;
  const item: OrgItem = { id, kind: "chat", title: title.trim() || (kind === "bot" ? "Bot" : "Project"), url: link, pinned: false, lastOpened: now() };
  commit({ ...store, items: [item, ...store.items] });
  return id;
}

export function ensureConversation(convId: string, title: string): string | null {
  const url = `https://grok.com/c/${convId}`;
  if (!canonicalConversationUrl(url)) return null;
  const next = noteChatVisit(store, url, title, now());
  if (next !== store) commit(next);
  return findChat(orgSnapshot(), convId)?.id ?? null;
}

export async function openChat(url: string): Promise<void> {
  const canon = canonicalConversationUrl(url);
  if (!canon) return;
  const previous = currentChatUrl;
  // F-053: the highlight is local state, so it moves before anything else happens.
  if (previous !== canon.url) {
    currentChatUrl = canon.url;
    pending = { url: canon.url, at: Date.now() };
  }
  const next = noteChatVisit(store, canon.url, null, now());
  if (next !== store && serializeStore(next) !== serializeStore(store)) commit(next);
  else if (previous !== canon.url) notify();
  if (previous === canon.url) return;
  try {
    await invoke("chat_open_url", { url: canon.url });
  } catch {
    // The row is already saved. Put the highlight back; navigation can be tried again.
    if (pending?.url === canon.url) {
      pending = null;
      currentChatUrl = confirmedChatUrl || previous;
      notify();
    }
  }
}

/** Apply a URL the chat pane reported. Returns false when it is stale (the old page
 *  still reporting during a switch) and must not move the highlight. */
export function applyReportedUrl(url: string, nowMs = Date.now()): boolean {
  confirmedChatUrl = url;
  if (pending && nowMs - pending.at < PENDING_MS && pending.url !== url) return false;
  pending = null;
  currentChatUrl = url;
  return true;
}

async function doInit(): Promise<void> {
  try {
    const raw = await invoke<string>("org_store_load");
    store = parseStoreJson(raw);
    readable = true;
  } catch {
    store = emptyStore();
  }
  loaded = true;
  notify();
  try {
    await listen<VisitPayload>("org-visit", (event) => {
      const payload = event.payload;
      if (!payload || typeof payload.url !== "string") return;
      const title = typeof payload.title === "string" ? payload.title : null;
      const canon = canonicalConversationUrl(payload.url);
      if (!canon) return;
      const convId = conversationIdFromUrl(canon.url);
      const same = confirmedChatUrl === canon.url;
      const hidden = convId ? (store.hiddenChats ?? []).includes(convId) : false;
      const moved = currentChatUrl !== canon.url;
      const fresh = applyReportedUrl(canon.url);
      // A title refresh for the open chat must not undo Forget.
      if (same && hidden) return;
      const before = store;
      commit(noteChatVisit(store, canon.url, title, now()));
      if (fresh && moved && store === before) notify();
    });
  } catch {
    // Events are unavailable outside the shell. The store still works in memory.
  }
}

function commit(next: OrgStore): void {
  if (next === store) return;
  if (serializeStore(next) === serializeStore(store)) return;
  store = next;
  notify();
  scheduleSave();
}

function notify(): void {
  for (const listener of listeners) listener();
}

function scheduleSave(): void {
  if (!readable) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    const body = serializeStore(store);
    void invoke("org_store_save", { body }).catch((error) => {
      // Kept in memory. The next edit tries again.
      console.warn("organization save failed", error);
    });
  }, 400);
}

function now(): string {
  return new Date().toISOString();
}
