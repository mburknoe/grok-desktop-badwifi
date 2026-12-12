// Account figure -> SegmentedUsage props. No number here is made up.
import { fmt, type AccountUsage, type ProductKey } from "./format.ts";

export interface UsageSegment {
  label: string;
  pct: number;
  description: string;
  colorToken: string;
}

const PRODUCTS: Record<ProductKey, Omit<UsageSegment, "pct">> = {
  build: { label: "Grok Build", description: "cloud coding agents", colorToken: "--usage-build" },
  chat: { label: "Grok Chat", description: "conversations with Grok", colorToken: "--usage-chat" },
  imagine: { label: "Imagine", description: "image and video generation", colorToken: "--usage-imagine" },
  appBuilder: { label: "App Builder", description: "apps built with Grok", colorToken: "--usage-app" },
  other: { label: "Other", description: "smaller products grok.com reports together", colorToken: "--usage-other" },
};

// grok.com sends Grok Bot usage under its own product name, which Rust makes readable
// ("GrokBot" -> "Grok Bot"). It gets its own color instead of Other's grey.
const BOT_NAME = /^Grok ?Bots?$/i;

export function percentLabel(pct: number): string {
  return `${fmt(pct)}%`;
}

/** Null when there is no figure to draw: the caller shows the unavailable state. */
export function toSegmented(usage: AccountUsage): { total: number; segments: UsageSegment[] } | null {
  const { state, used, limit } = usage;
  if (state !== "ok" || used === null || limit === null || limit <= 0 || used < 0) return null;
  const total = Math.min(100, (used / limit) * 100);
  const segments = (usage.breakdown ?? []).map((share) =>
    share.name
      ? BOT_NAME.test(share.name)
        ? { label: share.name, description: "as grok.com names it", colorToken: "--usage-bot", pct: share.percent }
        : { label: share.name, description: "as grok.com names it", colorToken: "--usage-other", pct: share.percent }
      : { ...PRODUCTS[share.product], pct: share.percent },
  );
  if (segments.length === 0 && total > 0) {
    segments.push({ label: "Total used", pct: total, description: "no per-product breakdown reported", colorToken: "--usage-total" });
  }
  return { total, segments };
}

export function resetText(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "reset time not reported";
  const when = new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `resets ${when}`;
}
