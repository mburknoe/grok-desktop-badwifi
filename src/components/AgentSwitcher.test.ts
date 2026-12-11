// F-064: the header's agent menu.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentInfo, AgentsState } from "../lib/agents";

const shell = vi.hoisted(() => ({ state: null as unknown, calls: [] as [string, unknown][] }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args?: unknown) => {
    shell.calls.push([command, args]);
    return shell.state;
  }),
}));

import AgentSwitcher from "./AgentSwitcher.svelte";

const agent = (id: string, name: string, patch: Partial<AgentInfo> = {}): AgentInfo => ({
  id, name, builtin: true, command: id, args: [], env: [], envPassthrough: [], found: true,
  resolved: `/bin/${id}`, problem: "", enabled: true, approved: true, path: "", install: `install ${id}`,
  docs: "https://example.com", signIn: "", hash: "", ...patch,
});

const state: AgentsState = {
  default: "grok",
  notes: [],
  agents: [
    agent("grok", "Grok Build"),
    agent("claude", "Claude Code"),
    agent("gemini", "Gemini CLI", { found: false, resolved: "" }),
    agent("qwen", "Qwen Code", { enabled: false }),
  ],
};

beforeEach(() => {
  shell.state = state;
  shell.calls = [];
});
afterEach(cleanup);

async function open(patch: Record<string, unknown> = {}) {
  const props = { agentId: "claude", canHandoff: true, onnew: vi.fn(), onhandoff: vi.fn(), onsettings: vi.fn(), ...patch };
  render(AgentSwitcher, props);
  await fireEvent.click(screen.getByRole("button", { name: /^Agent:/ }));
  for (let i = 0; i < 8; i++) await tick();
  return props;
}
const row = (name: string) => within(screen.getByRole("group", { name }));
const reopen = () => fireEvent.click(screen.getByRole("button", { name: /^Agent:/ }));

describe("agent switcher", () => {
  it("ticks the current agent and offers both actions for each other found one", async () => {
    const props = await open();
    expect(screen.getByRole("img", { name: "Current agent" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Claude Code" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Qwen Code" })).toBeNull();
    await fireEvent.click(row("Grok Build").getByRole("menuitem", { name: "Hand off" }));
    expect(props.onhandoff).toHaveBeenCalledWith("grok");
    expect(screen.queryByRole("menu")).toBeNull();
    await reopen();
    await fireEvent.click(row("Grok Build").getByRole("menuitem", { name: "New session" }));
    expect(props.onnew).toHaveBeenCalledWith("grok");
  });

  it("cannot choose a missing agent, and shows how to install it", async () => {
    const props = await open();
    const gemini = row("Gemini CLI");
    expect(gemini.queryByRole("menuitem", { name: /New session|Hand off/ })).toBeNull();
    expect(screen.getByRole("group", { name: "Gemini CLI" }).textContent).toContain("install gemini");
    await fireEvent.click(gemini.getByRole("menuitem", { name: "Install" }));
    expect(shell.calls).toContainEqual(["agents_open_docs", { id: "gemini" }]);
    expect(props.onnew).not.toHaveBeenCalled();
  });

  it("holds handoff while a turn runs, and hides it with nothing to hand over", async () => {
    await open({ busy: true });
    expect(row("Grok Build").getByRole("menuitem", { name: "Hand off" })).toHaveProperty("disabled", true);
    expect(screen.getByText("Hand off when it finishes.")).toBeTruthy();
    cleanup();
    await open({ canHandoff: false });
    expect(screen.queryByRole("menuitem", { name: "Hand off" })).toBeNull();
  });

  it("works from the keyboard and opens Agent settings", async () => {
    const props = await open();
    const first = document.activeElement as HTMLElement;
    expect(first.textContent).toContain("New session");
    await fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toContain("Hand off");
    await fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    await reopen();
    await fireEvent.click(screen.getByRole("menuitem", { name: /Agent settings/ }));
    expect(props.onsettings).toHaveBeenCalled();
  });
});
