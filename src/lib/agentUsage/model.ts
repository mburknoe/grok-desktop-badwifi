// F-082: what the Global Agent Usage readout shows. Pure functions, no Tauri imports.
import { AGENT_ICONS } from "../agentIcons";
import { contextMeter } from "../terminal/usage";
import type { UsageSnapshot } from "../terminal/protocol";

export type Level = "normal" | "high" | "critical";

export interface Metric {
  label: string;
  percent: number | null;
  value: string | null;
  severity: string | null;
  reset_at: string | null;
}

export interface Entry {
  id: string;
  display_name: string;
  plan: string | null;
  status: "ready" | "error";
  stale: boolean;
  error: string | null;
  metrics: Metric[];
}

export interface AgentUsageReport {
  state: "ready" | "missing" | "error" | "unsupported";
  version: string | null;
  fetched_at_ms: number;
  entries: Entry[];
  error: string | null;
}

export interface InstallResult {
  ok: boolean;
  version: string | null;
  path: string | null;
  error: string | null;
}

const STR = 80;

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const out = value.replace(/\p{Cc}/gu, "").trim().slice(0, STR);
  return out || null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;
}

/** Keep only the fields Rust is allowed to send. */
export function normalizeReport(raw: unknown): AgentUsageReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const state = r.state === "ready" || r.state === "missing" || r.state === "error" || r.state === "unsupported" ? r.state : "error";
  const entries: Entry[] = [];
  for (const item of Array.isArray(r.entries) ? r.entries.slice(0, 32) : []) {
    const e = item as Record<string, unknown>;
    const id = text(e?.id);
    if (!id) continue;
    const metrics: Metric[] = [];
    for (const m of Array.isArray(e.metrics) ? e.metrics.slice(0, 16) : []) {
      const label = text((m as Record<string, unknown>)?.label);
      if (!label) continue;
      const mm = m as Record<string, unknown>;
      metrics.push({ label, percent: num(mm.percent), value: text(mm.value), severity: text(mm.severity), reset_at: text(mm.reset_at) });
    }
    entries.push({
      id,
      display_name: text(e.display_name) ?? id,
      plan: text(e.plan),
      status: e.status === "ready" ? "ready" : "error",
      stale: e.stale === true,
      error: text(e.error),
      metrics,
    });
  }
  return {
    state,
    version: text(r.version),
    fetched_at_ms: typeof r.fetched_at_ms === "number" && Number.isFinite(r.fetched_at_ms) ? r.fetched_at_ms : 0,
    entries,
    error: text(r.error),
  };
}

const RANK: Record<Level, number> = { normal: 0, high: 1, critical: 2 };

export function levelOf(percent: number | null, severity: string | null): Level {
  let level: Level = "normal";
  if (percent !== null && percent >= 90) level = "critical";
  else if (percent !== null && percent >= 75) level = "high";
  if (severity === "critical") level = "critical";
  else if (severity === "high" && level === "normal") level = "high";
  return level;
}

/** The brand mark id for a provider id, or null for the plain gauge. */
export function markId(id: string): string | null {
  const key = id.toLowerCase();
  const alias: Record<string, string> = { supergrok: "grok", "github-copilot": "copilot", github_copilot: "copilot", openai: "codex" };
  const mapped = alias[key] ?? key;
  return Object.hasOwn(AGENT_ICONS, mapped) ? mapped : null;
}

export interface Headline {
  /** A brand mark id, or null for the gauge. */
  mark: string | null;
  name: string;
  percent: number | null;
  value: string | null;
  level: Level;
  resetAt: string | null;
  /** Other providers that are ready. */
  extra: number;
}

export interface SessionUsage {
  id: string;
  agentId: string;
  name: string;
  usage: UsageSnapshot;
}

export interface GrokWeekly {
  percent: number;
  resetAt: string | null;
}

export function readyEntries(entries: readonly Entry[]): Entry[] {
  return entries.filter((entry) => entry.status === "ready" && entry.metrics.length > 0);
}

/** Worst severity first, then highest percent. Balance-only figures rank last. */
export function headlineOf(entries: readonly Entry[], sessions: readonly SessionUsage[] = [], grok: GrokWeekly | null = null): Headline | null {
  const ready = readyEntries(entries);
  type Pick = { mark: string | null; name: string; percent: number | null; value: string | null; level: Level; resetAt: string | null };
  const picks: Pick[] = [];
  for (const entry of ready) {
    for (const metric of entry.metrics) {
      picks.push({
        mark: markId(entry.id),
        name: entry.display_name,
        percent: metric.percent,
        value: metric.value,
        level: levelOf(metric.percent, metric.severity),
        resetAt: metric.reset_at,
      });
    }
  }
  let providers = ready.length;
  if (grok && !ready.some((entry) => entry.id.toLowerCase() === "supergrok")) {
    picks.push({ mark: "grok", name: "Grok weekly", percent: grok.percent, value: null, level: levelOf(grok.percent, null), resetAt: grok.resetAt });
    providers += 1;
  }
  if (picks.length === 0) {
    // ACP only: the fullest live context window.
    let best: { session: SessionUsage; percent: number } | null = null;
    for (const session of sessions) {
      const meter = contextMeter(session.usage);
      if (meter && (!best || meter.percent > best.percent)) best = { session, percent: meter.percent };
    }
    if (!best) return null;
    const percent = Math.min(100, best.percent);
    return {
      mark: markId(best.session.agentId),
      name: `${best.session.name} context`,
      percent,
      value: null,
      level: levelOf(percent, null),
      resetAt: null,
      extra: 0,
    };
  }
  const score = (p: Pick) => RANK[p.level] * 1000 + (p.percent ?? -1);
  const top = picks.reduce((a, b) => (score(b) > score(a) ? b : a));
  return { ...top, extra: Math.max(0, providers - 1) };
}

export interface ProviderFigure {
  id: string;
  mark: string | null;
  name: string;
  percent: number | null;
  value: string | null;
  level: Level;
  resetAt: string | null;
  /** True for the provider the compact readout would show as the headline. */
  headline: boolean;
}

const scoreOf = (level: Level, percent: number | null) => RANK[level] * 1000 + (percent ?? -1);

/**
 * One figure per ready provider (its worst quota window), plus the Grok weekly figure
 * when ai-usagebar did not report SuperGrok. Report order is kept. Used by "All providers".
 */
export function providerFigures(entries: readonly Entry[], grok: GrokWeekly | null = null): ProviderFigure[] {
  const ready = readyEntries(entries);
  const out: ProviderFigure[] = ready.map((entry) => {
    let best = entry.metrics[0];
    for (const m of entry.metrics) {
      if (scoreOf(levelOf(m.percent, m.severity), m.percent) > scoreOf(levelOf(best.percent, best.severity), best.percent)) best = m;
    }
    return {
      id: entry.id,
      mark: markId(entry.id),
      name: entry.display_name,
      percent: best.percent,
      value: best.value,
      level: levelOf(best.percent, best.severity),
      resetAt: best.reset_at,
      headline: false,
    };
  });
  if (grok && !ready.some((entry) => entry.id.toLowerCase() === "supergrok")) {
    out.push({ id: "grok-weekly", mark: "grok", name: "Grok weekly", percent: grok.percent, value: null, level: levelOf(grok.percent, null), resetAt: grok.resetAt, headline: false });
  }
  if (out.length > 0) {
    let top = 0;
    for (let i = 1; i < out.length; i++) {
      if (scoreOf(out[i].level, out[i].percent) > scoreOf(out[top].level, out[top].percent)) top = i;
    }
    out[top].headline = true;
  }
  return out;
}

export function figureText(f: { percent: number | null; value: string | null }): string {
  return f.percent !== null ? Math.round(f.percent) + "%" : (f.value ?? "");
}

/** "4d 19h" from a day up, "1h 02m" below, "<1m" in the last minute. Null for a past or bad time. */
export function countdown(resetAt: string | null, now: number): string | null {
  if (!resetAt) return null;
  const at = Date.parse(resetAt);
  if (!Number.isFinite(at)) return null;
  const secs = Math.floor((at - now) / 1000);
  if (secs <= 0) return null;
  if (secs < 60) return "<1m";
  const mins = Math.floor(secs / 60);
  if (mins >= 24 * 60) {
    const days = Math.floor(mins / (24 * 60));
    return `${days}d ${Math.floor((mins % (24 * 60)) / 60)}h`;
  }
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
}

export function showText(h: Headline): string {
  return h.percent !== null ? `${Math.round(h.percent)}%` : (h.value ?? "");
}

/** The plain-text hover summary: at most four figures. */
export function summary(entries: readonly Entry[], headline: Headline | null, grok: GrokWeekly | null = null): string {
  if (!headline) return "Global Agent Usage: no usage yet";
  const ready = readyEntries(entries);
  const weekly = grok && !ready.some((entry) => entry.id.toLowerCase() === "supergrok") ? grok : null;
  const shown = ready.slice(0, 4);
  // Grok weekly takes one of the four places, but never the headline provider's.
  if (weekly && shown.length === 4) shown.splice(shown[3].display_name === headline.name ? 2 : 3, 1);
  const parts = shown
    .map((entry) => {
      const metric = [...entry.metrics].sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1))[0];
      return `${entry.display_name} ${metric.percent !== null ? `${Math.round(metric.percent)}%` : (metric.value ?? "")}`.trim();
    });
  if (weekly) parts.push(`Grok weekly ${Math.round(weekly.percent)}%`);
  if (parts.length === 0) parts.push(`${headline.name} ${showText(headline)}`.trim());
  return `Global Agent Usage: ${parts.join(" · ")}`;
}

export function updatedText(fetchedAt: number, now: number): string {
  if (!fetchedAt) return "Live";
  const mins = Math.floor((now - fetchedAt) / 60_000);
  if (mins < 1) return "Live";
  if (mins < 60) return `Updated ${mins} min ago`;
  return `Updated ${Math.floor(mins / 60)} h ago`;
}

export type Os = "windows" | "linux" | "macos";

export function detectOs(agent: string = typeof navigator === "undefined" ? "" : `${navigator.userAgent} ${navigator.platform ?? ""}`): Os {
  const text = agent.toLowerCase();
  if (text.includes("win")) return "windows";
  if (text.includes("mac")) return "macos";
  return "linux";
}

export function installPrompt(os: Os): string {
  const label = os === "windows" ? "Windows" : os === "macos" ? "macOS" : "Linux";
  const config = os === "windows" ? "%APPDATA%\\ai-usagebar\\config\\config.toml" : "~/.config/ai-usagebar/config.toml";
  return [
    `Please install ai-usagebar (https://github.com/akitaonrails/ai-usagebar) for ${label}.`,
    `Then set up ${config} for the AI providers I already use (Claude, Codex, Copilot, and so on).`,
    "Finish by running `ai-usagebar usage --json` and tell me what it shows.",
  ].join(" ");
}

export function sessionsWithUsage(sessions: readonly { id: string; agentId: string; usage: UsageSnapshot | null }[], nameOf: (id: string) => string): SessionUsage[] {
  const out: SessionUsage[] = [];
  for (const session of sessions) {
    const usage = session.usage;
    if (!usage) continue;
    if (!contextMeter(usage) && !usage.cost) continue;
    out.push({ id: session.id, agentId: session.agentId, name: nameOf(session.id), usage });
  }
  return out;
}
