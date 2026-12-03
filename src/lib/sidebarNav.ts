// Teams-style sidebar movement. Pure: the component applies the result and focuses the row.

export interface NavSession {
  id: string;
  title: string;
}

export type RowKind = "chats" | "chat" | "terminal" | "new" | "session";

export interface Row {
  key: string;
  kind: RowKind;
  section: "chats" | "terminal";
  depth: 0 | 1;
  label: string;
  sessionId?: string;
}

export interface Flags {
  chatsOpen: boolean;
  terminalOpen: boolean;
}

export interface NavPlace {
  flags: Flags;
  index: number;
}

export type Target =
  | { type: "chat" }
  | { type: "terminal" }
  | { type: "new" }
  | { type: "session"; id: string };

export function buildRows(sessions: readonly NavSession[], flags: Flags): Row[] {
  const rows: Row[] = [{ key: "chats", kind: "chats", section: "chats", depth: 0, label: "Chats" }];
  if (flags.chatsOpen) {
    rows.push({ key: "chat", kind: "chat", section: "chats", depth: 1, label: "Chat" });
  }
  rows.push({ key: "terminal", kind: "terminal", section: "terminal", depth: 0, label: "Terminal" });
  if (flags.terminalOpen) {
    rows.push({ key: "new", kind: "new", section: "terminal", depth: 1, label: "New session" });
    for (const session of sessions) {
      rows.push({
        key: `s:${session.id}`,
        kind: "session",
        section: "terminal",
        depth: 1,
        label: session.title || "Session",
        sessionId: session.id,
      });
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

export function move(sessions: readonly NavSession[], place: NavPlace, dir: "up" | "down" | "left" | "right"): NavPlace {
  const rows = buildRows(sessions, place.flags);
  const index = clampIndex(place.index, rows.length);
  const row = rows[index];
  if (!row) return { flags: place.flags, index: 0 };
  if (dir === "down") return { flags: place.flags, index: Math.min(rows.length - 1, index + 1) };
  if (dir === "up") return { flags: place.flags, index: Math.max(0, index - 1) };

  const flags: Flags = {
    chatsOpen: row.section === "chats" ? dir === "right" : place.flags.chatsOpen,
    terminalOpen: row.section === "terminal" ? dir === "right" : place.flags.terminalOpen,
  };
  const rebuilt = buildRows(sessions, flags);
  if (dir === "left") {
    const header = row.section === "chats" ? "chats" : "terminal";
    return { flags, index: indexForKey(rebuilt, header, 0) };
  }
  if (row.depth === 0) {
    const child = rebuilt.findIndex((item) => item.section === row.section && item.depth === 1);
    return { flags, index: child >= 0 ? child : indexForKey(rebuilt, row.key, index) };
  }
  return { flags, index: indexForKey(rebuilt, row.key, index) };
}

export function targetOf(row: Row): Target {
  if (row.kind === "session" && row.sessionId) return { type: "session", id: row.sessionId };
  if (row.kind === "new") return { type: "new" };
  if (row.kind === "terminal") return { type: "terminal" };
  return { type: "chat" };
}
