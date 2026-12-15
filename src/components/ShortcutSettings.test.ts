import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

let stored = '{"version":1,"overrides":{}}';
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: { body?: string }) => {
    if (cmd === "shortcuts_load") return stored;
    if (cmd === "shortcuts_save") {
      stored = args?.body ?? stored;
      return stored;
    }
    return undefined;
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import ShortcutSettings from "./ShortcutSettings.svelte";
import { initShortcuts, tryRebind } from "../lib/shortcutStore";

const resetFor = (id: string) =>
  document.querySelector<HTMLButtonElement>(`[data-setting="shortcut.${id}"] button.text`)!;

describe("ShortcutSettings Reset", () => {
  it("enables a row's Reset once it is rebound, and resets it", async () => {
    // Mounted before the saved shortcuts load, like the settings pages.
    render(ShortcutSettings);
    await initShortcuts();
    expect(resetFor("chat.prev").disabled).toBe(true);
    expect(resetFor("terminal.prev").disabled).toBe(true);

    expect(await tryRebind("chat.prev", "Alt+Shift+ArrowUp")).toBeNull();
    await waitFor(() => expect(resetFor("chat.prev").disabled).toBe(false));
    expect(resetFor("terminal.prev").disabled).toBe(true);

    await fireEvent.click(resetFor("chat.prev"));
    await waitFor(() => expect(resetFor("chat.prev").disabled).toBe(true));

    await tryRebind("chat.prev", "Alt+Shift+ArrowUp");
    await waitFor(() => expect(resetFor("chat.prev").disabled).toBe(false));
    await fireEvent.click(screen.getByText("Reset all"));
    await waitFor(() => expect(resetFor("chat.prev").disabled).toBe(true));
  });
});
