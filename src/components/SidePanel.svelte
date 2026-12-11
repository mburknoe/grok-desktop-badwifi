<!--
  F-060: the Terminal view's right side panel: tabs, resizable, remembers its
  width, closes with Esc. Another panel feature (F-065) adds a tab here.
-->
<script lang="ts">
  import { onMount, type Snippet } from "svelte";

  let {
    tabs,
    active,
    onselect = () => {},
    onclose,
    children,
  }: {
    tabs: { id: string; label: string; count?: string | number }[];
    active: string;
    onselect?: (id: string) => void;
    onclose: () => void;
    children: Snippet;
  } = $props();

  const KEY = "grok-desktop.side-panel-width";
  const MIN = 360;
  const MAX = 1200;
  const clamp = (value: number) => Math.min(MAX, Math.max(MIN, Math.round(value)));

  function saved(): number {
    try {
      const value = Number(localStorage.getItem(KEY));
      return value ? clamp(value) : 520;
    } catch {
      return 520;
    }
  }

  let width = $state(saved());
  let panel: HTMLElement | undefined = $state();
  let drag: { x: number; width: number } | null = null;

  function resize(next: number) {
    width = clamp(next);
    try {
      localStorage.setItem(KEY, String(width));
    } catch {
      // The width just is not remembered.
    }
  }

  function start(event: PointerEvent) {
    event.preventDefault();
    // What is on screen, which the window may have made narrower than `width`.
    drag = { x: event.clientX, width: panel?.offsetWidth || width };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent) {
    if (drag) resize(drag.width + drag.x - event.clientX);
  }

  function onHandleKey(event: KeyboardEvent) {
    const step = event.key === "ArrowLeft" ? 24 : event.key === "ArrowRight" ? -24 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    resize(width + step);
  }

  /** Esc must be taken here: further up it moves focus to the sidebar. */
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    onclose();
  }

  function onWindowKey(event: KeyboardEvent) {
    if (event.target === document.body) escape(event);
  }

  onMount(() => {
    window.addEventListener("keydown", onWindowKey, true);
    panel?.focus({ preventScroll: true });
    return () => window.removeEventListener("keydown", onWindowKey, true);
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc closes it) -->
<aside class="panel" style:width={`${width}px`} bind:this={panel} tabindex="-1" aria-label="Side panel" onkeydown={escape}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (a focusable separator is a widget) -->
  <div
    class="handle"
    role="separator"
    aria-orientation="vertical"
    aria-label="Resize side panel"
    aria-valuenow={width}
    aria-valuemin={MIN}
    aria-valuemax={MAX}
    tabindex="0"
    onpointerdown={start}
    onpointermove={move}
    onpointerup={() => (drag = null)}
    onpointercancel={() => (drag = null)}
    onkeydown={onHandleKey}
  ></div>
  <header>
    <div class="tabs" role="tablist">
      {#each tabs as tab (tab.id)}
        <button type="button" role="tab" aria-selected={tab.id === active} onclick={() => onselect(tab.id)}>
          {tab.label}{#if tab.count !== undefined}<span class="count">{tab.count}</span>{/if}
        </button>
      {/each}
    </div>
    <button type="button" class="close" aria-label="Close side panel" title="Close (Esc)" onclick={onclose}>×</button>
  </header>
  {@render children()}
</aside>

<style>
  .panel {
    position: relative; flex: none; max-width: calc(100% - 320px); min-height: 0;
    display: flex; flex-direction: column; background: var(--canvas); color: var(--ink);
    border-left: 1px solid var(--border);
  }
  .panel:focus { outline: none; }
  .handle { position: absolute; top: 0; bottom: 0; left: -3px; width: 6px; cursor: col-resize; z-index: 3; touch-action: none; }
  .handle:hover, .handle:focus-visible { background: var(--border-strong); outline: none; }
  header { flex: none; display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); }
  .tabs { flex: 1; display: flex; gap: 4px; min-width: 0; }
  button {
    font: inherit; font-size: 13px; line-height: 16px; cursor: pointer; padding: 5px 10px;
    background: transparent; color: var(--ink-secondary); border: 1px solid transparent; border-radius: var(--radius-control);
  }
  button:hover { color: var(--ink); }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: -2px; }
  [aria-selected="true"] { background: var(--pane); border-color: var(--border); color: var(--ink); font-weight: 525; }
  .count { margin-left: 6px; color: var(--ink-tertiary); }
  .close { font-size: 16px; }
</style>
