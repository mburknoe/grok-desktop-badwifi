import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { CHAT_COLORS, followChatTheme, readChatTheme } from "./chatTheme";
import { applyTheme, setCustomThemes } from "./theme";
import script from "../../src-tauri/src/chat_theme.js?raw";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));

const root = document.documentElement;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function paint(): void {
  for (const name of CHAT_COLORS) root.style.setProperty(`--${name}`, "#123456");
}

describe("chat theme push", () => {
  beforeEach(() => {
    root.removeAttribute("style");
    vi.mocked(invoke).mockClear();
  });

  it("needs every token", () => {
    expect(readChatTheme()).toBeNull();
    paint();
    root.dataset.theme = "light";
    expect(readChatTheme()?.scheme).toBe("light");
    root.dataset.theme = "ayu-dark";
    expect(readChatTheme()?.scheme).toBe("dark");
  });

  it("sends on theme change but not for a custom theme still loading", async () => {
    const stop = followChatTheme();
    paint();
    applyTheme("not-loaded-yet");
    await flush();
    expect(invoke).not.toHaveBeenCalled();
    paint();
    applyTheme("light");
    paint();
    // Built-in paint clears inline tokens; jsdom has no tokens.css, so use a custom theme.
    const tokens = Object.fromEntries(CHAT_COLORS.map((name) => [`--${name}`, "#abcdef"]));
    setCustomThemes([{ id: "dusk", name: "Dusk", base: "dark", tokens }], true);
    vi.mocked(invoke).mockClear();
    applyTheme("dusk");
    await flush();
    expect(invoke).toHaveBeenCalledWith("chat_apply_theme", {
      theme: { scheme: "dark", colors: Object.fromEntries(CHAT_COLORS.map((n) => [n, "#abcdef"])) },
    });
    stop();
  });
});

describe("chat theme page script", () => {
  const theme = { scheme: "dark", colors: Object.fromEntries(CHAT_COLORS.map((n) => [n, "#010203"])) };
  const run = () => new Function(script.replace("__GD_THEME__", JSON.stringify(theme)))();

  beforeEach(() => {
    root.removeAttribute("style");
    root.removeAttribute("data-gd-theme");
    document.head.innerHTML = "";
    sessionStorage.clear();
  });

  it("stays stock when grok.com's variables are absent", () => {
    run();
    expect(root.hasAttribute("data-gd-theme")).toBe(false);
    expect(document.getElementById("gd-chat-theme")).toBeNull();
  });

  it("maps colors when they exist, and updates live", () => {
    for (const name of ["canvas", "pane", "base", "bg-canvas", "text-primary"]) {
      root.style.setProperty(`--grok-${name}`, "#fff");
    }
    run();
    expect(root.getAttribute("data-gd-theme")).toBe("dark");
    expect(root.style.getPropertyValue("--gd-t-canvas")).toBe("#010203");
    const css = document.getElementById("gd-chat-theme")?.textContent ?? "";
    expect(css).toContain("--grok-canvas: var(--gd-t-canvas) !important;");
    expect(css).toContain("--grok-canvas: inherit !important;");
    expect(css).toContain("--fg-primary: var(--gd-t-ink) !important;");

    const set = (window as unknown as { __gdSetChatTheme: (next: unknown) => void }).__gdSetChatTheme;
    set({ ...theme, scheme: "light" });
    expect(root.getAttribute("data-gd-theme")).toBe("light");
    set({ scheme: "light", colors: { canvas: "url(x)" } });
    expect(root.getAttribute("data-gd-theme")).toBe("light");
  });
});
