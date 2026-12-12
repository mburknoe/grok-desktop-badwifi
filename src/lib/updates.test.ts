import { describe, expect, it } from "vitest";
import { checkedAgo } from "./updates";

describe("checkedAgo", () => {
  it("reads naturally", () => {
    expect(checkedAgo(null, 1000)).toBe("Not checked yet");
    expect(checkedAgo(990, 1000)).toBe("Last checked just now");
    expect(checkedAgo(1000 - 60, 1000)).toBe("Last checked 1 minute ago");
    expect(checkedAgo(1000 - 150, 1000)).toBe("Last checked 2 minutes ago");
    expect(checkedAgo(10_000 - 7200, 10_000)).toBe("Last checked 2 hours ago");
    expect(checkedAgo(0, 3 * 86400)).toBe("Last checked 3 days ago");
  });
});
