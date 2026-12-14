// Pure history shaping. Rust validates the page. This only arranges rows for the sidebar.
import {
  conversationIdFromUrl,
  chatTitle,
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
  /** Set only for the allowlisted bot kind. */
  kind?: "bot";
}

export interface HistoryGroupDto {
  id: string;
  label: string;
  ids: string[];
}

/** F-074: a bot's state as grok.com's sidebar shows it (src-tauri/src/bot/signals.js). */
export type BotStatus = "working" | "attention" | "unread" | "idle" | "unknown";
/** Weakest first. */
const BOT_STATUSES: readonly BotStatus[] = ["unknown", "idle", "unread", "working", "attention"];

export interface InventoryEntry {
  index: number;
  label: string;
  href: string;
  section: "" | "bots" | "projects" | "chats";
  /** Bots only (F-074). Live: never cached. */
  status?: BotStatus;
  /** A bot a smaller read left out (F-046): when that began, and how many reads. */
  missedAt?: number;
  misses?: number;
}

export interface ProjectItem {
  id: string;
  name: string;
  kind: "" | "imagine";
  lastUseTime: string;
  icon: string;
  color: string;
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
  pinned: HistoryItem[];
  projects: ProjectItem[];
}

export interface HistoryProbe {
  status: "ok" | "off_host" | "error";
  paths: string[];
  conversations: boolean;
}

const ALIASES: Record<string, readonly string[]> = {
  "new-chat": ["new chat"],
  search: ["search"],
  imagine: ["imagine"],
  projects: ["projects", "workspaces"],
  library: ["library"],
  files: ["files"],
  bots: ["bots"],
  settings: ["settings"],
  help: ["help"],
  upgrade: ["upgrade", "supergrok"],
  "sign-out": ["sign out", "log out", "logout"],
  "sign-in": ["sign in", "log in", "login"],
};

/** grok.com's settings dialog on its Usage tab (F-032). Rust allows exactly this URL. */
export const USAGE_URL = "https://grok.com/?_s=usage";

/** grok.com's own sign-in page, used when the page offers no Sign in link. */
export const SIGN_IN_URL = "https://accounts.x.ai/sign-in?redirect=grok-com";

const CHROME = new Set([
  "new chat",
  "search",
  "imagine",
  "library",
  "bots",
  "projects",
  "chats",
  "show more",
  "show less",
  "files",
  "settings",
  "help",
  "upgrade",
  "supergrok",
  "sign out",
  "log out",
  "logout",
  "sign in",
  "log in",
  "login",
  "workspaces",
]);

const PROJECT_COLORS: Record<string, number> = {
  green: 1,
  blue: 2,
  orange: 3,
  red: 4,
  amber: 5,
  yellow: 5,
  sand: 5,
  purple: 6,
  pink: 6,
  slate: 4,
  gray: 4,
  grey: 4,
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
    pinned: [],
    projects: [],
  };
}

/** Signed out: the only failure that should empty the sidebar. */
export function signedOutReply(view: Pick<HistoryView, "reason" | "httpStatus">): boolean {
  return view.reason === "http" && (view.httpStatus === 401 || view.httpStatus === 403);
}

/**
 * F-033: the sidebar does not follow every page load. A good pull replaces the
 * list; a sign-out empties it; anything else (page still loading, a sign-in
 * hop, bad Wi-Fi) keeps the last good list on screen.
 */
export function mergeHistory(
  prev: HistoryView,
  parsed: Omit<HistoryView, "entries" | "pinned" | "projects">,
  pageToken: string,
): HistoryView {
  if (parsed.status === "ok") return { ...prev, ...parsed };
  if (signedOutReply(parsed)) {
    return { ...prev, ...parsed, items: [], groups: [], nextPageToken: "", pinned: [], projects: [], entries: prev.entries.filter((e) => e.section !== "bots") };
  }
  const haveList = prev.status === "ok" && (prev.items.length > 0 || prev.projects.length > 0);
  if (haveList) return pageToken ? { ...prev, nextPageToken: "" } : prev;
  return { ...prev, ...parsed };
}

/** A marquee row's text can be the label twice over. */
function undouble(text: string): string {
  const half = Math.floor(text.length / 2);
  const first = text.slice(0, half);
  // Unspaced repeats need four letters, so a name like "Coco" stays whole.
  if (text.length % 2 === 0) return half >= 4 && first === text.slice(half) ? first : text;
  return text[half] === " " && first === text.slice(half + 1) ? first : text;
}

function cleanLabel(label: string): string {
  return undouble(label.replace(/\s+/g, " ").trim());
}

const ELLIPSIS = /\s*(?:…|\.{3})$/;

/**
 * F-051: the one identity of a bot. Reads can show the same bot as "James",
 * "James · General Assistant", cut off, or doubled by the marquee.
 */
export function botKey(label: string): string {
  const name = cleanLabel(label).toLowerCase().split(" · ")[0];
  return undouble(name.replace(ELLIPSIS, "").trim());
}

/** Of two labels for one bot in the same read, the fuller one. */
function fullerLabel(a: string, b: string): string {
  const rank = (label: string) => (label.includes(" · ") ? 2 : 0) + (ELLIPSIS.test(label) ? 0 : 1);
  const diff = rank(b) - rank(a);
  return diff > 0 || (diff === 0 && b.length > a.length) ? b : a;
}

/** The newer label wins, unless it only shows less of the old one. */
function newerLabel(old: string, fresh: string): string {
  if (old.includes(" · ") && !fresh.includes(" · ")) return old;
  const cut = fresh.replace(ELLIPSIS, "");
  return cut !== fresh && old.length > fresh.length && old.startsWith(cut) ? old : fresh;
}

/** One entry per bot, where it first appeared. Other entries are untouched. */
function dedupeBots(entries: InventoryEntry[]): InventoryEntry[] {
  const out: InventoryEntry[] = [];
  const at = new Map<string, number>();
  for (const entry of entries) {
    if (entry.section !== "bots") {
      out.push(entry);
      continue;
    }
    const label = cleanLabel(entry.label);
    const key = botKey(label);
    if (!key || isChrome(label)) continue;
    const hit = at.get(key) ?? (entry.href ? at.get(entry.href) : undefined);
    if (hit === undefined) {
      at.set(key, out.length);
      if (entry.href) at.set(entry.href, out.length);
      out.push({ ...entry, label });
      continue;
    }
    const first = out[hit];
    out[hit] = { ...first, label: fullerLabel(first.label, label), href: first.href || entry.href };
    if (entry.status && BOT_STATUSES.indexOf(entry.status) > (first.status ? BOT_STATUSES.indexOf(first.status) : -1)) {
      out[hit].status = entry.status;
    }
    at.set(key, hit);
    if (entry.href) at.set(entry.href, hit);
  }
  return out;
}

const BOT_FORGET_MS = 150_000;
const BOT_FORGET_READS = 3;

const PROJECT_HREF = /^(?:https:\/\/(?:www\.)?grok\.com)?\/project\//;
const BOT_HREF = /^(?:https:\/\/(?:www\.)?grok\.com)?\/bots?\//;

/**
 * F-070: a project is never a bot. Drops bot entries that link to a project, or
 * that have no bot link and carry a known project's name (rows an older read
 * filed wrongly while grok.com's Projects section was collapsed).
 */
export function dropProjectBots(entries: InventoryEntry[], projects: ProjectItem[]): InventoryEntry[] {
  const names = new Set(projects.map((project) => botKey(project.name || "Untitled Project")));
  for (const entry of entries) if (entry.section === "projects") names.add(botKey(entry.label));
  const kept = entries.filter(
    (entry) => entry.section !== "bots" || (!PROJECT_HREF.test(entry.href) && (BOT_HREF.test(entry.href) || !names.has(botKey(entry.label)))),
  );
  return kept.length === entries.length ? entries : kept;
}

/**
 * Bots stay until a page shows a new set: grok.com only renders them on some
 * pages, and a settling page can show just a few (F-046). A read with no bots
 * changes nothing. A read with at least as many bots replaces them. A smaller
 * one updates what it shows, and a bot it leaves out goes only after several
 * such reads over a few minutes, so a bot deleted on grok.com still leaves.
 */
export function mergeInventory(prev: InventoryEntry[], fresh: InventoryEntry[], now = Date.now()): InventoryEntry[] {
  if (fresh.length === 0) return prev;
  const page = dedupeBots(fresh);
  // A row this read files under Projects stops being a bot at once (F-070).
  const filed = [...prev.filter((entry) => entry.section === "bots"), ...page.filter((entry) => entry.section === "projects")];
  const kept = dedupeBots(dropProjectBots(filed, []).filter((entry) => entry.section === "bots"));
  const freshBots = page.filter((entry) => entry.section === "bots");
  if (freshBots.length === 0) return [...page, ...kept];
  const unused = new Set(freshBots);
  const update = (old: InventoryEntry, seen: InventoryEntry): InventoryEntry => ({
    ...seen,
    label: newerLabel(old.label, seen.label),
    // A half-built row may not be a link yet; keep the one we had.
    href: seen.href || old.href,
  });
  const match = (old: InventoryEntry): InventoryEntry | undefined => {
    const left = [...unused];
    const seen = left.find((entry) => !!old.href && entry.href === old.href) ?? left.find((entry) => sameBot(old, entry));
    if (seen) unused.delete(seen);
    return seen;
  };
  if (freshBots.length >= kept.length) {
    const updated = new Map<InventoryEntry, InventoryEntry>();
    for (const old of kept) {
      const seen = match(old);
      if (seen) updated.set(seen, update(old, seen));
    }
    return page.map((entry) => updated.get(entry) ?? entry);
  }
  const bots: InventoryEntry[] = [];
  for (const old of kept) {
    const seen = match(old);
    if (seen) {
      bots.push(update(old, seen));
      continue;
    }
    const missedAt = old.missedAt ?? now;
    const misses = (old.misses ?? 0) + 1;
    if (misses >= BOT_FORGET_READS && now - missedAt >= BOT_FORGET_MS) continue;
    bots.push({ ...old, missedAt, misses });
  }
  return [...page.filter((entry) => entry.section !== "bots"), ...bots, ...unused];
}

/**
 * F-074: status is only what this read shows. A bot the read leaves out has
 * none. The roster itself is untouched; an unchanged list is returned as is.
 */
export function applyBotStatus(entries: InventoryEntry[], fresh: InventoryEntry[]): InventoryEntry[] {
  const seen = fresh.filter((entry) => entry.section === "bots");
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.section !== "bots") return entry;
    const hit = seen.find((other) => !!entry.href && other.href === entry.href) ?? seen.find((other) => sameBot(entry, other));
    if (hit?.status === entry.status) return entry;
    changed = true;
    const { status: _old, ...rest } = entry;
    return hit?.status ? { ...rest, status: hit.status } : rest;
  });
  return changed ? next : entries;
}

/**
 * F-049: the bots a complete, signed-in list pull names, or null when it proves
 * nothing. The pull must be the first page with no more pages, from the API, with
 * no search. It must also list at least one bot, which shows the API lists bots
 * at all; an empty set could just mean it does not.
 */
export function listedBots(parsed: Pick<HistoryView, "status" | "source" | "nextPageToken" | "items">, pageToken: string, search: string): Set<string> | null {
  if (parsed.status !== "ok" || parsed.source !== "api" || parsed.nextPageToken || pageToken || search) return null;
  const ids = parsed.items.filter((item) => item.kind === "bot").map((item) => item.id);
  return ids.length > 0 ? new Set(ids) : null;
}

/**
 * Drops bots with a link that a full pull listed before and no longer does.
 * A link id the API never listed may come from another id space, so it stays,
 * as do button-only bots.
 */
export function dropUnlistedBots(entries: InventoryEntry[], listed: Set<string> | null, everListed: ReadonlySet<string>): InventoryEntry[] {
  if (!listed) return entries;
  const kept = entries.filter((entry) => {
    if (entry.section !== "bots") return true;
    const id = /\/bots?\/([A-Za-z0-9_-]{8,80})(?:[/?#]|$)/.exec(entry.href)?.[1];
    return !id || listed.has(id) || !everListed.has(id);
  });
  return kept.length === entries.length ? entries : kept;
}

function sameBot(a: InventoryEntry, b: InventoryEntry): boolean {
  return (!!a.href && a.href === b.href) || botKey(a.label) === botKey(b.label);
}

/** Plain-language line for the sidebar when chat history can't load. The raw
 *  reason and HTTP status are shown only in Settings > History diagnostics. */
export function historyMessage(view: Pick<HistoryView, "status" | "reason" | "httpStatus">): string {
  if (view.status === "off_host" || view.reason === "not on grok.com") return "Open grok.com to load your chats.";
  if (view.reason === "http") {
    const code = view.httpStatus;
    if (code === 401 || code === 403) return "Sign in to grok.com to see your chats.";
    if (code === 429) return "grok.com is busy. Try again in a moment.";
    if (code >= 500 && code <= 599) return "grok.com isn't responding right now.";
  }
  if (view.reason === "request pending") return "Still loading your chats…";
  return "Couldn't load your chats.";
}

/** Tooltip for that line: the same plain language, plus what to do next. */
export function historyHint(view: Pick<HistoryView, "status" | "reason" | "httpStatus">): string {
  if (view.reason === "http" && (view.httpStatus === 401 || view.httpStatus === 403)) {
    return "You're signed out of grok.com. Sign in to see your chats.";
  }
  const line = historyMessage(view);
  // These already say what to do, or only need waiting.
  const waiting = view.status === "off_host" || view.reason === "not on grok.com" || view.reason === "request pending";
  if (waiting || (view.reason === "http" && view.httpStatus === 429)) return line;
  return `${line} Use Retry to try again.`;
}

export function listRequestWord(view: Pick<HistoryView, "status" | "reason" | "httpStatus">): string {
  if (view.reason === "http" || PHASES.has(view.reason)) return view.reason;
  if (view.status === "off_host") return "not on grok.com";
  if (view.status === "loading") return "none";
  return "ok";
}

export function parseHistoryPayload(raw: string): Omit<HistoryView, "entries" | "pinned" | "projects"> {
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
    return dedupeBots(asArray(obj?.entries).map(parseEntry).filter((entry): entry is InventoryEntry => entry !== null).slice(0, 80));
  } catch {
    return [];
  }
}

export function parsePinned(raw: string): HistoryItem[] {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const obj = value as Record<string, unknown>;
    if (obj.status !== "ok") return [];
    return asArray(obj.conversations)
      .map(parseItem)
      .filter((item): item is HistoryItem => item !== null)
      .map((item) => ({ ...item, starred: true }))
      .slice(0, 180);
  } catch {
    return [];
  }
}

export function parseProjects(raw: string): ProjectItem[] {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const obj = value as Record<string, unknown>;
    if (obj.status !== "ok") return [];
    const projects: ProjectItem[] = [];
    for (const entry of asArray(obj.projects)) {
      const item = parseProject(entry);
      if (!item || projects.some((seen) => seen.id === item.id)) continue;
      projects.push(item);
      if (projects.length === 50) break;
    }
    return projects;
  } catch {
    return [];
  }
}

/** Stable avatar slot 1..6. The three stock bots keep the reference slots. */
export function avatarSlot(label: string): number {
  const normName = norm(label);
  const first = normName.split(/[^a-z0-9]+/).find(Boolean) ?? "";
  if (first === "james") return 1;
  if (first === "archi" || first === "archy") return 2;
  if (first === "ceebee") return 3;
  let hash = 2166136261;
  for (let i = 0; i < normName.length; i++) {
    hash ^= normName.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 6 + 1;
}

export function projectSlot(color: string, name: string): number {
  return PROJECT_COLORS[color] ?? avatarSlot(name);
}

export interface ComposeOptions {
  /** Ctrl+K: filter every title on this machine, even when the list came from grok.com's API. */
  local?: boolean;
  /** Local search: true when an org item's own text (a Terminal transcript) matches the query. */
  textHit?: (itemId: string) => boolean;
}

export function composeSidebar(store: OrgStore, history: HistoryView, query: string, opts: ComposeOptions = {}): TreeModel {
  // grok.com's own search already filtered an API list; local search filters it here.
  const source: HistoryView["source"] = opts.local ? "dom" : history.source;
  const hidden = new Set(store.hiddenChats ?? []);
  const pinnedExtra = (history.pinned ?? []).filter((item) => historyId(item.id) && !hidden.has(item.id));
  const byId = new Map(
    [...history.items, ...pinnedExtra]
      .filter((item) => historyId(item.id) && !hidden.has(item.id))
      .map((item) => [item.id, item]),
  );
  const folderIds = new Set(store.folders.map((folder) => folder.id));
  const grouped = groupItems(store);
  const keep = (item: OrgItem) => keepOrg(item, byId, hidden, folderIds, query, opts.textHit);
  const pinnedSeen = new Set<string>();
  const pinned: TreeItem[] = [];
  const pushPin = (id: string, title: string, url: string | undefined, kind: "terminal" | "chat") => {
    if (pinnedSeen.has(id)) return;
    pinnedSeen.add(id);
    pinned.push({ id, title, kind, url, starred: kind === "chat" });
  };
  for (const item of pinnedExtra) {
    if (item.kind === "bot") continue;
    const org = findChat(store, item.id);
    if (org && org.folderId && folderIds.has(org.folderId) && !org.pinned) continue;
    const title = chatTitle(org, apiTitle(item));
    if (source !== "api" && !matches(title, query)) continue;
    pushPin(org?.id ?? item.id, title, org?.url ?? `https://grok.com/c/${item.id}`, "chat");
  }
  for (const item of history.items) {
    if (item.kind === "bot" || !item.starred || hidden.has(item.id)) continue;
    const org = findChat(store, item.id);
    if (org && org.folderId && folderIds.has(org.folderId) && !org.pinned) continue;
    const title = chatTitle(org, apiTitle(item));
    if (source !== "api" && !matches(title, query)) continue;
    pushPin(org?.id ?? item.id, title, org?.url ?? `https://grok.com/c/${item.id}`, "chat");
  }
  for (const item of grouped.pinned.filter(keep)) {
    const tree = toTree(item, byId);
    const conv = item.kind === "chat" ? chatKey(item) : null;
    if (conv && pinnedSeen.has(conv)) continue;
    if (pinnedSeen.has(item.id)) continue;
    pushPin(tree.id, tree.title, tree.url, tree.kind);
  }
  const historyGroups: HistoryGroup[] = history.groups.map((group) => ({
    id: group.id,
    label: group.label,
    items: group.ids
      .map((id) => historyRow(store, byId.get(id), folderIds, pinnedSeen, query, source))
      .filter((item): item is TreeItem => item !== null),
  }));
  const bots = botLinks(store, history, byId, query);
  const fixed = fixedLinks(history.entries);
  const projects = projectLinks(history, query);
  return {
    pinned,
    folders: grouped.folders.map((entry) => ({
      id: entry.folder.id,
      name: entry.folder.name,
      collapsed: entry.folder.collapsed,
      items: entry.items.filter(keep).map((item) => toTree(item, byId)),
    })),
    recent: grouped.recent.filter(keep).map((item) => toTree(item, byId)),
    top: [fixed.newChat, { id: "search", label: "Search", kind: "search" }],
    imagine: fixed.imagine,
    library: fixed.library,
    bots,
    projects,
    history: historyGroups,
    // Files and the account entries live in the footer account menu (F-024).
    others: otherLinks(history.entries),
  };
}

/** Entries for the footer account menu. Sign out only when we know a session exists. */
export function accountLinks(entries: InventoryEntry[], signedIn: boolean): SideLink[] {
  const links = [
    resolve("files", "Files", undefined, entries),
    resolve("settings", "grok.com settings", undefined, entries),
    resolve("help", "Help", undefined, entries),
    resolve("upgrade", "Upgrade", undefined, entries),
  ];
  if (signedIn) links.push(resolve("sign-out", "Sign out", undefined, entries));
  else links.unshift(signInLink(entries));
  return links;
}

/** Sign in: always the x.ai sign-in page grok.com itself links to. The page's
 *  own link is not reused, since the Rust side opens only this one non-grok.com URL. */
export function signInLink(_entries: InventoryEntry[] = []): SideLink {
  return { id: "sign-in", label: "Sign in", url: SIGN_IN_URL };
}

/** The entries the full sidebar and the collapsed rail both show. */
export function fixedLinks(entries: InventoryEntry[]): { newChat: SideLink; imagine: SideLink; library: SideLink } {
  return {
    newChat: resolve("new-chat", "New chat", "https://grok.com/", entries),
    imagine: fixedLink("imagine", "Imagine", "https://grok.com/imagine", entries),
    library: fixedLink("library", "Library", "https://grok.com/library", entries),
  };
}

/**
 * The Bots section is the sidebar roster grok.com shows. An API "bot" item is a
 * conversation with a bot, so it adds no row while a roster exists.
 * Before any roster has been read, those items are all we have.
 */
function botLinks(store: OrgStore, history: HistoryView, byId: Map<string, HistoryItem>, query: string): SideLink[] {
  const links: SideLink[] = [];
  const api = [...byId.values()].filter((item) => item.kind === "bot");
  const roster = dedupeBots(dropProjectBots(history.entries, history.projects ?? []).filter((entry) => entry.section === "bots"));
  const push = (key: string, label: string, link: Omit<SideLink, "id" | "label" | "avatar">) => {
    if (!matches(label, query)) return;
    // Not the page index, which shifts between pages and would rebuild the row.
    links.push({ id: `n:${key}`, label, ...link, avatar: avatarSlot(key) });
  };
  for (const entry of roster) {
    const key = botKey(entry.label);
    // An API bot item's id may not be a bot id, so it never lends its link.
    const url = entry.href || undefined;
    const status = entry.status === "working" || entry.status === "attention" || entry.status === "unread" ? entry.status : undefined;
    push(key, entry.label, { url, clickIndex: url ? undefined : entry.index, bot: url ? undefined : entry.label, status });
  }
  if (roster.length > 0) return links;
  const seen = new Set<string>();
  for (const item of api) {
    const org = findChat(store, item.id);
    const title = org ? displayTitle(org) : item.title || "Bot";
    const key = botKey(title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    push(key, title, { url: `https://grok.com/bot/${item.id}` });
  }
  return links;
}

/** Where a button-only bot sits on the page that is open now. */
export function botIndex(entries: InventoryEntry[], label: string): number | null {
  const hit = entries.find((entry) => entry.section === "bots" && botKey(entry.label) === botKey(label));
  return hit ? hit.index : null;
}

function projectLinks(history: HistoryView, query: string): SideLink[] {
  const links: SideLink[] = [];
  const seen = new Set<string>();
  for (const project of history.projects ?? []) {
    const label = project.name || "Project";
    if (!matches(label, query)) continue;
    const key = norm(label);
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      id: project.id,
      label,
      url: `https://grok.com/project/${project.id}`,
      avatar: projectSlot(project.color, label),
    });
  }
  for (const entry of history.entries) {
    if (entry.section !== "projects" || isChrome(entry.label)) continue;
    const key = norm(entry.label);
    if (seen.has(key) || !matches(entry.label, query)) continue;
    seen.add(key);
    links.push({
      id: `i${entry.index}`,
      label: entry.label,
      url: entry.href || "https://grok.com/project",
      avatar: avatarSlot(entry.label),
    });
  }
  return links;
}

function historyRow(
  store: OrgStore,
  item: HistoryItem | undefined,
  folderIds: Set<string>,
  pinnedSeen: Set<string>,
  query: string,
  source: HistoryView["source"],
): TreeItem | null {
  if (!item || item.kind === "bot") return null;
  if (pinnedSeen.has(item.id)) return null;
  const org = findChat(store, item.id);
  const title = chatTitle(org, apiTitle(item));
  const inOrg = !!org && (org.pinned || (!!org.folderId && folderIds.has(org.folderId)));
  if (inOrg && matches(displayTitle(org), query)) return null;
  if (item.starred) return null;
  if (source !== "api" && !matches(title, query)) return null;
  const id = org?.id ?? item.id;
  if (pinnedSeen.has(id)) return null;
  return {
    id,
    title,
    kind: "chat",
    url: org?.url ?? `https://grok.com/c/${item.id}`,
    starred: false,
  };
}

function keepOrg(
  item: OrgItem,
  byId: Map<string, HistoryItem>,
  hidden: Set<string>,
  folderIds: Set<string>,
  query: string,
  textHit?: (itemId: string) => boolean,
): boolean {
  if (item.kind === "chat") {
    const id = item.url ? conversationIdFromUrl(item.url) : historyId(item.id) ? item.id : null;
    if (id && hidden.has(id)) return false;
    const ownedByHistory = id ? byId.has(id) : false;
    const parked = item.pinned || (!!item.folderId && folderIds.has(item.folderId));
    if (ownedByHistory && !parked) return false;
  }
  if (matches(displayTitle(item), query)) return true;
  return !!query.trim() && !!textHit?.(item.id);
}

/** grok.com names an untitled chat after its start date ("Chat on 12/6/2026"); so do we. */
export function apiTitle(item: Pick<HistoryItem, "title" | "createTime">): string {
  const title = item.title.trim();
  if (title) return title;
  const at = Date.parse(item.createTime);
  return Number.isFinite(at) ? `Chat on ${new Date(at).toLocaleDateString()}` : "";
}

function apiTitleOf(item: HistoryItem | undefined): string | undefined {
  return item ? apiTitle(item) : undefined;
}

function toTree(item: OrgItem, byId: Map<string, HistoryItem>): TreeItem {
  const conv = item.kind === "chat" ? (item.url ? conversationIdFromUrl(item.url) : historyId(item.id) ? item.id : null) : null;
  return {
    id: item.id,
    title: item.kind === "chat" ? chatTitle(item, conv ? apiTitleOf(byId.get(conv)) : undefined) : displayTitle(item),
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

function fixedLink(id: string, label: string, fallback: string, entries: InventoryEntry[]): SideLink {
  const hit = findAlias(id, entries);
  if (hit?.href) return { id, label, url: hit.href };
  return { id, label, url: fallback };
}

function otherLinks(entries: InventoryEntry[]): SideLink[] {
  const links: SideLink[] = [];
  for (const entry of entries) {
    if (isTwin(entry.label) || isChrome(entry.label) || conversationHref(entry.href)) continue;
    if (entry.section === "bots" || entry.section === "projects" || entry.section === "chats") continue;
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

function isChrome(label: string): boolean {
  return CHROME.has(norm(label));
}

function chatKey(item: OrgItem): string | null {
  if (item.kind !== "chat") return null;
  if (item.url) return conversationIdFromUrl(item.url);
  return historyId(item.id) ? item.id : null;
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
  const item: HistoryItem = {
    id: raw.id,
    title: typeof raw.title === "string" ? raw.title.slice(0, 300) : "",
    starred: raw.starred === true,
    createTime: typeof raw.createTime === "string" ? raw.createTime.slice(0, 40) : "",
    modifyTime: typeof raw.modifyTime === "string" ? raw.modifyTime.slice(0, 40) : "",
    workspaceIds: workspaces,
  };
  if (raw.kind === "bot") item.kind = "bot";
  return item;
}

function parseProject(value: unknown): ProjectItem | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !workspaceId(raw.id)) return null;
  const color = typeof raw.color === "string" && PROJECT_COLORS[raw.color] ? raw.color : "";
  const icon = typeof raw.icon === "string" && /^[a-z0-9-]{1,40}$/.test(raw.icon) ? raw.icon : "";
  return {
    id: raw.id,
    name: typeof raw.name === "string" ? raw.name.slice(0, 300) : "",
    kind: raw.kind === "imagine" ? "imagine" : "",
    lastUseTime: typeof raw.lastUseTime === "string" ? raw.lastUseTime.slice(0, 40) : "",
    icon,
    color,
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
  const section = raw.section === "bots" || raw.section === "projects" || raw.section === "chats" ? raw.section : "";
  const entry: InventoryEntry = { index: raw.index, label: raw.label.slice(0, 80), href, section };
  if (section === "bots" && typeof raw.status === "string") {
    entry.status = BOT_STATUSES.find((known) => known === raw.status) ?? "unknown";
  }
  return entry;
}

function workspaceId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(id);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
