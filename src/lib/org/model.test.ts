import { describe, expect, it } from "vitest";
import { emptyStore, renameItem, syncTerminal } from "./model";

function loneSurrogate(text: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);
}

describe("#186 rename clamp keeps emoji whole", () => {
  const base = () =>
    syncTerminal(emptyStore(), [{ id: "t1", title: "Session" }], "2026-12-25T00:00:00Z");

  it("does not split an emoji on the 200 code point boundary", () => {
    const next = base();
    const id = next.items[0].id;
    const renamed = renameItem(next, id, "a".repeat(199) + "\u{1F680}" + "tail");
    const title = renamed.items[0].customTitle ?? "";
    expect(loneSurrogate(title)).toBe(false);
    expect(Array.from(title)).toHaveLength(200);
    expect(title.endsWith("\u{1F680}")).toBe(true);
    expect(() => JSON.parse(JSON.stringify({ title }))).not.toThrow();
  });

  it("still clamps a long ASCII name to 200", () => {
    const next = base();
    const renamed = renameItem(next, next.items[0].id, "b".repeat(250));
    expect(renamed.items[0].customTitle).toBe("b".repeat(200));
  });
});
