// Token contract and theme choice. Built-in colors live only in tokens.css.
// A user theme is data: validated token overrides on top of Grok Dark or Grok Light.
// Keep the validators in sync with src-tauri/src/ext.rs.

export const DEFAULT_THEME = "dark";
const KEY = "grok-desktop.theme";

export type TokenKind = "color" | "font";

export interface TokenDef {
  name: string;
  kind: TokenKind;
}

/** Every color and font custom property in tokens.css, in file order. */
export const TOKENS: readonly TokenDef[] = [
  { name: "--canvas", kind: "color" },
  { name: "--pane", kind: "color" },
  { name: "--elevated", kind: "color" },
  { name: "--ink", kind: "color" },
  { name: "--ink-secondary", kind: "color" },
  { name: "--ink-tertiary", kind: "color" },
  { name: "--border", kind: "color" },
  { name: "--border-strong", kind: "color" },
  { name: "--accent", kind: "color" },
  { name: "--on-accent", kind: "color" },
  { name: "--danger", kind: "color" },
  { name: "--success", kind: "color" },
  { name: "--warn", kind: "color" },
  { name: "--label-blue", kind: "color" },
  { name: "--label-green", kind: "color" },
  { name: "--label-amber", kind: "color" },
  { name: "--label-red", kind: "color" },
  { name: "--label-slate", kind: "color" },
  { name: "--label-sand", kind: "color" },
  { name: "--usage-build", kind: "color" },
  { name: "--usage-chat", kind: "color" },
  { name: "--usage-imagine", kind: "color" },
  { name: "--usage-app", kind: "color" },
  { name: "--usage-other", kind: "color" },
  { name: "--usage-bot", kind: "color" },
  { name: "--usage-total", kind: "color" },
  { name: "--avatar-1", kind: "color" },
  { name: "--avatar-2", kind: "color" },
  { name: "--avatar-3", kind: "color" },
  { name: "--avatar-4", kind: "color" },
  { name: "--avatar-5", kind: "color" },
  { name: "--avatar-6", kind: "color" },
  { name: "--font-ui", kind: "font" },
  { name: "--font-mono", kind: "font" },
];

/**
 * The original four first, then the F-045 pack: dark themes, then light ones.
 * `scheme` is each palette's light/dark; System has none and follows the device.
 */
export const BUILTINS = [
  { id: "dark", label: "Grok Dark", scheme: "dark" },
  { id: "ayu-dark", label: "Ayu Dark", scheme: "dark" },
  { id: "light", label: "Grok Light", scheme: "light" },
  { id: "system", label: "System", scheme: null },
  { id: "dracula", label: "Dracula", scheme: "dark" },
  { id: "nord", label: "Nord", scheme: "dark" },
  { id: "catppuccin-mocha", label: "Catppuccin Mocha", scheme: "dark" },
  { id: "tokyo-night", label: "Tokyo Night", scheme: "dark" },
  { id: "gruvbox-dark", label: "Gruvbox Dark", scheme: "dark" },
  { id: "one-dark", label: "One Dark", scheme: "dark" },
  { id: "solarized-dark", label: "Solarized Dark", scheme: "dark" },
  { id: "github-dark", label: "GitHub Dark", scheme: "dark" },
  { id: "rose-pine", label: "Rosé Pine", scheme: "dark" },
  { id: "catppuccin-latte", label: "Catppuccin Latte", scheme: "light" },
  { id: "solarized-light", label: "Solarized Light", scheme: "light" },
  { id: "github-light", label: "GitHub Light", scheme: "light" },
] as const;

export type BuiltinId = (typeof BUILTINS)[number]["id"];

/** Built-in cycle order. Custom ids are appended, sorted, by cycleIds(). */
export const THEMES = BUILTINS;

const TOKEN_BY_NAME = new Map(TOKENS.map((token) => [token.name, token.kind]));
const BUILTIN_IDS = new Set<string>(BUILTINS.map((theme) => theme.id));
const BANNED = ["url(", ";", "{", "}", "/*", "expression"];

export interface UserTheme {
  id: string;
  name: string;
  base: "dark" | "light";
  tokens: Record<string, string>;
}

export type ThemeResult = { ok: true; theme: UserTheme } | { ok: false; reason: string };

let customs: UserTheme[] = [];
let catalogReady = false;
let choice = DEFAULT_THEME;
let watching = false;

export function isBuiltin(id: string): id is BuiltinId {
  return BUILTIN_IDS.has(id);
}

/** Light or dark for a painted `data-theme` value (a built-in id, or a custom theme's base). */
export function schemeOf(painted: string | undefined): "dark" | "light" {
  return BUILTINS.find((theme) => theme.id === painted)?.scheme ?? "dark";
}

export function tokenKind(name: string): TokenKind | null {
  return TOKEN_BY_NAME.get(name) ?? null;
}

/** Ids a theme file is allowed to use. Built-ins are rejected separately. */
export function isCustomId(id: string): boolean {
  return /^[a-z0-9-]{1,40}$/.test(id);
}

function banned(value: string): boolean {
  const lower = value.toLowerCase();
  return BANNED.some((needle) => lower.includes(needle));
}

function byte(part: string): boolean {
  if (!/^\d{1,3}$/.test(part)) return false;
  const value = Number(part);
  return value <= 255;
}

function validAlpha(part: string): boolean {
  if (part.endsWith("%")) {
    const num = part.slice(0, -1);
    return /^\d{1,3}$/.test(num) && Number(num) <= 100;
  }
  if (part === "0" || part === "1") return true;
  const dot = part.indexOf(".");
  if (dot < 0) return false;
  const whole = part.slice(0, dot);
  const frac = part.slice(dot + 1);
  if (!/^\d{1,6}$/.test(frac)) return false;
  if (whole === "" || whole === "0") return true;
  return whole === "1" && /^0+$/.test(frac);
}

function rgb(inner: string, alpha: boolean): boolean {
  const bits = inner.split(",").map((part) => part.trim());
  if (bits.length !== (alpha ? 4 : 3)) return false;
  if (!bits.slice(0, 3).every(byte)) return false;
  return alpha ? validAlpha(bits[3]) : true;
}

/** #rgb, #rrggbb, #rrggbbaa, rgb(), or rgba(). Anything else is rejected. */
export function validColor(value: string): boolean {
  if (value.length > 80 || banned(value)) return false;
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value)) return true;
  if (value.startsWith("rgb(") && value.endsWith(")")) return rgb(value.slice(4, -1), false);
  if (value.startsWith("rgba(") && value.endsWith(")")) return rgb(value.slice(5, -1), true);
  return false;
}

/** A font stack. Letters, digits, spaces, and a few separators. No CSS syntax. */
export function validFont(value: string): boolean {
  if (!value || value.length > 120 || banned(value)) return false;
  if (!/^[A-Za-z0-9 ,."'_-]+$/.test(value)) return false;
  return /[A-Za-z]/.test(value);
}

export function validName(value: string): boolean {
  const name = value.trim();
  if (!name || name.length > 60 || name !== value) return false;
  if ([...name].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return false;
  if (/[<>]/.test(name) || banned(name)) return false;
  return true;
}

/**
 * Strict theme object. Missing tokens are not an error: the caller leaves them
 * unset so the base theme shows through.
 */
export function validateTheme(value: unknown): ThemeResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, reason: "not json" };
  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw);
  if (keys.length !== 4 || keys.some((key) => key !== "id" && key !== "name" && key !== "base" && key !== "tokens")) {
    return { ok: false, reason: "not json" };
  }
  if (typeof raw.id !== "string" || !isCustomId(raw.id)) return { ok: false, reason: "bad id" };
  if (isBuiltin(raw.id)) return { ok: false, reason: "built-in id" };
  if (typeof raw.name !== "string" || !validName(raw.name)) return { ok: false, reason: "bad name" };
  if (raw.base !== "dark" && raw.base !== "light") return { ok: false, reason: "bad base" };
  if (!raw.tokens || typeof raw.tokens !== "object" || Array.isArray(raw.tokens)) return { ok: false, reason: "not json" };
  const entries = Object.entries(raw.tokens as Record<string, unknown>);
  if (entries.length > TOKENS.length) return { ok: false, reason: "unknown token" };
  const tokens: Record<string, string> = {};
  for (const [name, entry] of entries) {
    const kind = tokenKind(name);
    if (!kind) return { ok: false, reason: "unknown token" };
    if (typeof entry !== "string") return { ok: false, reason: "rejected value" };
    const text = entry.trim();
    if (banned(text)) return { ok: false, reason: "rejected value" };
    if (kind === "color" && !validColor(text)) return { ok: false, reason: "bad color" };
    if (kind === "font" && !validFont(text)) return { ok: false, reason: "bad font" };
    tokens[name] = text;
  }
  return { ok: true, theme: { id: raw.id, name: raw.name, base: raw.base, tokens } };
}

/** Token names a theme sets, and the known names it leaves to the base theme. */
export function splitTokens(names: readonly string[]): { inline: string[]; fallback: string[] } {
  const seen = new Set<string>();
  const inline: string[] = [];
  for (const name of names) {
    if (!TOKEN_BY_NAME.has(name) || seen.has(name)) continue;
    seen.add(name);
    inline.push(name);
  }
  const fallback = TOKENS.map((token) => token.name).filter((name) => !seen.has(name));
  return { inline, fallback };
}

export function cycleIds(customIds: readonly string[]): string[] {
  const extras = [...new Set(customIds.filter((id) => isCustomId(id) && !isBuiltin(id)))].sort();
  return [...BUILTINS.map((theme) => theme.id), ...extras];
}

export function nextThemeId(current: string, customIds: readonly string[]): string {
  const order = cycleIds(customIds);
  const index = order.indexOf(current);
  return order[(index + 1) % order.length];
}

export function swatchStyle(theme: UserTheme): string {
  const bits: string[] = [];
  for (const token of TOKENS) {
    const value = theme.tokens[token.name];
    if (value) bits.push(`${token.name}:${value}`);
  }
  return bits.join(";");
}

export function customThemes(): readonly UserTheme[] {
  return customs;
}

function prefersDark(): MediaQueryList | null {
  try {
    const query = globalThis.matchMedia;
    if (typeof query !== "function") return null;
    return query("(prefers-color-scheme: dark)");
  } catch {
    return null;
  }
}

export function systemBase(): "dark" | "light" {
  const media = prefersDark();
  if (!media) return "dark";
  return media.matches ? "dark" : "light";
}

function readStored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function writeStored(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // The in-session theme still applies.
  }
}

export function loadTheme(): string {
  const saved = readStored();
  if (saved && (isBuiltin(saved) || isCustomId(saved))) return saved;
  return DEFAULT_THEME;
}

function dispatch(id: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<string>("gd-theme", { detail: id }));
}

function root(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.documentElement;
}

function clearInline(element: HTMLElement): void {
  for (const token of TOKENS) element.style.removeProperty(token.name);
}

function paintBuiltin(element: HTMLElement, id: BuiltinId): void {
  clearInline(element);
  element.dataset.theme = id === "system" ? systemBase() : id;
}

function watchSystem(): void {
  if (watching) return;
  const media = prefersDark();
  if (!media) return;
  watching = true;
  const onChange = () => {
    if (choice !== "system") return;
    const element = root();
    if (!element) return;
    element.dataset.theme = systemBase();
    dispatch("system");
  };
  if (typeof media.addEventListener === "function") media.addEventListener("change", onChange);
  else media.addListener(onChange);
}

/**
 * Apply a built-in or a loaded custom theme. An unknown id paints Grok Dark.
 * Before the catalog has loaded, a saved custom id is kept and not overwritten.
 */
export function applyTheme(id: string): void {
  const element = root();
  const known = isBuiltin(id) || customs.some((theme) => theme.id === id);
  const requested = known || isCustomId(id) ? id : DEFAULT_THEME;
  if (!element) {
    choice = requested;
    return;
  }
  if (requested === "system") {
    paintBuiltin(element, "system");
    watchSystem();
  } else if (isBuiltin(requested)) {
    paintBuiltin(element, requested);
  } else {
    const custom = customs.find((theme) => theme.id === requested);
    if (!custom) {
      paintBuiltin(element, DEFAULT_THEME);
      element.dataset.themeChoice = catalogReady ? DEFAULT_THEME : requested;
      choice = catalogReady ? DEFAULT_THEME : requested;
      if (catalogReady) writeStored(DEFAULT_THEME);
      dispatch(choice);
      return;
    }
    element.dataset.theme = custom.base;
    for (const token of TOKENS) {
      const value = custom.tokens[token.name];
      if (value) element.style.setProperty(token.name, value);
      else element.style.removeProperty(token.name);
    }
  }
  element.dataset.themeChoice = requested;
  choice = requested;
  writeStored(requested);
  dispatch(requested);
}

/** Replace the custom catalog. Ready means a missing saved id may fall back to Grok Dark. */
export function setCustomThemes(themes: readonly UserTheme[], ready: boolean): void {
  const accepted: UserTheme[] = [];
  const seen = new Set<string>();
  for (const theme of themes) {
    const checked = validateTheme(theme);
    if (!checked.ok || seen.has(checked.theme.id)) continue;
    seen.add(checked.theme.id);
    accepted.push(checked.theme);
  }
  accepted.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  customs = accepted;
  if (ready) catalogReady = true;
  applyTheme(loadTheme());
}

export function cycleTheme(): string {
  const current = root()?.dataset.themeChoice || loadTheme();
  const next = nextThemeId(current, customs.map((theme) => theme.id));
  applyTheme(next);
  return next;
}

export function onTheme(fn: (id: string) => void): () => void {
  const handler = (event: Event) => fn((event as CustomEvent<string>).detail);
  window.addEventListener("gd-theme", handler);
  return () => window.removeEventListener("gd-theme", handler);
}
