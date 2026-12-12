import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  sessions: ["a", "b", "c"].map((id) => ({ id, agentId: "grok", title: `Session ${id}`, blocks: [], phase: "saved", updatedAt: id, createdAt: id })),
  activeId: "a" as string | null,
}));
vi.mock("./terminal/runtime", () => ({ snapshot: () => state }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));

import { splitCommands } from "./paletteSplit";

describe("Open beside in the palette", () => {
  const host = { split: () => null as import("./terminal/panes").Split | null, beside: vi.fn(), close: vi.fn() };

  it("offers every session but the one on screen", async () => {
    const commands = splitCommands(host);
    expect(commands.map((command) => command.id).sort()).toEqual(["beside:b", "beside:c"]);
    expect(commands[0].title).toMatch(/^Open “Session . ?” beside$/);
    await commands.find((command) => command.id === "beside:b")?.run?.();
    expect(host.beside).toHaveBeenCalledWith("b");
  });

  it("offers Close split view in a split, and nothing without a session", () => {
    const commands = splitCommands({ ...host, split: () => ({ ids: ["a", "b"], focus: 0 }) });
    expect(commands.map((command) => command.id)).toEqual(["split:close", "beside:c"]);
    state.activeId = null;
    expect(splitCommands(host)).toEqual([]);
  });
});
