// F-077: the chat context menu (flat rows, inline colors and folders) and its keys.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

const signedOut = JSON.stringify({ status: "unavailable", source: "none", reason: "http", httpStatus: 401 });
const saved = JSON.stringify({
  version: 1,
  items: [
    { id: "aaaaaaaa-0001", kind: "chat", title: "Trip planning", url: "https://grok.com/c/aaaaaaaa-0001", pinned: false, color: "green", lastOpened: "2026-12-15T10:00:00.000Z" },
    { id: "bbbbbbbb-0002", kind: "chat", title: "Rust lifetimes question", url: "https://grok.com/c/bbbbbbbb-0002", pinned: false, lastOpened: "2026-12-15T09:00:00.000Z" },
  ],
  folders: [{ id: "f1", name: "Work", collapsed: false }],
  dismissed: [],
  hiddenChats: [],
});
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) => {
    if (command === "history_list") return signedOut;
    if (command === "org_store_load") return saved;
    return "";
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import Sidebar from "./Sidebar.svelte";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function openMenu(title: string) {
  render(Sidebar, { collapsed: false, view: "chat" });
  const row = (await screen.findByText(title)).closest('[role="treeitem"]') as HTMLElement;
  await fireEvent.contextMenu(row);
  return { row, menu: await screen.findByRole("menu", { name: "Chat actions" }) };
}

describe("chat menu", () => {
  it("lists every action inline, with the current color checked and Forget last", async () => {
    const { menu } = await openMenu("Trip planning");
    const names = [...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent?.trim());
    expect(names).toEqual(["Pin", "Rename", "Work", "New folder…", "Forget"]);
    const swatches = screen.getAllByRole("menuitemradio");
    expect(swatches.map((el) => el.getAttribute("aria-label"))).toEqual(["Blue", "Green", "Amber", "Red", "Slate", "Sand", "None"]);
    expect(swatches.filter((el) => el.getAttribute("aria-checked") === "true").map((el) => el.getAttribute("aria-label"))).toEqual(["Green"]);
    expect(menu.textContent).toContain("This device only");
    expect(menu.textContent).not.toContain("will not show on grok.com");
    expect(menu.querySelector(".danger")?.textContent).toContain("Forget");
  });

  it("starts on the first row and walks rows with the arrows, the swatches as one stop", async () => {
    const { menu } = await openMenu("Trip planning");
    await waitFor(() => expect(document.activeElement?.textContent).toContain("Pin"));
    await fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toContain("Rename");
    await fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Green");
    await fireEvent.keyDown(menu, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Amber");
    await fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toContain("Work");
    await fireEvent.keyDown(menu, { key: "ArrowUp" });
    // Back on the swatch row's stop, which is the checked color.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Green");
    await fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement?.textContent).toContain("Forget");
    await fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toContain("Pin");
  });

  it("opens from the Menu key and Shift+F10 without the webview's own menu", async () => {
    render(Sidebar, { collapsed: false, view: "chat" });
    const row = (await screen.findByText("Trip planning")).closest('[role="treeitem"]') as HTMLElement;
    // False: the key was taken, so WebKit's Back/Reload menu does not open.
    expect(await fireEvent.keyDown(row, { key: "ContextMenu" })).toBe(false);
    const menu = await screen.findByRole("menu", { name: "Chat actions" });
    // Inside the menu the key is taken too, so the webview's menu does not open over it.
    expect(await fireEvent.keyDown(menu, { key: "ContextMenu" })).toBe(false);
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(await fireEvent.keyDown(row, { key: "F10", shiftKey: true })).toBe(false);
    expect(await screen.findByRole("menu", { name: "Chat actions" })).toBeTruthy();
  });

  it("closes on Escape and gives focus back to the row", async () => {
    const { menu, row } = await openMenu("Rust lifetimes question");
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Chat actions" })).toBeNull();
    expect(document.activeElement === row || row.contains(document.activeElement)).toBe(true);
  });

  it("colors a chat from the swatch row and marks the row", async () => {
    const { menu, row } = await openMenu("Rust lifetimes question");
    expect(row.classList.contains("colored")).toBe(false);
    await fireEvent.click(screen.getByRole("menuitemradio", { name: "Red" }));
    await waitFor(() => expect(row.classList.contains("colored")).toBe(true));
    expect(row.querySelector(".dot")).not.toBeNull();
    expect(menu).toBeTruthy();
  });
});
