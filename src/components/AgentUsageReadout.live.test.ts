import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Phase, Session } from "../lib/terminal/session";

const state = vi.hoisted(() => ({ sessions: [] as unknown[], listeners: new Set<() => void>() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) =>
    cmd === "agent_usage"
      ? { state: "missing", version: null, fetched_at_ms: 1, entries: [], error: null }
      : { state: "unavailable", used: null, limit: null, remaining: null, resetAt: null },
  ),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../lib/terminal/runtime", () => ({
  snapshot: () => ({ sessions: state.sessions }),
  watch: (listener: () => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  },
}));

import AgentUsageReadout from "./AgentUsageReadout.svelte";
import { parseSessions, serializeSessions } from "../lib/terminal/session";

function session(id: string, phase: Phase, used: number): Session {
  return {
    id,
    agentId: "grok",
    procId: phase === "starting" || phase === "ready" || phase === "busy" ? `proc-${id}` : null,
    acpSessionId: `acp-${id}`,
    title: id,
    cwd: "/tmp",
    createdAt: "2026-12-29T00:00:00Z",
    updatedAt: "2026-12-29T00:00:00Z",
    phase,
    note: "",
    blocks: [],
    usage: { used, size: 100, inputTokens: null, outputTokens: null, totalTokens: null, cachedReadTokens: null, reasoningTokens: null, costUsdTicks: null, updatedAt: "" } as Session["usage"],
    keys: 1,
    scheduled: false,
    userCreated: true,
  };
}

async function update(sessions: Session[]) {
  state.sessions = sessions;
  for (const listener of state.listeners) listener();
  await tick();
}

beforeEach(() => {
  localStorage.clear();
  state.sessions = [];
});
afterEach(cleanup);

describe("Global Agent Usage live sessions (#335)", () => {
  it("leaves out ended sessions and sessions restored after a restart", async () => {
    const restored = parseSessions(serializeSessions([session("Restored session", "ready", 95)], null), "2026-12-29T01:00:00Z").sessions[0];
    expect(restored.phase).toBe("saved");
    expect(restored.usage?.used).toBe(95);
    const live = session("Running session", "busy", 20);
    state.sessions = [
      restored,
      session("Ended session", "ended", 90),
      session("Read-only session", "readonly", 85),
      session("Failed session", "error", 80),
      live,
    ];

    const { container } = render(AgentUsageReadout);
    await fireEvent.click(container.querySelector("button.readout")!);
    const dialog = await screen.findByRole("dialog", { name: "Global Agent Usage" });
    expect(dialog.textContent).toContain("Running session");
    for (const name of ["Restored session", "Ended session", "Read-only session", "Failed session"]) {
      expect(dialog.textContent).not.toContain(name);
    }
    expect(container.querySelector("button.readout .fig")?.textContent).toBe("20%");

    await update([restored, { ...live, phase: "ended", procId: null }]);
    expect(dialog.textContent).toContain("No open session has reported usage yet.");
    expect(container.querySelector("button.readout .fig")?.textContent).toBe("–");

    await update([{ ...restored, phase: "ready", procId: "proc-restored" }]);
    expect(dialog.textContent).toContain("Restored session");
    expect(restored.usage?.used).toBe(95);
  });
});
