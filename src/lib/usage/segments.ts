// Account figure -> SegmentedUsage props. No number here is made up.
import { fmt, type AccountUsage, type ProductKey } from "./format.ts";

export interface UsageSegment {
  label: string;
  pct: number;
  description: string;
  colorToken: string;
}

const PRODUCTS: Record<ProductKey, Omit<UsageSegment, "pct">> = {
  build: { label: "Grok Build", description: "Coding sessions in the Grok Build CLI and agent.", colorToken: "--usage-build" },
  chat: { label: "Grok Chat", description: "Conversations with Grok.", colorToken: "--usage-chat" },
  imagine: { label: "Imagine", description: "Image and video generation.", colorToken: "--usage-imagine" },
  appBuilder: { label: "App Builder", description: "Apps built with Grok.", colorToken: "--usage-app" },
  other: { label: "Other", description: "Usage by products this app does not recognise yet.", colorToken: "--usage-other" },
};

export function percentLabel(pct: number): string {
  return `${fmt(pct)}%`;
}

/** Null when there is no figure to draw: the caller shows the unavailable state. */
export function toSegmented(usage: AccountUsage): { total: number; segments: UsageSegment[] } | null {
  const { state, used, limit } = usage;
  if (state !== "ok" || used === null || limit === null || limit <= 0 || used < 0) return null;
  const total = Math.min(100, (used / limit) * 100);
  const segments = (usage.breakdown ?? []).map((share) => ({ ...PRODUCTS[share.product], pct: share.percent }));
  if (segments.length === 0 && total > 0) {
    segments.push({ label: "Total used", pct: total, description: "No per-product breakdown was reported.", colorToken: "--usage-total" });
  }
  return { total, segments };
}

export function resetText(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "Reset time not reported";
  const when = new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `Resets ${when}`;
}
