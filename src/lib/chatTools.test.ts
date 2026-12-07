import { describe, expect, it } from "vitest";
import { stepZoom, zoomLabel } from "./chatTools";

describe("zoom steps", () => {
  it("moves one browser-style step and stops at the ends", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(2, 1)).toBe(2);
    expect(stepZoom(0.5, -1)).toBe(0.5);
    expect(stepZoom(1.25, 0)).toBe(1);
    expect(stepZoom(Number.NaN, 1)).toBe(1);
  });
  it("labels as a percent", () => {
    expect(zoomLabel(1.25)).toBe("Zoom 125%");
    expect(zoomLabel(0.67)).toBe("Zoom 67%");
  });
});
