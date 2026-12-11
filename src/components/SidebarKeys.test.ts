// F-066: Esc, then the arrows, drive the sidebar.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  calls: [] as string[],
  chord: null as null | ((event: { payload: string }) => void),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) => {
    shell.calls.push(command);
    return "";
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: string }) => void) => {
    if (name === "gd-shortcut") shell.chord = handler;
    return () => {};
  }),
}));

import App from "../App.svelte";
import { addFolder } from "../lib/org/runtime";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(async () => {
  // The store drops a DOM key that repeats a native one within 50ms.
  await new Promise((done) => setTimeout(done, 60));
  cleanup();
  localStorage.clear();
  shell.calls = [];
});

const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
const highlighted = () => document.querySelector(".tree.keys [role=treeitem][aria-selected=true]");
const label = () => highlighted()?.querySelector(".label, .title, .folder-name")?.textContent?.trim();

async function enter() {
  render(App);
  await screen.findByRole("treeitem", { name: "Chats" });
  await press("Escape");
  await waitFor(() => expect(label()).toBe("Chats"));
}

describe("sidebar keys", () => {
  it("moves the highlight with Down and Up after Esc", async () => {
    await enter();
    await press("ArrowDown");
    await waitFor(() => expect(label()).toBe("Terminal"));
    await press("ArrowDown");
    await waitFor(() => expect(label()).toBe("New session"));
    await press("ArrowUp");
    await waitFor(() => expect(label()).toBe("Terminal"));
  });

  it("still moves after the webview lost focus and Esc came from the chat pane", async () => {
    await enter();
    // Clicking into grok.com: the row stays this document's active element.
    await fireEvent.focusOut(document.activeElement!, { relatedTarget: null });
    expect(highlighted()).toBeNull();
    shell.calls = [];
    shell.chord!({ payload: "Escape" });
    await waitFor(() => expect(label()).toBe("Chats"));
    expect(shell.calls).not.toContain("chat_focus_composer");
    await press("ArrowDown");
    await waitFor(() => expect(label()).toBe("Terminal"));
  });

  it("returns to the page on a second Esc", async () => {
    await enter();
    shell.calls = [];
    await press("Escape");
    await waitFor(() => expect(shell.calls).toContain("chat_focus_composer"));
    expect(document.activeElement?.closest(".tree")).toBeFalsy();
  });

  it("keeps working when the list changes under it", async () => {
    await enter();
    await press("ArrowDown");
    await waitFor(() => expect(label()).toBe("Terminal"));
    // A change above the current row.
    addFolder("Work", "f1");
    await screen.findByText("Work");
    await waitFor(() => expect(label()).toBe("Terminal"));
    await press("ArrowUp");
    await waitFor(() => expect(label()).toBe("Work"));
  });

  it("highlights nothing for a mouse click", async () => {
    render(App);
    const chats = await screen.findByRole("treeitem", { name: "Chats" });
    await fireEvent.pointerDown(chats);
    await fireEvent.click(chats);
    expect(highlighted()).toBeNull();
  });
});
