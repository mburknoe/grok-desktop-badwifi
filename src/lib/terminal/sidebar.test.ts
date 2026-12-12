// The sidebar Terminal section, from saved sessions through to rows.
import { describe, expect, it } from "vitest";
import { composeSidebar } from "../history/model";
import { historySnapshot } from "../history/runtime";
import {
  createFolder,
  emptyStore,
  MAX_ITEMS,
  moveToFolder,
  noteChatVisit,
  removeTerminal,
  renameItem,
  setPinned,
  syncTerminal,
  type OrgStore,
} from "../org/model";
import { buildRows, defaultFlags } from "../sidebarNav";

const now = "2026-12-07T12:00:00.000Z";
const refs = [
  { id: "new", title: "Newer", createdAt: "2026-12-07" },
  { id: "old", title: "Dir listing", createdAt: "2026-12-01" },
];

function underTerminal(store: OrgStore) {
  const rows = buildRows(composeSidebar(store, historySnapshot(), ""), defaultFlags());
  const at = rows.findIndex((row) => row.key === "terminal");
  return { rows, list: rows.slice(at + 2).map((row) => row.label), at };
}

describe("sidebar Terminal list", () => {
  it("lists every session newest first, however many chats there are", () => {
    let store = syncTerminal(emptyStore(), refs, now, true);
    for (let i = 0; i < 20; i += 1) store = noteChatVisit(store, `https://grok.com/c/chat00000${i}`, `Chat ${i}x`, now);
    expect(underTerminal(store).list).toEqual(["Newer", "Dir listing"]);
  });

  it("keeps a pinned session under Terminal, first and only once", () => {
    const store = setPinned(syncTerminal(emptyStore(), refs, now, true), "old", true);
    const { rows, list } = underTerminal(store);
    expect(list).toEqual(["Dir listing", "Newer"]);
    expect(rows.filter((row) => row.itemId === "old")).toHaveLength(1);
    expect(rows.find((row) => row.itemId === "old")).toMatchObject({ section: "terminal", group: "pinned" });
  });

  it("leaves a foldered session in its folder", () => {
    let store = createFolder(syncTerminal(emptyStore(), refs, now, true), "Work", "f1");
    store = moveToFolder(store, "old", "f1");
    const { rows, list } = underTerminal(store);
    expect(list).toEqual(["Newer"]);
    expect(rows.find((row) => row.itemId === "old")?.group).toBe("folder");
  });

  it("keeps a rename when the agent retitles, and drops deleted sessions", () => {
    let store = renameItem(syncTerminal(emptyStore(), refs, now, true), "old", "My name");
    store = syncTerminal(store, [refs[0], { ...refs[1], title: "Agent title" }], now, true);
    expect(underTerminal(store).list).toEqual(["Newer", "My name"]);
    expect(underTerminal(removeTerminal(store, "old")).list).toEqual(["Newer"]);
    expect(underTerminal(syncTerminal(store, [refs[0]], now, true)).list).toEqual(["Newer"]);
    // Before the saved list has been read, nothing is removed.
    expect(underTerminal(syncTerminal(store, [], now)).list).toHaveLength(2);
  });

  it("still adds a session when the organization list is full of chats", () => {
    let store = emptyStore();
    for (let i = 0; i < MAX_ITEMS; i += 1) store = noteChatVisit(store, `https://grok.com/c/chat0000${i}x`, "t", now);
    expect(underTerminal(syncTerminal(store, [refs[0]], now, true)).list).toEqual(["Newer"]);
  });
});
