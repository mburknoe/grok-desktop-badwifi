import { describe, expect, it } from "vitest";

import { complete, parseCommands, rankCommands, rankFiles, stripLinkEcho, triggerAt } from "./commands";
import { applyTranscript, type HubEvent } from "./events";
import { mergeReplay, type Session } from "./session";

const update = {
  sessionUpdate: "available_commands_update",
  availableCommands: [
    { name: "compact", description: "Free up context", input: { hint: "what to keep" } },
    { name: "/review", description: "Review\nthe diff" },
    { name: "bad name" },
    { name: "compact" },
    {},
  ],
};

const event = (kind: string, data: Record<string, unknown>): HubEvent => ({ v: 1, seq: 1, ts: 0, session: "s", kind, data });
const session = { id: "s", blocks: [], keys: 0, title: "t", config: [] } as unknown as Session;

describe("the command store", () => {
  it("keeps name, description and hint, and nothing for other updates", () => {
    expect(parseCommands(update)).toEqual([
      { name: "compact", description: "Free up context", hint: "what to keep" },
      { name: "review", description: "Review the diff", hint: "" },
    ]);
    expect(parseCommands({ sessionUpdate: "plan" })).toBeNull();
  });

  it("is filled from the hub's events, also during a load, and cleared by a new start", () => {
    const filled = applyTranscript(session, event("session.update", { type: "update", update, replay: true }), new Map());
    expect(filled.session.commands?.map((c) => c.name)).toEqual(["compact", "review"]);
    expect(filled.session.blocks).toEqual([]);
    const restarted = applyTranscript(filled.session, event("session.state", { state: "starting" }), new Map());
    expect(restarted.session.commands).toEqual([]);
  });
});

describe("triggers and completion", () => {
  it("takes / only at the start and @ at the start of any word", () => {
    expect(triggerAt("/co", 3)).toEqual({ kind: "command", from: 0, query: "co" });
    expect(triggerAt("run /co", 7)).toBeNull();
    expect(triggerAt("/compact now", 12)).toBeNull();
    expect(triggerAt("see @src/er", 11)).toEqual({ kind: "file", from: 4, query: "src/er" });
    expect(triggerAt("me@example", 10)).toBeNull();
    expect(triggerAt("@a b", 4)).toBeNull();
  });

  it("puts the choice in, quoting a path with spaces", () => {
    expect(complete("/co", 3, triggerAt("/co", 3)!, "compact")).toEqual({ text: "/compact ", caret: 9 });
    expect(complete("see @er please", 7, triggerAt("see @er please", 7)!, "src/errors.ts").text).toBe(
      "see @src/errors.ts please",
    );
    expect(complete("@my", 3, triggerAt("@my", 3)!, "my file.md").text).toBe('@"my file.md" ');
  });

  it("ranks a file's name above its folders", () => {
    const files = ["errors/index.ts", "src/api/errors.ts", "src/other.ts"];
    expect(rankFiles(files, "errors")).toEqual(["src/api/errors.ts", "errors/index.ts"]);
    expect(rankFiles(files, "")).toEqual(files);
    expect(rankCommands(parseCommands(update)!, "rev").map((c) => c.name)).toEqual(["review"]);
  });
});

describe("a replayed prompt", () => {
  it("loses the links an agent added for its mentions, and only those", () => {
    expect(stripLinkEcho("fix @a.ts[@a.ts](file:///r/a.ts)")).toBe("fix @a.ts");
    expect(stripLinkEcho("[@a.ts](file:///r/a.ts)")).toBe("[@a.ts](file:///r/a.ts)");
    const merged = mergeReplay([], [{ key: "u1", kind: "user", text: "fix @a.ts\n[@a.ts](file:///r/(1)/a.ts)" }]);
    expect(merged[0]).toMatchObject({ text: "fix @a.ts" });
  });
});
