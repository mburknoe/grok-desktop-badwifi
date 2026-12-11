// F-064: the handoff note and the diff counts it lists.
import { describe, expect, it } from "vitest";
import { editedFiles, handoffNote, NOTE_CAP } from "./handoff";
import { reduceUpdate, type Block } from "./protocol";
import { countLines } from "./toolChanges";

function transcript(updates: Record<string, unknown>[]): Block[] {
  const keys = { n: 0 };
  return updates.reduce<Block[]>((blocks, update) => reduceUpdate(blocks, update, keys).blocks, []);
}
const say = (sessionUpdate: string, text: string) => ({ sessionUpdate, content: { type: "text", text } });
const edit = (id: string, path: string, oldText: string, newText: string, status = "completed") => [
  { sessionUpdate: "tool_call", toolCallId: id, kind: "edit", rawInput: { file_path: path }, content: [{ type: "diff", path, oldText, newText }] },
  // The finishing update carries no diff: the one already seen stays.
  { sessionUpdate: "tool_call_update", toolCallId: id, status },
];

const blocks = transcript([
  say("user_message_chunk", "The retry test is flaky. Fix it."),
  say("agent_message_chunk", "Looking."),
  ...edit("1", "/w/app/src/a.ts", "one\ntwo\nthree\n", "one\n2\nthree\nfour\n"),
  ...edit("2", "/w/app/src/a.ts", "", "x\n"),
  ...edit("3", "/w/app/src/denied.ts", "", "x\n", "failed"),
  { sessionUpdate: "tool_call", toolCallId: "4", kind: "edit", status: "completed", rawInput: { path: "/other/b.ts" } },
  { sessionUpdate: "tool_call", toolCallId: "5", kind: "read", status: "completed", rawInput: { path: "/w/app/read.ts" } },
  say("user_message_chunk", "and the docs?"),
  say("agent_message_chunk", "Fixed the timers and updated the docs."),
]);

describe("handoff note", () => {
  it("carries the goal, the last answer, edited files, folder and branch", () => {
    const note = handoffNote({ blocks, cwd: "/w/app" }, "Claude Code", "fix/retry");
    expect(note.split("\n")[0]).toBe("Handoff from Claude Code: The retry test is flaky. Fix it.");
    expect(note).toContain("Goal:\nThe retry test is flaky. Fix it.");
    expect(note).toContain("Last answer from Claude Code:\nFixed the timers and updated the docs.");
    expect(note).not.toContain("Looking.");
    expect(note).toContain("Files edited:\n- src/a.ts (+3 −1)\n- /other/b.ts\n");
    expect(note).not.toContain("denied.ts");
    expect(note).not.toContain("read.ts");
    expect(note).toContain("Folder: /w/app\nGit branch: fix/retry");
    expect(note.endsWith("Continue from here.")).toBe(true);
  });

  it("keeps the first goal when a note is handed on", () => {
    const note = handoffNote({ blocks, cwd: "/w/app" }, "Claude Code");
    const next = transcript([say("user_message_chunk", note), say("agent_message_chunk", "Done too.")]);
    const second = handoffNote({ blocks: next, cwd: "/w/app" }, "Codex CLI");
    expect(second).toContain("Goal:\nThe retry test is flaky. Fix it.\n\nLast answer from Codex CLI:\nDone too.");
    expect(second).not.toContain("Claude Code");
  });

  it("scrubs the line that names a secret and keeps the rest", () => {
    const secret: Block[] = [
      { key: "1", kind: "user", text: "Fix login.\nUse authorization: Bearer abc123" },
      { key: "2", kind: "agent", text: "Read auth.json\nIt works now." },
    ];
    const note = handoffNote({ blocks: secret, cwd: "/w" }, "Grok Build");
    expect(note).not.toMatch(/abc123|auth\.json/);
    expect(note).toContain("Fix login.\n[redacted]");
    expect(note).toContain("[redacted]\nIt works now.");
  });

  it("stays under the cap with a long goal, answer and file list", () => {
    const long = transcript([
      say("user_message_chunk", "goal ".repeat(3_000)),
      ...Array.from({ length: 200 }, (_, i) => edit(`e${i}`, `/w/src/some/long/folder/file-${i}.ts`, "", "x\n")).flat(),
      say("agent_message_chunk", `START ${"answer ".repeat(2_000)} THE END`),
    ]);
    const note = handoffNote({ blocks: long, cwd: "/w" }, "Claude Code");
    expect(note.length).toBeLessThanOrEqual(NOTE_CAP);
    expect(note).toContain("THE END");
    expect(note).toMatch(/- and \d+ more/);
    expect(note.endsWith("Continue from here.")).toBe(true);
  });

  it("leaves out what the transcript does not have", () => {
    const note = handoffNote({ blocks: [], cwd: "/w" }, "Claude Code");
    expect(note).toBe("Handoff from Claude Code\n\nFolder: /w\n\nContinue from here.");
    expect(editedFiles([])).toEqual([]);
  });
});

describe("diff line counts", () => {
  it("counts only what changed", () => {
    expect(countLines("a\nb\nc\n", "a\nc\n")).toEqual({ added: 0, removed: 1 });
    expect(countLines("", "a\nb")).toEqual({ added: 2, removed: 0 });
    expect(countLines("a\nb", "a\nb")).toEqual({ added: 0, removed: 0 });
  });

  it("gives up on very large rewrites instead of guessing", () => {
    const big = (p: string) => Array.from({ length: 3_000 }, (_, i) => `${p}${i}`).join("\n");
    expect(countLines(big("a"), big("b"))).toEqual({ added: null, removed: null });
  });
});
