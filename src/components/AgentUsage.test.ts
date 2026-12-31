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
    expect(screen.getAllByRole("radio").map((r) => r.textContent?.trim())).toEqual(["Bottom well", "Top bar", "Left", "Center", "Right", "Compact (+N)", "All providers"]);
    expect(screen.getByRole("radio", { name: "Compact (+N)" }).getAttribute("aria-checked")).toBe("true");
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

  it("saves the display mode", async () => {
    render(AgentUsageSettings);
    await fireEvent.click(screen.getByRole("radio", { name: "All providers" }));
    expect(JSON.parse(localStorage.getItem("grok-desktop.agent-usage")!)).toMatchObject({ display: "all" });
    await fireEvent.click(screen.getByRole("radio", { name: "Compact (+N)" }));
    expect(JSON.parse(localStorage.getItem("grok-desktop.agent-usage")!)).toMatchObject({ display: "compact" });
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
    expect(screen.getByText("Grok weekly")).toBeTruthy();
    expect(screen.getByText("Fix tests")).toBeTruthy();
    expect(screen.getByText(/Source: ai-usagebar 1.60.0/)).toBeTruthy();
  });

  it("hides providers that are not configured and keeps real errors", () => {
    const failed = (id: string, display_name: string, error: string) =>
      ({ id, display_name, plan: null, status: "error" as const, stale: false, error, metrics: [] });
    const entries = [...ready.report!.entries, failed("supergrok", "SuperGrok", "Not configured"), failed("openai", "Codex", "Sign-in needed"), failed("copilot", "GitHub Copilot", "Unavailable")];
    render(AgentUsagePopover, { usage: { ...ready, report: { ...ready.report!, entries } }, now: Date.now(), sessions: [] });
    for (const name of ["Z.AI", "SuperGrok", "Not configured"]) expect(screen.queryByText(name)).toBeNull();
    for (const text of ["Codex", "Sign-in needed", "GitHub Copilot", "Unavailable", "Grok weekly"]) expect(screen.getByText(text)).toBeTruthy();
  });

  it.each([
    ["server", /grok\.com's usage service returned an error/],
    ["bad-response", /without a usage figure/],
    ["no-login", /Run grok login in a terminal/],
  ] as const)("says what a missing Grok weekly figure means (%s)", (reason, words) => {
    const account = { state: "unavailable" as const, used: null, limit: null, remaining: null, resetAt: null, reason };
    render(AgentUsagePopover, { usage: { ...ready, account }, now: Date.now(), sessions: [] });
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByText("Usage unavailable")).toBeNull();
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

describe("Readout display modes", () => {
  const report = {
    state: "ready", version: "1.59.0", fetched_at_ms: 0, error: null,
    entries: [
      { id: "openai", display_name: "Codex", plan: null, status: "ready", stale: false, error: null, metrics: [{ label: "Codex 5h", percent: 100, value: "100%", severity: "critical", reset_at: null }] },
      { id: "copilot", display_name: "GitHub Copilot", plan: null, status: "ready", stale: false, error: null, metrics: [{ label: "Premium requests", percent: 100, value: "100%", severity: "critical", reset_at: null }] },
      { id: "supergrok", display_name: "SuperGrok", plan: null, status: "ready", stale: false, error: null, metrics: [{ label: "Weekly usage", percent: 52, value: "52%", severity: "mid", reset_at: null }] },
    ],
  };
  beforeEach(() => {
    invoke.mockImplementation(async (cmd: string) =>
      cmd === "agent_usage" ? report : { state: "unavailable", used: null, limit: null, remaining: null, resetAt: null },
    );
  });

  it("compact (default) shows the worst provider and +N", async () => {
    const { container } = render(StatusLine, { agent: { align: "left" } });
    await vi.waitFor(() => expect(container.querySelector("button.readout .extra")?.textContent).toBe("+2"));
    expect(container.querySelectorAll("button.readout .prov")).toHaveLength(0);
    expect(container.querySelector("button.readout .fig")?.textContent).toBe("100%");
  });

  it("all providers shows each provider's percent, including Copilot, and no +N", async () => {
    localStorage.setItem("grok-desktop.agent-usage", JSON.stringify({ enabled: true, display: "all" }));
    const { container } = render(StatusLine, { agent: { align: "left" } });
    await vi.waitFor(() => expect(container.querySelectorAll("button.readout .prov")).toHaveLength(3));
    expect([...container.querySelectorAll("button.readout .prov .fig")].map((n) => n.textContent)).toEqual(["100%", "100%", "52%"]);
    expect([...container.querySelectorAll("button.readout .prov")].map((n) => n.getAttribute("title"))).toEqual(["Codex 100%", "GitHub Copilot 100%", "SuperGrok 52%"]);
    expect(container.querySelector("button.readout .extra")).toBeNull();
  });
});

describe("Readout tooltip", () => {
  it("names the Grok weekly figure the compact readout shows", async () => {
    invoke.mockImplementation(async (cmd: string) =>
      cmd === "agent_usage"
        ? { state: "ready", version: "1.59.0", fetched_at_ms: 0, error: null, entries: [{ id: "claude", display_name: "Claude", status: "ready", metrics: [{ label: "5h", percent: 20 }] }] }
        : { state: "ok", used: 95, limit: 100, remaining: 5, resetAt: null },
    );
    const { container } = render(StatusLine, { agent: { align: "left" } });
    await vi.waitFor(() => {
      expect(container.querySelector("button.readout .fig")?.textContent).toBe("95%");
      expect(container.querySelector("button.readout")?.getAttribute("title")).toBe("Global Agent Usage: Claude 20% · Grok weekly 95%");
    });
  });
});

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
