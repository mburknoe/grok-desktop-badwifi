import { describe, expect, it } from "vitest";
import { sameMap } from "./sameMap";

describe("sameMap", () => {
  it("compares keys and values, not identity", () => {
    expect(sameMap({}, {})).toBe(true);
    expect(sameMap({ a: "x", b: "y" }, { b: "y", a: "x" })).toBe(true);
    expect(sameMap({ a: "x" }, { a: "z" })).toBe(false);
    expect(sameMap({ a: "x" }, { a: "x", b: "y" })).toBe(false);
    expect(sameMap({ a: "x" }, { b: "x" })).toBe(false);
  });
});
