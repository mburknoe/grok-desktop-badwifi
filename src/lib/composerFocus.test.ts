// #165: focus a composer that may not be there or enabled yet, without stealing focus back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelFocusWhenReady, focusWhenReady } from "./composerFocus";

const find = () => document.getElementById("composer");

function addComposer(disabled = false): HTMLTextAreaElement {
  const box = document.createElement("textarea");
  box.id = "composer";
  box.disabled = disabled;
  document.body.append(box);
  return box;
}

describe("focusWhenReady", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cancelFocusWhenReady();
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("focuses a usable composer right away", async () => {
    const box = addComposer();
    await expect(focusWhenReady({ find })).resolves.toBe(true);
    expect(document.activeElement).toBe(box);
  });

  it("waits for a composer that mounts later", async () => {
    const done = focusWhenReady({ find, interval: 50 });
    await vi.advanceTimersByTimeAsync(120);
    const box = addComposer();
    await vi.advanceTimersByTimeAsync(50);
    await expect(done).resolves.toBe(true);
    expect(document.activeElement).toBe(box);
  });

  it("focuses a disabled composer once it is enabled", async () => {
    const box = addComposer(true);
    const done = focusWhenReady({ find, interval: 50 });
    await vi.advanceTimersByTimeAsync(200);
    expect(document.activeElement).not.toBe(box);
    box.disabled = false;
    await vi.advanceTimersByTimeAsync(50);
    await expect(done).resolves.toBe(true);
    expect(document.activeElement).toBe(box);
  });

  it("gives up at the timeout and leaves no timer", async () => {
    addComposer(true);
    const done = focusWhenReady({ find, interval: 50, timeout: 500 });
    await vi.advanceTimersByTimeAsync(600);
    await expect(done).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["pointerdown", "keydown"])("stops after a %s elsewhere", async (type) => {
    const box = addComposer(true);
    const done = focusWhenReady({ find, interval: 50 });
    document.body.dispatchEvent(type === "keydown" ? new KeyboardEvent(type, { key: "a", bubbles: true }) : new Event(type, { bubbles: true }));
    box.disabled = false;
    await vi.advanceTimersByTimeAsync(200);
    await expect(done).resolves.toBe(false);
    expect(document.activeElement).not.toBe(box);
  });

  it("ignores a lone modifier key", async () => {
    const box = addComposer(true);
    const done = focusWhenReady({ find, interval: 50 });
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
    box.disabled = false;
    await vi.advanceTimersByTimeAsync(50);
    await expect(done).resolves.toBe(true);
  });

  it("does not steal focus from a rename box opened meanwhile", async () => {
    const box = addComposer(true);
    const done = focusWhenReady({ find, interval: 50 });
    const rename = document.createElement("input");
    document.body.append(rename);
    rename.focus();
    box.disabled = false;
    await vi.advanceTimersByTimeAsync(200);
    await expect(done).resolves.toBe(false);
    expect(document.activeElement).toBe(rename);
  });

  it("lets focus go back to where it started (the clicked sidebar row)", async () => {
    const row = document.createElement("button");
    document.body.append(row);
    row.focus();
    const box = addComposer(true);
    const done = focusWhenReady({ find, interval: 50 });
    row.blur();
    row.focus();
    box.disabled = false;
    await vi.advanceTimersByTimeAsync(50);
    await expect(done).resolves.toBe(true);
    expect(document.activeElement).toBe(box);
  });

  it("a newer request replaces the older one", async () => {
    addComposer(true);
    const first = focusWhenReady({ find, interval: 50 });
    const second = focusWhenReady({ find, interval: 50 });
    await expect(first).resolves.toBe(false);
    (find() as HTMLTextAreaElement).disabled = false;
    await vi.advanceTimersByTimeAsync(50);
    await expect(second).resolves.toBe(true);
  });
});
