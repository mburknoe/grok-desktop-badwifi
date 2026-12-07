// Settings pages and their routes (F-037). No Tauri imports.
import type { IconName } from "../../components/Icon.svelte";

export const SETTINGS_PAGES = [
  { id: "appearance", label: "Appearance", icon: "palette" },
  { id: "chat", label: "Chat", icon: "chat" },
  { id: "terminal", label: "Terminal & Agents", icon: "term" },
  { id: "scheduled", label: "Scheduled", icon: "clock" },
  { id: "shortcuts", label: "Shortcuts", icon: "keys" },
  { id: "plugins", label: "Plugins", icon: "puzzle" },
  { id: "updates", label: "Updates", icon: "download" },
  { id: "about", label: "About", icon: "info" },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];

export type PageId = (typeof SETTINGS_PAGES)[number]["id"];

/** F-040 (agents) and F-042 (sessions talking to each other). False shows them inert, marked "Coming later". */
export const AGENT_HUB_LIVE: boolean = false;

const DEFAULT_PAGE: PageId = "appearance";
const KEY = "grok-desktop.settings-page";
const EVENT = "gd-settings-page";

export function isPageId(value: unknown): value is PageId {
  return SETTINGS_PAGES.some((page) => page.id === value);
}

export function pageLabel(id: PageId): string {
  return SETTINGS_PAGES.find((page) => page.id === id)!.label;
}

export function loadLastPage(): PageId {
  try {
    const raw = localStorage.getItem(KEY);
    return isPageId(raw) ? raw : DEFAULT_PAGE;
  } catch {
    return DEFAULT_PAGE;
  }
}

export function saveLastPage(id: PageId): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // The page still opens; it is just not remembered.
  }
}

export function isSettingsHash(hash: string): boolean {
  return /^#settings(\/|$)/.test(hash);
}

/** The page a hash asks for. Bare #settings is the last page; an unknown page is Appearance. */
export function pageFromHash(hash: string): PageId {
  if (!isSettingsHash(hash)) return loadLastPage();
  const name = hash.slice("#settings/".length);
  if (!name) return loadLastPage();
  return isPageId(name) ? name : DEFAULT_PAGE;
}

function setHash(hash: string): void {
  // replaceState: no history entries, and no hashchange echo.
  window.history.replaceState(window.history.state, "", hash || window.location.pathname + window.location.search);
}

export function showHash(id: PageId): void {
  setHash(`#settings/${id}`);
}

export function clearHash(): void {
  if (isSettingsHash(window.location.hash)) setHash("");
}

/** Ask for a page from outside Settings (Ctrl+/), whether or not Settings is open yet. */
export function goToSettings(id: PageId): void {
  showHash(id);
  window.dispatchEvent(new CustomEvent<PageId>(EVENT, { detail: id }));
}

export function onSettingsRequest(fn: (id: PageId) => void): () => void {
  const requested = (event: Event) => fn((event as CustomEvent<PageId>).detail);
  const hashed = () => {
    if (isSettingsHash(window.location.hash)) fn(pageFromHash(window.location.hash));
  };
  window.addEventListener(EVENT, requested);
  window.addEventListener("hashchange", hashed);
  return () => {
    window.removeEventListener(EVENT, requested);
    window.removeEventListener("hashchange", hashed);
  };
}

/** For the app shell: open Settings when a #settings link is loaded or followed. */
export function watchSettingsHash(open: () => void): () => void {
  const check = () => {
    if (isSettingsHash(window.location.hash)) open();
  };
  window.addEventListener("hashchange", check);
  check();
  return () => window.removeEventListener("hashchange", check);
}

export type EscStep = "ignore" | "clear" | "blur" | "back";

/** What Esc does in Settings: clear a search first, leave a text field second, then go back to chat. */
export function escStep(state: { recording: boolean; query: string; inField: boolean }): EscStep {
  if (state.recording) return "ignore";
  if (state.query) return "clear";
  // Leaving would drop what is typed (a half-written schedule), so step out of the field first.
  return state.inField ? "blur" : "back";
}
