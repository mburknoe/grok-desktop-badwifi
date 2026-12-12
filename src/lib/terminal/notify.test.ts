import { beforeEach, describe, expect, it } from "vitest";
import {
  evaluate,
  isMuted,
  noticeLine,
  notifyOn,
  setMuted,
  setNotifyOn,
  type Memory,
  type Subject,
} from "./notify";
import type { Block } from "./protocol";

const idle: Subject = { id: "a", phase: "ready", status: "idle", pending: [] };
const busy: Subject = { ...idle, phase: "busy", status: "working" };
const asking: Subject = { ...busy, status: "needs", pending: ["p:1"] };

/** The kinds each step produced, feeding the states through in order. */
function run(...states: Subject[]): string[][] {
  let memory: Memory = new Map();
  return states.map((state) => {
    const result = evaluate(memory, [state]);
    memory = result.memory;
    return result.events.map((event) => event.kind);
  });
}

describe("which changes notify", () => {
  it("a permission, then the end of the turn", () => {
    expect(run(idle, busy, asking, busy, idle)).toEqual([[], [], ["needs"], [], ["done"]]);
  });

  it("a turn that ends out of view is one done", () => {
    const done: Subject = { ...idle, status: "done" };
    expect(run(busy, done, done)).toEqual([[], ["done"], []]);
  });

  it("says each question once, and a second one again", () => {
    const second: Subject = { ...asking, pending: ["p:2"] };
    expect(run(busy, asking, asking, second, second)).toEqual([[], ["needs"], [], ["needs"], []]);
  });

  it("an error, once", () => {
    const crashed: Subject = { ...idle, phase: "ended", status: "error" };
    expect(run(busy, crashed, crashed)).toEqual([[], ["error"], []]);
  });

  it("says nothing about sessions seen for the first time (a replayed log)", () => {
    expect(run(asking)).toEqual([[]]);
    expect(run({ ...idle, status: "done" })).toEqual([[]]);
    expect(run({ ...idle, phase: "error", status: "error" })).toEqual([[]]);
  });

  it("says nothing for a loaded or ended session, or an answered ask on an idle one", () => {
    const starting: Subject = { ...idle, phase: "starting", status: "working" };
    expect(run(starting, idle)).toEqual([[], []]);
    expect(run(idle, { ...idle, phase: "ended" })).toEqual([[], []]);
    const ask: Subject = { ...idle, status: "needs", pending: ["a:1"] };
    expect(run(idle, ask, idle)).toEqual([[], ["needs"], []]);
  });
});

describe("the one line", () => {
  const blocks: Block[] = [
    { key: "u1", kind: "user", text: "go" },
    { key: "t1", kind: "tool", tool: { id: "t", title: "Run", status: "completed", output: "TOOL OUTPUT" } as never },
    { key: "a1", kind: "agent", text: "\n## **Done.** Tests pass.\nMore." },
  ];

  it("is the first line of the answer, never tool output", () => {
    expect(noticeLine("done", { blocks, note: "" })).toBe("Done. Tests pass.");
    expect(noticeLine("done", { blocks: blocks.slice(0, 2), note: "" })).toBe("Finished");
  });

  it("does not reach into an earlier turn", () => {
    const next: Block[] = [...blocks, { key: "u2", kind: "user", text: "again" }];
    expect(noticeLine("done", { blocks: next, note: "" })).toBe("Finished");
  });

  it("is scrubbed and bounded", () => {
    expect(noticeLine("needs", { blocks: [], note: "" }, "curl -H 'Authorization: Bearer abc'")).toBe("[redacted]");
    const secret: Block[] = [{ key: "a", kind: "agent", text: "Here it is\naccess_token=abc" }];
    expect(noticeLine("done", { blocks: secret, note: "" })).toBe("[redacted]");
    expect(noticeLine("needs", { blocks: [], note: "" }, "x".repeat(500))).toHaveLength(161);
  });
});

describe("the switches", () => {
  beforeEach(() => localStorage.clear());

  it("is on until turned off, and mutes per session", () => {
    expect(notifyOn()).toBe(true);
    setNotifyOn(false);
    expect(notifyOn()).toBe(false);
    setMuted("a", true);
    expect(isMuted("a")).toBe(true);
    expect(isMuted("b")).toBe(false);
    setMuted("a", false);
    expect(isMuted("a")).toBe(false);
  });
});
