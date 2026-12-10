import { describe, expect, it } from "vitest";
import { botIndex, botKey, composeSidebar, dropUnlistedBots, emptyHistory, listedBots, mergeInventory, parseInventory, type HistoryItem, type InventoryEntry } from "./model";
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
    const ever = new Set([id("James"), id("CeeBee")]);
    expect(names(dropUnlistedBots(entries, listed, ever))).toEqual(["James", "Button"]);
  });

  it("proves nothing from a page read, a later page, a search, a partial list or no bots", () => {
    expect(listedBots(pull(["James"], { nextPageToken: "more" }), "", "")).toBeNull();
    expect(listedBots(pull(["James"]), "tok", "")).toBeNull();
    expect(listedBots(pull(["James"]), "", "q")).toBeNull();
    expect(listedBots(pull(["James"], { source: "dom" }), "", "")).toBeNull();
    expect(listedBots(pull(["James"], { status: "unavailable" }), "", "")).toBeNull();
    expect(listedBots(pull([]), "", "")).toBeNull();
    expect(dropUnlistedBots(entries, null, new Set())).toBe(entries);
  });
});

const button = (index: number, label: string): InventoryEntry => bot(index, label, "");
const read = (...labels: string[]) => parseInventory(JSON.stringify({ entries: labels.map((label, i) => ({ index: i + 1, label, section: "bots" })) }));
const apiBot = (id: string, title: string): HistoryItem => ({ id, title, starred: false, createTime: "", modifyTime: "", workspaceIds: [], kind: "bot" });
const rows = (entries: InventoryEntry[], items: HistoryItem[] = []) =>
  composeSidebar(emptyStore(), { ...emptyHistory(), status: "ok", source: "api", items, entries }, "").bots ?? [];
const labels = (entries: InventoryEntry[], items: HistoryItem[] = []) => rows(entries, items).map((link) => link.label);
const roster = [button(1, "James"), button(2, "CeeBee"), button(3, "Archi")];

describe("one bot, one row (F-051)", () => {
  it("gives every way a label can vary the same key", () => {
    for (const label of ["James", " james ", "James · General Assistant", "James · General Ass…", "James...", "JamesJames", "James James", "James · AssistantJames · Assistant"]) {
      expect(botKey(label), label).toBe("james");
    }
    expect(botKey("Coco")).toBe("coco");
  });

  it("keeps one James row, with the longer label", () => {
    let entries = mergeInventory([], read("James"));
    entries = mergeInventory(entries, read("James · General Assistant"));
    expect(labels(entries)).toEqual(["James · General Assistant"]);
    entries = mergeInventory(entries, read("James"));
    expect(labels(entries)).toEqual(["James · General Assistant"]);
  });

  it("merges a button row and a /bot/ link for the same bot in one read", () => {
    const link = { index: 9, label: "James · General Assistant", href: "https://grok.com/bot/abcdefgh1", section: "bots" };
    const entries = parseInventory(JSON.stringify({ entries: [button(1, "James"), link] }));
    expect(entries).toEqual([{ index: 1, label: link.label, href: link.href, section: "bots" }]);
    expect(rows(entries).map((r) => r.id)).toEqual(["n:james"]);
  });

  it("has exactly three rows as soon as a full read follows a partial one", () => {
    const cached = read("James · General Assistant", "CeeBee", "Archi");
    let entries = mergeInventory(cached, read("Archi", "James"), 0);
    expect(labels(entries)).toEqual(["James · General Assistant", "CeeBee", "Archi"]);
    entries = mergeInventory(entries, read("James", "CeeBee", "Archi"), 1_000);
    expect(labels(entries)).toHaveLength(3);
  });

  it("shows a rename as one row with the new label", () => {
    const entries = mergeInventory(read("Archi · Dev Architect"), read("Archi · Development Architect"));
    expect(labels(entries)).toEqual(["Archi · Development Architect"]);
  });

  it("adds no row for a bot conversation, and only takes its link", () => {
    expect(labels(roster, [apiBot("conv00001", "Network question")])).toEqual(["James", "CeeBee", "Archi"]);
    const named = rows(roster, [apiBot("conv00001", "Network question"), apiBot("conv00002", "CeeBee · Network Administrator")]);
    expect(named.map((r) => [r.label, r.url])).toEqual([
      ["James", undefined],
      ["CeeBee", "https://grok.com/bot/conv00002"],
      ["Archi", undefined],
    ]);
  });

  it("falls back to API bot items, once each, only before any roster was read", () => {
    expect(labels([], [apiBot("conv00001", "James"), apiBot("conv00002", "James · General Assistant")])).toEqual(["James"]);
  });

  it("keeps a bot whose id the API never listed", () => {
    const linked = [bot(1, "James", "https://grok.com/bot/agent-james")];
    expect(dropUnlistedBots(linked, new Set(["conv00001"]), new Set(["conv00001"]))).toBe(linked);
    const gone = new Set(["agent-james", "conv00001"]);
    expect(dropUnlistedBots(linked, new Set(["conv00001"]), gone)).toEqual([]);
  });

  it("never shows more rows than there are bots, whatever the reads were", () => {
    const shapes = [
      ["James", "CeeBee", "Archi"],
      ["James · General Assistant"],
      ["Archi · Dev Architect", "JamesJames"],
      ["CeeBee · Network Adm…", "CeeBee", "James James"],
      ["Archi", "Archi · Dev Architect", "James", "CeeBee"],
      [],
    ];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 50; run++) {
      let entries: InventoryEntry[] = [];
      for (let step = 0; step < 20; step++) {
        entries = mergeInventory(entries, read(...shapes[next(shapes.length)]), step * 60_000);
        const shown = rows(entries, [apiBot("conv00001", "Network question")]);
        const keys = new Set(shown.map((r) => botKey(r.label)));
        expect(shown.length).toBe(keys.size);
        expect(new Set(shown.map((r) => r.id)).size).toBe(shown.length);
        expect(shown.length).toBeLessThanOrEqual(3);
      }
    }
  });
});
