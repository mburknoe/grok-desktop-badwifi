import { describe, expect, it } from "vitest";
import { chordFromKeyboard, conflictLabel, nativeCapture, resolve, zoomInAlias } from "./shortcuts";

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

describe("#189 Ctrl++ zooms in", () => {
  const base = resolve({}).effective;
  const key = (k: string, shiftKey = false) =>
    chordFromKeyboard({ key: k, ctrlKey: true, altKey: false, shiftKey, metaKey: false });

  it("maps Ctrl+Shift+= and Ctrl+Shift++ to the zoom-in chord", () => {
    expect(key("=", true)).toBe("Ctrl+Shift+=");
    expect(key("+", true)).toBe("Ctrl+Shift+=");
    expect(zoomInAlias("Ctrl+Shift+=", base)).toBe("Ctrl+=");
  });

  it("maps an unshifted + (numpad Add) straight to Ctrl+=", () => {
    expect(key("+")).toBe("Ctrl+=");
    expect(key("=")).toBe("Ctrl+=");
  });

  it("leaves the other zoom chords and unrelated chords alone", () => {
    for (const chord of ["Ctrl+=", "Ctrl+-", "Ctrl+Shift+-", "Ctrl+0", "Ctrl+Shift+B"]) {
      expect(zoomInAlias(chord, base)).toBe(chord);
    }
  });

  it("gives way to another action bound to Ctrl+Shift+=", () => {
    const custom = resolve({ "theme.cycle": "Ctrl+Shift+=" }).effective;
    expect(custom["theme.cycle"]).toBe("Ctrl+Shift+=");
    expect(zoomInAlias("Ctrl+Shift+=", custom)).toBe("Ctrl+Shift+=");
  });

  it("does not alias once Zoom in is rebound", () => {
    const custom = resolve({ "view.zoomIn": "Ctrl+Alt+=" }).effective;
    expect(zoomInAlias("Ctrl+Shift+=", custom)).toBe("Ctrl+Shift+=");
  });

  it("adds the alias to the native capture set only while it applies", () => {
    expect(nativeCapture(base)).toContain("Ctrl+Shift+=");
    expect(nativeCapture(base)).toContain("Ctrl+=");
    expect(nativeCapture(resolve({ "view.zoomIn": "Ctrl+Alt+=" }).effective)).not.toContain("Ctrl+Shift+=");
    const taken = nativeCapture(resolve({ "theme.cycle": "Ctrl+Shift+=" }).effective);
    expect(taken.filter((c) => c === "Ctrl+Shift+=")).toHaveLength(1);
  });

  it("does not change conflict detection", () => {
    expect(conflictLabel("theme.cycle", "Ctrl+Shift+=", {})).toBeNull();
    expect(conflictLabel("theme.cycle", "Ctrl+=", {})).toBe("Already used by Zoom in.");
  });
});
