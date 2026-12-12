// Chat pane load state (F-021). Rust watches the grok.com page load and reports
// loading, ready, slow or failed. On a problem the UI hides the native pane and
// shows its own quiet state with Retry, so a bad network is never a white block.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type LoadState = "loading" | "ready" | "slow" | "failed";

export function parseLoadState(value: unknown): LoadState | null {
  return value === "loading" || value === "ready" || value === "slow" || value === "failed" ? value : null;
}

/** The pane is hidden only after a problem, until grok.com loads again. */
export function showOffline(state: LoadState, hadProblem: boolean): boolean {
  if (state === "slow" || state === "failed") return true;
  return state === "loading" && hadProblem;
}

export interface OfflineCopy {
  title: string;
  hint: string;
  busy: boolean;
}

export function offlineCopy(state: LoadState): OfflineCopy {
  if (state === "failed") {
    return { title: "Can't reach grok.com", hint: "Check your connection. We'll keep trying in the background.", busy: false };
  }
  if (state === "slow") {
    return { title: "grok.com is taking a while", hint: "Still trying. You can retry now.", busy: false };
  }
  return { title: "Connecting to grok.com…", hint: "This can take a moment on a slow network.", busy: true };
}

/** Seconds before the next automatic retry while grok.com stays unreachable. */
export function retryDelay(attempt: number): number {
  return Math.min(120, 15 * 2 ** Math.max(0, attempt));
}

export function reloadChat(): Promise<void> {
  return invoke("chat_reload").then(() => {}).catch(() => {});
}

/** Current state now and on every change. Returns a disposer. */
export function watchLoadState(cb: (state: LoadState) => void): () => void {
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void invoke("chat_load_state")
    .then((value) => {
      const state = parseLoadState(value);
      if (state && !disposed) cb(state);
    })
    .catch(() => {});
  void listen("gd-chat-load", (event) => {
    const state = parseLoadState(event.payload);
    if (state && !disposed) cb(state);
  })
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch(() => {});
  return () => {
    disposed = true;
    unlisten?.();
  };
}
