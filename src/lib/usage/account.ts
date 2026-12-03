// Ask Rust for the CLI account figure. The UI never sees the token or the raw body.
import { invoke } from "@tauri-apps/api/core";
import { EMPTY_ACCOUNT, normalizeAccount, type AccountUsage } from "./format";

export async function fetchAccountUsage(force: boolean): Promise<AccountUsage> {
  try {
    return normalizeAccount(await invoke("account_usage", { force }));
  } catch {
    return { ...EMPTY_ACCOUNT };
  }
}
