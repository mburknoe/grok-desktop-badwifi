// F-073: the retry loop and the page script behind it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SCRIPT from "../../src-tauri/src/focus_composer.js?raw";

const calls = vi.hoisted(() => [] as unknown[]);
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (_command: string, args: { keep: boolean }) => void calls.push(args.keep),
}));

import { cancelChatFocus, claimChatFocus, RETRY_FOR_MS, RETRY_MS } from "./chatFocus";

describe("claimChatFocus", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cancelChatFocus();
    vi.useRealTimers();
    calls.length = 0;
  });

  it("takes focus once, retries, and stops at the timeout", async () => {
    await claimChatFocus()();
    await vi.advanceTimersByTimeAsync(RETRY_FOR_MS * 2);
    expect(calls[0]).toBe(false);
    expect(calls.slice(1).every((keep) => keep === true)).toBe(true);
    expect(calls.length).toBeGreaterThan(10);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["pointerdown", "keydown"])("stops after a %s in the app", async (type) => {
    await claimChatFocus()();
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    document.body.dispatchEvent(new Event(type, { bubbles: true }));
    const made = calls.length;
    await vi.advanceTimersByTimeAsync(RETRY_FOR_MS);
    expect(calls.length).toBe(made);
  });

  it("never takes focus when the person moved on while the page was opening", async () => {
    const land = claimChatFocus();
    cancelChatFocus();
    await land();
    expect(calls).toEqual([]);
  });

  it("lets only the newest request run", async () => {
    const old = claimChatFocus();
    const next = claimChatFocus();
    await old();
    expect(calls).toEqual([]);
    await next();
    expect(calls).toEqual([false]);
  });
});

describe("focus_composer.js", () => {
  const focus = (keep: boolean) => new Function(`${SCRIPT.trimEnd()}(${keep});`)();
  const box = (id: string) => document.getElementById(id) as HTMLElement;
  const page = window as unknown as { __gdTouched?: boolean };

  beforeEach(() => {
    // jsdom has no layout.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 100, height: 20 } as DOMRect);
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    document.body.innerHTML = '<input id="find"><textarea id="prompt"></textarea>';
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    page.__gdTouched = false;
  });

  it("focuses a prompt that was drawn late or replaced", () => {
    document.body.innerHTML = "";
    focus(false);
    document.body.innerHTML = '<textarea id="prompt"></textarea>';
    focus(true);
    expect(document.activeElement).toBe(box("prompt"));
    document.body.innerHTML = '<textarea id="next"></textarea>';
    focus(true);
    expect(document.activeElement).toBe(box("next"));
  });

  it("leaves a text box that already has focus on a retry", () => {
    box("find").focus();
    focus(true);
    expect(document.activeElement).toBe(box("find"));
    focus(false);
    expect(document.activeElement).toBe(box("prompt"));
  });

  it("stops retrying once the person used the page, until asked again", () => {
    page.__gdTouched = true;
    focus(true);
    expect(document.activeElement).toBe(document.body);
    focus(false);
    expect(document.activeElement).toBe(box("prompt"));
  });
});
