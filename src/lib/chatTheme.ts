// Chat pane theme (F-017). Reads the active token values from the UI document and
// asks Rust to evaluate them into the grok.com page. The chat webview has no IPC.
import { invoke } from "@tauri-apps/api/core";
import { customThemes, isBuiltin, onTheme } from "./theme";

export const CHAT_COLORS = [
  "canvas",
  "pane",
  "elevated",
  "ink",
  "ink-secondary",
  "ink-tertiary",
  "border",
  "border-strong",
  "accent",
  "danger",
  "success",
  "warn",
] as const;

export interface ChatTheme {
  scheme: "dark" | "light";
  colors: Record<(typeof CHAT_COLORS)[number], string>;
}

/** Resolved tokens of the painted theme, or null if any is missing. */
export function readChatTheme(element: HTMLElement = document.documentElement): ChatTheme | null {
  const style = getComputedStyle(element);
  const colors = {} as ChatTheme["colors"];
  for (const name of CHAT_COLORS) {
    const value = style.getPropertyValue(`--${name}`).trim();
    if (!value) return null;
    colors[name] = value;
  }
  // A custom theme's dataset.theme is its base; Ayu Dark is the other dark built-in.
  return { scheme: element.dataset.theme === "light" ? "light" : "dark", colors };
}

function push(id: string): void {
  // A saved custom theme that has not loaded yet paints a placeholder. Keep the last one.
  if (!isBuiltin(id) && !customThemes().some((theme) => theme.id === id)) return;
  const theme = readChatTheme();
  if (!theme) return;
  void Promise.resolve()
    .then(() => invoke("chat_apply_theme", { theme }))
    .catch(() => {});
}

/** Call before the first applyTheme so the startup theme is sent too. */
export function followChatTheme(): () => void {
  return onTheme(push);
}
