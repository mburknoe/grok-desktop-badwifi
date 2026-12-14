// F-070: the sidebar cache is versioned, and "Reload and clear app cache" rebuilds it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({ calls: [] as string[], bot: "James", reset: Promise.resolve() }));
const KEY = "grok-desktop.sidebar-cache";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    stub.calls.push(cmd);
    if (cmd === "history_reset") return stub.reset;
    if (cmd === "history_list") return JSON.stringify({ status: "ok", source: "api", conversations: [{ id: "conv00001", title: "Talk" }] });
    if (cmd === "history_inventory") return JSON.stringify({ entries: [{ index: 1, label: stub.bot, section: "bots" }] });
    return JSON.stringify({ status: "ok", conversations: [], projects: [] });
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  localStorage.clear();
  stub.calls = [];
  stub.bot = "James";
  stub.reset = Promise.resolve();
});
afterEach(() => vi.useRealTimers());

const labels = (runtime: typeof import("./runtime")) => runtime.historySnapshot().entries.map((e) => e.label);

/** A cache saved by this build, returned as the parsed object. */
async function savedCache(): Promise<Record<string, unknown>> {
  const runtime = await import("./runtime");
  await runtime.refreshHistory("", "", "startup");
  await vi.advanceTimersByTimeAsync(1_000);
  vi.resetModules();
  return JSON.parse(localStorage.getItem(KEY)!);
}

describe("the cache version", () => {
  it("loads a cache this build wrote", async () => {
    await savedCache();
    expect(labels(await import("./runtime"))).toEqual(["James"]);
  });

  it.each([
    ["an older app version", "2|1.0.0-alpha.3|"],
    ["no version", undefined],
  ])("ignores a cache with %s, and leaves settings alone", async (_name, version) => {
    const saved = await savedCache();
    localStorage.setItem(KEY, JSON.stringify({ ...saved, version }));
    localStorage.setItem("grok-desktop.theme", "ayu-dark");
    const runtime = await import("./runtime");
    expect(labels(runtime)).toEqual([]);
    expect(runtime.historySnapshot().items).toEqual([]);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(localStorage.getItem("grok-desktop.theme")).toBe("ayu-dark");
  });
});

describe("reload and clear app cache", () => {
  it("drops the lists and reads again only once the pane has reloaded", async () => {
    const runtime = await import("./runtime");
    await runtime.refreshHistory("", "", "startup");
    await vi.advanceTimersByTimeAsync(1_000);
    localStorage.setItem("grok-desktop.theme", "ayu-dark");
    stub.calls = [];
    stub.bot = "Archi";

    let reloaded = () => {};
    stub.reset = new Promise<void>((resolve) => (reloaded = resolve));
    const done = runtime.clearAppCache();
    await vi.advanceTimersByTimeAsync(0);
    expect(labels(runtime)).toEqual([]);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(stub.calls).toEqual(["history_reset"]);

    reloaded();
    await done;
    expect(labels(runtime)).toEqual(["Archi"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(localStorage.getItem(KEY)).toContain("Archi");
    expect(localStorage.getItem("grok-desktop.theme")).toBe("ayu-dark");
    // The reset and the usual reads only: nothing that signs out.
    expect(stub.calls.every((c) => c.startsWith("history_"))).toBe(true);
  });

  it("still reads again when there is no pane to reload", async () => {
    stub.reset = Promise.reject(new Error("chat pane is not open"));
    stub.reset.catch(() => {});
    const runtime = await import("./runtime");
    await runtime.clearAppCache();
    expect(stub.calls).toContain("history_list");
  });
});
