// Chat pane options. Same store as the theme: localStorage on the UI webview.
// The chat webview cannot read this. pushChatLayout asks Rust to evaluate a
// fixed flag update in that page. Defaults are on.
import { invoke } from "@tauri-apps/api/core";

export interface ChatLayoutPrefs {
  fullWidth: boolean;
  hideSidebar: boolean;
  maxWidth: number | null;
  /** F-022: follow the app theme inside the grok.com page. */
  themePage: boolean;
}

export const DEFAULT_CHAT_LAYOUT: ChatLayoutPrefs = {
  fullWidth: true,
  hideSidebar: true,
  maxWidth: null,
  themePage: true,
};

export const MAX_WIDTH_MIN = 480;
export const MAX_WIDTH_MAX = 4000;

const KEY = "grok-desktop.chat-layout";
const EVENT = "gd-chat-layout";

export function normalizeChatLayout(value: Partial<ChatLayoutPrefs> | null | undefined): ChatLayoutPrefs {
  const max = value?.maxWidth;
  const maxWidth =
    typeof max === "number" && Number.isFinite(max) && max >= MAX_WIDTH_MIN && max <= MAX_WIDTH_MAX
      ? Math.round(max)
      : null;
  return {
    fullWidth: typeof value?.fullWidth === "boolean" ? value.fullWidth : true,
    hideSidebar: typeof value?.hideSidebar === "boolean" ? value.hideSidebar : true,
    maxWidth,
    themePage: typeof value?.themePage === "boolean" ? value.themePage : true,
  };
}

export function loadChatLayout(): ChatLayoutPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_CHAT_LAYOUT };
    return normalizeChatLayout(JSON.parse(raw) as Partial<ChatLayoutPrefs>);
  } catch {
    return { ...DEFAULT_CHAT_LAYOUT };
  }
}

function save(prefs: ChatLayoutPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // The in-session toggle still applies.
  }
}

export async function pushChatLayout(prefs: ChatLayoutPrefs): Promise<void> {
  await invoke("chat_apply_layout", {
    fullWidth: prefs.fullWidth,
    hideSidebar: prefs.hideSidebar,
    maxWidth: prefs.maxWidth,
  });
  await invoke("chat_set_theme_enabled", { enabled: prefs.themePage });
}

/** Persist, tell other chrome, and ask Rust to update the chat page. */
export function commitChatLayout(prefs: ChatLayoutPrefs): ChatLayoutPrefs {
  const next = normalizeChatLayout(prefs);
  save(next);
  window.dispatchEvent(new CustomEvent<ChatLayoutPrefs>(EVENT, { detail: next }));
  void pushChatLayout(next).catch(() => {});
  return next;
}

export function onChatLayout(fn: (prefs: ChatLayoutPrefs) => void): () => void {
  const handler = (event: Event) => fn((event as CustomEvent<ChatLayoutPrefs>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}

/** F-030: the reading column DESIGN.md and the mockups use. */
export const READING_WIDTH = 860;

export type ChatWidthMode = "full" | "reading" | "stock";

/** Which Chat width choice the prefs amount to. A custom max width counts as full width. */
export function chatWidthMode(prefs: ChatLayoutPrefs): ChatWidthMode {
  if (!prefs.fullWidth) return "stock";
  return prefs.maxWidth === READING_WIDTH ? "reading" : "full";
}

export function withChatWidthMode(prefs: ChatLayoutPrefs, mode: ChatWidthMode): ChatLayoutPrefs {
  if (mode === "stock") return { ...prefs, fullWidth: false };
  if (mode === "reading") return { ...prefs, fullWidth: true, maxWidth: READING_WIDTH };
  return { ...prefs, fullWidth: true, maxWidth: prefs.maxWidth === READING_WIDTH ? null : prefs.maxWidth };
}

/** #162: classify the Max width field text. Empty means "fill the pane". */
export function maxDraftState(raw: string): "empty" | "valid" | "invalid" {
  const trimmed = raw.trim();
  if (trimmed === "") return "empty";
  if (!/^\d+$/.test(trimmed)) return "invalid";
  const n = Number(trimmed);
  return n < MAX_WIDTH_MIN || n > MAX_WIDTH_MAX ? "invalid" : "valid";
}
