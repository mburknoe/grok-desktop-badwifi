// Data-driven theme switching. Themes are token overrides in tokens.css.
export const THEMES = [
  { id: "dark", label: "Grok Dark" },
  { id: "ayu-dark", label: "Ayu Dark" },
  { id: "light", label: "Grok Light" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];
const KEY = "grok-desktop.theme";

export function loadTheme(): ThemeId {
  const saved = localStorage.getItem(KEY);
  return THEMES.some((t) => t.id === saved) ? (saved as ThemeId) : "dark";
}

export function applyTheme(id: ThemeId): void {
  document.documentElement.dataset.theme = id;
  localStorage.setItem(KEY, id);
}
