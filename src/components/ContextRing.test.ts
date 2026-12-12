import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => true) }));

import { collectCommands } from "../lib/palette";
import type { Session } from "../lib/terminal/runtime";
import TerminalView from "../routes/TerminalView.svelte";

afterEach(cleanup);

const usage = (used: number | null, size: number | null = 200_000) => ({
  inputTokens: 1200, outputTokens: 340, totalTokens: null, cachedReadTokens: 16_000, reasoningTokens: null,
  costUsdTicks: null, used, size, updatedAt: "", cost: { amount: 0.4212, currency: "USD" },
});
const commands = [{ name: "compact", description: "", hint: "" }];
const noop = () => {};
const view = (extra: Partial<Session>, onsend = vi.fn(() => true)) =>
  render(TerminalView, {
    session: { id: "s", phase: "ready", cwd: "/tmp", blocks: [], note: "", usage: null, ...extra } as unknown as Session,
    onsend, onstop: noop, onend: noop, onanswer: noop, oncwd: noop, onnew: noop,
  });
const text = (node: Element | null) => node?.textContent?.replace(/\s+/g, " ").trim();
const compact = (container: HTMLElement) => container.querySelector<HTMLButtonElement>(".context .compact");

describe("context ring", () => {
  it("shows the percentage and the figures the agent sent", () => {
    const { container } = view({ usage: usage(68_000) });
    expect(text(container.querySelector(".ring"))).toBe("34% context");
    const tip = text(container.querySelector('[role="tooltip"]'));
    expect(tip).toContain("68k of 200k tokens in context");
    expect(tip).toContain("Input1200");
    expect(tip).toContain("Output340");
    expect(tip).toContain("Cached16k");
    expect(tip).toContain("Session cost$0.42");
    expect(tip).not.toContain("Reasoning");
  });

  it("has no ring without a size", () => {
    const { container } = view({ usage: usage(68_000, null), commands });
    expect(container.querySelector(".context")).toBeNull();
    expect(container.querySelector(".controls .chip")).toBeNull();
  });

  it("offers Compact only with the command and from 80%, and sends it", async () => {
    expect(compact(view({ usage: usage(150_000), commands }).container)).toBeNull();
    cleanup();
    expect(compact(view({ usage: usage(170_000) }).container)).toBeNull();
    cleanup();
    const onsend = vi.fn(() => true);
    const { container } = view({ usage: usage(170_000), commands }, onsend);
    expect(container.querySelector(".context")?.getAttribute("data-level")).toBe("warn");
    await fireEvent.click(compact(container)!);
    expect(onsend).toHaveBeenCalledWith("/compact");
    expect((await collectCommands()).some((command) => command.id === "session:compact")).toBe(true);
  });

  it("cannot compact while a turn runs, and the palette leaves it out", async () => {
    const { container } = view({ usage: usage(196_000), commands, phase: "busy" });
    expect(container.querySelector(".context")?.getAttribute("data-level")).toBe("danger");
    expect(compact(container)!.disabled).toBe(true);
    expect((await collectCommands()).some((command) => command.id === "session:compact")).toBe(false);
  });
});
