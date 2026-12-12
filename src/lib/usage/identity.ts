// Name and email from the grok CLI login, for the sidebar account row (F-032).
// Rust reads only those two fields; the token never comes here.
import { invoke } from "@tauri-apps/api/core";

export interface AccountIdentity {
  name: string;
  email: string;
}

export const NO_IDENTITY: AccountIdentity = { name: "", email: "" };

export function normalizeIdentity(raw: unknown): AccountIdentity {
  if (!raw || typeof raw !== "object") return { ...NO_IDENTITY };
  const record = raw as { name?: unknown; email?: unknown };
  const name = typeof record.name === "string" ? record.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60) : "";
  const email =
    typeof record.email === "string" && /^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$/.test(record.email) && record.email.length <= 120
      ? record.email
      : "";
  return { name, email };
}

export async function loadIdentity(): Promise<AccountIdentity> {
  try {
    return normalizeIdentity(await invoke("account_identity"));
  } catch {
    return { ...NO_IDENTITY };
  }
}

/** "Michael Burk" -> "MB". Empty when there is no name. */
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}
