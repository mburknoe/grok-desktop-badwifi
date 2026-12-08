// The New session menu and the Settings agents table (F-040).
import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentInfo, AgentsState } from "../lib/agents";

const shell = vi.hoisted(() => ({ state: null as unknown, calls: [] as [string, unknown][] }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args?: { path?: string }) => {
    shell.calls.push([command, args]);
    if (command === "agents_set_path" && args?.path === "kimi") throw "Use a full path, starting from the drive or /.";
    return shell.state;
  }),
}));

import AgentMenu from "./AgentMenu.svelte";
import AgentsSettings from "./AgentsSettings.svelte";

const agent = (id: string, name: string, patch: Partial<AgentInfo> = {}): AgentInfo => ({
  id, name, builtin: true, command: id, args: ["acp"], env: [], envPassthrough: [], found: true,
  resolved: `/bin/${id}`, problem: "", enabled: true, approved: true, path: "", install: `install ${id}`,
  docs: "https://example.com", signIn: "", hash: "", ...patch,
});

const state: AgentsState = {
  default: "grok",
  notes: [{ file: "broken.json", reason: "not json" }],
  agents: [
    agent("grok", "Grok Build"),
    agent("claude", "Claude Code"),
    agent("kimi", "Kimi Code", { found: false, resolved: "" }),
    agent("qwen", "Qwen Code", { enabled: false }),
    agent("auggie", "Auggie", {
      builtin: false, enabled: false, approved: false, hash: "abc123", command: "auggie", args: ["--acp"],
      env: ["MODE=acp"], envPassthrough: ["AUGMENT_KEY"],
    }),
  ],
};

const flush = async () => {
  for (let i = 0; i < 8; i++) await tick();
};

beforeEach(() => {
  shell.state = state;
  shell.calls = [];
});
afterEach(cleanup);

describe("new session menu", () => {
  const open = async () => {
    const props = { x: 0, y: 0, onpick: vi.fn(), onsettings: vi.fn(), onclose: vi.fn() };
    render(AgentMenu, props);
    await flush();
    return props;
  };

  it("lists agents that are on, greys missing ones with the install hint", async () => {
    const props = await open();
    const items = screen.getAllByRole("menuitem").map((item) => item.textContent?.replace(/\s+/g, " ").trim());
    expect(items.some((text) => text?.includes("Qwen"))).toBe(false);
    const kimi = screen.getByRole("menuitem", { name: /Kimi Code/ });
    expect(kimi.getAttribute("aria-disabled")).toBe("true");
    expect(kimi.textContent).toContain("Not found");
    expect(kimi.textContent).toContain("Install: install kimi");
    await fireEvent.click(kimi);
    expect(props.onpick).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("menuitem", { name: /Claude Code/ }));
    expect(props.onpick).toHaveBeenCalledWith("claude");
  });

  it("never starts an unapproved agent, and works from the keyboard", async () => {
    const props = await open();
    await fireEvent.click(screen.getByRole("menuitem", { name: /Auggie/ }));
    expect(props.onpick).not.toHaveBeenCalled();
    expect(props.onsettings).toHaveBeenCalled();
    const first = screen.getByRole("menuitem", { name: /Grok Build/ });
    first.focus();
    await fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: /Claude Code/ }));
    await fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(props.onclose).toHaveBeenCalledWith(true);
  });
});

describe("agents settings", () => {
  it("shows status, hints and notes, and changes the default and on/off", async () => {
    render(AgentsSettings);
    await flush();
    const table = screen.getByRole("table", { name: "Agents" });
    expect(within(table).getByText("Not found")).toBeTruthy();
    expect(within(table).getByText("install kimi")).toBeTruthy();
    expect(screen.getByText("Skipped broken.json: not json")).toBeTruthy();
    await fireEvent.click(screen.getByRole("radio", { name: "Default agent: Claude Code" }));
    await fireEvent.click(screen.getByRole("switch", { name: "Use Claude Code" }));
    await fireEvent.click(screen.getByRole("switch", { name: "Use Qwen Code" }));
    await flush();
    expect(shell.calls).toContainEqual(["agents_set_default", { id: "claude" }]);
    expect(shell.calls).toContainEqual(["agents_set_enabled", { id: "claude", enabled: false }]);
    expect(shell.calls).toContainEqual(["agents_set_enabled", { id: "qwen", enabled: true }]);
  });

  it("saves a path override and shows why a bad one is refused", async () => {
    render(AgentsSettings);
    await flush();
    await fireEvent.click(screen.getByRole("button", { name: /Kimi Code/ }));
    const input = screen.getByLabelText("Path to Kimi Code");
    await fireEvent.input(input, { target: { value: "kimi" } });
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await flush();
    expect(screen.getByRole("status").textContent).toBe("Use a full path, starting from the drive or /.");
    await fireEvent.input(input, { target: { value: "/opt/kimi" } });
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await flush();
    expect(shell.calls).toContainEqual(["agents_set_path", { id: "kimi", path: "/opt/kimi" }]);
  });

  it("approves a manifest only after showing exactly what would run", async () => {
    render(AgentsSettings);
    await flush();
    await fireEvent.click(screen.getByRole("switch", { name: "Use Auggie" }));
    await flush();
    const dialog = screen.getByRole("alertdialog");
    for (const shown of ["auggie", "/bin/auggie", "--acp", "MODE=acp", "AUGMENT_KEY"]) {
      expect(within(dialog).getByText(shown)).toBeTruthy();
    }
    await fireEvent.keyDown(dialog, { key: "Escape" });
    await flush();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(shell.calls.some(([command]) => command === "agents_approve")).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: "Review and approve…" }));
    await flush();
    await fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await flush();
    expect(shell.calls).toContainEqual(["agents_approve", { id: "auggie", hash: "abc123" }]);
  });
});
