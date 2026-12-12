// Quiet update status. The Rust side checks GitHub Releases and installs.
// This module only renders the status it is given.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface UpdateView {
  phase:
    | "idle"
    | "checking"
    | "downloading"
    | "ready"
    | "available"
    | "installed"
    | "current"
    | "none"
    | "failed";
  version: string | null;
  label: string | null;
  canRestart: boolean;
  enabled: boolean;
  prerelease: boolean;
  /** Unix seconds of the last check that reached GitHub this session. */
  checkedAt: number | null;
}

const PHASES: readonly UpdateView["phase"][] = [
  "idle",
  "checking",
  "downloading",
  "ready",
  "available",
  "installed",
  "current",
  "none",
  "failed",
];

export const IDLE_UPDATE: UpdateView = {
  phase: "idle",
  version: null,
  label: null,
  canRestart: false,
  enabled: true,
  prerelease: false,
  checkedAt: null,
};

type Listener = (view: UpdateView) => void;

let current: UpdateView = { ...IDLE_UPDATE };
const listeners = new Set<Listener>();
let started = false;

function emit(): void {
  for (const listener of listeners) listener(current);
}

export function subscribeUpdates(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}

function accept(value: unknown): UpdateView | null {
  if (!value || typeof value !== "object") return null;
  const row = value as UpdateView;
  if (!PHASES.includes(row.phase)) return null;
  if (row.version !== null) {
    if (typeof row.version !== "string" || row.version.length > 32) return null;
    if (!/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(row.version)) return null;
  }
  if (row.label !== null) {
    if (typeof row.label !== "string" || row.label.length > 120 || row.label.includes("\n")) {
      return null;
    }
  }
  if (typeof row.canRestart !== "boolean" || typeof row.enabled !== "boolean") return null;
  if (typeof row.prerelease !== "boolean") return null;
  const at = (row as { checkedAt?: unknown }).checkedAt;
  const checkedAt = typeof at === "number" && Number.isFinite(at) && at > 0 ? Math.floor(at) : null;
  return {
    phase: row.phase,
    version: row.version,
    label: row.label,
    canRestart: row.canRestart,
    enabled: row.enabled,
    prerelease: row.prerelease,
    checkedAt,
  };
}

function apply(value: unknown): void {
  const view = accept(value);
  if (!view) return;
  current = view;
  emit();
}

export function startUpdates(): void {
  if (started) return;
  started = true;
  void listen<unknown>("gd-update", (event) => apply(event.payload)).then(
    () => invoke<unknown>("update_status").then(apply).catch(() => {}),
    () => {},
  );
}

export function setUpdatesEnabled(enabled: boolean): Promise<void> {
  return invoke<unknown>("update_set_enabled", { enabled })
    .then(apply)
    .catch(() => {});
}

export function installWhenConvenient(): Promise<void> {
  return invoke<unknown>("update_install_when_convenient")
    .then(apply)
    .catch(() => {});
}

export function setPrerelease(enabled: boolean): Promise<void> {
  return invoke<unknown>("update_set_prerelease", { enabled })
    .then(apply)
    .catch(() => {});
}

/** Settings: "Check for updates". The result arrives as the view's phase. */
export function checkForUpdates(): Promise<void> {
  return invoke<unknown>("update_check_now")
    .then(apply)
    .catch(() => {});
}

/** "Last checked 2 minutes ago". `now` and `at` in seconds. */
export function checkedAgo(at: number | null, now: number): string {
  if (at === null) return "Not checked yet";
  const secs = Math.max(0, now - at);
  if (secs < 60) return "Last checked just now";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `Last checked ${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Last checked ${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `Last checked ${days} day${days === 1 ? "" : "s"} ago`;
}
