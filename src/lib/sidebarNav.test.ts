import { describe, expect, it } from "vitest";
import { buildRows, defaultFlags, RECENT_LIMIT, type TreeItem, type TreeModel } from "./sidebarNav";
import { parseSections } from "./sidebarSections";

const chat = (n: number): TreeItem => ({ id: `c${n}`, title: `Chat ${n}`, kind: "chat", url: `https://grok.com/c/c${n}` });

function model(pinned: number, today: number, yesterday: number): TreeModel {
  return {
    pinned: Array.from({ length: pinned }, (_, i) => chat(100 + i)),
    folders: [],
    recent: [],
    history: [
      { id: "today", label: "Today", items: Array.from({ length: today }, (_, i) => chat(i)) },
      { id: "yesterday", label: "Yesterday", items: Array.from({ length: yesterday }, (_, i) => chat(50 + i)) },
    ],
  };
}

describe("F-055 Chats cap and no date labels", () => {
  it("shows no date group labels but keeps date order", () => {
    const rows = buildRows(model(0, 2, 2), { ...defaultFlags(), chatsMore: true });
    expect(rows.some((row) => row.kind === "hgroup")).toBe(false);
    expect(rows.map((row) => row.label)).not.toContain("Today");
    expect(rows.map((row) => row.label)).not.toContain("Yesterday");
    const chats = rows.filter((row) => row.kind === "item").map((row) => row.label);
    expect(chats).toEqual(["Chat 0", "Chat 1", "Chat 50", "Chat 51"]);
  });

  it("caps Chats at 6 rows including pins, with Show more", () => {
    expect(RECENT_LIMIT).toBe(6);
    const rows = buildRows(model(2, 10, 5), defaultFlags());
    const items = rows.filter((row) => row.kind === "item" && row.section === "chats");
    expect(items).toHaveLength(6);
    const more = rows.find((row) => row.key === "chats:more");
    expect(more?.label).toBe("Show more");
    const expanded = buildRows(model(2, 10, 5), { ...defaultFlags(), chatsMore: true });
    expect(expanded.filter((row) => row.kind === "item" && row.section === "chats")).toHaveLength(17);
    expect(expanded.find((row) => row.key === "chats:more")?.label).toBe("Show less");
  });

  it("adds no Show more when only pins exceed the cap", () => {
    const rows = buildRows(model(8, 0, 0), defaultFlags());
    expect(rows.some((row) => row.key === "chats:more")).toBe(false);
    expect(rows.filter((row) => row.kind === "item")).toHaveLength(8);
  });

  it("remembers Show more for Chats across restarts", () => {
    expect(parseSections(JSON.stringify({ chatsMore: true })).chatsMore).toBe(true);
    expect(parseSections(JSON.stringify({ chatsMore: false })).chatsMore).toBeUndefined();
    expect(parseSections(null).chatsMore).toBeUndefined();
  });
});
