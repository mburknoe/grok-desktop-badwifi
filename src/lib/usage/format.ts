/**
 * Turn parsed usage numbers into one quiet line.
 * Null means the figure was absent. This file never invents a zero.
 */
import type { TerminalUsage } from "../terminal/usage";

export interface AccountUsage {
  state: "ok" | "unavailable" | "not signed in";
  used: number | null;
  limit: number | null;
  remaining: number | null;
  resetAt: string | null;
  breakdown?: ProductShare[];
  /** Why there is no figure (Rust sends a fixed word). Absent on a good figure. */
  reason?: UsageReason;
}

export const USAGE_REASONS = ["no-login", "expired", "rejected", "offline", "server", "bad-response"] as const;
export type UsageReason = (typeof USAGE_REASONS)[number];

/** Short visible line for a missing figure, and the longer tooltip text. */
export function usageMissText(usage: Pick<AccountUsage, "state" | "reason">): { short: string; long: string } {
  switch (usage.reason) {
    case "no-login":
      return { short: "Run grok login for usage", long: "Usage comes from the grok CLI. Run grok login in a terminal, then refresh." };
    case "expired":
      return {
        short: "grok CLI sign-in expired",
        long: "The grok CLI sign-in on this computer has expired. Run grok (or grok login) in a terminal, then refresh.",
      };
    case "rejected":
      return { short: "grok CLI sign-in rejected", long: "grok.com turned down the grok CLI sign-in. Run grok login in a terminal, then refresh." };
    case "offline":
      return { short: "Usage offline", long: "Couldn't reach grok.com for usage. It retries on its own, or refresh." };
    case "server":
      return {
        short: "grok.com usage error",
        long: "grok.com's usage service returned an error. Nothing to set up on this computer; it retries on its own, or refresh.",
      };
    case "bad-response":
      return {
        short: "Unreadable usage reply",
        long: "grok.com answered without a usage figure this version can read. Refresh, or update Grok Desktop if it stays.",
      };
  }
  return usage.state === "not signed in"
    ? { short: "Run grok login for usage", long: "Usage comes from the grok CLI. Run grok login in a terminal, then refresh." }
    : { short: "Couldn't read Grok usage", long: "Couldn't read Grok usage on this computer. Refresh, or run grok login again." };
}

export interface ProductShare {
  product: ProductKey;
  /** Only on "other": grok.com's own product name, made readable in Rust. */
  name?: string;
  percent: number;
}

export const EMPTY_ACCOUNT: AccountUsage = {
  state: "unavailable",
  used: null,
  limit: null,
  remaining: null,
  resetAt: null,
};

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function cleanReset(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) return null;
  return value;
}

const PRODUCT_KEYS = ["build", "chat", "imagine", "appBuilder", "other"] as const;
export type ProductKey = (typeof PRODUCT_KEYS)[number];

function cleanBreakdown(value: unknown): ProductShare[] {
  if (!Array.isArray(value)) return [];
  const out: ProductShare[] = [];
  for (const entry of value) {
    const product = PRODUCT_KEYS.find((key) => key === entry?.product);
    const percent = num(entry?.percent);
    if (!product || percent === null || percent <= 0 || percent > 100) return [];
    const name = product === "other" && typeof entry?.name === "string" && /^[A-Za-z0-9 ]{2,48}$/.test(entry.name)
      ? entry.name
      : undefined;
    out.push(name ? { product, name, percent } : { product, percent });
  }
  return out;
}

/** Keep only the fields Rust is allowed to send. Drop anything else. */
export function normalizeAccount(raw: unknown): AccountUsage {
  if (!raw || typeof raw !== "object") return { ...EMPTY_ACCOUNT };
  const record = raw as Partial<AccountUsage>;
  const state = record.state === "ok" || record.state === "not signed in" || record.state === "unavailable"
    ? record.state
    : "unavailable";
  if (state !== "ok") {
    const reason = USAGE_REASONS.find((word) => word === record.reason);
    return reason ? { ...EMPTY_ACCOUNT, state, reason } : { ...EMPTY_ACCOUNT, state };
  }
  const used = num(record.used);
  if (used === null) return { ...EMPTY_ACCOUNT };
  return {
    state,
    used,
    limit: num(record.limit),
    remaining: num(record.remaining),
    resetAt: cleanReset(record.resetAt),
    breakdown: cleanBreakdown(record.breakdown),
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function finite(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function fmt(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  const abs = Math.abs(rounded);
  if (abs >= 10_000) {
    const k = Math.round((rounded / 1000) * 10) / 10;
    return `${Number.isInteger(k) ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1);
}

export function formatReset(iso: string | null): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return `resets ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** True when the bar's figure shows the allowance is gone. Unknown figures are not used up. */
export function limitUsedUp(usage: AccountUsage): boolean {
  if (usage.state !== "ok" || usage.used === null) return false;
  if (usage.remaining !== null && usage.remaining <= 0) return true;
  if (usage.limit !== null && usage.limit > 0 && usage.used >= usage.limit) return true;
  return false;
}

export function formatAccount(usage: AccountUsage): string {
  if (usage.state === "not signed in") return "not signed in";
  if (usage.state !== "ok" || !finite(usage.used)) return "unavailable";
  let figure = fmt(usage.used);
  if (finite(usage.limit) && usage.limit > 0) {
    figure = `${figure} / ${fmt(usage.limit)}`;
  }
  const reset = formatReset(usage.resetAt);
  return reset ? `${figure} · ${reset}` : figure;
}

/** Session token line. Null when the CLI did not report a count. */
export function formatSession(usage: TerminalUsage | null): string | null {
  if (!usage) return null;
  const parts: string[] = [];
  if (finite(usage.inputTokens)) parts.push(`${fmt(usage.inputTokens)} in`);
  if (finite(usage.outputTokens)) parts.push(`${fmt(usage.outputTokens)} out`);
  if (parts.length === 0 && finite(usage.totalTokens)) parts.push(`${fmt(usage.totalTokens)} tokens`);
  if (finite(usage.used) && finite(usage.size) && usage.size > 0) {
    parts.push(`${fmt(usage.used)} / ${fmt(usage.size)} context`);
  }
  if (parts.length === 0) return null;
  return `session ${parts.join(" · ")}`;
}
