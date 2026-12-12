import { describe, expect, it } from "vitest";
import { codeParts, planProgress } from "./plan";
import { reduceUpdate, type Block } from "./protocol";

const plan = (...entries: [string, string][]) => ({
  sessionUpdate: "plan",
  entries: entries.map(([content, status]) => ({ content, status, priority: "medium" })),
});

function apply(updates: unknown[], start: Block[] = []): Block[] {
  const keys = { n: start.length };
  return updates.reduce<Block[]>((blocks, update) => reduceUpdate(blocks, update, keys).blocks, start);
}

describe("plan updates", () => {
  it("keeps entries as data, with the joined text beside them", () => {
    const [block] = apply([plan(["Read", "completed"], ["Write", "in_progress"], ["Test", "someday"])]);
    expect(block).toMatchObject({
      kind: "plan",
      text: "completed Read\nin_progress Write\nsomeday Test",
      entries: [
        { content: "Read", status: "completed", priority: "medium" },
        { content: "Write", status: "in_progress", priority: "medium" },
        { content: "Test", status: "pending", priority: "medium" },
      ],
    });
  });

  it("updates in place, and an empty plan takes the card away", () => {
    const first = apply([plan(["Read", "pending"])]);
    const next = apply([plan(["Read", "completed"], ["Write", "pending"])], first);
    expect(next).toHaveLength(1);
    expect(next[0].key).toBe(first[0].key);
    expect(planProgress(next)).toEqual({ done: 1, total: 2 });
    expect(apply([plan()], next)).toEqual([]);
  });

  it("leaves a plan from before a continued session as it was", () => {
    const old = apply([plan(["Old", "completed"])]);
    const blocks = apply([plan(["New", "pending"])], [...old, { key: "cont2", kind: "status", text: "Continued" }]);
    expect(blocks.map((block) => block.kind)).toEqual(["plan", "status", "plan"]);
    expect(blocks[0]).toEqual(old[0]);
    expect(planProgress(blocks)).toEqual({ done: 0, total: 1 });
  });

  it("hides secrets, and counts nothing for a block saved as text", () => {
    const [block] = apply([plan(["cat auth.json", "pending"])]);
    expect(block.kind === "plan" && block.entries?.[0].content).toBe("[redacted]");
    expect(planProgress([{ key: "b1", kind: "plan", text: "pending Read" }])).toBeNull();
  });
});

it("splits code names out of an entry", () => {
  expect(codeParts("Add `limit` param")).toEqual([
    { text: "Add ", code: false },
    { text: "limit", code: true },
    { text: " param", code: false },
  ]);
});
