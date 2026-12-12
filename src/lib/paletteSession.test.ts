import { beforeEach, describe, expect, it, vi } from "vitest";

const runtime = vi.hoisted(() => ({
  sessions: [] as unknown[],
  activeId: "s" as string | null,
  acceptAll: {} as Record<string, boolean>,
  setConfig: vi.fn(),
  setAcceptAll: vi.fn(),
}));
const agents = vi.hoisted(() => {
  const agent = (id: string, name: string, extra = {}) => ({ id, name, enabled: true, approved: true, found: true, ...extra });
  return [
    agent("grok", "Grok Build"),
    agent("claude", "Claude Code"),
    agent("codex", "Codex CLI", { found: false }),
    agent("gemini", "Gemini CLI", { enabled: false }),
    agent("mine", "Mine", { approved: false }),
  ];
});
vi.mock("./terminal/runtime", () => ({ snapshot: () => runtime, setConfig: runtime.setConfig, setAcceptAll: runtime.setAcceptAll }));
vi.mock("./agents", () => ({ refreshAgents: async () => ({ agents, default: "grok" }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));

import { collectCommands, rankCommands, registerCommands } from "./palette";
import { acceptAllCommands, configCommands, handoffCommands, panelCommands, registerSessionCommands } from "./paletteSession";
import { parseConfig } from "./terminal/config";
import { closeReview, openReview } from "./terminal/review.svelte";

const select = (id: string, name: string, category: string, current: string, values: string[]) => ({
  type: "select", id, name, category, currentValue: current,
  options: values.map((value) => ({ value, name: value })),
});
const config = parseConfig([
  select("mode", "Mode", "mode", "ask", ["ask", "plan"]),
  select("model", "Model", "model", "sonnet", ["sonnet", "opus"]),
  select("effort", "Effort", "thought_level", "high", ["low", "high"]),
  select("speed", "Speed", "speed", "fast", ["fast", "slow"]),
  { type: "boolean", id: "web", name: "Web", category: "mode", currentValue: true },
]);
const edit = {
  key: "t", kind: "tool",
  tool: { toolCallId: "t", title: "Edit", kind: "edit", status: "completed", detail: "", changes: [{ path: "/p/a.ts", added: 1, removed: 0, oldText: "", newText: "a" }] },
};
const plan = { key: "p", kind: "plan", text: "", entries: [{ content: "one", status: "completed" }, { content: "two", status: "pending" }] };
const talk = { key: "u", kind: "user", text: "hello" };

const session = (extra = {}) => ({ id: "s", agentId: "grok", cwd: "/p", phase: "ready", blocks: [talk], config, ...extra });
const host = { showChanges: vi.fn(), showPlan: vi.fn(), handoff: vi.fn() };
const ids = (commands: { id: string }[]) => commands.map((command) => command.id);

beforeEach(() => {
  runtime.sessions = [session()];
  runtime.activeId = "s";
  runtime.acceptAll = {};
  closeReview();
  vi.clearAllMocks();
});

describe("Accept all command", () => {
  it("toggles by state, only with a live agent", () => {
    expect(acceptAllCommands().map((c) => c.title)).toEqual(["Turn on Accept all"]);
    acceptAllCommands()[0].run?.();
    expect(runtime.setAcceptAll).toHaveBeenLastCalledWith("s", true);
    runtime.acceptAll = { s: true };
    expect(acceptAllCommands().map((c) => c.title)).toEqual(["Turn off Accept all"]);
    acceptAllCommands()[0].run?.();
    expect(runtime.setAcceptAll).toHaveBeenLastCalledWith("s", false);
    for (const phase of ["saved", "ended", "starting", "draft"]) {
      runtime.sessions = [session({ phase })];
      expect(acceptAllCommands()).toEqual([]);
    }
  });
});

describe("session settings", () => {
  it("offers each other mode, model and effort value, and sets it like the chip", async () => {
    const commands = configCommands();
    expect(commands.map((command) => command.title)).toEqual(["Mode: plan", "Model: opus", "Effort: low"]);
    expect(commands[1].subtitle).toBe("Currently sonnet");
    await commands[1].run?.();
    expect(runtime.setConfig).toHaveBeenCalledWith("s", "model", "opus");
  });

  it("offers nothing without a live agent or settings", () => {
    for (const extra of [{ phase: "saved" }, { phase: "ended" }, { phase: "starting" }, { config: undefined }]) {
      runtime.sessions = [session(extra)];
      expect(configCommands()).toEqual([]);
    }
  });
});

describe("handoff", () => {
  it("offers each other agent that can start", async () => {
    const commands = await handoffCommands(host);
    expect(commands.map((command) => command.title)).toEqual(["Hand off to Claude Code"]);
    await commands[0].run?.();
    expect(host.handoff).toHaveBeenCalledWith("s", "claude");
  });

  it("waits for a turn to end and for something to hand over", async () => {
    for (const extra of [{ phase: "busy" }, { phase: "starting" }, { blocks: [] }]) {
      runtime.sessions = [session(extra)];
      expect(await handoffCommands(host)).toEqual([]);
    }
  });
});

describe("changes and plan", () => {
  it("offers neither without content", () => {
    expect(panelCommands(host)).toEqual([]);
  });

  it("offers both when the session has them", async () => {
    runtime.sessions = [session({ blocks: [talk, edit, plan] })];
    const commands = panelCommands(host);
    expect(commands.map((command) => command.title)).toEqual(["Show changes", "Show plan"]);
    expect(commands[1].subtitle).toBe("1 of 2 done");
    for (const command of commands) await command.run?.();
    expect(host.showChanges).toHaveBeenCalled();
    expect(host.showPlan).toHaveBeenCalled();
  });

  it("closes an open panel instead", () => {
    openReview();
    expect(panelCommands(host).map((command) => command.title)).toEqual(["Close the changes panel"]);
  });
});

describe("in the palette", () => {
  it("lists nothing when no session is active", async () => {
    runtime.activeId = null;
    const stop = registerSessionCommands(host);
    expect(await collectCommands()).toEqual([]);
    stop();
  });

  it("lists them all before anything is typed, past the group's cap", async () => {
    const stopFirst = registerCommands("first", () =>
      Array.from({ length: 7 }, (_, i) => ({ id: `other:${i}`, group: "This session", title: `Other ${i}` })),
    );
    runtime.sessions = [session({ blocks: [talk, edit, plan] })];
    const stop = registerSessionCommands(host);
    const shown = ids(rankCommands(await collectCommands(), "")[0].hits.map((hit) => hit.command));
    expect(shown).toEqual([
      "other:0", "other:1", "other:2", "other:3", "other:4",
      "review:toggle", "session:plan", "handoff:claude",
      "config:mode:plan", "config:model:opus", "config:effort:low", "session:accept-all",
    ]);
    stop();
    stopFirst();
  });
});
