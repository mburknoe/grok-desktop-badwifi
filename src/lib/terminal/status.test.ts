import { describe, expect, it } from "vitest";
import { buildRows, defaultFlags, type TreeItem } from "../sidebarNav";
import { byAttention, statusOf, statusesOf, type Status } from "./status";

describe("statusOf", () => {
  it("reads the phase, then the flags", () => {
    expect(statusOf({ phase: "busy" })).toBe("working");
    expect(statusOf({ phase: "starting", unseen: true })).toBe("working");
    expect(statusOf({ phase: "error", unseen: true })).toBe("error");
    expect(statusOf({ phase: "ended", crashed: true })).toBe("error");
    expect(statusOf({ phase: "ended" })).toBe("idle");
    expect(statusOf({ phase: "saved", unseen: true })).toBe("done");
    expect(statusOf({ phase: "ready" })).toBe("idle");
  });

  it("puts a waiting question above everything", () => {
    expect(statusOf({ phase: "busy" }, { permission: true })).toBe("needs");
    expect(statusOf({ phase: "saved" }, { ask: true })).toBe("needs");
    expect(statusesOf([{ id: "a", phase: "busy" }, { id: "b", phase: "ready" }], { a: null }, [{ to: { id: "b" } }])).toEqual({
      a: "working",
      b: "needs",
    });
  });
});

describe("order", () => {
  it("sorts needs, then running, then the rest as they were", () => {
    const status: Record<string, Status> = { a: "done", b: "working", c: "needs", d: "error" };
    expect(byAttention(["a", "b", "c", "d"], (id) => status[id])).toEqual(["c", "b", "a", "d"]);
  });

  const session = (id: string): TreeItem => ({ id, title: id, kind: "terminal" });
  const listed = (sessionStatus?: Record<string, Status>) =>
    buildRows({ pinned: [session("p")], folders: [], recent: [session("a"), session("b")], sessionStatus }, defaultFlags())
      .filter((row) => row.kind === "item")
      .map((row) => [row.itemId, row.heading?.label]);

  it("lists them under labels in the sidebar", () => {
    expect(listed({ a: "working", b: "needs" })).toEqual([["b", "Needs you"], ["a", "Running"], ["p", "Recent"]]);
  });

  it("draws no label when nothing needs you or runs", () => {
    expect(listed({ a: "done" })).toEqual([["p", undefined], ["a", undefined], ["b", undefined]]);
    expect(listed()).toEqual([["p", undefined], ["a", undefined], ["b", undefined]]);
  });
});
