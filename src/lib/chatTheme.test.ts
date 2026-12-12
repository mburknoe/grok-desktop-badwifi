import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { CHAT_COLORS, followChatTheme, readChatTheme } from "./chatTheme";
import { BUILTINS, applyTheme, setCustomThemes } from "./theme";
import themeScript from "../../src-tauri/src/chat_theme.js?raw";
import watchScript from "../../src-tauri/src/chat_watch.js?raw";

// Rust splices the shared observer helper in; do the same here.
const script = themeScript.replace("/*__GD_WATCH__*/", watchScript);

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

  it("sends the right scheme for every pack theme", async () => {
    const stop = followChatTheme();
    const light = ["catppuccin-latte", "solarized-light", "github-light"];
    for (const { id } of BUILTINS.slice(4)) {
      vi.mocked(invoke).mockClear();
      // jsdom has no tokens.css: paint the colors after the theme has cleared inline ones.
      applyTheme(id);
      paint();
      expect(readChatTheme()?.scheme, id).toBe(light.includes(id) ? "light" : "dark");
    }
    await flush();
    stop();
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
  const run = (off = false) =>
    new Function(script.replace("__GD_THEME_OFF__", String(off)).replace("__GD_THEME__", JSON.stringify(theme)))();

  beforeEach(() => {
    root.removeAttribute("style");
    root.removeAttribute("data-gd-theme");
    root.removeAttribute("data-gd-theme-skip");
    document.head.innerHTML = "";
    sessionStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("stays stock when grok.com's variables are absent", () => {
    run();
    expect(root.hasAttribute("data-gd-theme")).toBe(false);
    expect(document.getElementById("gd-chat-theme")).toBeNull();
  });

  const mapped = [...new Set([...script.matchAll(/\["(--grok-[a-z-]+)",/g)].map((m) => m[1]))];
  const define = (names: string[]) => names.forEach((name) => root.style.setProperty(name, "#fff"));

  it("stays stock when only a few of grok.com's variables are left", () => {
    define(["--grok-canvas", "--grok-pane", "--grok-base", "--grok-bg-canvas", "--grok-text-primary"]);
    define(["--grok-text-secondary", "--grok-bg-primary", "--grok-border-primary"]);
    define(mapped.slice(0, Math.floor(mapped.length / 2) - 9));
    run();
    expect(root.hasAttribute("data-gd-theme")).toBe(false);
    expect(document.getElementById("gd-chat-theme")).toBeNull();
    expect(root.getAttribute("data-gd-theme-skip")).toMatch(new RegExp(`^\\d+/${mapped.length}$`));
  });

  it("stays stock when a core variable is gone, even with good coverage", () => {
    define(mapped.filter((name) => name !== "--grok-text-primary"));
    run();
    expect(root.hasAttribute("data-gd-theme")).toBe(false);
  });

  it("keeps inline tints such as a bot's accent", () => {
    define(mapped);
    run();
    const css = document.getElementById("gd-chat-theme")?.textContent ?? "";
    const scoped = css.split("\n}\n").find((block) => block.includes("--grok-canvas: inherit"))!;
    const selector = scoped.split("{")[0];
    expect(selector).toContain(':not([style*="--grok-accent:"])');
    expect(scoped).toContain("--grok-accent: inherit !important;");
    const grokPart = selector.split(",").map((part) => part.trim()).find((part) => part.includes('[class*="grok-"]'))!;
    const local = grokPart.replace(/^html\[data-gd-theme\]\s+/, "");
    const tinted = document.createElement("div");
    tinted.className = "grok-bot";
    tinted.setAttribute("style", "--grok-accent:#f00");
    expect(tinted.matches(local)).toBe(false);
    // F-033: grok.com's theme wrapper has layout variables inline; it must still be themed.
    const wrapper = document.createElement("div");
    wrapper.className = "grok-vx5nx5 dark";
    wrapper.setAttribute("style", "--grok-space-1:4px;--grok-radius-lg:12px");
    expect(wrapper.matches(local)).toBe(true);
  });

  it("maps colors when they exist, and updates live", () => {
    define(mapped);
    run();
    expect(root.hasAttribute("data-gd-theme-skip")).toBe(false);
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

  it("turns off live and stays stock when started off (F-022)", () => {
    define(mapped);
    run();
    const set = (window as unknown as { __gdSetChatTheme: (next: unknown) => void }).__gdSetChatTheme;
    set("off");
    expect(root.hasAttribute("data-gd-theme")).toBe(false);
    expect(document.getElementById("gd-chat-theme")).toBeNull();
    expect(root.style.getPropertyValue("--gd-t-canvas")).toBe("");
    vi.advanceTimersByTime(1000);
    expect(root.hasAttribute("data-gd-theme")).toBe(false);
    set(theme);
    expect(root.getAttribute("data-gd-theme")).toBe("dark");

    root.removeAttribute("data-gd-theme");
    document.head.innerHTML = "";
    run(true);
    vi.advanceTimersByTime(1000);
    expect(document.getElementById("gd-chat-theme")).toBeNull();
  });
});
