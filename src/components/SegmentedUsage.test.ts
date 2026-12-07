import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import SegmentedUsage from "./SegmentedUsage.svelte";
import { normalizeAccount } from "../lib/usage/format";
import { toSegmented } from "../lib/usage/segments";

const resetAt = "2026-12-08T12:00:00Z";
const segments = [
  { label: "Grok Build", pct: 30, description: "Coding.", colorToken: "--usage-build" },
  { label: "Grok Chat", pct: 12, description: "Chatting.", colorToken: "--usage-chat" },
];
const tip = () => screen.queryByRole("tooltip");

describe.each(["pill", "bar", "ring"] as const)("SegmentedUsage %s", (variant) => {
  const props = { variant, total: 42, segments, resetAt };

  it("shows only the percentage as text and labels every part", () => {
    const { container } = render(SegmentedUsage, props);
    expect(container.textContent?.trim()).toBe("42%");
    expect(screen.getByRole("button", { name: /^Grok Build: 30% .*Coding\./ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^58% remaining\. Weekly limit · resets / })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^42% .*resets / })).toBeTruthy();
  });

  it("describes a segment on hover", async () => {
    render(SegmentedUsage, props);
    const chat = screen.getByRole("button", { name: /^Grok Chat/ });
    await fireEvent.pointerEnter(chat);
    expect(tip()?.textContent).toBe("Grok Chat · 12% — Chatting.");
    expect(chat.getAttribute("aria-describedby")).toBe(tip()?.id);
    await fireEvent.pointerLeave(chat);
    expect(tip()).toBeNull();
  });

  it("works from keyboard focus, and Esc dismisses", async () => {
    render(SegmentedUsage, props);
    const pct = screen.getByRole("button", { name: /^42%/ });
    await fireEvent.focus(pct);
    expect(tip()?.textContent).toMatch(/^Weekly limit · resets /);
    await fireEvent.keyDown(pct, { key: "Escape" });
    expect(tip()).toBeNull();
  });

  it("draws no number without a figure", async () => {
    const { container } = render(SegmentedUsage, { variant, total: null, unavailable: "Usage unavailable" });
    expect(container.textContent?.trim()).toBe("");
    await fireEvent.focus(screen.getAllByRole("button", { name: "Usage unavailable" })[0]);
    expect(tip()?.textContent).toBe("Usage unavailable");
  });

  it("hands the tooltip to the host when asked, and calls onactivate", async () => {
    const onactivate = vi.fn();
    const ontip = vi.fn();
    render(SegmentedUsage, { ...props, onactivate, ontip });
    const build = screen.getByRole("button", { name: /^Grok Build/ });
    await fireEvent.focus(build);
    expect(ontip).toHaveBeenLastCalledWith("Grok Build · 30% — Coding.");
    expect(tip()).toBeNull();
    await fireEvent.click(build);
    expect(onactivate).toHaveBeenCalledOnce();
  });
});

describe("toSegmented", () => {
  const ok = { state: "ok", used: 42, limit: 100, remaining: 58, resetAt };

  it("maps a breakdown to labelled segments", () => {
    const usage = normalizeAccount({ ...ok, breakdown: [{ product: "build", percent: 30 }, { product: "chat", percent: 12 }] });
    expect(toSegmented(usage)?.segments.map((s) => [s.label, s.pct])).toEqual([["Grok Build", 30], ["Grok Chat", 12]]);
  });

  it("uses one total segment without a breakdown or with a bad one", () => {
    for (const breakdown of [undefined, [], [{ product: "nope", percent: 42 }]]) {
      const made = toSegmented(normalizeAccount({ ...ok, breakdown }));
      expect(made?.segments).toHaveLength(1);
      expect(made?.segments[0]).toMatchObject({ label: "Total used", pct: 42 });
    }
  });

  it("gives Grok Bot its own color and leaves other named products grey", () => {
    const usage = normalizeAccount({
      ...ok,
      breakdown: [{ product: "chat", percent: 12 }, { product: "other", name: "Grok Bot", percent: 20 }, { product: "other", name: "Grok Voice", percent: 10 }],
    });
    expect(toSegmented(usage)?.segments.map((s) => [s.label, s.colorToken])).toEqual([
      ["Grok Chat", "--usage-chat"],
      ["Grok Bot", "--usage-bot"],
      ["Grok Voice", "--usage-other"],
    ]);
  });

  it("returns null when there is no figure", () => {
    expect(toSegmented(normalizeAccount(null))).toBeNull();
    expect(toSegmented(normalizeAccount({ ...ok, limit: null }))).toBeNull();
  });
});
