import { describe, expect, it } from "vitest";
import { botIndex, composeSidebar, dropUnlistedBots, emptyHistory, listedBots, mergeInventory, type InventoryEntry } from "./model";
import { buildRows, defaultFlags, targetOf } from "../sidebarNav";
import { emptyStore } from "../org/model";

const bot = (index: number, label: string, href = `https://grok.com/bot/${label.toLowerCase()}`): InventoryEntry => ({ index, label, href, section: "bots" });
const nav: InventoryEntry = { index: 0, label: "Imagine", href: "https://grok.com/imagine", section: "" };
const all = [bot(1, "James"), bot(2, "CeeBee"), bot(3, "Archi")];
const names = (entries: InventoryEntry[]) => entries.filter((e) => e.section === "bots").map((e) => e.label);

describe("mergeInventory across conversation switches (F-046)", () => {
  it("keeps the whole set, in order, when a settling page shows part of it", () => {
    let entries = [nav, ...all];
    for (let hop = 0; hop < 12; hop++) entries = mergeInventory(entries, [nav, bot(1, "CeeBee")], hop * 1_000);
    expect(names(entries)).toEqual(["James", "CeeBee", "Archi"]);
  });

  it("keeps button-only bots when a page shows none", () => {
    const buttons = all.map((e) => ({ ...e, href: "" }));
    expect(names(mergeInventory([nav, ...buttons], [nav]))).toEqual(["James", "CeeBee", "Archi"]);
  });

  it("drops a deleted bot after several smaller reads over a few minutes", () => {
    const smaller = [nav, all[0], all[1]];
    let entries = mergeInventory([nav, ...all], smaller, 0);
    entries = mergeInventory(entries, smaller, 60_000);
    entries = mergeInventory(entries, smaller, 120_000);
    expect(names(entries)).toContain("Archi");
    entries = mergeInventory(entries, smaller, 180_000);
    expect(names(entries)).toEqual(["James", "CeeBee"]);
  });

  it("starts the count again when the bot is seen", () => {
    const smaller = [nav, all[0]];
    let entries = mergeInventory([nav, ...all], smaller, 0);
    entries = mergeInventory(entries, [nav, ...all], 100_000);
    entries = mergeInventory(entries, smaller, 200_000);
    expect(names(entries)).toEqual(["James", "CeeBee", "Archi"]);
  });

  it("takes a set at least as large at once, and adds a new bot from a partial one", () => {
    const swapped = [bot(1, "James"), bot(2, "CeeBee"), bot(3, "Nova")];
    expect(mergeInventory(all, swapped)).toEqual(swapped);
    expect(names(mergeInventory(all, [bot(1, "Nova")]))).toEqual(["James", "CeeBee", "Archi", "Nova"]);
  });

  it("gives bot rows keys that survive shifting page indices", () => {
    const keys = (entries: InventoryEntry[]) =>
      buildRows(composeSidebar(emptyStore(), { ...emptyHistory(), entries }, ""), defaultFlags())
        .filter((row) => row.kind === "bot")
        .map((row) => row.key);
    const shifted = all.map((e) => ({ ...e, index: e.index + 4 }));
    expect(keys(shifted)).toEqual(keys(all));
  });

  it("opens a button-only bot by name, wherever it is on the open page", () => {
    const entries = [{ ...bot(7, "James"), href: "" }];
    const row = buildRows(composeSidebar(emptyStore(), { ...emptyHistory(), entries }, ""), defaultFlags()).find((r) => r.kind === "bot")!;
    expect(targetOf(row)).toEqual({ type: "grok-click", index: 7, bot: "James" });
    expect(botIndex([{ ...entries[0], index: 2 }], "james")).toBe(2);
    expect(botIndex([nav], "James")).toBeNull();
  });
});

describe("a complete list pull drops a deleted bot at once (F-049)", () => {
  const id = (name: string) => `${name.toLowerCase().padEnd(8, "0")}`;
  const link = (name: string): InventoryEntry => bot(1, name, `https://grok.com/bot/${id(name)}`);
  const item = (name: string) => ({ id: id(name), title: name, starred: false, createTime: "", modifyTime: "", workspaceIds: [], kind: "bot" as const });
  const pull = (names: string[], over: Record<string, unknown> = {}) => ({
    status: "ok" as const, source: "api" as const, nextPageToken: "", items: names.map(item), ...over,
  });
  const entries = [nav, link("James"), link("CeeBee"), { ...bot(4, "Button"), href: "" }];

  it("removes a linked bot the list no longer names, and keeps button-only bots", () => {
    const listed = listedBots(pull(["James"]), "", "");
    expect(names(dropUnlistedBots(entries, listed))).toEqual(["James", "Button"]);
  });

  it("proves nothing from a page read, a later page, a search, a partial list or no bots", () => {
    expect(listedBots(pull(["James"], { nextPageToken: "more" }), "", "")).toBeNull();
    expect(listedBots(pull(["James"]), "tok", "")).toBeNull();
    expect(listedBots(pull(["James"]), "", "q")).toBeNull();
    expect(listedBots(pull(["James"], { source: "dom" }), "", "")).toBeNull();
    expect(listedBots(pull(["James"], { status: "unavailable" }), "", "")).toBeNull();
    expect(listedBots(pull([]), "", "")).toBeNull();
    expect(dropUnlistedBots(entries, null)).toBe(entries);
  });
});
