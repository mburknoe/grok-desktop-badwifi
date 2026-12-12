import { afterEach, describe, expect, it, vi } from "vitest";
import { beside, clampRatio, follow, loadSplit, onBeside, reconcile, requestBeside, saveSplit, type Split } from "./panes";

const split: Split = { ids: ["a", "b"], focus: 0 };
const all = new Set(["a", "b", "c"]);

afterEach(() => localStorage.clear());

describe("focus", () => {
  it("moves to the pane that holds the active session, without moving the panes", () => {
    expect(follow(split, "b")).toEqual({ ids: ["a", "b"], focus: 1 });
    expect(follow(split, "a")).toBe(split);
    expect(follow(split, null)).toBe(split);
  });

  it("puts any other session that becomes active in the focused pane", () => {
    expect(follow(split, "c")).toEqual({ ids: ["c", "b"], focus: 0 });
    expect(follow({ ids: ["a", "b"], focus: 1 }, "c")).toEqual({ ids: ["a", "c"], focus: 1 });
  });
});

describe("open beside", () => {
  it("puts the session on the right of the active one and focuses it", () => {
    expect(beside(null, "a", "b")).toEqual({ ids: ["a", "b"], focus: 1 });
    expect(beside(null, "a", "a")).toBeNull();
    expect(beside(null, null, "a")).toBeNull();
  });

  it("replaces the other pane of a split, or focuses a session already shown", () => {
    expect(beside(split, "a", "c")).toEqual({ ids: ["a", "c"], focus: 1 });
    expect(beside(split, "a", "b")).toEqual({ ids: ["a", "b"], focus: 1 });
  });
});

describe("deleted sessions", () => {
  it("closes the pane, and opens the survivor only when nothing is active", () => {
    expect(reconcile(split, new Set(["b"]), null)).toEqual({ split: null, open: "b" });
    expect(reconcile(split, new Set(["a"]), "a")).toEqual({ split: null, open: null });
    expect(reconcile(split, new Set(), null)).toEqual({ split: null, open: null });
    expect(reconcile(split, all, "b").split).toEqual({ ids: ["a", "b"], focus: 1 });
  });
});

describe("remembered", () => {
  it("round-trips, and ignores a damaged or doubled entry", () => {
    saveSplit({ ids: ["a", "b"], focus: 1 });
    expect(loadSplit()).toEqual({ ids: ["a", "b"], focus: 1 });
    for (const bad of ["nope", '{"ids":["a"]}', '{"ids":["a","a"]}', '{"ids":[1,2]}']) {
      localStorage.setItem("grok-desktop.terminal-split", bad);
      expect(loadSplit()).toBeNull();
    }
    saveSplit(null);
    expect(loadSplit()).toBeNull();
  });

  it("keeps the ratio usable", () => {
    expect([clampRatio(0.1), clampRatio(0.6), clampRatio(0.9), clampRatio(NaN)]).toEqual([0.25, 0.6, 0.75, 0.5]);
  });
});

it("hands a sidebar request to whoever owns the split", () => {
  const seen = vi.fn();
  const stop = onBeside(seen);
  requestBeside("a");
  stop();
  requestBeside("b");
  expect(seen.mock.calls).toEqual([["a"]]);
});
