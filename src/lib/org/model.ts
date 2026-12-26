// Local organization for chats and terminal sessions.
// Pure data: no Tauri, no DOM. The sidebar and the Rust store both follow this shape.
// A bad file or an unknown field must come back as a usable store, never throw.

export const STORE_VERSION = 1;
export const MAX_ITEMS = 500;
export const MAX_FOLDERS = 100;
export const MAX_DISMISSED = 500;

/** Label colors. The strings are token suffixes defined in src/lib/tokens.css. */
export const LABEL_COLORS = [
  { id: "blue", token: "--label-blue", name: "Blue" },
  { id: "green", token: "--label-green", name: "Green" },
  { id: "amber", token: "--label-amber", name: "Amber" },
  { id: "red", token: "--label-red", name: "Red" },
  { id: "slate", token: "--label-slate", name: "Slate" },
  { id: "sand", token: "--label-sand", name: "Sand" },
] as const;

export type LabelColor = (typeof LABEL_COLORS)[number]["id"];
export type ItemKind = "terminal" | "chat";

export interface OrgItem {
  id: string;
  kind: ItemKind;
  title: string;
  customTitle?: string;
  url?: string;
  pinned: boolean;
  color?: LabelColor;
  folderId?: string;
  lastOpened: string;
}

export interface OrgFolder {
  id: string;
  name: string;
  color?: LabelColor;
  collapsed: boolean;
}

export interface OrgStore {
  version: number;
  items: OrgItem[];
  folders: OrgFolder[];
  /** Terminal session ids removed from the list. The terminal transcript is left alone. */
  dismissed: string[];
  /** grok.com conversation ids hidden by Forget. Local only. The chat on grok.com is left alone. */
  hiddenChats: string[];
}

export interface TerminalRef {
  id: string;
  title: string;
  /** Orders the Terminal list, newest first. */
  createdAt?: string;
}

export interface OrgGroups {
  pinned: OrgItem[];
  folders: { folder: OrgFolder; items: OrgItem[] }[];
  recent: OrgItem[];
}

const COLOR_IDS = new Set<string>(LABEL_COLORS.map((color) => color.id));
const ID_MAX = 200;

export function emptyStore(): OrgStore {
  return { version: STORE_VERSION, items: [], folders: [], dismissed: [], hiddenChats: [] };
}

/** grok.com conversation id used by the history list. 8 to 80 letters, digits, "_" or "-". */
export function historyId(id: string): boolean {
  return /^[A-Za-z0-9_-]{8,80}$/.test(id);
}

export function conversationIdFromUrl(raw: string): string | null {
  const canon = canonicalConversationUrl(raw);
  if (!canon) return null;
  const id = canon.url.slice(canon.url.lastIndexOf("/") + 1);
  return historyId(id) ? id : null;
}

export function findChat(store: OrgStore, convId: string): OrgItem | undefined {
  if (!historyId(convId)) return undefined;
  const urls = [`https://grok.com/c/${convId}`, `https://grok.com/chat/${convId}`];
  return store.items.find((item) => item.kind === "chat" && (item.id === convId || (item.url !== undefined && urls.includes(item.url))));
}

export function isLabelColor(value: unknown): value is LabelColor {
  return typeof value === "string" && COLOR_IDS.has(value);
}

/** CSS variable reference for a palette id. Unknown ids use the canvas, not a literal color. */
export function labelVar(color: string | undefined): string {
  const found = LABEL_COLORS.find((entry) => entry.id === color);
  return found ? `var(${found.token})` : "var(--canvas)";
}

/** "Chat 1a2b3c4d" was stored as a stand-in title before a real one arrived. Never show it. */
export function isPlaceholderTitle(title: string): boolean {
  return /^Chat(?: [A-Za-z0-9_-]{1,8})?$/.test(title.trim());
}

export const UNTITLED_CHAT = "New chat";

export function displayTitle(item: OrgItem): string {
  const custom = item.customTitle?.trim();
  if (custom) return custom;
  const title = item.title.trim();
  if (item.kind === "terminal") return title && title !== "New session" ? title : "Untitled session";
  return title && !isPlaceholderTitle(title) ? title : UNTITLED_CHAT;
}

/**
 * Title for a grok.com chat: the user's own rename, then grok.com's title from
 * the history list, then the page title the pane saw. Never the id.
 */
export function chatTitle(org: OrgItem | null | undefined, apiTitle: string | undefined): string {
  const custom = org?.customTitle?.trim();
  if (custom) return custom;
  const fromApi = apiTitle?.trim();
  if (fromApi) return fromApi;
  return org ? displayTitle(org) : UNTITLED_CHAT;
}

/**
 * grok.com conversation URL, canonical and without query or fragment.
 * Accepts /c/<id> and /chat/<id> on grok.com or www.grok.com only.
 * Returns null for every other host and path, including the rest of the navigation allowlist.
 */
export function canonicalConversationUrl(raw: string): { url: string; fallbackTitle: string } | null {
  if (raw.length > 2000) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "443") return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== "grok.com" && host !== "www.grok.com") return null;
  const parts = parsed.pathname.split("/").filter((part) => part.length > 0);
  if (parts.length !== 2) return null;
  const head = parts[0];
  const id = parts[1];
  if ((head !== "c" && head !== "chat") || !id || !validConversationId(id)) return null;
  return { url: `https://grok.com/${head}/${id}`, fallbackTitle: "" };
}

/**
 * #118: a sidebar Bot or Project kept as an org item so it can be pinned, renamed, colored or
 * put in a folder like a chat. Its URL is grok.com/bot/<id>, grok.com/project/<id>, or, for a
 * button-only bot that has no link, grok.com/bot/name:<name>.
 */
export function canonicalSideUrl(raw: string): string | null {
  if (raw.length > 2000) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "443") return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== "grok.com" && host !== "www.grok.com") return null;
  const parts = parsed.pathname.split("/").filter((part) => part.length > 0);
  if (parts.length !== 2) return null;
  const [head, id] = parts;
  if (head !== "bot" && head !== "project") return null;
  if (!id || !/^[A-Za-z0-9_:.%+-]{1,300}$/.test(id)) return null;
  return `https://grok.com/${head}/${id}`;
}

/** True for an org item that stands for a sidebar Bot or Project. */
export function isSideItem(item: Pick<OrgItem, "kind" | "url">): boolean {
  return item.kind === "chat" && !!item.url && canonicalSideUrl(item.url) !== null;
}

export function parseStoreJson(raw: string): OrgStore {
  try {
    return parseStore(JSON.parse(raw) as unknown);
  } catch {
    return emptyStore();
  }
}

export function parseStore(raw: unknown): OrgStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyStore();
  const obj = raw as Record<string, unknown>;
  const items = dedupe(asArray(obj.items).map(parseItem).filter((item): item is OrgItem => item !== null)).slice(0, MAX_ITEMS);
  const folders = dedupe(asArray(obj.folders).map(parseFolder).filter((folder): folder is OrgFolder => folder !== null)).slice(0, MAX_FOLDERS);
  const dismissed = uniqueIds(asArray(obj.dismissed)).slice(0, MAX_DISMISSED);
  const hiddenChats = uniqueHistoryIds(asArray(obj.hiddenChats)).slice(0, MAX_DISMISSED);
  return { version: STORE_VERSION, items, folders, dismissed, hiddenChats };
}

export function serializeStore(store: OrgStore): string {
  return JSON.stringify({
    version: STORE_VERSION,
    items: store.items.map(itemOut),
    folders: store.folders.map(folderOut),
    dismissed: store.dismissed,
    hiddenChats: store.hiddenChats ?? [],
  });
}

export function groupItems(store: OrgStore): OrgGroups {
  const folderIds = new Set(store.folders.map((folder) => folder.id));
  const pinned = store.items.filter((item) => item.pinned).sort(byRecent);
  const folders = store.folders.map((folder) => ({
    folder,
    items: store.items.filter((item) => !item.pinned && item.folderId === folder.id).sort(byRecent),
  }));
  const recent = store.items
    .filter((item) => !item.pinned && (!item.folderId || !folderIds.has(item.folderId)))
    .sort(byRecent);
  return { pinned, folders, recent };
}

export function setPinned(store: OrgStore, id: string, pinned: boolean): OrgStore {
  return mapItem(store, id, (item) => ({ ...item, pinned }));
}

/** Empty text clears the local name and the original title shows again. */
export function renameItem(store: OrgStore, id: string, next: string): OrgStore {
  const trimmed = clampTitle(next);
  return mapItem(store, id, (item) => {
    if (!trimmed || trimmed === item.title.trim()) {
      if (!item.customTitle) return item;
      const copy = { ...item };
      delete copy.customTitle;
      return copy;
    }
    return { ...item, customTitle: trimmed };
  });
}

export function setItemColor(store: OrgStore, id: string, color: LabelColor | null): OrgStore {
  return mapItem(store, id, (item) => {
    if (!color) {
      if (!item.color) return item;
      const copy = { ...item };
      delete copy.color;
      return copy;
    }
    return { ...item, color };
  });
}

export function moveToFolder(store: OrgStore, id: string, folderId: string | null): OrgStore {
  if (folderId && !store.folders.some((folder) => folder.id === folderId)) return store;
  return mapItem(store, id, (item) => {
    if (!folderId) {
      if (!item.folderId) return item;
      const copy = { ...item };
      delete copy.folderId;
      return copy;
    }
    return { ...item, folderId };
  });
}

export function createFolder(store: OrgStore, name: string, id: string): OrgStore {
  const trimmed = clampTitle(name).slice(0, 80);
  if (!trimmed || !validItemId(id) || store.folders.length >= MAX_FOLDERS) return store;
  if (store.folders.some((folder) => folder.id === id)) return store;
  return { ...store, folders: [...store.folders, { id, name: trimmed, collapsed: false }] };
}

export function renameFolder(store: OrgStore, id: string, name: string): OrgStore {
  const trimmed = clampTitle(name).slice(0, 80);
  if (!trimmed) return store;
  return {
    ...store,
    folders: store.folders.map((folder) => (folder.id === id ? { ...folder, name: trimmed } : folder)),
  };
}

export function setFolderColor(store: OrgStore, id: string, color: LabelColor | null): OrgStore {
  return {
    ...store,
    folders: store.folders.map((folder) => {
      if (folder.id !== id) return folder;
      if (!color) {
        if (!folder.color) return folder;
        const copy = { ...folder };
        delete copy.color;
        return copy;
      }
      return { ...folder, color };
    }),
  };
}

export function setFolderCollapsed(store: OrgStore, id: string, collapsed: boolean): OrgStore {
  return {
    ...store,
    folders: store.folders.map((folder) => (folder.id === id ? { ...folder, collapsed } : folder)),
  };
}

/** Removes the folder only. Items stay, with no folder, so they show under Recent. */
export function deleteFolder(store: OrgStore, id: string): OrgStore {
  if (!store.folders.some((folder) => folder.id === id)) return store;
  return {
    ...store,
    folders: store.folders.filter((folder) => folder.id !== id),
    items: store.items.map((item) => {
      if (item.folderId !== id) return item;
      const copy = { ...item };
      delete copy.folderId;
      return copy;
    }),
  };
}

export function forgetItem(store: OrgStore, id: string): OrgStore {
  const item = store.items.find((entry) => entry.id === id);
  if (!item) return store;
  const dismissed =
    item.kind === "terminal" && !store.dismissed.includes(id)
      ? [...store.dismissed, id].slice(0, MAX_DISMISSED)
      : store.dismissed;
  const conv = item.kind === "chat" ? conversationIdFromUrl(item.url ?? "") ?? (historyId(item.id) ? item.id : null) : null;
  const hidden = store.hiddenChats ?? [];
  const hiddenChats = conv && !hidden.includes(conv) ? [...hidden, conv].slice(0, MAX_DISMISSED) : hidden;
  return { ...store, items: store.items.filter((entry) => entry.id !== id), dismissed, hiddenChats };
}

const GENERIC_TITLES = new Set(["grok", "grok.com", "sign in", "log in", "login", "new chat", "home"]);
const TITLE_SUFFIXES = [" | grok", " - grok", " — grok", " · grok", " | xai", " - xai"];

/** Page title with the site suffix removed. Generic site titles become empty. */
export function cleanDocumentTitle(raw: string): string {
  let text = clampTitle(raw);
  const lower = text.toLowerCase();
  for (const suffix of TITLE_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      text = text.slice(0, text.length - suffix.length).trim();
      break;
    }
  }
  if (!text || GENERIC_TITLES.has(text.toLowerCase())) return "";
  return text;
}

export function noteChatVisit(
  store: OrgStore,
  rawUrl: string,
  documentTitle: string | null,
  now: string,
): OrgStore {
  const canon = canonicalConversationUrl(rawUrl);
  if (!canon) return store;
  const convId = conversationIdFromUrl(canon.url);
  const hidden = store.hiddenChats ?? [];
  const hiddenChats = convId && hidden.includes(convId) ? hidden.filter((id) => id !== convId) : hidden;
  const base = hiddenChats === hidden ? store : { ...store, hiddenChats };
  const incoming = documentTitle ? cleanDocumentTitle(documentTitle) : "";
  const title = incoming || canon.fallbackTitle;
  const existing = base.items.find((item) => item.kind === "chat" && item.url === canon.url);
  if (!existing) {
    const item: OrgItem = {
      id: convId ?? `chat:${canon.url}`,
      kind: "chat",
      title,
      url: canon.url,
      pinned: false,
      lastOpened: now,
    };
    return { ...base, items: [item, ...base.items].slice(0, MAX_ITEMS) };
  }
  return mapItem(base, existing.id, (item) => ({
    ...item,
    url: canon.url,
    title: incoming || (isPlaceholderTitle(item.title) ? "" : item.title),
    lastOpened: now,
  }));
}

/**
 * Add or refresh terminal rows from the session list. With `complete` (the saved
 * list has been read) a row whose session no longer exists is removed.
 * The session store is never written from here.
 */
export function syncTerminal(store: OrgStore, sessions: TerminalRef[], now: string, complete = false): OrgStore {
  let next = store;
  if (complete) {
    const ids = new Set(sessions.map((session) => session.id));
    const items = next.items.filter((item) => item.kind !== "terminal" || ids.has(item.id));
    if (items.length !== next.items.length) next = { ...next, items };
  }
  for (const session of sessions) {
    if (!validItemId(session.id) || next.dismissed.includes(session.id)) continue;
    const title = clampTitle(session.title) || "Untitled session";
    const opened = session.createdAt ?? now;
    const existing = next.items.find((item) => item.id === session.id);
    if (!existing) {
      const items = makeRoom(next.items);
      if (!items) continue;
      const item: OrgItem = {
        id: session.id,
        kind: "terminal",
        title,
        pinned: false,
        lastOpened: opened,
      };
      next = { ...next, items: [item, ...items] };
      continue;
    }
    if (existing.kind === "terminal" && (existing.title !== title || (session.createdAt && existing.lastOpened !== opened))) {
      next = mapItem(next, session.id, (item) => ({ ...item, title, lastOpened: session.createdAt ?? item.lastOpened }));
    }
  }
  return next;
}

/** True when the user renamed, pinned, filed, or colored this Terminal session. */
export function isMarkedTerminal(store: OrgStore, id: string): boolean {
  return store.items.some(
    (item) => item.id === id && item.kind === "terminal" && !!(item.customTitle || item.pinned || item.folderId || item.color),
  );
}

/** Remove a deleted Terminal session. Unlike Forget there is nothing left to hide. */
export function removeTerminal(store: OrgStore, id: string): OrgStore {
  const items = store.items.filter((item) => !(item.id === id && item.kind === "terminal"));
  return items.length === store.items.length ? store : { ...store, items };
}

/** A full list of visited chats must not hide new Terminal sessions: drop the oldest plain chat. */
function makeRoom(items: OrgItem[]): OrgItem[] | null {
  if (items.length < MAX_ITEMS) return items;
  const plain = items
    .filter((item) => item.kind === "chat" && !item.pinned && !item.folderId && !item.color && !item.customTitle)
    .sort(byRecent);
  const drop = plain[plain.length - 1];
  return drop ? items.filter((item) => item !== drop) : null;
}

function mapItem(store: OrgStore, id: string, fn: (item: OrgItem) => OrgItem): OrgStore {
  let changed = false;
  const items = store.items.map((item) => {
    if (item.id !== id) return item;
    const next = fn(item);
    if (next !== item) changed = true;
    return next;
  });
  return changed ? { ...store, items } : store;
}

function byRecent(a: OrgItem, b: OrgItem): number {
  return b.lastOpened.localeCompare(a.lastOpened);
}

function parseItem(value: unknown): OrgItem | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !validItemId(raw.id)) return null;
  if (raw.kind !== "terminal" && raw.kind !== "chat") return null;
  const item: OrgItem = {
    id: raw.id,
    kind: raw.kind,
    title: typeof raw.title === "string" ? clampTitle(raw.title) : "",
    pinned: raw.pinned === true,
    lastOpened: typeof raw.lastOpened === "string" ? clampPlain(raw.lastOpened, 40) : "",
  };
  if (!item.title) item.title = item.kind === "terminal" ? "New session" : "Chat";
  if (typeof raw.customTitle === "string") {
    const custom = clampTitle(raw.customTitle);
    if (custom) item.customTitle = custom;
  }
  if (isLabelColor(raw.color)) item.color = raw.color;
  if (typeof raw.folderId === "string" && validItemId(raw.folderId)) item.folderId = raw.folderId;
  if (item.kind === "chat") {
    if (typeof raw.url !== "string") return null;
    const canon = canonicalConversationUrl(raw.url);
    const side = canon ? null : canonicalSideUrl(raw.url);
    if (!canon && !side) return null;
    item.url = canon ? canon.url : (side as string);
  }
  return item;
}

function parseFolder(value: unknown): OrgFolder | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !validItemId(raw.id)) return null;
  const name = typeof raw.name === "string" ? clampTitle(raw.name).slice(0, 80) : "";
  if (!name) return null;
  const folder: OrgFolder = { id: raw.id, name, collapsed: raw.collapsed === true };
  if (isLabelColor(raw.color)) folder.color = raw.color;
  return folder;
}

function itemOut(item: OrgItem): OrgItem {
  const out: OrgItem = {
    id: item.id,
    kind: item.kind,
    title: item.title,
    pinned: item.pinned,
    lastOpened: item.lastOpened,
  };
  if (item.customTitle) out.customTitle = item.customTitle;
  if (item.kind === "chat" && item.url) out.url = item.url;
  if (item.color) out.color = item.color;
  if (item.folderId) out.folderId = item.folderId;
  return out;
}

function folderOut(folder: OrgFolder): OrgFolder {
  const out: OrgFolder = { id: folder.id, name: folder.name, collapsed: folder.collapsed };
  if (folder.color) out.color = folder.color;
  return out;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function dedupe<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

function uniqueHistoryIds(values: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (typeof value !== "string" || !historyId(value) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function uniqueIds(values: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (typeof value !== "string" || !validItemId(value) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function validItemId(id: string): boolean {
  if (id.length < 1 || id.length > ID_MAX) return false;
  for (let i = 0; i < id.length; i += 1) {
    const code = id.charCodeAt(i);
    if (code <= 32 || code === 63 || code === 35 || code === 38 || code === 127) return false;
  }
  return true;
}

function validConversationId(id: string): boolean {
  if (id.length < 6 || id.length > 128) return false;
  for (let i = 0; i < id.length; i += 1) {
    const code = id.charCodeAt(i);
    const ok =
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 45 ||
      code === 95;
    if (!ok) return false;
  }
  return true;
}

function clampTitle(value: string): string {
  return clampPlain(value, 200);
}

function clampPlain(value: string, max: number): string {
  let out = "";
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127) continue;
    out += ch;
  }
  return out.trim().slice(0, max);
}

/**
 * #191: two app instances share organization.json but not memory. Before a save, the file is
 * re-read and only this window's own changes (ours vs base, the copy it last loaded or wrote)
 * are applied on top of what is on disk, so a change made in the other window is kept.
 * When both windows changed the same field, this window's change wins.
 */
export function mergeStores(base: OrgStore, ours: OrgStore, disk: OrgStore): OrgStore {
  return {
    version: STORE_VERSION,
    items: mergeRows(base.items, ours.items, disk.items, ITEM_KEYS),
    folders: mergeRows(base.folders, ours.folders, disk.folders, FOLDER_KEYS),
    dismissed: mergeIds(base.dismissed, ours.dismissed, disk.dismissed),
    hiddenChats: mergeIds(base.hiddenChats ?? [], ours.hiddenChats ?? [], disk.hiddenChats ?? []),
  };
}

const ITEM_KEYS = ["kind", "title", "customTitle", "url", "pinned", "color", "folderId", "lastOpened"] as const;
const FOLDER_KEYS = ["name", "color", "collapsed"] as const;

function mergeRows<T extends { id: string }>(base: T[], ours: T[], disk: T[], keys: readonly (keyof T)[]): T[] {
  const baseBy = new Map(base.map((row) => [row.id, row]));
  const oursBy = new Map(ours.map((row) => [row.id, row]));
  const diskIds = new Set(disk.map((row) => row.id));
  const out: T[] = [];
  for (const row of disk) {
    const was = baseBy.get(row.id);
    const mine = oursBy.get(row.id);
    if (was && !mine) continue; // this window removed it
    if (!mine) {
      out.push(row);
      continue;
    }
    const merged = { ...row } as Record<string, unknown>;
    for (const key of keys) {
      const before = was ? (was as Record<string, unknown>)[key as string] : undefined;
      const now = (mine as Record<string, unknown>)[key as string];
      if (was && now === before) continue; // unchanged here: keep the disk value
      if (now === undefined) delete merged[key as string];
      else merged[key as string] = now;
    }
    out.push(merged as T);
  }
  // Rows this window added (or kept while the disk lost them only if it changed them).
  const added = ours.filter((row) => !diskIds.has(row.id) && !baseBy.has(row.id));
  return [...added, ...out].slice(0, Math.max(MAX_ITEMS, MAX_FOLDERS));
}

function mergeIds(base: string[], ours: string[], disk: string[]): string[] {
  const was = new Set(base);
  const mine = new Set(ours);
  const out = disk.filter((id) => !(was.has(id) && !mine.has(id)));
  for (const id of ours) if (!was.has(id) && !out.includes(id)) out.push(id);
  return out.slice(0, MAX_DISMISSED);
}
