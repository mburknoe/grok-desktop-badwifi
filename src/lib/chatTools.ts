// Zoom, find, and copy helpers for the chat shortcuts. Pure parts are exported for tests.
import { invoke } from "@tauri-apps/api/core";
import { gdFindPaint, gdFindStep } from "./findStep";

const ZOOM_KEY = "grok-desktop.zoom";
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

/** The next zoom step in a direction; 0 resets to 100%. */
export function stepZoom(current: number, dir: -1 | 0 | 1): number {
  if (dir === 0 || !Number.isFinite(current)) return 1;
  if (dir > 0) return ZOOM_STEPS.find((step) => step > current + 0.001) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  const lower = ZOOM_STEPS.filter((step) => step < current - 0.001);
  return lower.length ? lower[lower.length - 1] : ZOOM_STEPS[0];
}

export function zoomLabel(factor: number): string {
  return `Zoom ${Math.round(factor * 100)}%`;
}

export function loadZoom(): number {
  try {
    const value = Number(localStorage.getItem(ZOOM_KEY));
    return ZOOM_STEPS.includes(value as (typeof ZOOM_STEPS)[number]) ? value : 1;
  } catch {
    return 1;
  }
}

/** Apply to the grok.com pane and persist. The app's own panes use CSS zoom. */
export async function applyZoom(factor: number): Promise<void> {
  try {
    localStorage.setItem(ZOOM_KEY, String(factor));
  } catch {
    // Zoom still applies for this run.
  }
  try {
    await invoke("chat_set_zoom", { factor });
  } catch {
    // Outside the shell there is no chat pane.
  }
}

export async function copyLast(kind: "answer" | "code"): Promise<string> {
  try {
    const count = await invoke<number>("chat_copy_last", { kind });
    if (count > 0) return kind === "answer" ? "Copied the last answer" : "Copied the last code block";
    return kind === "answer" ? "No answer to copy on this page" : "No code block on this page";
  } catch {
    return "Couldn't copy from the chat";
  }
}

export async function findInChat(text: string, backwards: boolean, restart: boolean): Promise<boolean> {
  try {
    return await invoke<boolean>("chat_find", { text, backwards, restart });
  } catch {
    return false;
  }
}

export function clearChatFind(): void {
  void invoke("chat_find_clear").catch(() => {});
}

// The last match in the app document. The selection goes back to the find box
// after each step, so the next one starts from here.
let appMatch: Range | null = null;

/** Drop the app document's match and its highlight. */
export function clearAppFind(): void {
  appMatch = null;
  gdFindPaint(null);
  window.getSelection()?.removeAllRanges();
}

/** Find in the app's own document (Terminal and Settings). */
export function findInApp(text: string, backwards: boolean, restart: boolean): boolean {
  const from = restart ? null : appMatch;
  clearAppFind();
  if (!text) return false;
  const sel = window.getSelection();
  if (from?.startContainer.isConnected) sel?.addRange(from);
  try {
    if (!gdFindStep(text, backwards, false) || !sel?.rangeCount) return false;
    appMatch = sel.getRangeAt(0).cloneRange();
    gdFindPaint(appMatch);
    return true;
  } catch {
    return false;
  }
}
