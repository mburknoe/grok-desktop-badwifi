import { describe, expect, it } from "vitest";
import { conflictLabel, resolve } from "./shortcuts";

describe("conflictLabel with saved custom chords", () => {
  it("refuses a chord held by a later-sorting action's override", () => {
    // sidebar.toggle sorts before view.terminal
    const overrides = { "view.terminal": "Ctrl+Alt+T" };
    expect(conflictLabel("sidebar.toggle", "Ctrl+Alt+T", overrides)).toBe("Already used by Open Terminal.");
  });

  it("refuses a chord held by an earlier-sorting action's override", () => {
    const overrides = { "sidebar.toggle": "Ctrl+Alt+T" };
    expect(conflictLabel("view.terminal", "Ctrl+Alt+T", overrides)).toBe("Already used by Toggle sidebar.");
  });

  it("still blocks defaults and accepts free chords", () => {
    expect(conflictLabel("view.terminal", "Ctrl+B", {})).toBe("Already used by Toggle sidebar.");
    expect(conflictLabel("view.terminal", "Ctrl+Alt+T", {})).toBeNull();
  });

  it("keeps both overrides unchanged after a refusal", () => {
    const overrides = { "view.terminal": "Ctrl+Alt+T" };
    expect(resolve(overrides).saved).toEqual(overrides);
  });

  it("resolves a conflicting saved file deterministically", () => {
    const r = resolve({ "view.terminal": "Ctrl+Alt+T", "sidebar.toggle": "Ctrl+Alt+T" });
    expect(r.saved).toEqual({ "sidebar.toggle": "Ctrl+Alt+T" });
  });
});
