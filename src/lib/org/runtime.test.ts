// F-053: the active chat highlight is local state and moves on click.
import { beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({
  visit: null as null | ((event: { payload: { url: string; title?: string | null } }) => void),
  open: [] as string[],
  fail: false,
  release: null as null | (() => void),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: { url?: string }) => {
    if (cmd === "org_store_load") return Promise.resolve("");
    if (cmd === "org_store_save") return Promise.resolve();
    if (cmd === "chat_open_url") {
      stub.open.push(args?.url ?? "");
      // The backend answers late, as it does while the main thread is busy.
      return new Promise<void>((done, fail) => {
        stub.release = () => (stub.fail ? fail(new Error("no pane")) : done());
      });
    }
    return Promise.reject(new Error("no backend"));
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: { url: string } }) => void) => {
    if (name === "org-visit") stub.visit = handler;
    return () => {};
  },
}));

const A = "https://grok.com/c/aaaaaaaa-0001";
const B = "https://grok.com/c/bbbbbbbb-0002";
const C = "https://grok.com/c/cccccccc-0003";

async function load() {
  vi.resetModules();
  stub.visit = null;
  stub.open = [];
  stub.fail = false;
  stub.release = null;
  const mod = await import("./runtime");
  await mod.initOrg();
  return mod;
}

describe("active chat highlight", () => {
  beforeEach(() => vi.useRealTimers());

  it("moves on click, before the pane answers", async () => {
    const org = await load();
    stub.visit?.({ payload: { url: A } });
    expect(org.activeChatUrl()).toBe(A);
    const seen: string[] = [];
    org.watchOrg(() => seen.push(org.activeChatUrl()));
    void org.openChat(B);
    // Synchronous: no await between the click and the highlight.
    expect(org.activeChatUrl()).toBe(B);
    expect(seen).toContain(B);
    expect(stub.open).toEqual([B]);
    stub.release?.();
  });

  it("ignores late reports from the page being left", async () => {
    const org = await load();
    stub.visit?.({ payload: { url: A } });
    void org.openChat(B);
    // The old page's title settles after the click.
    stub.visit?.({ payload: { url: A, title: "Old title" } });
    expect(org.activeChatUrl()).toBe(B);
    stub.visit?.({ payload: { url: B } });
    expect(org.activeChatUrl()).toBe(B);
    // Once the pane has arrived, in-page navigation moves the highlight again.
    stub.visit?.({ payload: { url: C } });
    expect(org.activeChatUrl()).toBe(C);
  });

  it("a stale report stops counting after the pending window", async () => {
    const org = await load();
    stub.visit?.({ payload: { url: A } });
    const t0 = Date.now();
    void org.openChat(B);
    expect(org.applyReportedUrl(A, t0 + 100)).toBe(false);
    expect(org.activeChatUrl()).toBe(B);
    expect(org.applyReportedUrl(A, t0 + org.PENDING_MS + 1)).toBe(true);
    expect(org.activeChatUrl()).toBe(A);
  });

  it("goes back when the pane cannot switch", async () => {
    const org = await load();
    stub.visit?.({ payload: { url: A } });
    stub.fail = true;
    const done = org.openChat(B);
    expect(org.activeChatUrl()).toBe(B);
    stub.release?.();
    await done;
    expect(org.activeChatUrl()).toBe(A);
  });

  it("clicking the open chat does not navigate again", async () => {
    const org = await load();
    stub.visit?.({ payload: { url: A } });
    await org.openChat(A);
    expect(stub.open).toEqual([]);
  });
});
