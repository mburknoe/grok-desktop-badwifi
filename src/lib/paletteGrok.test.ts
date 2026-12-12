import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyHistory, type HistoryView } from "./history/model";
import { emptyStore } from "./org/model";

const state = vi.hoisted(() => ({ history: null as unknown, org: null as unknown }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("./agents", () => ({ agentName: (id: string) => id, refreshAgents: async () => ({ agents: [], default: "" }) }));
vi.mock("./history/runtime", () => ({ historySnapshot: () => state.history }));
vi.mock("./org/runtime", () => ({
  orgSnapshot: () => state.org,
  applyTerminal: vi.fn(),
  renameOrgItem: vi.fn(),
}));
vi.mock("./terminal/runtime", () => ({
  snapshot: () => ({ sessions: [], activeId: null, permissions: {} }),
  endSession: vi.fn(),
  stopTurn: vi.fn(),
}));

import { grokLinkCommands } from "./paletteBuiltins";
import { rankCommands } from "./palette";

const history = (extra: Partial<HistoryView>): HistoryView => ({ ...emptyHistory(), status: "ok", ...extra });
const project = (id: string, name: string) => ({ id, name, kind: "" as const, lastUseTime: "", icon: "", color: "" });

describe("palette bots and projects (F-068)", () => {
  const host = { run: vi.fn(), activate: vi.fn(), openSettings: vi.fn() };
  beforeEach(() => {
    host.activate.mockClear();
    state.org = emptyStore();
    state.history = history({
      projects: [project("p1", "Website"), project("p2", "website"), project("p3", "Research")],
      entries: [
        { index: 0, label: "Companion", href: "https://grok.com/bot/c1", section: "bots" },
        { index: 1, label: "Companion", href: "https://grok.com/bot/c1", section: "bots" },
        { index: 2, label: "Button Bot", href: "", section: "bots" },
      ],
    });
  });

  it("lists bots and projects once each, in their own groups", () => {
    const commands = grokLinkCommands(host);
    expect(commands.filter((c) => c.group === "Bots").map((c) => c.title)).toEqual(["Companion", "Button Bot"]);
    expect(commands.filter((c) => c.group === "Projects").map((c) => c.title)).toEqual(["Website", "Research"]);
    expect(commands.find((c) => c.title === "Companion")?.icon).toBe("bot");
    expect(commands.find((c) => c.title === "Research")?.icon).toBe("folder");
  });

  it("filters by title", () => {
    const hits = rankCommands(grokLinkCommands(host), "resea");
    expect(hits.flatMap((s) => s.hits.map((h) => h.command.title))).toEqual(["Research"]);
  });

  it("opens the same target as the sidebar row", () => {
    const by = (title: string) => grokLinkCommands(host).find((c) => c.title === title)!;
    by("Companion").run?.();
    by("Research").run?.();
    by("Button Bot").run?.();
    expect(host.activate.mock.calls).toEqual([
      [{ type: "grok-url", url: "https://grok.com/bot/c1" }, true],
      [{ type: "grok-url", url: "https://grok.com/project/p3" }, true],
      [{ type: "grok-click", index: 2, bot: "Button Bot" }, true],
    ]);
  });

  it("is empty with no bots or projects", () => {
    state.history = history({});
    expect(grokLinkCommands(host)).toEqual([]);
  });
});
