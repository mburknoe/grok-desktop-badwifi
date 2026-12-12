// Which of the Bots, Projects and Chats sections are collapsed, and whether
// Chats is expanded past its cap (F-055). Same store as the theme: localStorage
// on the UI webview, so it survives restarts.
import type { Flags } from "./sidebarNav.ts";

const KEY = "grok-desktop.sidebar-sections";

type SectionFlags = Pick<Flags, "botsOpen" | "projectsOpen" | "chatsOpen" | "chatsMore">;

export function parseSections(raw: string | null): Required<Pick<SectionFlags, "botsOpen" | "projectsOpen" | "chatsOpen">> & Pick<SectionFlags, "chatsMore"> {
  let value: Partial<Record<keyof SectionFlags, unknown>> = {};
  try {
    value = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    // A damaged value falls back to everything open.
  }
  return {
    botsOpen: value.botsOpen !== false,
    projectsOpen: value.projectsOpen !== false,
    chatsOpen: value.chatsOpen !== false,
    // Only a saved "Show more" is kept; otherwise the cap applies.
    ...(value.chatsMore === true ? { chatsMore: true } : {}),
  };
}

export function loadSections(): ReturnType<typeof parseSections> {
  try {
    return parseSections(localStorage.getItem(KEY));
  } catch {
    return parseSections(null);
  }
}

export function saveSections({ botsOpen, projectsOpen, chatsOpen, chatsMore }: SectionFlags): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ botsOpen, projectsOpen, chatsOpen, chatsMore: chatsMore === true }));
  } catch {
    // The in-session state still applies.
  }
}
