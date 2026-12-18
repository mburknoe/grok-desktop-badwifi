import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentUsageState } from "../lib/agentUsage/store";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import AgentUsagePopover from "./AgentUsagePopover.svelte";
import AgentUsageSettings from "./AgentUsageSettings.svelte";

const base: AgentUsageState = { report: null, account: null, loading: false, installing: false, installError: null };
const usage = { used: 40, size: 100, inputTokens: null, outputTokens: null, totalTokens: null, cachedReadTokens: null, reasoningTokens: null, costUsdTicks: null, updatedAt: "" };

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) =>
    cmd === "agent_usage" ? { state: "missing", version: null, fetched_at_ms: 1, entries: [], error: null } : { state: "unavailable", used: null, limit: null, remaining: null, resetAt: null },
  );
});

describe("Settings card", () => {
  it("renders plain segmented controls and runs nothing while off", async () => {
    const { container } = render(AgentUsageSettings);
    expect(screen.getByText("Global Agent Usage")).toBeTruthy();
    expect(screen.getAllByRole("radio").map((r) => r.textContent?.trim())).toEqual(["Bottom well", "Top bar", "Left", "Center", "Right"]);
    expect(container.querySelector("img, picture, canvas")).toBeNull();
    expect(screen.queryByText("Install")).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("shows Install and Copy install prompt when ai-usagebar is missing", async () => {
    localStorage.setItem("grok-desktop.agent-usage", JSON.stringify({ enabled: true }));
    render(AgentUsageSettings);
    expect(await screen.findByText("Install")).toBeTruthy();
    expect(screen.getByText("Copy install prompt")).toBeTruthy();
    await fireEvent.click(screen.getByText("Install"));
    expect(screen.getByText("Download official ai-usagebar release into app data?")).toBeTruthy();
    expect(screen.getByText("Confirm")).toBeTruthy();
    expect(screen.getByText("Cancel")).toBeTruthy();
  });

  it("saves the switch, position and alignment", async () => {
    render(AgentUsageSettings);
    await fireEvent.click(screen.getByRole("radio", { name: "Top bar" }));
    await fireEvent.click(screen.getByRole("radio", { name: "Right" }));
    expect(JSON.parse(localStorage.getItem("grok-desktop.agent-usage")!)).toMatchObject({ position: "top", align: "right", enabled: false });
  });
});

describe("Popover", () => {
  const ready: AgentUsageState = {
    ...base,
    report: {
      state: "ready", version: "1.60.0", fetched_at_ms: 0, error: null,
      entries: [
        { id: "claude", display_name: "Claude", plan: "Max", status: "ready", stale: true, error: null, metrics: [{ label: "5h", percent: 42, value: null, severity: null, reset_at: null }] },
        { id: "zai", display_name: "Z.AI", plan: null, status: "error", stale: false, error: "Not configured", metrics: [] },
      ],
    },
    account: { state: "ok", used: 30, limit: 100, remaining: 70, resetAt: null },
  };

  it("lists providers, the Grok weekly figure and ACP sessions", () => {
    render(AgentUsagePopover, { usage: ready, now: Date.now(), sessions: [{ id: "s1", agentId: "claude", name: "Fix tests", usage }] });
    expect(screen.getByText("Claude")).toBeTruthy();
    expect(screen.getByText("Max")).toBeTruthy();
    expect(screen.getByText("stale")).toBeTruthy();
    expect(screen.getByText("42%")).toBeTruthy();
    expect(screen.getByText("Not configured")).toBeTruthy();
    expect(screen.getByText("Grok weekly")).toBeTruthy();
    expect(screen.getByText("Fix tests")).toBeTruthy();
    expect(screen.getByText(/Source: ai-usagebar 1.60.0/)).toBeTruthy();
  });

  it("does not repeat Grok when ai-usagebar reports supergrok", () => {
    const state = { ...ready, report: { ...ready.report!, entries: [{ ...ready.report!.entries[0], id: "supergrok", display_name: "SuperGrok" }] } };
    render(AgentUsagePopover, { usage: state, now: Date.now(), sessions: [] });
    expect(screen.queryByText("Grok weekly")).toBeNull();
  });

  it("offers Install and Copy install prompt when not installed", () => {
    const state = { ...base, report: { state: "missing" as const, version: null, fetched_at_ms: 0, entries: [], error: null } };
    render(AgentUsagePopover, { usage: state, now: Date.now(), sessions: [] });
    expect(screen.getByText(/ai-usagebar not found/)).toBeTruthy();
    expect(screen.getByText("Install")).toBeTruthy();
    expect(screen.getByText("Copy install prompt")).toBeTruthy();
    expect(screen.getByText("Grok weekly")).toBeTruthy();
  });
});

import StatusLine from "./StatusLine.svelte";

describe("Bottom well", () => {
  it("stays empty when off, and always renders when on", async () => {
    const off = render(StatusLine, { agent: null });
    expect(off.container.querySelector("footer")).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    cleanup();
    const on = render(StatusLine, { agent: { align: "center" } });
    expect(on.container.querySelector("footer .slot.center button.readout")).not.toBeNull();
    await fireEvent.click(on.container.querySelector("button.readout")!);
    expect(screen.getByRole("dialog", { name: "Global Agent Usage" })).toBeTruthy();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
