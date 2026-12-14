// F-073: put the cursor in the grok.com prompt after the app opens something there. The page
// may still be routing, so it retries for a short while, and stops once the person moves on.
import { tick } from "svelte";
import { invoke } from "@tauri-apps/api/core";

export const RETRY_MS = 150;
export const RETRY_FOR_MS = 3000;

const MOVED = ["pointerdown", "keydown"] as const;
let stopCurrent: (() => void) | null = null;

/** The person moved on: nothing pending may take focus. */
export function cancelChatFocus(): void {
  stopCurrent?.();
}

/**
 * Call before opening, so that moving on while the page opens also cancels.
 * The returned function focuses the prompt once the page has been asked to open.
 */
export function claimChatFocus(): () => Promise<void> {
  cancelChatFocus();
  let live = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    live = false;
    clearTimeout(timer);
    for (const type of MOVED) window.removeEventListener(type, stop, true);
  };
  for (const type of MOVED) window.addEventListener(type, stop, true);
  stopCurrent = stop;

  async function focus(keep: boolean) {
    try {
      await invoke("chat_focus_composer", { keep });
    } catch {
      // The page is still shown; focus stays where the webview left it.
    }
  }

  return async () => {
    await tick();
    if (!live) return;
    // Only this first call moves focus to the chat webview. Retries stay inside the page.
    await focus(false);
    const until = Date.now() + RETRY_FOR_MS;
    const again = () => {
      if (!live) return;
      if (Date.now() >= until) return stop();
      timer = setTimeout(() => void focus(true).then(again), RETRY_MS);
    };
    again();
  };
}
