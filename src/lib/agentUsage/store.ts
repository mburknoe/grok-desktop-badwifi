// F-082: the one place that talks to Rust for Global Agent Usage. Nothing here runs until
// startAgentUsage() is called, and that happens only while the readout is on screen.
import { invoke } from "@tauri-apps/api/core";
import { fetchAccountUsage } from "../usage/account";
import type { AccountUsage } from "../usage/format";
import { normalizeReport, type AgentUsageReport, type InstallResult } from "./model";

export interface AgentUsageState {
  report: AgentUsageReport | null;
  account: AccountUsage | null;
  loading: boolean;
  installing: boolean;
  installError: string | null;
}

const REFRESH_MS = 5 * 60_000;

let state: AgentUsageState = { report: null, account: null, loading: false, installing: false, installError: null };
const listeners = new Set<(s: AgentUsageState) => void>();
let users = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function set(patch: Partial<AgentUsageState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener(state);
}

export function getAgentUsage(): AgentUsageState {
  return state;
}

export function subscribeAgentUsage(listener: (s: AgentUsageState) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function refreshAgentUsage(force: boolean): Promise<void> {
  set({ loading: true });
  try {
    const [report, account] = await Promise.all([
      invoke("agent_usage", { force }).then(normalizeReport, () => null),
      fetchAccountUsage(force),
    ]);
    set({ report: report ?? state.report, account, loading: false });
  } catch {
    set({ loading: false });
  }
}

function schedule() {
  clearTimeout(timer);
  if (users === 0) return;
  timer = setTimeout(() => {
    // A hidden window skips the run and checks again at the next tick.
    if (typeof document === "undefined" || document.visibilityState !== "hidden") void refreshAgentUsage(false);
    schedule();
  }, REFRESH_MS);
}

/** Start (reference counted). Returns the stop function. */
export function startAgentUsage(): () => void {
  users += 1;
  if (users === 1) {
    void refreshAgentUsage(false);
    schedule();
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    users -= 1;
    if (users === 0) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}

export async function installAgentUsage(): Promise<InstallResult> {
  set({ installing: true, installError: null });
  let result: InstallResult;
  try {
    result = (await invoke("agent_usage_install")) as InstallResult;
  } catch {
    result = { ok: false, version: null, path: null, error: "The install failed." };
  }
  set({ installing: false, installError: result.ok ? null : (result.error ?? "The install failed.") });
  if (result.ok) await refreshAgentUsage(true);
  return result;
}

export function openReleases(): void {
  void invoke("agent_usage_open_releases").catch(() => {});
}
