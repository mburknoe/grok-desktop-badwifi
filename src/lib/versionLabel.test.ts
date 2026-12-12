import { describe, expect, it } from "vitest";
import { versionLabel } from "./versionLabel";

describe("versionLabel", () => {
  it("adds the short commit of a CI test build", () => {
    expect(versionLabel("1.0.0-alpha.5-dev.222", "abc1234")).toBe("1.0.0-alpha.5-dev.222 (abc1234)");
  });
  it("leaves release and local builds plain", () => {
    expect(versionLabel("1.0.0-alpha.5", "")).toBe("1.0.0-alpha.5");
  });
});
