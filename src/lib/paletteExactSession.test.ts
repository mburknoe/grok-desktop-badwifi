// Devboard #197: typing a session's whole name must put that session first.
import { describe, expect, it, vi } from "vitest";
import { emptyHistory } from "./history/model";
import { emptyStore } from "./org/model";

const state = vi.hoisted(() => ({ sessions: [] as unknown[], history: null as unknown, org: null as unknown }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("./agents", () => ({ agentName: (id: string) => id, refreshAgents: async () => ({ agents: [], default: "" }) }));
vi.mock("./history/runtime", () => ({ historySnapshot: () => state.history }));
vi.mock("./org/runtime", () => ({ orgSnapshot: () => state.org, applyTerminal: vi.fn(), renameOrgItem: vi.fn() }));
vi.mock("./terminal/runtime", () => ({
  snapshot: () => ({ sessions: state.sessions, activeId: "other", permissions: {} }),
  endSession: vi.fn(),
  stopTurn: vi.fn(),
}));

import { collectCommands, rankCommands } from "./palette";
import { registerBuiltinCommands } from "./paletteBuiltins";

const session = (id: string, title: string, said = "") => ({
  id,
  title,
  agentId: "grok",
  phase: "ready",
  blocks: said ? [{ kind: "user", key: "u1", text: said }] : [],
});

async function sessionHits(query: string, recent: string[] = []) {
  const host = { run: vi.fn(), activate: vi.fn(), openSettings: vi.fn() };
  const stop = registerBuiltinCommands(host);
  const commands = await collectCommands();
  stop();
  const hits = rankCommands(commands, query, recent).find((s) => s.group === "Sessions")?.hits ?? [];
  return { host, hits, ids: hits.map((h) => h.command.id) };
}

describe("exact session name (Devboard #197)", () => {
  state.org = emptyStore();
  state.history = emptyHistory();
  // Newest first, as the runtime lists them.
  state.sessions = [
    session("notes", "Alpha Project Notes"),
    session("alpha", "Alpha Project"),
    session("other", "Something else", "what is in the alpha project"),
  ];

  it("ranks it first, ignoring case, and Enter opens it", async () => {
    for (const query of ["Alpha Project", "  alpha PROJECT "]) {
      const { host, hits, ids } = await sessionHits(query);
      expect(ids).toEqual(["session:alpha", "session:notes", "session:other"]);
      await hits[0].command.run?.();
      expect(host.activate).toHaveBeenCalledWith({ type: "session", id: "alpha" }, true);
    }
  });

  it("stays first when a partial match was used recently", async () => {
    expect((await sessionHits("alpha project", ["session:notes"])).ids[0]).toBe("session:alpha");
  });

  it("leaves partial and transcript searches in their order", async () => {
    expect((await sessionHits("alpha proj")).ids).toEqual(["session:notes", "session:alpha", "session:other"]);
    expect((await sessionHits("what is in")).ids).toEqual(["session:other"]);
  });
});
