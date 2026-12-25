import { describe, expect, it, vi } from "vitest";

// A file saved before the command palette existed: its Ctrl+K default gave way.
const stored = '{"version":1,"overrides":{"chat.new":"Ctrl+K"}}';
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import { getEffective, initShortcuts, resetAction } from "./shortcutStore";

describe("resetAction on a yielding default with no override", () => {
  it("says who holds it and writes nothing", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "shortcuts_load" ? stored : undefined));
    await initShortcuts();
    expect(getEffective()["palette.open"]).toBe("");

    expect(await resetAction("palette.open")).toBe("Already used by New chat.");
    expect(getEffective()["chat.new"]).toBe("Ctrl+K");
    expect(invoke).not.toHaveBeenCalledWith("shortcuts_save", expect.anything());
  });
});
