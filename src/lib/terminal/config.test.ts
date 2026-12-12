import { describe, expect, it } from "vitest";
import { byCategory, currentName, inDanger, nextValue, parseConfig } from "./config";
import { applyTranscript, type HubEvent } from "./events";
import { serializeSessions, type Session } from "./session";

const mode = (currentValue: string) => ({
  id: "mode",
  name: "Mode",
  category: "mode",
  type: "select",
  currentValue,
  options: [
    { value: "default", name: "Manual", description: "Asks first" },
    { value: "plan", name: "Plan" },
    { value: "bypassPermissions", name: "Bypass" },
  ],
});

const model = {
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: "b",
  options: [
    { group: "g1", name: "One", options: [{ value: "a", name: "A" }] },
    { group: "g2", name: "Two", options: [{ value: "b", name: "B" }] },
  ],
};

describe("parseConfig", () => {
  it("keeps the agent's order, groups and words", () => {
    const options = parseConfig([model, mode("plan"), { id: "web", name: "Web", type: "boolean", currentValue: true }]);
    expect(options.map((o) => o.id)).toEqual(["model", "mode", "web"]);
    expect(options[0].type === "select" && options[0].groups.map((g) => g.name)).toEqual(["One", "Two"]);
    expect(options.map(currentName)).toEqual(["B", "Plan", "On"]);
    expect(byCategory(options, "mode")?.id).toBe("mode");
    expect(byCategory(options, "speed")).toBeNull();
  });

  it("ignores what it cannot render", () => {
    expect(parseConfig(undefined)).toEqual([]);
    expect(
      parseConfig([
        null,
        { id: "x", type: "slider", currentValue: 3 },
        { id: "empty", type: "select", currentValue: "a", options: [] },
        { id: "nocurrent", type: "select", options: [{ value: "a" }] },
        { type: "boolean", currentValue: true },
      ]),
    ).toEqual([]);
  });

  it("cycles modes and marks the ones that act without asking", () => {
    const at = (value: string) => parseConfig([mode(value)])[0];
    expect(nextValue(at("default"))).toBe("plan");
    expect(nextValue(at("bypassPermissions"))).toBe("default");
    expect([inDanger(at("default")), inDanger(at("bypassPermissions"))]).toEqual([false, true]);
    for (const name of ["YOLO", "Full access", "full-access"]) {
      expect(inDanger(parseConfig([{ ...mode("m"), options: [{ value: "m", name }] }])[0])).toBe(true);
    }
    // Only a mode is coloured.
    expect(inDanger(parseConfig([{ ...mode("bypassPermissions"), category: "model" }])[0])).toBe(false);
  });
});

describe("config events", () => {
  const session = { id: "a", blocks: [], keys: 1 } as unknown as Session;
  const apply = (current: Session, kind: string, data: Record<string, unknown>) =>
    applyTranscript(current, { v: 1, seq: 1, ts: 0, session: "a", kind, data } as HubEvent, new Map()).session;

  it("sets the options, clears them for a new process, and never saves them", () => {
    const set = apply(session, "session.update", { type: "config", options: [mode("plan")] });
    expect(set.config?.map(currentName)).toEqual(["Plan"]);
    expect(apply(set, "session.state", { state: "ready" }).config).toHaveLength(1);
    expect(apply(set, "session.state", { state: "starting" }).config).toEqual([]);
    expect(serializeSessions([{ ...set, procId: null }], null)).not.toContain("Manual");
  });
});
