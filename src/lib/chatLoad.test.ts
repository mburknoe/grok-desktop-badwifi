import { describe, expect, it } from "vitest";
import { offlineCopy, parseLoadState, retryDelay, showOffline } from "./chatLoad";

describe("chat load state", () => {
  it("accepts only known states", () => {
    expect(parseLoadState("failed")).toBe("failed");
    expect(parseLoadState("ready")).toBe("ready");
    expect(parseLoadState("nope")).toBeNull();
    expect(parseLoadState(3)).toBeNull();
  });

  it("keeps the pane up on a first load and hides it after a problem", () => {
    expect(showOffline("loading", false)).toBe(false);
    expect(showOffline("ready", true)).toBe(false);
    expect(showOffline("slow", false)).toBe(true);
    expect(showOffline("failed", false)).toBe(true);
    expect(showOffline("loading", true)).toBe(true);
  });

  it("says something plain for each problem", () => {
    expect(offlineCopy("failed").title).toBe("Can't reach grok.com");
    expect(offlineCopy("slow").busy).toBe(false);
    expect(offlineCopy("loading").busy).toBe(true);
  });

  it("backs off automatic retries to two minutes", () => {
    expect(retryDelay(0)).toBe(15);
    expect(retryDelay(1)).toBe(30);
    expect(retryDelay(2)).toBe(60);
    expect(retryDelay(5)).toBe(120);
  });
});
