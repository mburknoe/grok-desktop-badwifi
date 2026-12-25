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
import { getEffective, initShortcuts, resetAll, tryRebind } from "../lib/shortcutStore";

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

describe("ShortcutSettings Reset onto a chord another action saved (#181)", () => {
  it("refuses, leaves both bindings and the file alone, and resets once the chord is free", async () => {
    render(ShortcutSettings);
    await initShortcuts();
    await resetAll();
    expect(await tryRebind("chat.new", "Ctrl+Alt+J")).toBeNull();
    expect(await tryRebind("terminal.new", "Ctrl+N")).toBeNull();
    await waitFor(() => expect(resetFor("chat.new").disabled).toBe(false));
    const before = stored;

    await fireEvent.click(resetFor("chat.new"));
    expect(await screen.findByText("Already used by New Terminal session.")).toBeTruthy();
    expect(getEffective()["chat.new"]).toBe("Ctrl+Alt+J");
    expect(getEffective()["terminal.new"]).toBe("Ctrl+N");
    expect(stored).toBe(before);

    // A reset with no conflict clears the message and works as before.
    await fireEvent.click(resetFor("terminal.new"));
    await waitFor(() => expect(getEffective()["terminal.new"]).toBe("Ctrl+Shift+N"));
    expect(screen.queryByText(/Already used by/)).toBeNull();
    await fireEvent.click(resetFor("chat.new"));
    await waitFor(() => expect(getEffective()["chat.new"]).toBe("Ctrl+N"));
    expect(JSON.parse(stored).overrides).toEqual({});
  });

  it("refuses the palette's yielding default once another action saved it", async () => {
    render(ShortcutSettings);
    await initShortcuts();
    await resetAll();
    expect(await tryRebind("palette.open", "Ctrl+Alt+P")).toBeNull();
    expect(await tryRebind("chat.new", "Ctrl+K")).toBeNull();
    await waitFor(() => expect(resetFor("palette.open").disabled).toBe(false));
    const before = stored;

    await fireEvent.click(resetFor("palette.open"));
    expect(await screen.findByText("Already used by New chat.")).toBeTruthy();
    expect(getEffective()["palette.open"]).toBe("Ctrl+Alt+P");
    expect(getEffective()["chat.new"]).toBe("Ctrl+K");
    expect(stored).toBe(before);
    await resetAll();
  });
});
