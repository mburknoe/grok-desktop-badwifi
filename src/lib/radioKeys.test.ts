import { describe, expect, it } from "vitest";
import { nextRadioIndex } from "./radioKeys";

describe("nextRadioIndex", () => {
  it("wraps left and right", () => {
    expect(nextRadioIndex("ArrowRight", 3, 4)).toBe(0);
    expect(nextRadioIndex("ArrowLeft", 0, 4)).toBe(3);
  });
  it("moves by row in a grid and clamps", () => {
    expect(nextRadioIndex("ArrowDown", 1, 5, 3)).toBe(4);
    expect(nextRadioIndex("ArrowDown", 2, 5, 3)).toBe(4);
    expect(nextRadioIndex("ArrowUp", 4, 5, 3)).toBe(1);
    expect(nextRadioIndex("ArrowUp", 1, 5, 3)).toBe(0);
  });
  it("handles Home, End and other keys", () => {
    expect(nextRadioIndex("Home", 2, 4)).toBe(0);
    expect(nextRadioIndex("End", 0, 4)).toBe(3);
    expect(nextRadioIndex("a", 0, 4)).toBeNull();
    expect(nextRadioIndex("ArrowRight", 0, 0)).toBeNull();
  });
});
