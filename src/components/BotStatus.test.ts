// F-074: the ring and dot in the real sidebar, and status never coming from the cache.
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import source from "./OrgList.svelte?raw";

const stub = vi.hoisted(() => ({
  status: {} as Record<string, string>,
  events: {} as Record<string, () => void>,
  calls: [] as string[],
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    stub.calls.push(cmd);
    if (cmd === "history_list") return JSON.stringify({ status: "ok", source: "api", conversations: [{ id: "conv00001", title: "Talk" }] });
    if (cmd === "history_inventory")
      return JSON.stringify({ entries: ["James", "Archi", "CeeBee", "Dot"].map((label, index) => ({ index, label, section: "bots", status: stub.status[label] ?? "idle" })) });
    if (cmd === "history_pinned" || cmd === "history_projects") return JSON.stringify({ status: "ok", conversations: [], projects: [] });
    return "";
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, run: () => void) => {
    stub.events[name] = run;
    return () => {};
  }),
}));

import Sidebar from "./Sidebar.svelte";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const avatar = (name: string) => screen.getByText(name, { selector: ".label" }).closest(".navrow")!.querySelector(".avatar")!;
const look = (name: string) => [avatar(name).classList.contains("working"), avatar(name).classList.contains("dot"), avatar(name).getAttribute("aria-label")];

describe("bot status in the sidebar", () => {
  it("shows a ring or a dot, never both, follows the page and is never cached", async () => {
    stub.status = { James: "working", Archi: "attention", CeeBee: "unread" };
    render(Sidebar, { collapsed: false, view: "chat" });
    await waitFor(() => expect(look("James")).toEqual([true, false, "Working"]));
    expect(look("Archi")).toEqual([false, true, "Needs you"]);
    expect(look("CeeBee")).toEqual([false, true, "Unread"]);
    expect(look("Dot")).toEqual([false, false, null]);
    expect(avatar("Dot").getAttribute("aria-hidden")).toBe("true");
    expect(avatar("James").getAttribute("title")).toBe("Working");
    expect(avatar("James").closest(".navrow")!.getAttribute("aria-label")).toBe("James");

    stub.status = { Dot: "working" };
    stub.calls = [];
    stub.events["gd-bot-status"]();
    await waitFor(() => expect(look("Dot")).toEqual([true, false, "Working"]));
    expect(look("James")).toEqual([false, false, null]);
    // Only the inventory is read again: no list pull.
    expect(stub.calls).toEqual(["history_inventory"]);

    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const saved = localStorage.getItem("grok-desktop.sidebar-cache")!;
    expect(saved).toContain("James");
    expect(saved).not.toMatch(/working|attention/);
  });

  it("keeps the avatar 20px and stands the ring still under reduced motion", () => {
    expect(source).toMatch(/\.avatar, \.folder \{\s*width: 20px;\s*height: 20px;/);
    expect(source).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.avatar\.working::after \{ animation: none;/);
  });
});

describe("a cache that holds a status", () => {
  it("loads without it", async () => {
    vi.resetModules();
    localStorage.setItem(
      "grok-desktop.sidebar-cache",
      JSON.stringify({
        version: "2|test|",
        at: Date.now(),
        list: JSON.stringify({ status: "ok", source: "api", conversations: [] }),
        entries: JSON.stringify({ entries: [{ index: 0, label: "James", section: "bots", status: "working" }] }),
      }),
    );
    const runtime = await import("../lib/history/runtime");
    expect(runtime.historySnapshot().entries).toEqual([{ index: 0, label: "James", href: "", section: "bots" }]);
  });
});
