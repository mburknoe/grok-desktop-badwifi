// Single seam for the Chat pane layout. The Rust side (src-tauri/src/layout.rs)
// owns the child webview; this module only reports where the slot is.
// If same-window child webviews prove flaky, swap this module + layout.rs.
import { invoke } from "@tauri-apps/api/core";

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function setVisible(visible: boolean): void {
  invoke("chat_set_visible", { visible }).catch(() => {});
}

/** Keep the native Chat webview aligned with a DOM element. Returns a disposer that hides it. */
export function trackChatSlot(el: HTMLElement): () => void {
  let raf = 0;
  const push = () => {
    raf = 0;
    const r = el.getBoundingClientRect();
    const b: Bounds = {
      x: Math.round(r.left),
      y: Math.round(r.top),
      width: Math.max(1, Math.round(r.width)),
      height: Math.max(1, Math.round(r.height)),
    };
    invoke("chat_set_bounds", { ...b }).catch(() => {});
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(push);
  };
  setVisible(true);
  const ro = new ResizeObserver(schedule);
  ro.observe(el);
  window.addEventListener("resize", schedule);
  schedule();
  return () => {
    ro.disconnect();
    window.removeEventListener("resize", schedule);
    if (raf) cancelAnimationFrame(raf);
    setVisible(false);
  };
}
