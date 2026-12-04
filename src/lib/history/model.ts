// Pure history shaping. Rust validates the page. This only arranges rows for the sidebar.
import {
  conversationIdFromUrl,
  displayTitle,
  findChat,
  groupItems,
  historyId,
  type OrgItem,
  type OrgStore,
} from "../org/model.ts";
import type { HistoryGroup, SideLink, TreeItem, TreeModel } from "../sidebarNav.ts";

export interface HistoryItem {
  id: string;
  title: string;
  starred: boolean;
  createTime: string;
  modifyTime: string;
  workspaceIds: string[];
}

export interface HistoryGroupDto {
  id: string;
  label: string;
  ids: string[];
}

export interface InventoryEntry {
  index: number;
  label: string;
  href: string;
}

export interface HistoryView {
  status: "loading" | "ok" | "unavailable" | "off_host";
  source: "api" | "dom" | "none";
  reason: string;
  httpStatus: number;
  items: HistoryItem[];
  groups: HistoryGroupDto[];
  nextPageToken: string;
  entries: InventoryEntry[];
}

export interface HistoryProbe {
  status: "ok" | "off_host" | "error";
  paths: string[];
  conversations: boolean;
}

const ALIASES: Record<string, readonly string[]> = {
  "new-chat": ["new chat"],
  search: ["search"],
  projects: ["projects", "workspaces"],
  library: ["library"],
  files: ["files"],
  settings: ["settings"],
  help: ["help"],
  upgrade: ["upgrade", "supergrok"],
  "sign-out": ["sign out", "log out", "logout"],
};

const PHASES = new Set(["not on grok.com", "request pending", "http", "error", "bad shape"]);
const REST_PATH = /^\/rest\/[A-Za-z0-9_./-]{1,80}$/;

export function emptyHistory(): HistoryView {
  return {
    status: "loading",
    source: "none",
    reason: "",
    httpStatus: 0,
    items: [],
    groups: [],
    nextPageToken: "",
    entries: [],
  };
}

export function historyPhase(view: Pick<HistoryView, "status" | "reason" | "httpStatus">): string {
  if (view.reason === "http") {
    if (view.httpStatus >= 100 && view.httpStatus <= 599) return `http ${view.httpStatus}`;
    return "http";
  }
  if (PHASES.has(view.reason)) return view.reason;
  if (view.status === "off_host") return "not on grok.com";
  return "";
}

export function listRequestWord(view: Pick<HistoryView, "status" | "reason" | "httpStatus">): string {
  if (view.reason === "http" || PHASES.has(view.reason)) return view.reason;
  if (view.status === "off_host") return "not on grok.com";
  if (view.status === "loading") return "none";
  return "ok";
}

export function parseHistoryPayload(raw: string): Omit<HistoryView, "entries"> {
  const fail = {
    status: "unavailable" as const,
    source: "none" as const,
    reason: "",
    httpStatus: 0,
    items: [],
    groups: [],
    nextPageToken: "",
  };
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return fail;
    const obj = value as Record<string, unknown>;
    const status = obj.status === "ok" || obj.status === "off_host" || obj.status === "unavailable" ? obj.status : "unavailable";
    const source = obj.source === "api" || obj.source === "dom" || obj.source === "none" ? obj.source : "none";
    const reason = typeof obj.reason === "string" && PHASES.has(obj.reason) ? obj.reason : "";
    const httpStatus =
      reason === "http" && typeof obj.httpStatus === "number" && Number.isInteger(obj.httpStatus) && obj.httpStatus >= 100 && obj.httpStatus <= 599
        ? obj.httpStatus
        : 0;
    const items = asArray(obj.conversations).map(parseItem).filter((item): item is HistoryItem => item !== null).slice(0, 500);
    const groups = asArray(obj.groups).map(parseGroup).filter((group): group is HistoryGroupDto => group !== null).slice(0, 40);
    const next = typeof obj.nextPageToken === "string" && /^[\x21-\x7e]{1,200}$/.test(obj.nextPageToken) ? obj.nextPageToken : "";
    return { status, source, reason, httpStatus, items, groups, nextPageToken: next };
  } catch {
    return fail;
  }
}

export function parseProbe(raw: string): HistoryProbe {
  const fail: HistoryProbe = { status: "error", paths: [], conversations: false };
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return fail;
    const obj = value as Record<string, unknown>;
    const status = obj.status === "ok" || obj.status === "off_host" || obj.status === "error" ? obj.status : "error";
    const paths: string[] = [];
    for (const entry of asArray(obj.paths)) {
      if (typeof entry !== "string" || !REST_PATH.test(entry) || entry.includes("..")) continue;
      if (paths.includes(entry)) continue;
      paths.push(entry);
      if (paths.length === 40) break;
    }
    const conversations = obj.conversations === true || paths.includes("/rest/app-chat/conversations");
    return { status, paths, conversations };
  } catch {
    return fail;
  }
}

export function parseInventory(raw: string): InventoryEntry[] {
  try {
    const value = JSON.parse(raw) as unknown;
    const obj = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
    return asArray(obj?.entries).map(parseEntry).filter((entry): entry is InventoryEntry => entry !== null).slice(0, 80);
  } catch {
    return [];
  }
}

export function composeSidebar(store: OrgStore, history: HistoryView, query: string): TreeModel {
  const hidden = new Set(store.hiddenChats ?? []);
  const byId = new Map(history.items.filter((item) => historyId(item.id) && !hidden.has(item.id)).map((item) => [item.id, item]));
  const folderIds = new Set(store.folders.map((folder) => folder.id));
  const grouped = groupItems(store);
  const keep = (item: OrgItem) => keepOrg(item, byId, hidden, folderIds, query);
  const historyGroups: HistoryGroup[] = history.groups.map((group) => ({
    id: group.id,
    label: group.label,
    items: group.ids
      .map((id) => historyRow(store, byId.get(id), folderIds, query, history.source))
      .filter((item): item is TreeItem => item !== null),
  }));
  return {
    pinned: grouped.pinned.filter(keep).map((item) => toTree(item, byId)),
    folders: grouped.folders.map((entry) => ({
      id: entry.folder.id,
      name: entry.folder.name,
      collapsed: entry.folder.collapsed,
      items: entry.items.filter(keep).map((item) => toTree(item, byId)),
    })),
    recent: grouped.recent.filter(keep).map((item) => toTree(item, byId)),
    top: [
      { id: "search", label: "Search", kind: "search" },
      resolve("new-chat", "New chat", "https://grok.com/", history.entries),
    ],
    history: historyGroups,
    nav: [
      resolve("projects", "Projects", "https://grok.com/project", history.entries),
      resolve("library", "Library", undefined, history.entries),
      resolve("files", "Files", undefined, history.entries),
    ],
    others: otherLinks(history.entries),
    account: [
      resolve("settings", "Settings", undefined, history.entries),
      resolve("help", "Help", undefined, history.entries),
      resolve("upgrade", "Upgrade", undefined, history.entries),
      resolve("sign-out", "Sign out", undefined, history.entries),
    ],
  };
}

function historyRow(
  store: OrgStore,
  item: HistoryItem | undefined,
  folderIds: Set<string>,
  query: string,
  source: HistoryView["source"],
): TreeItem | null {
  if (!item) return null;
  const org = findChat(store, item.id);
  const title = org ? displayTitle(org) : item.title || `Chat ${item.id.slice(0, 8)}`;
  const inOrg = !!org && (org.pinned || (!!org.folderId && folderIds.has(org.folderId)));
  if (inOrg && matches(displayTitle(org), query)) return null;
  if (source !== "api" && !matches(title, query)) return null;
  return {
    id: org?.id ?? item.id,
    title,
    kind: "chat",
    url: org?.url ?? `https://grok.com/c/${item.id}`,
    starred: item.starred,
  };
}

function keepOrg(item: OrgItem, byId: Map<string, HistoryItem>, hidden: Set<string>, folderIds: Set<string>, query: string): boolean {
  if (item.kind === "chat") {
    const id = item.url ? conversationIdFromUrl(item.url) : historyId(item.id) ? item.id : null;
    if (id && hidden.has(id)) return false;
    const ownedByHistory = id ? byId.has(id) : false;
    const parked = item.pinned || (!!item.folderId && folderIds.has(item.folderId));
    if (ownedByHistory && !parked) return false;
  }
  return matches(displayTitle(item), query);
}

function toTree(item: OrgItem, byId: Map<string, HistoryItem>): TreeItem {
  const conv = item.kind === "chat" ? (item.url ? conversationIdFromUrl(item.url) : historyId(item.id) ? item.id : null) : null;
  return {
    id: item.id,
    title: displayTitle(item),
    kind: item.kind,
    url: item.url,
    starred: conv ? byId.get(conv)?.starred === true : false,
  };
}

function matches(title: string, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  return title.toLowerCase().includes(text);
}

function resolve(id: string, label: string, fallback: string | undefined, entries: InventoryEntry[]): SideLink {
  const hit = findAlias(id, entries);
  if (hit?.href) return { id, label, url: hit.href };
  if (hit) return { id, label, clickIndex: hit.index };
  if (fallback) return { id, label, url: fallback };
  return { id, label };
}

function otherLinks(entries: InventoryEntry[]): SideLink[] {
  const links: SideLink[] = [];
  for (const entry of entries) {
    if (isTwin(entry.label) || conversationHref(entry.href)) continue;
    links.push({
      id: `i${entry.index}`,
      label: entry.label,
      url: entry.href || undefined,
      clickIndex: entry.href ? undefined : entry.index,
    });
  }
  return links;
}

function findAlias(id: string, entries: InventoryEntry[]): InventoryEntry | undefined {
  for (const name of ALIASES[id] ?? []) {
    const found = entries.find((entry) => norm(entry.label) === name);
    if (found) return found;
  }
  return undefined;
}

function isTwin(label: string): boolean {
  const name = norm(label);
  return Object.values(ALIASES).some((names) => names.includes(name));
}

function conversationHref(href: string): boolean {
  return /^https:\/\/grok\.com\/(?:c|chat)\/[A-Za-z0-9_-]{8,80}$/.test(href);
}

function norm(label: string): string {
  return label.trim().toLowerCase();
}

function parseItem(value: unknown): HistoryItem | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !historyId(raw.id)) return null;
  const workspaces: string[] = [];
  for (const entry of asArray(raw.workspaceIds)) {
    if (typeof entry !== "string" || !workspaceId(entry) || workspaces.includes(entry)) continue;
    workspaces.push(entry);
    if (workspaces.length === 8) break;
  }
  return {
    id: raw.id,
    title: typeof raw.title === "string" ? raw.title.slice(0, 300) : "",
    starred: raw.starred === true,
    createTime: typeof raw.createTime === "string" ? raw.createTime.slice(0, 40) : "",
    modifyTime: typeof raw.modifyTime === "string" ? raw.modifyTime.slice(0, 40) : "",
    workspaceIds: workspaces,
  };
}

function parseGroup(value: unknown): HistoryGroupDto | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || typeof raw.label !== "string" || !raw.label.trim()) return null;
  if (!/^[a-z0-9-]{1,40}$/.test(raw.id)) return null;
  const ids = asArray(raw.ids).filter((entry): entry is string => typeof entry === "string" && historyId(entry)).slice(0, 500);
  return { id: raw.id, label: raw.label.slice(0, 40), ids };
}

function parseEntry(value: unknown): InventoryEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.index !== "number" || raw.index < 0 || raw.index > 79 || !Number.isInteger(raw.index)) return null;
  if (typeof raw.label !== "string" || !raw.label.trim()) return null;
  const href = typeof raw.href === "string" ? raw.href : "";
  return { index: raw.index, label: raw.label.slice(0, 80), href };
}

function workspaceId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(id);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
