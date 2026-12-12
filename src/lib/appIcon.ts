// F-038: the mark shown inside the app. The OS, window, taskbar and .exe icon is
// fixed at build time (scripts/ensure-icons.mjs) and never changes from here.
import manifest from "../../assets/icons/icons.json";

export interface AppIcon {
  id: string;
  label: string;
  /** The rounded tile, shown in the picker. */
  icon: string;
  /** The mark alone, shown in the app. */
  mark: string;
  /** Faint on light themes: show it on a dark plate there (icons.json `lightNeedsPlate`). */
  lightNeedsPlate: boolean;
}

// 192px copies made by scripts/gen-app-icons.mjs.
const files = import.meta.glob<string>("../../assets/icons/*/*-192.webp", {
  eager: true,
  query: "?url",
  import: "default",
});

const url = (id: string, kind: "icon" | "mark") => files[`../../assets/icons/${id}/${kind}-192.webp`];

export const APP_ICONS: readonly AppIcon[] = manifest.icons.map((entry) => ({
  id: entry.id,
  label: entry.label,
  lightNeedsPlate: "lightNeedsPlate" in entry && entry.lightNeedsPlate === true,
  icon: url(entry.id, "icon"),
  mark: url(entry.id, "mark"),
}));

export const DEFAULT_APP_ICON: string = manifest.default;
export const OS_APP_ICON: string = manifest.osIcon;

const KEY = "grok-desktop.app-icon";
const listeners = new Set<() => void>();

export function findAppIcon(id: string | null): AppIcon {
  return APP_ICONS.find((icon) => icon.id === id) ?? APP_ICONS.find((icon) => icon.id === DEFAULT_APP_ICON)!;
}

/** The saved choice. Missing or unknown ids read as the default. */
export function loadAppIcon(): string {
  try {
    return findAppIcon(localStorage.getItem(KEY)).id;
  } catch {
    return DEFAULT_APP_ICON;
  }
}

// Set only when storage refuses the write, so the pick still shows.
let unsaved: string | null = null;

export function currentAppIcon(): AppIcon {
  return findAppIcon(unsaved ?? loadAppIcon());
}

export function chooseAppIcon(id: string): void {
  const next = findAppIcon(id).id;
  try {
    localStorage.setItem(KEY, next);
    unsaved = null;
  } catch {
    unsaved = next;
  }
  for (const listener of listeners) listener();
}

export function onAppIcon(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
