import { describe, expect, it } from "vitest";
import { buildRows, defaultFlags, move, CHATS_STEP, RECENT_LIMIT, type Flags, type TreeItem, type TreeModel } from "./sidebarNav";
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
    // A legacy "show all" flag now counts as one step of 10.
    const expanded = buildRows(model(2, 10, 5), { ...defaultFlags(), chatsMore: true });
    expect(expanded.filter((row) => row.kind === "item" && row.section === "chats")).toHaveLength(16);
    expect(expanded.find((row) => row.key === "chats:less")?.label).toBe("Show less");
  });

  it("adds no Show more when only pins exceed the cap", () => {
    const rows = buildRows(model(8, 0, 0), defaultFlags());
    expect(rows.some((row) => row.key === "chats:more")).toBe(false);
    expect(rows.filter((row) => row.kind === "item")).toHaveLength(8);
  });

  it("remembers Show more for Chats across restarts", () => {
    expect(parseSections(JSON.stringify({ chatsMore: true })).chatsExtra).toBe(CHATS_STEP);
    expect(parseSections(JSON.stringify({ chatsExtra: 30 })).chatsExtra).toBe(30);
    expect(parseSections(JSON.stringify({ chatsMore: false })).chatsExtra).toBeUndefined();
    expect(parseSections(null).chatsExtra).toBeUndefined();
  });
});

describe("#143 folders stay visible when Chats is collapsed", () => {
  const session: TreeItem = { id: "s1", title: "Session in folder", kind: "terminal" };
  const withFolder = (): TreeModel => ({
    pinned: [],
    folders: [{ id: "f1", name: "Project A", collapsed: false, items: [session, chat(1)] }],
    recent: [{ id: "s2", title: "Loose session", kind: "terminal" }],
    history: [{ id: "today", label: "Today", items: [chat(2), chat(3)] }],
  });

  it("lists folders and their sessions while Chats is collapsed, but not the chats", () => {
    const rows = buildRows(withFolder(), { ...defaultFlags(), chatsOpen: false });
    const keys = rows.map((row) => row.key);
    expect(keys).toContain("f:f1");
    expect(rows.some((row) => row.kind === "item" && row.label === "Session in folder")).toBe(true);
    expect(rows.some((row) => row.kind === "item" && row.label === "Chat 1")).toBe(true);
    expect(rows.some((row) => row.kind === "item" && row.label === "Chat 2")).toBe(false);
    expect(rows.some((row) => row.kind === "item" && row.label === "Chat 3")).toBe(false);
  });

  it("keeps a collapsed folder's sessions hidden while Chats is collapsed", () => {
    const m = withFolder();
    const rows = buildRows({ ...m, folders: [{ ...m.folders[0], collapsed: true }] }, { ...defaultFlags(), chatsOpen: false });
    expect(rows.map((row) => row.key)).toContain("f:f1");
    expect(rows.some((row) => row.kind === "item" && row.label === "Session in folder")).toBe(false);
  });

  it("lists each folder once while Chats is open", () => {
    const rows = buildRows(withFolder(), defaultFlags());
    expect(rows.filter((row) => row.key === "f:f1")).toHaveLength(1);
  });
});

describe("Chats Show more reveals 10 at a time", () => {
  // 121 chats, like Mike's list: 2 pinned + 119 in history.
  const big = () => model(2, 60, 59);
  const chats = (flags: Flags, m: TreeModel = big()) =>
    buildRows(m, flags).filter((row) => row.kind === "item" && row.section === "chats").length;
  const labels = (flags: Flags, m: TreeModel = big()) =>
    buildRows(m, flags)
      .filter((row) => row.key === "chats:more" || row.key === "chats:less")
      .map((row) => row.label);
  // Keyboard Right on Show more reveals the next step; Left collapses (click/Enter is checked on screen).
  const press = (flags: Flags, key: string, dir: "right" | "left", m: TreeModel = big()) => {
    const rows = buildRows(m, flags);
    const index = rows.findIndex((row) => row.key === key);
    expect(index).toBeGreaterThanOrEqual(0);
    return move(m, { flags, index }, dir).flags;
  };

  it("starts collapsed at 6 with only Show more", () => {
    expect(RECENT_LIMIT).toBe(6);
    expect(CHATS_STEP).toBe(10);
    expect(chats(defaultFlags())).toBe(6);
    expect(labels(defaultFlags())).toEqual(["Show more"]);
  });

  it("adds 10 chats per Show more and offers Show less right away", () => {
    let flags = press(defaultFlags(), "chats:more", "right");
    expect(chats(flags)).toBe(16);
    expect(labels(flags)).toEqual(["Show more", "Show less"]);
    flags = press(flags, "chats:more", "right");
    expect(chats(flags)).toBe(26);
    expect(labels(flags)).toEqual(["Show more", "Show less"]);
    flags = press(flags, "chats:more", "right");
    expect(chats(flags)).toBe(36);
  });

  it("does not reveal more chats when the model is unchanged (no auto-load)", () => {
    const flags = press(defaultFlags(), "chats:more", "right");
    expect(chats(flags)).toBe(16);
    expect(chats(flags)).toBe(16);
  });

  it("Show less collapses back to the initial 6", () => {
    let flags = press(defaultFlags(), "chats:more", "right");
    flags = press(flags, "chats:more", "right");
    expect(chats(flags)).toBe(26);
    flags = press(flags, "chats:less", "left");
    expect(chats(flags)).toBe(6);
    expect(labels(flags)).toEqual(["Show more"]);
  });

  it("Left on Show more also collapses back to the cap", () => {
    let flags = press(defaultFlags(), "chats:more", "right");
    flags = press(flags, "chats:more", "left");
    expect(chats(flags)).toBe(6);
  });

  it("shows only Show less once every loaded chat is visible", () => {
    const small = model(0, 12, 0);
    const flags = press(defaultFlags(), "chats:more", "right", small);
    expect(chats(flags, small)).toBe(12);
    expect(labels(flags, small)).toEqual(["Show less"]);
  });

  it("keeps Show more while grok.com has older pages not loaded yet", () => {
    const small = { ...model(0, 12, 0), historyMore: true };
    const flags = press(defaultFlags(), "chats:more", "right", small);
    expect(labels(flags, small)).toEqual(["Show more", "Show less"]);
  });
});
