import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) => (command === "terminal_cli_path_get" ? "" : null)),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import SettingsView from "./SettingsView.svelte";
import { buildIndex } from "../lib/settings/search";
import { goToSettings } from "../lib/settings/pages";
import { ACTIONS } from "../lib/shortcuts";

const flush = async () => {
  for (let i = 0; i < 6; i++) await tick();
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

function open(hash = "") {
  window.history.replaceState(null, "", hash || "/");
  const onclose = vi.fn();
  const onchat = vi.fn();
  const view = render(SettingsView, { onclose, onchat });
  const sheet = () => view.container.querySelector<HTMLElement>("[data-sheet]:not([hidden])")!.dataset.sheet;
  const box = screen.getByRole("combobox", { name: "Search settings" }) as HTMLInputElement;
  const type = async (text: string) => {
    box.focus();
    await fireEvent.input(box, { target: { value: text } });
    await flush();
  };
  return { ...view, onclose, onchat, sheet, box, type };
}

const current = () => document.querySelector('[aria-current="page"]')?.textContent?.trim();

describe("SettingsView", () => {
  it("opens a deep link, remembers the page, and clears the hash on close", async () => {
    const first = open("#settings/chat");
    await flush();
    expect(first.sheet()).toBe("chat");
    expect(current()).toBe("Chat");
    first.unmount();
    expect(window.location.hash).toBe("");
    const second = open();
    await flush();
    expect(second.sheet()).toBe("chat");
    expect(window.location.hash).toBe("#settings/chat");
    goToSettings("shortcuts");
    await flush();
    expect(second.sheet()).toBe("shortcuts");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Shortcuts" }));
  });

  it("falls back to Appearance for an unknown page", async () => {
    const view = open("#settings/nope");
    await flush();
    expect(view.sheet()).toBe("appearance");
    expect(window.location.hash).toBe("#settings/appearance");
  });

  it("moves through the nav with the arrow keys and opens with Right or click", async () => {
    const view = open();
    await flush();
    const appearance = screen.getByRole("button", { name: "Appearance" });
    expect(document.activeElement).toBe(appearance);
    await fireEvent.keyDown(appearance, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "About" }));
    expect(view.sheet()).toBe("appearance");
    await fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    await flush();
    expect(view.sheet()).toBe("about");
    expect(current()).toBe("About");
  });

  it("previews results, outlines the match, and keeps one with Enter", async () => {
    const view = open();
    await flush();
    await fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(view.box);
    await view.type("width");
    expect(screen.getByText("2 results")).toBeTruthy();
    expect(view.sheet()).toBe("chat");
    const hit = () => view.container.querySelector("[data-gd-hit]");
    expect(hit()?.getAttribute("data-setting")).toBe("chat.width");
    expect(hit()?.getAttribute("data-gd-hit")).toBe("Result 1 of 2");
    await fireEvent.keyDown(view.box, { key: "ArrowDown" });
    await flush();
    expect(hit()?.getAttribute("data-setting")).toBe("chat.maxWidth");
    expect(view.box.getAttribute("aria-activedescendant")).toBe("gd-result-1");
    await fireEvent.keyDown(view.box, { key: "Enter" });
    await flush();
    expect(view.box.value).toBe("");
    expect(current()).toBe("Chat");
    expect(document.activeElement).toBe(screen.getByPlaceholderText("Fill pane"));
    expect(hit()).toBeNull();
  });

  it("clears the search on the first Esc and goes to chat on the second", async () => {
    const view = open();
    await flush();
    const appSaw = vi.fn();
    window.addEventListener("keydown", appSaw);
    await view.type("width");
    await fireEvent.keyDown(view.box, { key: "Escape" });
    await flush();
    expect(view.box.value).toBe("");
    expect(view.sheet()).toBe("appearance");
    expect(view.onchat).not.toHaveBeenCalled();
    await fireEvent.keyDown(view.box, { key: "Escape" });
    expect(view.onchat).toHaveBeenCalledTimes(1);
    expect(appSaw).not.toHaveBeenCalled();
    window.removeEventListener("keydown", appSaw);
  });

  it("steps out of a text field before Esc leaves, and leaves / to the field", async () => {
    const view = open("#settings/terminal");
    await flush();
    const path = screen.getByLabelText("grok CLI path");
    path.focus();
    await fireEvent.keyDown(path, { key: "/" });
    expect(document.activeElement).toBe(path);
    await fireEvent.keyDown(path, { key: "Escape" });
    expect(view.onchat).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Terminal & Agents" }));
  });

  it("keeps the Coming later controls inert", async () => {
    open("#settings/terminal");
    await flush();
    expect(screen.getAllByText("Coming later")).toHaveLength(2);
    const controls = [
      ...screen.getAllByRole("radio", { name: /Default agent/ }),
      screen.getByRole("button", { name: "Add agent from plugin…" }),
      screen.getByRole("switch", { name: "Let sessions message each other" }),
      screen.getByRole("button", { name: "Raise hop limit" }),
    ];
    for (const control of controls) expect((control as HTMLButtonElement).disabled).toBe(true);
  });

  it("has a place on the page for every indexed setting", async () => {
    const view = open();
    await flush();
    const missing = buildIndex({ actions: ACTIONS }).filter(
      (entry) => !view.container.querySelector(`[data-sheet="${entry.page}"] [data-setting="${entry.id}"]`),
    );
    expect(missing.map((entry) => entry.id)).toEqual([]);
  });
});
