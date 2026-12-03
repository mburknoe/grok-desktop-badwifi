// Data-driven theme switching. Themes are token overrides in tokens.css.
// Grok Dark is the only default. There is no system-theme or light fallback.
export const DEFAULT_THEME = "dark" as const;

export const THEMES = [
  { id: "dark", label: "Grok Dark" },
  { id: "ayu-dark", label: "Ayu Dark" },
  { id: "light", label: "Grok Light" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];
const KEY = "grok-desktop.theme";

export function isThemeId(value: string | null): value is ThemeId {
  return THEMES.some((t) => t.id === value);
}

/** Saved preference, or Grok Dark when none / unknown. Never follows the OS. */
export function loadTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(KEY);
    if (isThemeId(saved)) return saved;
  } catch {
    // localStorage can throw in private modes; still default to Grok Dark.
  }
  return DEFAULT_THEME;
}

export function applyTheme(id: ThemeId): void {
  document.documentElement.dataset.theme = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Persist when possible; the in-session theme still applies.
  }
  window.dispatchEvent(new CustomEvent<ThemeId>("gd-theme", { detail: id }));
}

/** Next theme in THEMES order. Grok Dark wraps to Ayu Dark, then Grok Light. */
export function cycleTheme(): ThemeId {
  const current = loadTheme();
  const index = THEMES.findIndex((theme) => theme.id === current);
  const next = THEMES[(index + 1) % THEMES.length].id;
  applyTheme(next);
  return next;
}

export function onTheme(fn: (id: ThemeId) => void): () => void {
  const handler = (event: Event) => fn((event as CustomEvent<ThemeId>).detail);
  window.addEventListener("gd-theme", handler);
  return () => window.removeEventListener("gd-theme", handler);
}
