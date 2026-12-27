import { beforeEach, describe, expect, it } from "vitest";
import { buildIndex, search } from "../settings/search";
import { ACTIONS } from "../shortcuts";
import { countdown, detectOs, figureText, headlineOf, installPrompt, levelOf, normalizeReport, providerFigures, summary, type Entry } from "./model";
import { commitAgentUsagePrefs, loadAgentUsagePrefs } from "./prefs";

const entry = (id: string, metrics: Entry["metrics"], extra: Partial<Entry> = {}): Entry => ({
  id, display_name: id, plan: null, status: "ready", stale: false, error: null, metrics, ...extra,
});
const metric = (percent: number | null, severity: string | null = null, value: string | null = null) => ({
  label: "m", percent, value, severity, reset_at: null,
});

describe("Global Agent Usage prefs", () => {
  beforeEach(() => localStorage.clear());

  it("is off by default, at the bottom well, left", () => {
    expect(loadAgentUsagePrefs()).toEqual({ enabled: false, position: "bottom", align: "left", display: "compact" });
  });

  it("persists across a reload and ignores junk", () => {
    commitAgentUsagePrefs({ enabled: true, position: "top", align: "right" });
    expect(loadAgentUsagePrefs()).toEqual({ enabled: true, position: "top", align: "right", display: "compact" });
    localStorage.setItem("grok-desktop.agent-usage", JSON.stringify({ enabled: "yes", position: "x", align: 3 }));
    expect(loadAgentUsagePrefs()).toEqual({ enabled: false, position: "bottom", align: "left", display: "compact" });
  });

  it("keeps Compact (+N) for settings saved before Display existed, and persists All providers", () => {
    localStorage.setItem("grok-desktop.agent-usage", JSON.stringify({ enabled: true, position: "bottom", align: "left" }));
    expect(loadAgentUsagePrefs().display).toBe("compact");
    commitAgentUsagePrefs({ display: "all" });
    expect(loadAgentUsagePrefs()).toEqual({ enabled: true, position: "bottom", align: "left", display: "all" });
    localStorage.setItem("grok-desktop.agent-usage", JSON.stringify({ display: "everything" }));
    expect(loadAgentUsagePrefs().display).toBe("compact");
  });
});

describe("settings search", () => {
  const index = buildIndex({ actions: ACTIONS });
  it.each(["Global Agent Usage", "agent usage", "bottom well", "ai-usagebar"])("finds it by %s", (query) => {
    expect(search(index, query).map((e) => e.title)).toContain("Global Agent Usage");
  });
});

describe("headline", () => {
  it("picks the worst severity, then the highest percent", () => {
    const h = headlineOf([entry("claude", [metric(60), metric(40)]), entry("codex", [metric(80)]), entry("copilot", [metric(70, "critical")])]);
    expect(h?.name).toBe("copilot");
    expect(h?.level).toBe("critical");
    expect(h?.extra).toBe(2);
    expect(headlineOf([entry("a", [metric(30)]), entry("b", [metric(50)])])?.name).toBe("b");
  });

  it("shows a balance when there is no percent", () => {
    const h = headlineOf([entry("openrouter", [metric(null, null, "$12.40")])]);
    expect(h?.value).toBe("$12.40");
    expect(h?.percent).toBeNull();
  });

  it("falls back to live session context, else nothing", () => {
    const usage = { used: 50, size: 100, inputTokens: null, outputTokens: null, totalTokens: null, cachedReadTokens: null, reasoningTokens: null, costUsdTicks: null, updatedAt: "" };
    const h = headlineOf([], [{ id: "s", agentId: "claude", name: "chat", usage }]);
    expect(h?.percent).toBe(50);
    expect(h?.mark).toBe("claude");
    expect(headlineOf([], [])).toBeNull();
  });

  it("levels by percent or severity", () => {
    expect(levelOf(74, null)).toBe("normal");
    expect(levelOf(75, null)).toBe("high");
    expect(levelOf(90, null)).toBe("critical");
    expect(levelOf(10, "critical")).toBe("critical");
    expect(levelOf(10, "high")).toBe("high");
  });
});

describe("all providers", () => {
  const grok = { percent: 30, resetAt: null };

  it("gives one figure per ready provider, using its worst window, and marks the headline", () => {
    const figures = providerFigures([
      entry("openai", [metric(100, "critical"), metric(70, "mid")], { display_name: "Codex" }),
      entry("copilot", [metric(100, "critical"), metric(0, "low", "Unlimited")], { display_name: "GitHub Copilot" }),
      entry("zai", [], { status: "error", error: "Not configured" }),
      entry("supergrok", [metric(52, "mid")], { display_name: "SuperGrok" }),
    ]);
    expect(figures.map((f) => [f.name, figureText(f), f.level])).toEqual([
      ["Codex", "100%", "critical"],
      ["GitHub Copilot", "100%", "critical"],
      ["SuperGrok", "52%", "normal"],
    ]);
    expect(figures.filter((f) => f.headline).map((f) => f.name)).toEqual(["Codex"]);
    expect(figures[1].mark).toBe("copilot");
  });

  it("adds the Grok weekly figure unless SuperGrok is reported, and skips error entries", () => {
    const figures = providerFigures([entry("openai", [metric(40)]), entry("copilot", [], { status: "error" })], grok);
    expect(figures.map((f) => f.id)).toEqual(["openai", "grok-weekly"]);
    expect(providerFigures([entry("supergrok", [metric(10)])], grok).map((f) => f.id)).toEqual(["supergrok"]);
  });

  it("is empty in the ACP-only fallback", () => {
    expect(providerFigures([], null)).toEqual([]);
  });

  it("shows a balance when a provider has no percent", () => {
    expect(figureText(providerFigures([entry("openrouter", [metric(null, null, "$12.40")])])[0])).toBe("$12.40");
  });
});

describe("hover summary", () => {
  const grok = { percent: 95, resetAt: null };
  const tooltip = (entries: Entry[], g: typeof grok | null = grok) => summary(entries, headlineOf(entries, [], g), g);

  it("includes the Grok weekly figure beside other providers, headline or not", () => {
    expect(tooltip([entry("Claude", [metric(20)])])).toBe("Global Agent Usage: Claude 20% · Grok weekly 95%");
    expect(tooltip([entry("Claude", [metric(99)])])).toBe("Global Agent Usage: Claude 99% · Grok weekly 95%");
  });

  it("does not repeat Grok when SuperGrok is reported, and omits it with no figure", () => {
    expect(tooltip([entry("supergrok", [metric(52)], { display_name: "SuperGrok" })])).toBe("Global Agent Usage: SuperGrok 52%");
    expect(tooltip([entry("Claude", [metric(20)])], null)).toBe("Global Agent Usage: Claude 20%");
    expect(tooltip([])).toBe("Global Agent Usage: Grok weekly 95%");
  });

  it("keeps to four figures, with one of them for Grok weekly", () => {
    const five = ["a", "b", "c", "d", "e"].map((id, i) => entry(id, [metric(10 + i)]));
    expect(tooltip(five)).toBe("Global Agent Usage: a 10% · b 11% · c 12% · Grok weekly 95%");
    expect(tooltip(five, null)).toBe("Global Agent Usage: a 10% · b 11% · c 12% · d 13%");
  });

  it("does not drop a headline provider to make room for Grok weekly", () => {
    const four = [10, 11, 12, 99].map((percent, i) => entry("abcd"[i], [metric(percent)]));
    expect(tooltip(four)).toBe("Global Agent Usage: a 10% · b 11% · d 99% · Grok weekly 95%");
  });
});

describe("GitHub Copilot", () => {
  it("keeps an exhausted Copilot entry (100%) as a ready provider", () => {
    const r = normalizeReport({ state: "ready", entries: [
      { id: "copilot", display_name: "GitHub Copilot", plan: "GitHub Copilot individual", status: "ready", metrics: [
        { label: "Premium requests", percent: 100, value: "100%", severity: "critical" },
        { label: "Chat", percent: 0, value: "Unlimited", severity: "low" }] },
    ] });
    expect(r?.entries[0].status).toBe("ready");
    expect(headlineOf(r!.entries)?.mark).toBe("copilot");
    expect(headlineOf(r!.entries)?.percent).toBe(100);
  });
});

describe("countdown", () => {
  const now = Date.parse("2026-12-18T00:00:00Z");
  const at = (ms: number) => new Date(now + ms).toISOString();
  it("formats days, hours and minutes", () => {
    expect(countdown(at((4 * 24 + 19) * 3_600_000 + 5 * 60_000), now)).toBe("4d 19h");
    expect(countdown(at(3_600_000 + 2 * 60_000), now)).toBe("1h 02m");
    expect(countdown(at(30_000), now)).toBe("<1m");
    expect(countdown(at(-1000), now)).toBeNull();
    expect(countdown("nope", now)).toBeNull();
  });
});

describe("install prompt and report cleaning", () => {
  it("names the OS config path", () => {
    expect(installPrompt("linux")).toContain("~/.config/ai-usagebar/config.toml");
    expect(installPrompt("windows")).toContain("%APPDATA%\\ai-usagebar\\config\\config.toml");
    expect(installPrompt("macos")).toContain("macOS");
    expect(installPrompt("linux")).toContain("ai-usagebar usage --json");
    expect(detectOs("Mozilla/5.0 (Windows NT 10.0)")).toBe("windows");
    expect(detectOs("X11; Linux x86_64")).toBe("linux");
  });

  it("drops junk from the report", () => {
    const r = normalizeReport({ state: "ready", entries: [{ id: "a\u0007", status: "ready", metrics: [{ label: "x", percent: 500 }] }, { nope: 1 }] });
    expect(r?.entries).toHaveLength(1);
    expect(r?.entries[0].metrics[0].percent).toBe(100);
    expect(normalizeReport(null)).toBeNull();
  });
});
