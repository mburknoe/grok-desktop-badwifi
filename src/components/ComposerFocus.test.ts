// #165: opening or creating a Terminal session puts the keyboard in its composer.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ calls: [] as string[], made: 0 }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) => {
    shell.calls.push(command);
    if (command === "session_create") return `s${++shell.made}`;
    return "";
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

import App from "../App.svelte";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(async () => {
  await new Promise((done) => setTimeout(done, 60));
  cleanup();
  localStorage.clear();
  shell.calls = [];
  shell.made = 0;
});

const composer = () => document.getElementById("gd-terminal-composer");
const newTerminal = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "N", code: "KeyN", ctrlKey: true, shiftKey: true });

describe("composer focus", () => {
  it("Ctrl+Shift+N from Chat focuses the new session's composer", async () => {
    render(App);
    await screen.findByRole("treeitem", { name: "Chats" });
    shell.calls = [];
    await newTerminal();
    await waitFor(() => expect(composer()).toBeTruthy(), { timeout: 4000 });
    await waitFor(() => expect(document.activeElement).toBe(composer()), { timeout: 4000 });
    // From the grok.com pane, the UI webview takes the keyboard first.
    expect(shell.calls).toContain("shortcuts_focus_ui");
  });

  it("Ctrl+Shift+N from the sidebar focuses the composer", async () => {
    render(App);
    await screen.findByRole("treeitem", { name: "Chats" });
    await fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(document.activeElement?.closest(".tree")).toBeTruthy());
    await newTerminal();
    await waitFor(() => expect(document.activeElement).toBe(composer()), { timeout: 4000 });
  });

  it("a sidebar New session click focuses the composer", async () => {
    render(App);
    await screen.findByRole("treeitem", { name: "Chats" });
    await fireEvent.click(document.querySelector<HTMLElement>("[data-new-session]")!);
    await waitFor(() => expect(document.activeElement).toBe(composer()), { timeout: 4000 });
  });

  it("clicking another session's sidebar row focuses its composer", async () => {
    render(App);
    await screen.findByRole("treeitem", { name: "Chats" });
    await newTerminal();
    await waitFor(() => expect(document.activeElement).toBe(composer()), { timeout: 4000 });
    await newTerminal();
    await waitFor(() => expect(shell.made).toBe(2));
    // Click the other session's row: its composer takes the keyboard, not the row.
    const other = await waitFor(() => {
      const found = [...document.querySelectorAll<HTMLElement>(".tree .hitrow")].find((row) => !row.classList.contains("on"));
      expect(found).toBeTruthy();
      return found!;
    });
    await fireEvent.click(other);
    await waitFor(() => expect(other.classList.contains("on")).toBe(true));
    expect(shell.calls.filter((c) => c === "session_create").length).toBeGreaterThanOrEqual(2);
    await waitFor(() => expect(document.activeElement).toBe(composer()), { timeout: 4000 });
  });
});
