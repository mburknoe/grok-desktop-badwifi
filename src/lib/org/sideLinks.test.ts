// #118: Bots and Projects rows can be pinned, renamed, colored and foldered like chats.
import { describe, expect, it } from "vitest";
import { canonicalSideUrl, emptyStore, isSideItem, parseStoreJson, serializeStore } from "./model";

describe("bot and project org items", () => {
  it("accepts bot and project links only on grok.com", () => {
    expect(canonicalSideUrl("https://grok.com/project/abc-123")).toBe("https://grok.com/project/abc-123");
    expect(canonicalSideUrl("https://grok.com/bot/name.spock")).toBe("https://grok.com/bot/name.spock");
    expect(canonicalSideUrl("https://example.com/bot/x")).toBeNull();
    expect(canonicalSideUrl("https://grok.com/c/abcdefgh")).toBeNull();
  });

  it("keeps a pinned project through save and load", () => {
    const store = emptyStore();
    store.items.push({ id: "project:p1", kind: "chat", title: "Coding", url: "https://grok.com/project/p1", pinned: true, lastOpened: "" });
    const back = parseStoreJson(serializeStore(store));
    const item = back.items.find((entry) => entry.id === "project:p1");
    expect(item?.pinned).toBe(true);
    expect(item && isSideItem(item)).toBe(true);
  });
});

describe("opening a pinned bot from Chats", () => {
  it("clicks the bot by its roster key, without the n: prefix", async () => {
    const { targetOf } = await import("../sidebarNav");
    const row = { key: "i:bot:n:archi", kind: "item", section: "chats", depth: 1, label: "Archi", itemId: "bot:n:archi", itemKind: "chat", url: "https://grok.com/bot/name.n:archi" } as never;
    expect(targetOf(row)).toEqual({ type: "grok-click", index: -1, bot: "archi" });
  });
});
