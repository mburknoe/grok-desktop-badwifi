// Where weekly usage is shown. Same local store as the other chrome prefs.
export const USAGE_MODES = [
  { id: "pill", label: "Title-bar pill" },
  { id: "bar", label: "Sidebar bar" },
  { id: "ring", label: "Ring" },
  { id: "off", label: "Off" },
] as const;
export type UsageMode = (typeof USAGE_MODES)[number]["id"];
export type UsageVariant = Exclude<UsageMode, "off">;

const KEY = "grok-desktop.usage-display";
/** The style to bring back when the toggle shortcut turns usage on again. */
const LAST = "grok-desktop.usage-display-last";
/** The F-003 show/hide switch. Read only, to carry "hidden" over as Off. */
const LEGACY = "grok-desktop.usage-bar";
const EVENT = "gd-usage-display";

function isMode(value: unknown): value is UsageMode {
  return USAGE_MODES.some((mode) => mode.id === value);
}

export function usageModeFrom(raw: string | null, legacy: string | null): UsageMode {
  if (isMode(raw)) return raw;
  return legacy === "0" || legacy === "false" ? "off" : "pill";
}

/** The sidebar bar has no room in a collapsed sidebar, so it becomes the ring. */
export function usageVariant(mode: UsageMode, collapsed: boolean): UsageVariant | null {
  if (mode === "off") return null;
  return mode === "bar" && collapsed ? "ring" : mode;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function loadUsageMode(): UsageMode {
  return usageModeFrom(read(KEY), read(LEGACY));
}

export function commitUsageMode(mode: UsageMode): UsageMode {
  try {
    localStorage.setItem(KEY, mode);
    if (mode !== "off") localStorage.setItem(LAST, mode);
  } catch {
    // The in-session choice still applies.
  }
  window.dispatchEvent(new CustomEvent<UsageMode>(EVENT, { detail: mode }));
  return mode;
}

export function toggleUsage(): UsageMode {
  if (loadUsageMode() !== "off") return commitUsageMode("off");
  const last = read(LAST);
  return commitUsageMode(isMode(last) && last !== "off" ? last : "pill");
}

export function onUsageMode(fn: (mode: UsageMode) => void): () => void {
  const handler = (event: Event) => fn((event as CustomEvent<UsageMode>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
