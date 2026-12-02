// Single seam for the Chat pane layout. The Rust side (src-tauri/src/layout.rs)
// owns the child webview; this module only reports where the slot is.
// If same-window child webviews prove flaky, swap this module + layout.rs.
//
// Coordinates are CSS pixels, which match Tauri logical pixels. Do not multiply
// by devicePixelRatio: the Rust side applies the window scale factor itself.
import { invoke } from "@tauri-apps/api/core";

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function setVisible(visible: boolean): Promise<unknown> {
  return invoke("chat_set_visible", { visible }).catch(() => {});
}

function readBounds(el: HTMLElement): Bounds {
  const r = el.getBoundingClientRect();
  // Round edges, not width/height independently, so a fractional scale (1.5 on
  // gpu1) cannot overlap the sidebar by a pixel or leave a gap.
  const left = Math.round(r.left);
  const top = Math.round(r.top);
  const right = Math.round(r.right);
  const bottom = Math.round(r.bottom);
  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

/**
 * Keep the native Chat webview aligned with a DOM element.
 * Returns a disposer that hides it.
 *
 * WebKitGTK drops a geometry change that lands during allocation, and the
 * sidebar width animates for 120ms. Push on the next frame and again after
 * the geometry has settled.
 */
export function trackChatSlot(el: HTMLElement): () => void {
  let raf = 0;
  let settle = 0;
  let disposed = false;

  const push = () => {
    raf = 0;
    if (disposed) return;
    const b = readBounds(el);
    invoke("chat_set_bounds", { ...b }).catch(() => {});
  };
  const schedule = () => {
    if (disposed) return;
    if (!raf) raf = requestAnimationFrame(push);
    window.clearTimeout(settle);
    settle = window.setTimeout(push, 180);
  };
  const onTransition = (e: TransitionEvent) => {
    if (e.propertyName === "width" || e.propertyName === "height") schedule();
  };

  document.addEventListener("transitionend", onTransition);
  window.addEventListener("resize", schedule);
  const ro = new ResizeObserver(schedule);
  ro.observe(el);

  // Show first, then measure. A bounds push that arrives while the pane is
  // hidden is ignored on the Rust side.
  void setVisible(true).then(schedule);

  return () => {
    disposed = true;
    ro.disconnect();
    document.removeEventListener("transitionend", onTransition);
    window.removeEventListener("resize", schedule);
    if (raf) cancelAnimationFrame(raf);
    window.clearTimeout(settle);
    void setVisible(false);
  };
}
