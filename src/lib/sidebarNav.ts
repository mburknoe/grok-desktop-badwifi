// Teams-style sidebar movement. Pure: the component applies the result and focuses the row.
// Organization rows (pins, folders, recent) sit in the Chats section. Folders stay visible when Chats is collapsed (#143). Pins lead it, with no header.
// A stub Chat row is only present when nothing has been organized yet.

import { byAttention, groupOf, GROUP_LABEL, type Group, type Status } from "./terminal/status.ts";

export interface TreeItem {
  id: string;
  title: string;
  kind: "terminal" | "chat";
  url?: string;
  starred?: boolean;
}

export interface TreeFolder {
  id: string;
  name: string;
  collapsed: boolean;
  items: readonly TreeItem[];
}

export interface HistoryGroup {
  id: string;
  label: string;
  items: readonly TreeItem[];
}

export interface SideLink {
  id: string;
  label: string;
  url?: string;
  clickIndex?: number;
  /** A button-only bot, found by name at click time: its index is page-specific. */
  bot?: string;
  /** Avatar token slot, 1 through 6. */
  avatar?: number;
  /** F-074: a bot that is working, needs you or has unread news. */
  status?: "working" | "attention" | "unread";
}

export interface TreeModel {
  pinned: readonly TreeItem[];
  folders: readonly TreeFolder[];
  recent: readonly TreeItem[];
  /** Rendered above Chats. Absent keeps the original tree. */
  top?: readonly SideLink[];
  imagine?: SideLink;
  library?: SideLink;
  /** Bots section. Absent hides the section. An empty list still shows the header. */
  bots?: readonly SideLink[];
  /** Projects section. Same presence rule as bots. */
  projects?: readonly SideLink[];
  /** Date groups inside Chats, after folders. */
  history?: readonly HistoryGroup[];
  /** grok.com has older chats not loaded yet, so Chats keeps a Show more row. */
  historyMore?: boolean;
  /** Files and any other fixed links. Rendered after Chats. */
  nav?: readonly SideLink[];
  others?: readonly SideLink[];
  account?: readonly SideLink[];
  /** F-057: status by session id. Sessions that need you are listed first. */
  sessionStatus?: Readonly<Record<string, Status>>;
}

export type RowKind =
  | "chats"
  | "chat"
  | "folder"
  | "recent"
  | "item"
  | "terminal"
  | "new"
  | "link"
  | "hgroup"
  | "account"
  | "other"
  | "entry"
  | "bots"
  | "bot"
  | "projects"
  | "project"
  | "more";

/** Chats shows at most this many chats (pins included) until Show more, so Terminal stays in view (F-055). */
export const RECENT_LIMIT = 6;
/** Each Show more in Chats reveals this many more chats. Nothing loads extra chats on its own. */
export const CHATS_STEP = 10;
/** Bots and Projects stay this short until Show more. */
export const SECTION_LIMIT = 5;

export type ItemGroup = "pinned" | "folder" | "recent" | "history";

export interface Row {
  key: string;
  kind: RowKind;
  section: "chats" | "terminal";
  depth: 0 | 1 | 2;
  label: string;
  parentKey?: string;
  itemId?: string;
  itemKind?: "terminal" | "chat";
  url?: string;
  folderId?: string;
  groupId?: string;
  group?: ItemGroup;
  clickIndex?: number;
  bot?: string;
  collapsible?: boolean;
  expanded?: boolean;
  starred?: boolean;
  avatar?: number;
  status?: SideLink["status"];
  /** F-057: a group label drawn above this Terminal row. Not a row of its own. */
  heading?: { group: Group; label: string };
}

export interface Flags {
  chatsOpen: boolean;
  terminalOpen: boolean;
  recentOpen: boolean;
  accountOpen?: boolean;
  otherOpen?: boolean;
  /** History group ids that are collapsed. */
  historyClosed?: readonly string[];
  /** Absent means open. */
  botsOpen?: boolean;
  projectsOpen?: boolean;
  /** Legacy "show every chat" flag. Treated as one Show more step (CHATS_STEP extra chats). */
  chatsMore?: boolean;
  /** Extra chats revealed past RECENT_LIMIT by pressing Show more. 0 or absent: capped. */
  chatsExtra?: number;
  botsMore?: boolean;
  projectsMore?: boolean;
}

export interface NavPlace {
  flags: Flags;
  index: number;
}

export interface FolderToggle {
  id: string;
  collapsed: boolean;
}

export interface MoveResult {
  flags: Flags;
  index: number;
  folderToggle?: FolderToggle;
}

export type Target =
  | { type: "chat" }
  | { type: "chat-item"; id: string; url: string }
  | { type: "terminal" }
  | { type: "agent-settings" }
  | { type: "new"; agent?: string }
  | { type: "session"; id: string }
  | { type: "grok-url"; url: string }
  | { type: "grok-click"; index: number; bot?: string }
  | { type: "show-grok" };

export function defaultFlags(): Flags {
  return { chatsOpen: true, terminalOpen: true, recentOpen: true };
}

export function hasOrg(model: TreeModel): boolean {
  return model.pinned.length > 0 || model.folders.length > 0 || model.recent.length > 0;
}

function itemRow(item: TreeItem, parentKey: string, group: ItemGroup, folderId?: string, depth: 1 | 2 = 2): Row {
  return {
    key: `i:${item.id}`,
    kind: "item",
    section: "chats",
    depth,
    label: item.title || (item.kind === "terminal" ? "Untitled session" : "New chat"),
    parentKey,
    itemId: item.id,
    itemKind: item.kind,
    url: item.url,
    folderId,
    group,
    starred: item.starred,
  };
}

function linkRow(link: SideLink, parentKey?: string): Row {
  const entry = parentKey === "other";
  return {
    key: entry ? `entry:${link.id}` : `link:${link.id}`,
    kind: entry ? "entry" : "link",
    section: "chats",
    depth: parentKey ? 1 : 0,
    label: link.label,
    parentKey,
    url: link.url,
    clickIndex: link.clickIndex,
  };
}


/** Extra chats shown past the cap. */
export function chatsExtra(flags: Flags): number {
  if (typeof flags.chatsExtra === "number" && flags.chatsExtra > 0) return Math.floor(flags.chatsExtra);
  return flags.chatsMore === true ? CHATS_STEP : 0;
}

function sectionOpen(flags: Flags, which: "bots" | "projects" | "chats"): boolean {
  if (which === "bots") return flags.botsMore === true;
  if (which === "projects") return flags.projectsMore === true;
  return chatsExtra(flags) > 0;
}

function setMore(flags: Flags, which: string, open: boolean): Flags {
  if (which === "bots") return { ...flags, botsMore: open };
  if (which === "projects") return { ...flags, projectsMore: open };
  // Chats: open reveals CHATS_STEP more; close goes back to the cap.
  if (which === "chats") {
    const { chatsMore: _legacy, ...rest } = flags;
    return { ...rest, chatsExtra: open ? chatsExtra(flags) + CHATS_STEP : 0 };
  }
  return flags;
}

function setSection(flags: Flags, which: "bots" | "projects", open: boolean): Flags {
  return which === "bots" ? { ...flags, botsOpen: open } : { ...flags, projectsOpen: open };
}

function sectionBlock(which: "bots" | "projects", label: string, items: readonly SideLink[], open: boolean, expanded: boolean): Row[] {
  const rows: Row[] = [
    {
      key: which,
      kind: which,
      section: "chats",
      depth: 0,
      label,
      collapsible: true,
      expanded,
    },
  ];
  if (!expanded) return rows;
  const visible = open || items.length <= SECTION_LIMIT ? items : items.slice(0, SECTION_LIMIT);
  for (const item of visible) {
    rows.push({
      key: `${which}:${item.id}`,
      kind: which === "bots" ? "bot" : "project",
      section: "chats",
      depth: 1,
      label: item.label,
      parentKey: which,
      url: item.url,
      clickIndex: item.clickIndex,
      bot: item.bot,
      avatar: item.avatar,
      status: item.status,
    });
  }
  if (items.length > SECTION_LIMIT) {
    rows.push({
      key: `${which}:more`,
      kind: "more",
      section: "chats",
      depth: 1,
      label: open ? "Show less" : "Show more",
      parentKey: which,
      groupId: which,
    });
  }
  return rows;
}

export function buildRows(source: TreeModel, flags: Flags): Row[] {
  // #143: folders hold Terminal sessions too, so they stay listed when Chats is collapsed.
  const addFolders = () => {
    for (const folder of model.folders) {
      const key = `f:${folder.id}`;
        rows.push({
          key,
          kind: "folder",
          section: "chats",
          depth: 1,
          label: folder.name || "Folder",
          parentKey: "chats",
          folderId: folder.id,
          collapsible: true,
          expanded: !folder.collapsed,
        });
        if (!folder.collapsed) {
          for (const item of folder.items) rows.push(itemRow(item, key, "folder", folder.id));
        }
      }
  };

  // Terminal sessions are listed under Terminal, pinned ones first, never in Chats.
  // One the user moved into a folder stays in that folder.
  const isTerminal = (item: TreeItem) => item.kind === "terminal";
  const pinnedSessions = source.pinned.filter(isTerminal);
  const sessions = source.recent.filter(isTerminal);
  const model = {
    ...source,
    pinned: source.pinned.filter((item) => !isTerminal(item)),
    recent: source.recent.filter((item) => !isTerminal(item)),
  };
  const rows: Row[] = [];
  for (const link of model.top ?? []) rows.push(linkRow(link));
  if (model.imagine) rows.push(linkRow(model.imagine));
  if (model.library) rows.push(linkRow(model.library));
  if (model.bots?.length) rows.push(...sectionBlock("bots", "Bots", model.bots, sectionOpen(flags, "bots"), flags.botsOpen !== false));
  if (model.projects?.length) rows.push(...sectionBlock("projects", "Projects", model.projects, sectionOpen(flags, "projects"), flags.projectsOpen !== false));
  rows.push({
    key: "chats",
    kind: "chats",
    section: "chats",
    depth: 0,
    label: "Chats",
    collapsible: true,
    expanded: flags.chatsOpen,
  });
  const history = (model.history ?? []).filter((group) => group.items.length > 0);
  if (flags.chatsOpen) {
    // With nothing to list, the Chats header itself opens the chat pane (F-024).
    if (hasOrg(model) || history.length > 0) {
      for (const item of model.pinned) rows.push(itemRow(item, "chats", "pinned", undefined, 1));
      addFolders();
      // F-055: the cap counts every chat row in Chats, pinned ones included. Pins always show,
      // so only hidden history or Recent chats earn a Show more row.
      const historyTotal = history.reduce((sum, group) => sum + group.items.length, 0);
      const capped = Math.max(0, RECENT_LIMIT - model.pinned.length);
      const extra = chatsExtra(flags);
      const limit = RECENT_LIMIT + extra;
      const hiddenByCap = historyTotal + model.recent.length > capped;
      // Older pages on grok.com are not loaded yet: keep offering Show more.
      const morePages = model.historyMore === true;
      const expanded = extra > 0;
      let used = model.pinned.length;
      const take = <T>(items: readonly T[]): T[] => {
        const room = Math.max(0, limit - used);
        const visible = items.slice(0, room);
        used += visible.length;
        return [...visible];
      };
      // F-055: no date labels (Today, Yesterday, ...) in Chats; the chats stay in date order.
      for (const group of history) {
        const visible = take(group.items);
        for (const item of visible) rows.push(itemRow(item, "chats", "history", undefined, 1));
      }
      const visibleRecent = take(model.recent);
      if (visibleRecent.length > 0) {
        rows.push({
          key: "recent",
          kind: "recent",
          section: "chats",
          depth: 1,
          label: "Recent",
          parentKey: "chats",
          collapsible: true,
          expanded: flags.recentOpen,
        });
        if (flags.recentOpen) {
          for (const item of visibleRecent) rows.push(itemRow(item, "recent", "recent"));
        }
      }
      if (hiddenByCap) {
        const total = model.pinned.length + historyTotal + model.recent.length;
        const hasMore = total > limit || morePages;
        if (hasMore) {
          rows.push({
            key: "chats:more",
            kind: "more",
            section: "chats",
            depth: 1,
            label: "Show more",
            parentKey: "chats",
            groupId: "chats",
          });
        }
        // Show less sits right under Show more as soon as the list is expanded past the cap.
        if (expanded) {
          rows.push({
            key: "chats:less",
            kind: "more",
            section: "chats",
            depth: 1,
            label: "Show less",
            parentKey: "chats",
            groupId: "chats-less",
          });
        }
      }
    }
  } else {
    addFolders();
  }
  for (const link of model.nav ?? []) rows.push(linkRow(link));
  const others = model.others ?? [];
  if (others.length > 0) {
    const open = flags.otherOpen !== false;
    rows.push({
      key: "other",
      kind: "other",
      section: "chats",
      depth: 0,
      label: "Other on grok.com",
      collapsible: true,
      expanded: open,
    });
    if (open) {
      for (const link of others) rows.push(linkRow(link, "other"));
    }
  }
  const account = model.account ?? [];
  if (account.length > 0) {
    const open = flags.accountOpen !== false;
    rows.push({
      key: "account",
      kind: "account",
      section: "chats",
      depth: 0,
      label: "Account",
      collapsible: true,
      expanded: open,
    });
    if (open) {
      for (const link of account) rows.push(linkRow(link, "account"));
    }
  }
  rows.push({
    key: "terminal",
    kind: "terminal",
    section: "terminal",
    depth: 0,
    label: "Terminal",
    collapsible: true,
    expanded: flags.terminalOpen,
  });
  if (flags.terminalOpen) {
    rows.push({
      key: "new",
      kind: "new",
      section: "terminal",
      depth: 1,
      label: "New session",
      parentKey: "terminal",
    });
    const listed: [TreeItem, ItemGroup][] = [
      ...pinnedSessions.map((item): [TreeItem, ItemGroup] => [item, "pinned"]),
      ...sessions.map((item): [TreeItem, ItemGroup] => [item, "recent"]),
    ];
    const statusOfItem = ([item]: [TreeItem, ItemGroup]) => source.sessionStatus?.[item.id];
    const ordered = byAttention(listed, statusOfItem);
    // F-057: the labels only appear when something needs you or is running.
    const labelled = ordered.some((entry) => groupOf(statusOfItem(entry)) !== "recent");
    let last: Group | null = null;
    for (const entry of ordered) {
      const [item, group] = entry;
      // "New session" is the button above; an untitled session must not read the same.
      const untitled = !item.title.trim() || item.title.trim() === "New session";
      const row = itemRow(item, "terminal", group, undefined, 1);
      const attention = groupOf(statusOfItem(entry));
      const heading = labelled && attention !== last ? { group: attention, label: GROUP_LABEL[attention] } : undefined;
      last = attention;
      rows.push({ ...row, section: "terminal", label: untitled ? "Untitled session" : row.label, ...(heading ? { heading } : {}) });
    }
  }
  return rows;
}

export function clampIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  if (index < 0) return 0;
  if (index >= count) return count - 1;
  return index;
}

export function indexForKey(rows: readonly Row[], key: string, fallback: number): number {
  const found = rows.findIndex((row) => row.key === key);
  return found >= 0 ? found : clampIndex(fallback, rows.length);
}

function setFolder(model: TreeModel, id: string, collapsed: boolean): TreeModel {
  return {
    ...model,
    folders: model.folders.map((folder) => (folder.id === id ? { ...folder, collapsed } : folder)),
  };
}

function firstChild(rows: readonly Row[], key: string): number {
  return rows.findIndex((row) => row.parentKey === key);
}

function collapseChats(model: TreeModel, flags: Flags): MoveResult {
  const next = { ...flags, chatsOpen: false };
  return { flags: next, index: indexForKey(buildRows(model, next), "chats", 0) };
}

function collapseTerminal(model: TreeModel, flags: Flags): MoveResult {
  const next = { ...flags, terminalOpen: false };
  return { flags: next, index: indexForKey(buildRows(model, next), "terminal", 0) };
}

function onRight(model: TreeModel, flags: Flags, row: Row, index: number): MoveResult {
  if (row.kind === "more" && row.groupId && row.groupId !== "chats-less") {
    const next = setMore(flags, row.groupId, true);
    const rebuilt = buildRows(model, next);
    return { flags: next, index: indexForKey(rebuilt, row.key, index) };
  }
  if (row.kind === "hgroup" && row.groupId) {
    const rebuilt = buildRows(model, flags);
    const child = firstChild(rebuilt, row.key);
    return { flags, index: child >= 0 ? child : indexForKey(rebuilt, row.key, index) };
  }
  if (row.kind === "bots" || row.kind === "projects") {
    const next = setSection(flags, row.kind, true);
    const rebuilt = buildRows(model, next);
    const child = firstChild(rebuilt, row.key);
    return { flags: next, index: child >= 0 ? child : indexForKey(rebuilt, row.key, index) };
  }
  if (row.kind === "account" || row.kind === "other") {
    const next: Flags = {
      ...flags,
      accountOpen: row.kind === "account" ? true : flags.accountOpen,
      otherOpen: row.kind === "other" ? true : flags.otherOpen,
    };
    const rebuilt = buildRows(model, next);
    const child = firstChild(rebuilt, row.key);
    return { flags: next, index: child >= 0 ? child : indexForKey(rebuilt, row.key, index) };
  }
  if (row.kind === "chats" || row.kind === "terminal" || row.kind === "recent") {
    const next: Flags = {
      ...flags,
      chatsOpen: row.kind === "chats" ? true : flags.chatsOpen,
      terminalOpen: row.kind === "terminal" ? true : flags.terminalOpen,
      recentOpen: row.kind === "recent" ? true : flags.recentOpen,
    };
    const rebuilt = buildRows(model, next);
    const child = firstChild(rebuilt, row.key);
    return { flags: next, index: child >= 0 ? child : indexForKey(rebuilt, row.key, index) };
  }
  if (row.kind === "folder" && row.folderId) {
    const nextModel = setFolder(model, row.folderId, false);
    const rebuilt = buildRows(nextModel, flags);
    const child = firstChild(rebuilt, row.key);
    return {
      flags,
      index: child >= 0 ? child : indexForKey(rebuilt, row.key, index),
      folderToggle: row.expanded ? undefined : { id: row.folderId, collapsed: false },
    };
  }
  return { flags, index };
}

function onLeft(model: TreeModel, flags: Flags, row: Row, index: number): MoveResult {
  if (row.kind === "more" && row.groupId) {
    const next = setMore(flags, row.groupId === "chats-less" ? "chats" : row.groupId, false);
    const rebuilt = buildRows(model, next);
    return { flags: next, index: indexForKey(rebuilt, row.key, index) };
  }
  if (row.kind === "bots" || row.kind === "projects" || row.kind === "bot" || row.kind === "project") {
    const which = row.kind === "bots" || row.kind === "bot" ? "bots" : "projects";
    const next = setSection(flags, which, false);
    return { flags: next, index: indexForKey(buildRows(model, next), which, index) };
  }
  if (row.kind === "item" && row.group === "pinned") return collapseChats(model, flags);
  if (row.kind === "item" && row.parentKey === "terminal") return collapseTerminal(model, flags);
  if (row.kind === "item" && row.group === "recent") {
    const next = { ...flags, recentOpen: false };
    return { flags: next, index: indexForKey(buildRows(model, next), "recent", index) };
  }
  if (row.kind === "item" && row.group === "history" && row.parentKey) {
    return { flags, index: indexForKey(buildRows(model, flags), row.parentKey, index) };
  }
  if (row.kind === "item" && row.group === "folder" && row.folderId) {
    const nextModel = setFolder(model, row.folderId, true);
    return {
      flags,
      index: indexForKey(buildRows(nextModel, flags), `f:${row.folderId}`, index),
      folderToggle: { id: row.folderId, collapsed: true },
    };
  }
  if (row.kind === "chat") return collapseChats(model, flags);
  if (row.kind === "new") return collapseTerminal(model, flags);
  if (row.kind === "folder" && row.folderId) {
    if (row.expanded) {
      const nextModel = setFolder(model, row.folderId, true);
      return {
        flags,
        index: indexForKey(buildRows(nextModel, flags), row.key, index),
        folderToggle: { id: row.folderId, collapsed: true },
      };
    }
    return collapseChats(model, flags);
  }
  if (row.kind === "recent") {
    if (row.expanded) {
      const next = { ...flags, recentOpen: false };
      return { flags: next, index: indexForKey(buildRows(model, next), row.key, index) };
    }
    return collapseChats(model, flags);
  }
  if (row.kind === "hgroup" && row.groupId) return collapseChats(model, flags);
  if (row.kind === "account" || row.kind === "other") {
    const open = row.kind === "account" ? flags.accountOpen !== false : flags.otherOpen !== false;
    if (open && row.expanded) {
      const next: Flags = {
        ...flags,
        accountOpen: row.kind === "account" ? false : flags.accountOpen,
        otherOpen: row.kind === "other" ? false : flags.otherOpen,
      };
      return { flags: next, index: indexForKey(buildRows(model, next), row.key, index) };
    }
    return { flags, index };
  }
  if ((row.kind === "link" || row.kind === "entry") && row.parentKey === "account") {
    const next = { ...flags, accountOpen: false };
    return { flags: next, index: indexForKey(buildRows(model, next), "account", index) };
  }
  if (row.kind === "entry" && row.parentKey === "other") {
    const next = { ...flags, otherOpen: false };
    return { flags: next, index: indexForKey(buildRows(model, next), "other", index) };
  }
  if (row.kind === "chats") return collapseChats(model, flags);
  if (row.kind === "terminal") return collapseTerminal(model, flags);
  return { flags, index };
}

export function move(model: TreeModel, place: NavPlace, dir: "up" | "down" | "left" | "right"): MoveResult {
  const rows = buildRows(model, place.flags);
  const index = clampIndex(place.index, rows.length);
  const row = rows[index];
  if (!row) return { flags: place.flags, index: 0 };
  if (dir === "down") return { flags: place.flags, index: Math.min(rows.length - 1, index + 1) };
  if (dir === "up") return { flags: place.flags, index: Math.max(0, index - 1) };
  if (dir === "right") return onRight(model, place.flags, row, index);
  return onLeft(model, place.flags, row, index);
}

/** The chat Alt+Up / Alt+Down moves to: the neighbor of `currentUrl` among the
 *  rows' grok.com conversations, in sidebar order. Not on a listed chat: the first one.
 *  At either end: null. */
export function stepChat(rows: readonly Row[], currentUrl: string, dir: -1 | 1): Target | null {
  const chats: { url: string; target: Target }[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const target = targetOf(row);
    if (!target) continue;
    const url = target.type === "chat-item" ? target.url : target.type === "grok-url" ? target.url : "";
    if (!url || !/^https:\/\/grok\.com\/c\/[A-Za-z0-9_-]+/.test(url) || seen.has(url)) continue;
    seen.add(url);
    chats.push({ url, target });
  }
  if (chats.length === 0) return null;
  const at = chats.findIndex((chat) => chat.url === currentUrl);
  if (at < 0) return chats[0].target;
  return chats[at + dir]?.target ?? null;
}

/** The target a fixed sidebar link opens (New chat, Imagine, Library). */
export function linkTarget(link: SideLink): Target | null {
  return targetOf({ key: link.id, kind: "link", section: "chats", depth: 0, label: link.label, url: link.url, clickIndex: link.clickIndex });
}

export function targetOf(row: Row): Target | null {
  if (row.kind === "item" && row.itemKind === "terminal" && row.itemId) return { type: "session", id: row.itemId };
  // #118: a pinned or foldered Bot/Project opens like its sidebar row.
  if (row.kind === "item" && row.itemKind === "chat" && row.url) {
    const named = /^https:\/\/grok\.com\/bot\/name\.(.+)$/.exec(row.url);
    if (named) {
      try {
        // Roster bots are keyed "n:<bot key>"; openBot matches the bot key, not the "n:" prefix.
        const key = decodeURIComponent(named[1].replace(/_/g, "%")).replace(/^n:/, "");
        return { type: "grok-click", index: -1, bot: key };
      } catch {
        return { type: "show-grok" };
      }
    }
    if (/^https:\/\/grok\.com\/(bot|project)\//.test(row.url)) return { type: "grok-url", url: row.url };
  }
  if (row.kind === "item" && row.itemKind === "chat" && row.itemId && row.url) {
    return { type: "chat-item", id: row.itemId, url: row.url };
  }
  if (row.kind === "item" && row.itemKind === "chat") return { type: "chat" };
  if (row.kind === "new") return { type: "new" };
  if (row.kind === "terminal") return { type: "terminal" };
  if (row.kind === "chat" || row.kind === "chats") return { type: "chat" };
  if (row.kind === "link" || row.kind === "entry" || row.kind === "bot" || row.kind === "project") {
    if (row.url) return { type: "grok-url", url: row.url };
    if (typeof row.clickIndex === "number") return { type: "grok-click", index: row.clickIndex, ...(row.bot ? { bot: row.bot } : {}) };
    return { type: "show-grok" };
  }
  return null;
}
