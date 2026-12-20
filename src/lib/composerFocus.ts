/**
 * #165: put the keyboard in a text box that may not be usable yet.
 *
 * Opening or creating a Terminal session swaps the view, mounts the pane (the first time,
 * after a lazy import), and can leave the composer disabled for a moment while the agent
 * starts. This tries right away, then retries on a short, bounded schedule until the box
 * exists and is enabled. It gives up as soon as the person clicks, types, or focus moves to
 * some other element (a rename box, a menu, the sidebar by arrow keys), so it never steals
 * focus back. Only one request is live at a time: a newer one replaces the older.
 */

export type FocusOptions = {
  /** Finds the box. Called on every attempt, since the element can be replaced. */
  find: () => HTMLElement | null;
  /** Delay between attempts, in ms. */
  interval?: number;
  /** Total time to keep trying, in ms. */
  timeout?: number;
};

type Pending = { cancel: () => void };
let pending: Pending | null = null;

function usable(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  return !(el as HTMLTextAreaElement | HTMLInputElement).disabled && el.getAttribute("aria-disabled") !== "true";
}

/** Stop a pending request, for example when another view takes the keyboard. */
export function cancelFocusWhenReady(): void {
  pending?.cancel();
  pending = null;
}

/** Resolves true once the box has focus, false if it gave up or was replaced. */
export function focusWhenReady({ find, interval = 100, timeout = 8000 }: FocusOptions): Promise<boolean> {
  cancelFocusWhenReady();
  return new Promise<boolean>((resolve) => {
    // Where focus was when asked: moving back there (e.g. the sidebar row that was
    // clicked takes focus again) is not the person going somewhere else.
    const origin = document.activeElement;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let done = false;

    const finish = (result: boolean) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("keydown", onKey, true);
      if (pending === self) pending = null;
      resolve(result);
    };
    const onPointer = () => finish(false);
    const MODIFIERS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph"]);
    const onKey = (event: KeyboardEvent) => {
      if (MODIFIERS.has(event.key) || event.target === find()) return;
      finish(false);
    };
    const onFocusIn = (event: FocusEvent) => {
      const to = event.target;
      if (to === origin || to === document.body || !(to instanceof HTMLElement)) return;
      if (to === find()) return;
      finish(false);
    };
    const self: Pending = { cancel: () => finish(false) };
    pending = self;
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("keydown", onKey, true);

    const attempt = () => {
      timer = null;
      if (done) return;
      const el = find();
      if (usable(el)) {
        el.focus();
        if (document.activeElement === el) {
          finish(true);
          return;
        }
      }
      if (Date.now() - started >= timeout) {
        finish(false);
        return;
      }
      timer = setTimeout(attempt, interval);
    };
    attempt();
  });
}
