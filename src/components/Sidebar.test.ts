import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

const signedOut = JSON.stringify({ status: "unavailable", source: "none", reason: "http", httpStatus: 401 });
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) => (command === "history_list" ? signedOut : "")),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import AccountRow from "./AccountRow.svelte";
import Sidebar from "./Sidebar.svelte";
import { buildRows, defaultFlags, move } from "../lib/sidebarNav";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const model = {
  pinned: [{ id: "p1", title: "Regex cheat sheet", kind: "chat" as const }],
  folders: [],
  recent: [],
};

describe("pins", () => {
  it("lead Chats with no Pinned header, and Left collapses Chats", () => {
    const rows = buildRows(model, defaultFlags());
    const chats = rows.findIndex((row) => row.key === "chats");
    expect(rows[chats + 1]).toMatchObject({ itemId: "p1", group: "pinned", depth: 1, parentKey: "chats" });
    expect(rows.some((row) => row.label === "Pinned")).toBe(false);
    const result = move(model, { flags: defaultFlags(), index: chats + 1 }, "left");
    expect(result.flags.chatsOpen).toBe(false);
  });
});

describe("sidebar", () => {
  it("hides the signed-out retry line while Chats is collapsed", async () => {
    render(Sidebar, { collapsed: false, view: "chat" });
    const line = await screen.findByText("Sign in to grok.com to see your chats.");
    expect(line.getAttribute("title")).toBe("You're signed out of grok.com. Sign in to see your chats.");
    expect(document.body.innerHTML).not.toMatch(/http 401|History unavailable/);
    expect(screen.getByText("Not signed in")).toBeTruthy();
    await fireEvent.click(screen.getByRole("treeitem", { name: "Chats" }));
    expect(screen.queryByText(/see your chats/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows the search box only after the search button", async () => {
    render(Sidebar, { collapsed: false, view: "chat" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Search chats" }));
    const box = await screen.findByRole("searchbox");
    await fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("opens search from the collapsed rail", async () => {
    render(Sidebar, { collapsed: true, view: "chat" });
    await fireEvent.click(screen.getByRole("button", { name: "Search chats" }));
    expect(await screen.findByRole("searchbox")).toBeTruthy();
  });

  it("offers the rail actions when collapsed", async () => {
    const onactivate = vi.fn();
    render(Sidebar, { collapsed: true, view: "chat", onactivate });
    for (const name of ["New chat", "Imagine", "Library"]) {
      await fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(onactivate.mock.calls.map(([target]) => target.url)).toEqual([
      "https://grok.com/",
      "https://grok.com/imagine",
      "https://grok.com/library",
    ]);
  });
});

describe("new session agent menu", () => {
  // The chat WebView is drawn over everything right of the sidebar.
  const fits = () => {
    const menu = screen.getByRole("menu", { name: "New session with" });
    expect(menu.style.left).toBe("8px");
    expect(menu.style.width).toBe("min(300px, calc(var(--sidebar-width) - 16px))");
  };

  it("stays inside the sidebar from the arrow, right-click and the Menu key", async () => {
    render(Sidebar, { collapsed: false, view: "chat" });
    const arrow = screen.getByRole("button", { name: "Choose agent for new session" });
    await fireEvent.click(arrow);
    fits();
    await fireEvent.click(arrow);
    expect(screen.queryByRole("menu")).toBeNull();
    const row = arrow.closest('[role="treeitem"]')!;
    await fireEvent.contextMenu(row);
    fits();
    for (const key of [{ key: "ContextMenu" }, { key: "F10", shiftKey: true }]) {
      await fireEvent.click(arrow);
      expect(screen.queryByRole("menu")).toBeNull();
      // False: the key was taken, so the webview's own menu does not open.
      expect(await fireEvent.keyDown(row, key)).toBe(false);
      fits();
    }
  });

  it("drops the row tooltip while the menu is open and restores it after", async () => {
    render(Sidebar, { collapsed: false, view: "chat" });
    const row = screen.getByRole("button", { name: "Choose agent for new session" }).closest('[role="treeitem"]')!;
    const tip = () => row.querySelector(".label")!.getAttribute("title");
    expect(tip()).toMatch(/^New .* session$/);
    await fireEvent.contextMenu(row);
    expect(screen.getByRole("menu", { name: "New session with" })).toBeTruthy();
    expect(tip()).toBeNull();
    await fireEvent.keyDown(screen.getByRole("menu", { name: "New session with" }), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(tip()).toMatch(/^New .* session$/);
  });

  it("has no control that opens it on the collapsed rail", () => {
    render(Sidebar, { collapsed: true, view: "chat" });
    expect(screen.queryByRole("button", { name: "Choose agent for new session" })).toBeNull();
  });
});

describe("account row", () => {
  it("shows supplied display fields, and nothing personal without them", () => {
    render(AccountRow, { session: "signed-in", name: "Sample Person", email: "sample@example.com" });
    expect(screen.getByText("SP")).toBeTruthy();
    expect(screen.getByText("Sample Person")).toBeTruthy();
    cleanup();
    // Signed out of grok.com: the CLI name is not shown for the pane's account.
    render(AccountRow, { session: "signed-out", name: "Sample Person" });
    expect(screen.queryByText("Sample Person")).toBeNull();
    expect(screen.getByText("Not signed in")).toBeTruthy();
    cleanup();
    render(AccountRow, { session: "signed-in" });
    expect(screen.getByText("grok.com account")).toBeTruthy();
    expect(screen.getByText("Signed in")).toBeTruthy();
  });
});
