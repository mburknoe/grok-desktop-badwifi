import { describe, expect, it } from "vitest";
import { applyTranscript, type HubEvent } from "./events";
import { usageFromValue, type Block } from "./protocol";
import type { Session } from "./session";
import { contextMeter, mergeUsage } from "./usage";

const session = (extra: Partial<Session> = {}) =>
  ({ id: "s", blocks: [], keys: 1, title: "t", usage: null, ...extra }) as unknown as Session;
const event = (data: Record<string, unknown>): HubEvent => ({ v: 1, seq: 1, ts: 0, session: "s", kind: "session.update", data });
const feed = (from: Session, ...data: Record<string, unknown>[]) =>
  data.reduce((current, one) => applyTranscript(current, event(one), new Map()).session, from);
const update = (body: Record<string, unknown>) => ({ type: "update", update: body });
const context = (used: number, size: number) => update({ sessionUpdate: "usage_update", used, size });
const result = (inputTokens: number) => ({ type: "result", result: { stopReason: "end_turn", usage: { inputTokens, outputTokens: 5 } } });
const lines = (blocks: Block[]) => blocks.map((block) => (block.kind === "status" ? block.text : block.kind));

describe("per-session usage", () => {
  it("keeps the context figures and the turn's tokens side by side", () => {
    const after = feed(
      session(),
      context(100, 1000),
      update({ sessionUpdate: "usage_update", used: 200, size: 1000, cost: { amount: 0.5, currency: "USD" } }),
      result(7),
    );
    expect(after.usage).toMatchObject({ used: 200, size: 1000, inputTokens: 7, outputTokens: 5, cost: { amount: 0.5, currency: "USD" } });
    expect(feed(after, context(300, 1000)).usage).toMatchObject({ used: 300, inputTokens: 7 });
  });

  it("does not mix the token counts of two turns", () => {
    const one = usageFromValue({ usage: { inputTokens: 1, reasoningTokens: 9 } })!;
    const two = usageFromValue({ usage: { inputTokens: 2 } })!;
    expect(mergeUsage(one, two)).toMatchObject({ inputTokens: 2, reasoningTokens: null });
  });

  it("forgets the old context when a new agent session continues", () => {
    const old = feed(session({ blocks: [{ key: "u1", kind: "user", text: "hi" }] }), context(900, 1000));
    expect(feed(old, { type: "continued" }).usage).toBeNull();
  });

  it("ignores a cost it cannot read", () => {
    expect(usageFromValue({ sessionUpdate: "usage_update", cost: { amount: "1", currency: "USD" } })).toBeNull();
  });
});

describe("context meter", () => {
  const meter = (used: number | null, size: number | null) =>
    contextMeter({ ...usageFromValue({ usage: { inputTokens: 1 } })!, used, size });

  it("needs both figures", () => {
    expect(contextMeter(null)).toBeNull();
    expect(meter(10, null)).toBeNull();
    expect(meter(null, 100)).toBeNull();
    expect(meter(10, 0)).toBeNull();
    expect(meter(0, 100)?.percent).toBe(0);
  });

  it("warns from 80% and turns danger from 95%", () => {
    expect(meter(79, 100)?.level).toBe("ok");
    expect(meter(80, 100)?.level).toBe("warn");
    expect(meter(94, 100)?.level).toBe("warn");
    expect(meter(95, 100)?.level).toBe("danger");
    expect(meter(68_000, 200_000)?.percent).toBe(34);
  });
});

describe("compaction notices", () => {
  const compaction = (status: string, extra: Record<string, unknown> = {}) =>
    update({ sessionUpdate: "compaction_update", compactionId: "c1", status, ...extra });

  it("is one status line that follows the compaction", () => {
    const started = feed(session(), compaction("in_progress"));
    expect(lines(started.blocks)).toEqual(["Compacting the context…"]);
    expect(lines(feed(started, compaction("completed")).blocks)).toEqual(["Context compacted."]);
    expect(lines(feed(started, compaction("failed", { error: "too short" })).blocks)).toEqual(["Compaction failed: too short"]);
    expect(feed(started, compaction("_other")).blocks).toEqual(started.blocks);
  });

  it("keeps the earlier line when a continued session reuses the id", () => {
    const old = feed(session(), compaction("completed"), { type: "continued" }, compaction("in_progress"), compaction("completed"));
    expect(lines(old.blocks).filter((line) => line === "Context compacted.")).toHaveLength(2);
  });

  it("shows grok's own auto-compact notification", () => {
    const after = feed(session(), { type: "notification", params: { update: { sessionUpdate: "auto_compact_completed" } } });
    expect(lines(after.blocks)).toEqual(["Context compacted."]);
  });
});
