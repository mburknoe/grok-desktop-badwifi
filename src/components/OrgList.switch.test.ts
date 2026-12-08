// F-046: conversation switches must not empty the Bots or Chats sections.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Entry = { index: number; label: string; href: string; section: string };

const stub = vi.hoisted(() => ({
  inventory: [] as Entry[],
  calls: [] as string[],
  route: null as null | ((event: { payload: string }) => void),
}));

const chats = Array.from({ length: 3 }, (_, i) => ({ id: `conv0000${i}`, title: `Talk ${i}` }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    stub.calls.push(cmd);
    if (cmd === "history_list") {
      return JSON.stringify({
        status: "ok",
        source: "api",
        conversations: chats,
        groups: [{ id: "today", label: "Today", ids: chats.map((c) => c.id) }],
      });
    }
    if (cmd === "history_inventory") return JSON.stringify({ status: "ok", entries: stub.inventory });
    if (cmd === "history_pinned") return JSON.stringify({ status: "ok", conversations: [{ id: "pinned001", title: "Pinned talk" }] });
    if (cmd === "history_projects") return JSON.stringify({ status: "ok", projects: [] });
    throw new Error("no backend");
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: string }) => void) => {
    if (name === "gd-history-retry") stub.route = handler;
    return () => {};
  },
}));

const NAMES = ["James", "CeeBee", "Archi"];
const nav: Entry = { index: 0, label: "Imagine", href: "https://grok.com/imagine", section: "" };
const roster = (linked: boolean): Entry[] =>
  NAMES.map((label, i) => ({ index: i + 1, label, href: linked ? `https://grok.com/bot/agent${i}` : "", section: "bots" }));

/** What a grok.com conversation page can show while it settles. */
function pages(linked: boolean): Entry[][] {
  const all = roster(linked);
  return [
    [nav], // bots not in yet
    [], // sidebar not rendered
    [nav, all[1]], // one row so far, or a lone /bot/ link
    [nav, { ...all[2], index: 1 }, { ...all[0], index: 2 }], // partial, indices shifted
    [nav, ...all],
  ];
}

const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  stub.calls = [];
  stub.route = null;
});
let unmount = () => {};
afterEach(() => unmount());

describe.each([
  ["linked bots", true],
  ["button-only bots", false],
])("switching conversations (%s)", (_name, linked) => {
  it("never removes a bot, pin or chat row", async () => {
    stub.inventory = [nav, ...roster(linked)];
    const { default: OrgList } = await import("./OrgList.svelte");
    // After resetModules, so the renderer shares the component's Svelte runtime.
    const { render, cleanup } = await import("@testing-library/svelte");
    unmount = cleanup;
    const { container } = render(OrgList, { props: { view: "chat" } });
    const wanted = [...NAMES, "Pinned talk", "Talk 0", "Talk 1", "Talk 2"];
    const missing = () => wanted.filter((text) => !container.textContent?.includes(text));
    await vi.waitFor(() => expect(missing()).toEqual([]));

    const rows = () => [...container.querySelectorAll("*")].filter((el) => !el.children.length && NAMES.includes(el.textContent?.trim() ?? ""));
    const before = rows();
    const gaps: string[] = [];
    const watch = new MutationObserver(() => gaps.push(...missing()));
    watch.observe(container, { childList: true, subtree: true, characterData: true });

    const shapes = pages(linked);
    for (let hop = 0; hop < 15; hop++) {
      stub.inventory = shapes[hop % shapes.length];
      stub.calls = [];
      stub.route?.({ payload: "route" });
      for (let i = 0; i < 10; i++) await settle();
      // One pull of each kind per switch: no burst.
      expect(stub.calls.filter((c) => c.startsWith("history_")).sort()).toEqual(
        ["history_inventory", "history_list", "history_pinned", "history_projects"],
      );
      expect(missing()).toEqual([]);
    }
    watch.disconnect();
    expect(gaps).toEqual([]);
    // The same DOM nodes: updated in place, not rebuilt.
    expect(before.every((el) => el.isConnected)).toBe(true);
  });
});
