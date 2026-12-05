// Which of the Bots, Projects and Chats sections are collapsed. Same store as
// the theme: localStorage on the UI webview, so it survives restarts.
import type { Flags } from "./sidebarNav.ts";

const KEY = "grok-desktop.sidebar-sections";

type SectionFlags = Pick<Flags, "botsOpen" | "projectsOpen" | "chatsOpen">;

export function parseSections(raw: string | null): Required<SectionFlags> {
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
  };
}

export function loadSections(): Required<SectionFlags> {
  try {
    return parseSections(localStorage.getItem(KEY));
  } catch {
    return parseSections(null);
  }
}

export function saveSections({ botsOpen, projectsOpen, chatsOpen }: SectionFlags): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ botsOpen, projectsOpen, chatsOpen }));
  } catch {
    // The in-session state still applies.
  }
}
