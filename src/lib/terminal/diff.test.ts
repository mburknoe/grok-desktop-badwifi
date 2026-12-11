import { describe, expect, it } from "vitest";
import { diffTexts, MAX_DIFF_LINES, offsetDiff, segments, type Diff } from "./diff";

const show = (diff: Diff) =>
  diff.lines.map((l) => `${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.old ?? "."}:${l.new ?? "."} ${l.text}`);
const numbered = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);

describe("diffTexts", () => {
  it("adds", () => {
    expect(show(diffTexts("a\nc\n", "a\nb\nc\n"))).toEqual([" 1:1 a", "+.:2 b", " 2:3 c"]);
  });
  it("deletes", () => {
    expect(show(diffTexts("a\nb\nc", "a\nc"))).toEqual([" 1:1 a", "-2:. b", " 3:2 c"]);
  });
  it("replaces, removed lines first", () => {
    expect(show(diffTexts("a\nb\nc\nd", "a\nx\ny\nd"))).toEqual([
      " 1:1 a", "-2:. b", "-3:. c", "+.:2 x", "+.:3 y", " 4:4 d",
    ]);
  });
  it("handles empty and new files", () => {
    expect(diffTexts("", "")).toMatchObject({ lines: [], added: 0, removed: 0, eofOnly: false });
    expect(show(diffTexts(null, "a\nb\n"))).toEqual(["+.:1 a", "+.:2 b"]);
    expect(show(diffTexts("a\n", ""))).toEqual(["-1:. a"]);
  });
  it("says when only the final newline changed", () => {
    expect(diffTexts("a", "a\n")).toMatchObject({ added: 0, removed: 0, eofOnly: true });
  });
  it("rebuilds both sides of scattered edits", () => {
    const a = numbered(300);
    const b = a.filter((_, i) => i % 17 !== 3).flatMap((line, i) => (i % 23 === 5 ? [line, "new"] : [line]));
    const diff = diffTexts(a.join("\n"), b.join("\n"));
    expect(diff.lines.filter((l) => l.type !== "add").map((l) => l.text)).toEqual(a);
    expect(diff.lines.filter((l) => l.type !== "del").map((l) => l.text)).toEqual(b);
    expect(diff.removed).toBe(a.filter((_, i) => i % 17 === 3).length);
    expect(diff.added).toBe(b.filter((l) => l === "new").length);
  });
  it("stays correct past the edit cap", () => {
    const diff = diffTexts(numbered(3000).join("\n"), numbered(3000).map((l) => `x ${l}`).join("\n"));
    expect(diff).toMatchObject({ added: 3000, removed: 3000, truncated: false });
  });
  it("caps a large file and says so", () => {
    const diff = diffTexts(null, numbered(MAX_DIFF_LINES + 5).join("\n"));
    expect(diff.truncated).toBe(true);
    expect(diff.added).toBe(MAX_DIFF_LINES);
  });
});

describe("segments", () => {
  it("makes hunks with headers and collapses unchanged runs", () => {
    const a = numbered(40);
    const b = a.slice();
    b[9] = "changed";
    b.splice(30, 0, "inserted");
    const parts = segments(diffTexts(a.join("\n"), b.join("\n")).lines);
    expect(parts.map((p) => (p.kind === "hunk" ? p.header : p.lines.length))).toEqual([
      6, "@@ -7,7 +7,7 @@", 14, "@@ -28,6 +28,7 @@", 7,
    ]);
  });
  it("numbers a new file like git", () => {
    const [hunk] = segments(diffTexts(null, "a\nb").lines);
    expect(hunk).toMatchObject({ header: "@@ -0,0 +1,2 @@" });
  });
  it("offsets numbers to where a snippet starts", () => {
    const [hunk] = segments(offsetDiff(diffTexts("a\nb", "a\nc"), 41).lines, 3, 41);
    expect(hunk).toMatchObject({ header: "@@ -41,2 +41,2 @@" });
  });
});
