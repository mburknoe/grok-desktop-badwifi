// F-073: Ctrl+K actions that open something in the grok.com pane end in its prompt.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  calls: [] as string[],
  chord: null as null | ((event: { payload: string }) => void),
}));
// The bot roster is read from the sidebar cache when the history module loads.
vi.hoisted(() => {
  const bot = { index: 0, label: "Archi", href: "https://grok.com/bot/a1", section: "bots" };
  localStorage.setItem(
    "grok-desktop.sidebar-cache",
    JSON.stringify({
      version: `2|${__GD_VERSION__}|${__GD_COMMIT__}`,
      at: Date.now(),
      list: JSON.stringify({ status: "ok", source: "api", conversations: [], groups: [] }),
      entries: JSON.stringify({ entries: [bot] }),
    }),
  );
});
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

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  shell.calls = [];
});

async function choose(query: string) {
  render(App);
  await waitFor(() => expect(shell.chord).toBeTruthy());
  shell.chord!({ payload: "Ctrl+K" });
  const box = await screen.findByRole("combobox", { name: "Search commands" });
  await fireEvent.input(box, { target: { value: query } });
  await fireEvent.click((await screen.findAllByRole("option"))[0]);
}

const focused = () => shell.calls.filter((call) => call === "chat_focus_composer").length;

describe("opening in the grok.com pane (F-073)", () => {
  it.each(["Archi", "New chat", "Open Chat"])("Ctrl+K, %s, focuses the prompt", async (query) => {
    await choose(query);
    await waitFor(() => expect(focused()).toBeGreaterThan(0));
    if (query === "Archi") {
      expect(shell.calls.indexOf("history_open")).toBeLessThan(shell.calls.indexOf("chat_focus_composer"));
    }
  });

  it("sidebar Tab on a bot focuses the prompt, Enter keeps the sidebar", async () => {
    render(App);
    await screen.findByRole("treeitem", { name: /Archi/ });
    const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
    const label = () => document.querySelector(".tree.keys [role=treeitem][aria-selected=true]")?.textContent ?? "";
    await press("Escape");
    await waitFor(() => expect(label()).not.toBe(""));
    for (let step = 0; step < 30 && !label().includes("Archi"); step++) {
      await press(step < 10 ? "ArrowDown" : "ArrowUp");
      await new Promise((done) => setTimeout(done, 20));
    }
    expect(label()).toContain("Archi");
    await press("Enter");
    await waitFor(() => expect(shell.calls).toContain("history_open"));
    await new Promise((done) => setTimeout(done, 80));
    expect(focused()).toBe(0);
    await press("Tab");
    await waitFor(() => expect(focused()).toBeGreaterThan(0));
  });
});
