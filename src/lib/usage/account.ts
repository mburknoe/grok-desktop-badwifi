// Ask Rust for the CLI account figure. The UI never sees the token or the raw body.
import { invoke } from "@tauri-apps/api/core";
import { EMPTY_ACCOUNT, normalizeAccount, type AccountUsage } from "./format";

let latest: AccountUsage = { ...EMPTY_ACCOUNT };
let loaded = false;
let inflight: Promise<AccountUsage> | null = null;

export async function fetchAccountUsage(force: boolean): Promise<AccountUsage> {
  const run = (async () => {
    try {
      return normalizeAccount(await invoke("account_usage", { force }));
    } catch {
      return { ...EMPTY_ACCOUNT };
    }
  })();
  inflight = run;
  try {
    const next = await run;
    latest = next;
    loaded = true;
    return next;
  } finally {
    if (inflight === run) inflight = null;
  }
}

/** The figure the usage bar already asked for. Does not start a new request. */
export async function accountFigureForGate(): Promise<AccountUsage | null> {
  if (inflight) {
    try {
      await inflight;
    } catch {
      // The stored figure stays as it was.
    }
  }
  return loaded ? latest : null;
}
