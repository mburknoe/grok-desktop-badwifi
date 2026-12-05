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
const props = { total: 42, segments, resetAt };
const tip = () => screen.queryByRole("tooltip");

describe("SegmentedUsage", () => {
  it("shows only the percentage as text and labels every part", () => {
    const { container } = render(SegmentedUsage, props);
    expect(container.textContent?.trim()).toBe("42%");
    expect(screen.getByRole("button", { name: /^Grok Build: 30% .*Coding\./ }).style.width).toBe("30%");
    expect(screen.getByRole("button", { name: /^58% remaining\. Resets / })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^42% .*Resets / })).toBeTruthy();
  });

  it("describes a segment on hover", async () => {
    render(SegmentedUsage, props);
    const chat = screen.getByRole("button", { name: /^Grok Chat/ });
    await fireEvent.pointerEnter(chat);
    expect(tip()?.textContent).toBe("Grok Chat · 12% · Chatting.");
    expect(chat.getAttribute("aria-describedby")).toBe(tip()?.id);
    await fireEvent.pointerLeave(chat);
    expect(tip()).toBeNull();
  });

  it("works from keyboard focus, and Esc dismisses", async () => {
    render(SegmentedUsage, props);
    const pct = screen.getByRole("button", { name: /^42%/ });
    await fireEvent.focus(pct);
    expect(tip()?.textContent).toMatch(/^Resets /);
    await fireEvent.keyDown(pct, { key: "Escape" });
    expect(tip()).toBeNull();
    await fireEvent.blur(pct);
    await fireEvent.focus(screen.getByRole("button", { name: /remaining/ }));
    expect(tip()?.textContent).toMatch(/^Resets /);
  });

  it("says when the reset time is unknown and calls onactivate", async () => {
    const onactivate = vi.fn();
    render(SegmentedUsage, { total: 0, segments: [], onactivate });
    const pct = screen.getByRole("button", { name: /^0%/ });
    await fireEvent.focus(pct);
    expect(tip()?.textContent).toBe("Reset time not reported");
    await fireEvent.click(pct);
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

  it("returns null when there is no figure", () => {
    expect(toSegmented(normalizeAccount(null))).toBeNull();
    expect(toSegmented(normalizeAccount({ ...ok, limit: null }))).toBeNull();
  });
});
