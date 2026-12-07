import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SETTINGS_PAGES,
  clearHash,
  escStep,
  goToSettings,
  loadLastPage,
  onSettingsRequest,
  pageFromHash,
  saveLastPage,
  watchSettingsHash,
} from "./pages";

afterEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("settings routes", () => {
  it("has the eight pages in mockup order", () => {
    expect(SETTINGS_PAGES.map((page) => page.id)).toEqual([
      "appearance", "chat", "terminal", "scheduled", "shortcuts", "plugins", "updates", "about",
    ]);
  });

  it("opens a deep link and falls back to Appearance for an unknown page", () => {
    saveLastPage("updates");
    expect(pageFromHash("#settings/chat")).toBe("chat");
    expect(pageFromHash("#settings/nope")).toBe("appearance");
    expect(pageFromHash("#settings/")).toBe("updates");
  });

  it("reopens the last page, defaulting to Appearance", () => {
    expect(pageFromHash("")).toBe("appearance");
    saveLastPage("shortcuts");
    expect(pageFromHash("")).toBe("shortcuts");
    localStorage.setItem("grok-desktop.settings-page", "gone");
    expect(loadLastPage()).toBe("appearance");
  });

  it("tells the shell to open for a settings link only", () => {
    const open = vi.fn();
    window.history.replaceState(null, "", "#settings/about");
    const stop = watchSettingsHash(open);
    expect(open).toHaveBeenCalledTimes(1);
    window.history.replaceState(null, "", "#elsewhere");
    window.dispatchEvent(new Event("hashchange"));
    expect(open).toHaveBeenCalledTimes(1);
    stop();
    clearHash();
    expect(window.location.hash).toBe("#elsewhere");
  });

  it("hands a requested page to an open Settings and leaves it in the hash", () => {
    const seen: string[] = [];
    const stop = onSettingsRequest((page) => seen.push(page));
    goToSettings("shortcuts");
    expect(seen).toEqual(["shortcuts"]);
    expect(window.location.hash).toBe("#settings/shortcuts");
    stop();
    clearHash();
    expect(window.location.hash).toBe("");
  });
});

describe("Esc", () => {
  it("clears search first, then steps out of a field, then goes back", () => {
    expect(escStep({ recording: false, query: "width", inField: false })).toBe("clear");
    expect(escStep({ recording: false, query: "", inField: true })).toBe("blur");
    expect(escStep({ recording: false, query: "", inField: false })).toBe("back");
    expect(escStep({ recording: true, query: "x", inField: false })).toBe("ignore");
  });
});
