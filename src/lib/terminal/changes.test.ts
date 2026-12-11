import { describe, expect, it } from "vitest";
import { collectChanges, formatComments, relPath, revertHunk, reverseEdits, turnSummaries } from "./changes";
import { diffTexts, segments } from "./diff";
import { reduceUpdate, type Block } from "./protocol";
import { resolveFile, revertWarning } from "./review.svelte";

const diff = (path: string, oldText: string | null, newText: string) => ({ type: "diff", path, oldText, newText });

function run(updates: object[], start: Block[] = []): Block[] {
  const keys = { n: start.length };
  return updates.reduce<Block[]>((blocks, update) => reduceUpdate(blocks, update, keys).blocks, start);
}

const call = (toolCallId: string, status: string, content: unknown[] = [], extra: object = {}) => ({
  sessionUpdate: "tool_call",
  toolCallId,
  kind: "edit",
  status,
  content,
  ...extra,
});
const prompt = (text: string) => ({ sessionUpdate: "user_message_chunk", content: { type: "text", text } });

describe("collecting changes", () => {
  const blocks = run([
    prompt("one"),
    call("a", "completed", [diff("/w/src/a.ts", "x\n", "y\nz\n")]),
    call("b", "failed", [diff("/w/denied.ts", "x", "y")]),
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "done" } },
    prompt("two"),
    call("c", "pending", [diff("/w/src/a.ts", "z", "q")]),
    call("d", "completed", [], { locations: [{ path: "/w/b.ts" }] }),
  ]);

  it("lists each file once, without failed calls, and only finished edits", () => {
    const files = collectChanges(blocks, "/w");
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", "b.ts"]);
    expect(files[0]).toMatchObject({ added: 3, removed: 2, writing: true, outside: false });
    expect(files[0].edits).toHaveLength(1);
    expect(files[1]).toMatchObject({ added: null, edits: [], writing: false });
  });

  it("sums each turn under its last block", () => {
    const turns = [...turnSummaries(blocks, "/w")];
    expect(turns.map(([key, s]) => [key, s.files, s.added, s.removed])).toEqual([
      [blocks[3].key, 1, 2, 1],
      [blocks[blocks.length - 1].key, 2, 1, 1],
    ]);
  });

  it("takes the diff and kind from either the call or its update", () => {
    const later = run([
      call("a", "pending"),
      { sessionUpdate: "tool_call_update", toolCallId: "a", status: "completed", content: [diff("/w/n.ts", null, "n\n")], locations: [{ path: "/w/n.ts" }] },
    ]);
    expect(collectChanges(later, "/w")).toMatchObject([{ path: "n.ts", added: 1, edits: [{ oldText: null }] }]);
  });

  it("marks paths outside the folder", () => {
    expect(relPath("/w", "/w/a/b")).toEqual({ path: "a/b", outside: false });
    expect(relPath("C:\\w", "C:\\w\\a")).toEqual({ path: "a", outside: false });
    expect(relPath("/w", "/wx/a").outside).toBe(true);
    expect(relPath("/w", "../a").outside).toBe(true);
  });
});

describe("undoing the recorded edits", () => {
  const edit = (oldText: string | null, newText: string) => ({ path: "a", oldText, newText });

  it("restores whole files and snippets, newest first", () => {
    expect(reverseEdits("c\n", [edit("a\n", "b\n"), edit("b\n", "c\n")])).toEqual({ ok: true, original: "a\n" });
    expect(reverseEdits("1\nTWO\n3\n", [edit("two", "TWO")])).toEqual({ ok: true, original: "1\ntwo\n3\n" });
    expect(reverseEdits("new\n", [edit(null, "new\n")])).toEqual({ ok: true, original: null });
    expect(reverseEdits(null, [edit("gone\n", "")])).toEqual({ ok: true, original: "gone\n" });
    expect(reverseEdits("x\r\nB\r\n", [edit("x\nb\n", "x\nB\n")])).toEqual({ ok: true, original: "x\r\nb\r\n" });
  });

  it("refuses when it cannot place an edit exactly", () => {
    expect(reverseEdits("other", [edit("a", "b-edit")])).toEqual({ ok: false });
    expect(reverseEdits("dup dup", [edit("a", "dup")])).toEqual({ ok: false });
    expect(reverseEdits("[redacted]", [edit("a", "[redacted]")])).toEqual({ ok: false });
    expect(reverseEdits("changed", [edit(null, "new")])).toEqual({ ok: false });
  });

  const entry = (...edits: ReturnType<typeof edit>[]) => ({
    path: "a", outside: false, edits, added: 1, removed: 1, writing: false, version: 2,
  });

  it("prefers the recorded text to git, and falls back to it", () => {
    const read = { content: "new", git: "committed", tracked: true };
    expect(resolveFile(entry(edit("mine", "new")), read)).toMatchObject({ source: "session", original: "mine" });
    // "New file" for a tracked one is an overwrite.
    expect(resolveFile(entry(edit(null, "new")), read)).toMatchObject({ source: "git", original: "committed" });
    const moved = { ...read, content: "typed over" };
    expect(resolveFile(entry(edit("mine", "new")), moved)).toMatchObject({ source: "git" });
    const stale = resolveFile(entry(edit("mine", "new")), moved, { original: "mine" });
    expect(stale).toMatchObject({ source: "session", original: "mine", stale: true });
    expect(revertWarning("a", stale)).toContain("lost");
    expect(resolveFile(entry(edit("mine", "new")), { ...moved, git: null, tracked: false }).source).toBe("none");
    expect(resolveFile(entry(), read).source).toBe("git");
  });
});

it("reverts one hunk and leaves the others", () => {
  const original = Array.from({ length: 20 }, (_, i) => `l${i}\n`).join("");
  const current = original.replace("l1\n", "L1\nextra\n").replace("l18\n", "L18\n");
  const hunks = segments(diffTexts(original, current).lines).flatMap((s) => (s.kind === "hunk" ? [s] : []));
  expect(hunks).toHaveLength(2);
  expect(revertHunk(original, current, hunks[0].lines)).toBe(original.replace("l18\n", "L18\n"));
  expect(revertHunk(original, current, hunks[1].lines)).toBe(original.replace("l1\n", "L1\nextra\n"));
  // The missing final newline comes back too.
  const tail = segments(diffTexts("a\nb", "a\nB\n").lines)[0];
  expect(revertHunk("a\nb", "a\nB\n", tail.lines)).toBe("a\nb");
});

it("writes comments as one prompt, in file and line order", () => {
  expect(
    formatComments([
      { path: "b.ts", line: 3, removed: false, text: "two\nlines" },
      { path: "a.ts", line: 9, removed: true, text: " keep this " },
    ]),
  ).toBe("Review comments on your changes:\n\na.ts:9 (removed line): keep this\nb.ts:3: two\n  lines");
});
