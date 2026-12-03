// Usage bar visibility. Default on. Same local store as the other chrome prefs.
const KEY = "grok-desktop.usage-bar";
const EVENT = "gd-usage-bar";

export function usageVisibleFrom(raw: string | null): boolean {
  return raw !== "0" && raw !== "false";
}

export function loadUsageVisible(): boolean {
  try {
    return usageVisibleFrom(localStorage.getItem(KEY));
  } catch {
    return true;
  }
}

export function commitUsageVisible(visible: boolean): boolean {
  try {
    localStorage.setItem(KEY, visible ? "1" : "0");
  } catch {
    // The in-session toggle still applies.
  }
  window.dispatchEvent(new CustomEvent<boolean>(EVENT, { detail: visible }));
  return visible;
}

export function onUsageVisible(fn: (visible: boolean) => void): () => void {
  const handler = (event: Event) => fn((event as CustomEvent<boolean>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
