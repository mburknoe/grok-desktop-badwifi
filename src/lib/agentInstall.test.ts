// F-076: the install prompt, where it goes, and the clipboard.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentInfo, AgentsState } from "./agents";
import { copyText, installPrompt, installRoute, sendInstall } from "./agentInstall";

const agent = (id: string, patch: Partial<AgentInfo> = {}): AgentInfo => ({
  id, name: id, builtin: true, command: id, args: [], env: [], envPassthrough: [], found: true, resolved: "/bin/" + id,
  problem: "", enabled: true, approved: true, path: "", install: "", docs: "", signIn: "", hash: "", ...patch,
});
const claude = agent("claude", {
  name: "Claude Code", command: "claude-agent-acp", found: false, install: "npm i -g @agentclientprotocol/claude-agent-acp",
  docs: "https://github.com/agentclientprotocol/claude-agent-acp",
});
const state = (agents: AgentInfo[], def = "grok"): AgentsState => ({ default: def, agents, notes: [] });

describe("install prompt", () => {
  it("is one self-contained paragraph from the agent's install data", () => {
    expect(installPrompt(claude, false)).toBe(
      "Install the Claude Code agent adapter for Grok Desktop: run `npm i -g @agentclientprotocol/claude-agent-acp` (install Node.js/npm first if missing), " +
        "then confirm the `claude-agent-acp` command is on PATH (`command -v claude-agent-acp`). " +
        "Docs: https://github.com/agentclientprotocol/claude-agent-acp. Don't sign in or change anything else. Report back when done.",
    );
  });

  it("uses the Windows check and the Windows install line it was given", () => {
    const cursor = agent("cursor", { name: "Cursor CLI", command: "cursor-agent", found: false, install: "irm 'https://cursor.com/install?win32=true' | iex" });
    const text = installPrompt(cursor, true);
    expect(text).toContain("run `irm 'https://cursor.com/install?win32=true' | iex`,");
    expect(text).toContain("(`where cursor-agent`)");
    expect(text).not.toContain("Node.js");
    expect(text).not.toContain("adapter");
  });

  it("falls back to the docs, then to a plain request, when there is no command", () => {
    expect(installPrompt(agent("x", { name: "X", command: "x", docs: "https://x.dev" }), false)).toContain("follow the install instructions at https://x.dev,");
    expect(installPrompt(agent("y", { name: "Y", command: "y" }), false)).toContain("find the official install instructions");
    expect(installPrompt(agent("goose", { name: "goose", install: "see goose-docs.ai, Getting started" }), false)).toContain("follow these instructions (see goose-docs.ai");
  });
});

describe("where it goes", () => {
  const grok = agent("grok");
  const world = state([grok, claude]);

  it("goes to the session's own agent when it can take a prompt", () => {
    expect(installRoute({ id: "s1", agentId: "grok", phase: "ready" }, world)).toEqual({ kind: "session", id: "s1" });
    expect(installRoute({ id: "s1", agentId: "grok", phase: "draft" }, world)).toEqual({ kind: "session", id: "s1" });
  });

  it("falls back to the default agent when the session cannot take it", () => {
    for (const phase of ["busy", "starting", "ended", "readonly", "error"]) {
      expect(installRoute({ id: "s1", agentId: "grok", phase }, world)).toEqual({ kind: "default", agent: "grok" });
    }
    expect(installRoute(null, world)).toEqual({ kind: "default", agent: "grok" });
    // A session whose own agent is missing is not a usable agent.
    expect(installRoute({ id: "s2", agentId: "claude", phase: "draft" }, world)).toEqual({ kind: "default", agent: "grok" });
  });

  it("has nowhere to go when the default is missing or off", () => {
    expect(installRoute(null, state([agent("grok", { found: false }), claude])).kind).toBe("none");
    expect(installRoute(null, state([agent("grok", { approved: false }), claude])).kind).toBe("none");
  });

  it("sends into the session without starting another", async () => {
    const host = { session: { id: "s1", agentId: "grok", phase: "ready", cwd: "/w" }, agents: world, newSession: vi.fn(), sendPrompt: vi.fn(async () => true) };
    const result = await sendInstall(claude, host, false);
    expect(result).toEqual({ ok: true, id: "s1", started: false });
    expect(host.newSession).not.toHaveBeenCalled();
    expect(host.sendPrompt).toHaveBeenCalledWith("s1", installPrompt(claude, false));
  });

  it("starts a session with the default agent in the same folder when the current one is busy", async () => {
    const host = { session: { id: "s1", agentId: "grok", phase: "busy", cwd: "/w" }, agents: world, newSession: vi.fn(async () => "s9"), sendPrompt: vi.fn(async () => true) };
    expect(await sendInstall(claude, host, false)).toEqual({ ok: true, id: "s9", started: true });
    expect(host.newSession).toHaveBeenCalledWith({ agent: "grok", folder: "/w" });
    expect(host.sendPrompt).toHaveBeenCalledWith("s9", installPrompt(claude, false));
  });

  it("reports why when nothing took it", async () => {
    const noAgent = { session: null, agents: state([agent("grok", { found: false }), claude]), newSession: vi.fn(), sendPrompt: vi.fn() };
    expect((await sendInstall(claude, noAgent, false)).ok).toBe(false);
    const refused = { session: null, agents: world, newSession: vi.fn(async () => "s9"), sendPrompt: vi.fn(async () => false) };
    expect(await sendInstall(claude, refused, false)).toEqual({ ok: false, why: "The agent didn't take the prompt." });
    const failed = { session: null, agents: world, newSession: vi.fn(async () => null), sendPrompt: vi.fn() };
    expect((await sendInstall(claude, failed, false)).ok).toBe(false);
    expect(failed.sendPrompt).not.toHaveBeenCalled();
  });
});

describe("copy", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("writes to the clipboard", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await copyText("hello")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("falls back to a selected textarea when the API is refused", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    const exec = vi.fn(() => true);
    document.execCommand = exec;
    expect(await copyText("hello")).toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
  });
});
