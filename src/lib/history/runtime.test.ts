// F-051: one 401/403 must not wipe the sidebar; a repeated one still signs out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({ replies: [] as string[], calls: [] as string[] }));
const KEY = "grok-desktop.sidebar-cache";

const chats = [{ id: "conv00001", title: "Talk" }];
const ok = JSON.stringify({ status: "ok", source: "api", conversations: chats });
const refused = (code: number) => JSON.stringify({ status: "unavailable", source: "none", reason: "http", httpStatus: code });
// What Rust sends when it already holds a list: "ok", the cached items and the code.
const refusedWithList = JSON.stringify({ status: "ok", source: "api", reason: "http", httpStatus: 401, conversations: chats });

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    stub.calls.push(cmd);
    if (cmd === "history_list") return stub.replies.shift() ?? ok;
    if (cmd === "history_inventory") {
      return JSON.stringify({ entries: [{ index: 1, label: "James", section: "bots" }] });
    }
    return JSON.stringify({ status: "ok", conversations: [], projects: [] });
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  localStorage.clear();
  stub.replies = [];
  stub.calls = [];
});
afterEach(() => vi.useRealTimers());

async function signedIn() {
  const runtime = await import("./runtime");
  await runtime.refreshHistory("", "", "startup");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(localStorage.getItem(KEY)).toContain("James");
  return runtime;
}
const pulls = () => stub.calls.filter((c) => c === "history_list").length;
const bots = (runtime: { historySnapshot: () => { entries: { section: string }[] } }) =>
  runtime.historySnapshot().entries.filter((e) => e.section === "bots").length;

describe.each([
  ["401", refused(401)],
  ["403", refused(403)],
  ["401 with Rust's cached list", refusedWithList],
])("a %s reply", (_name, reply) => {
  it("keeps everything once, and signs out when the retry repeats it", async () => {
    const runtime = await signedIn();
    stub.replies = [reply, reply];
    await runtime.refreshHistory("", "", "timer");
    expect(bots(runtime)).toBe(1);
    expect(runtime.historySnapshot().items).toHaveLength(1);
    expect(runtime.historySnapshot().status).toBe("ok");
    expect(localStorage.getItem(KEY)).toContain("James");
    const before = pulls();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(pulls()).toBe(before + 1);
    expect(bots(runtime)).toBe(0);
    expect(runtime.historySnapshot().items).toHaveLength(0);
    expect(runtime.historySnapshot().status).toBe("unavailable");
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(runtime.botDiagnostics()).toContain("last drop: signed out");
  });
});

describe("between two refusals", () => {
  it("a good reply resets the count", async () => {
    const runtime = await signedIn();
    stub.replies = [refused(403), ok, refused(403), ok];
    for (let i = 0; i < 2; i++) {
      await runtime.refreshHistory("", "", "timer");
      await vi.advanceTimersByTimeAsync(3_000);
    }
    expect(bots(runtime)).toBe(1);
    expect(runtime.historySnapshot().items).toHaveLength(1);
    expect(localStorage.getItem(KEY)).toContain("James");
  });

  it("a server error keeps the list", async () => {
    const runtime = await signedIn();
    stub.replies = [refused(500), refused(500)];
    await runtime.refreshHistory("", "", "timer");
    await runtime.refreshHistory("", "", "timer");
    expect(bots(runtime)).toBe(1);
    expect(runtime.historySnapshot().items).toHaveLength(1);
  });
});

describe("with nothing to keep", () => {
  it("says signed out on the first refusal", async () => {
    const runtime = await import("./runtime");
    stub.replies = [refused(401)];
    await runtime.refreshHistory("", "", "timer");
    expect(runtime.historySnapshot().httpStatus).toBe(401);
  });
});
