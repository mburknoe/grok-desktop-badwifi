<!-- F-065: one Terminal view, or two side by side. The view itself comes from `pane`. -->
<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { MAX_RATIO, MIN_RATIO, clampRatio } from "../lib/terminal/panes";
  import type { Session } from "../lib/terminal/session";

  let {
    sessions,
    focus = 0,
    ratio = 0.5,
    onfocuspane,
    onclosepane,
    onratio,
    pane,
  }: {
    /** One session (or none), or two in a split. */
    sessions: (Session | null)[];
    focus?: number;
    ratio?: number;
    onfocuspane: (index: number) => void;
    onclosepane: (index: number) => void;
    onratio: (ratio: number) => void;
    pane: Snippet<[Session | null, boolean, (() => void) | undefined]>;
  } = $props();

  const split = $derived(sessions.length > 1);
  let root = $state<HTMLDivElement>();
  let dragging = false;

  const focused = (index: number) => !split || index === focus;

  function take(index: number) {
    if (!focused(index)) onfocuspane(index);
  }

  // Focus can move from outside (sidebar, a shortcut). Typing must follow it.
  $effect(() => {
    if (!split) return;
    const at = focus;
    void tick().then(() => {
      const panes = root?.querySelectorAll<HTMLElement>(":scope > .pane");
      const from = document.activeElement;
      if (!panes || !(from instanceof HTMLElement) || !panes[1 - at]?.contains(from)) return;
      from.blur();
      panes[at]?.querySelector("textarea")?.focus();
    });
  });

  function drag(event: PointerEvent) {
    const box = root?.getBoundingClientRect();
    if (dragging && box?.width) onratio(clampRatio((event.clientX - box.left) / box.width));
  }

  function onKey(event: KeyboardEvent) {
    const step = event.key === "ArrowLeft" ? -0.02 : event.key === "ArrowRight" ? 0.02 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    onratio(clampRatio(ratio + step));
  }
</script>

<div class="panes" class:split bind:this={root}>
  {#each sessions as session, index (index)}
    {#if index === 1}
      <!-- A focusable separator is the ARIA pattern for a splitter. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="divider"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panes"
        aria-valuemin={MIN_RATIO * 100}
        aria-valuemax={MAX_RATIO * 100}
        aria-valuenow={Math.round(ratio * 100)}
        tabindex="0"
        onpointerdown={(event) => {
          event.preventDefault();
          dragging = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onpointermove={drag}
        onpointerup={() => (dragging = false)}
        onpointercancel={() => (dragging = false)}
        ondblclick={() => onratio(0.5)}
        onkeydown={onKey}
      ></div>
    {/if}
    <!-- Clicking or tabbing into a pane focuses it; its controls keep their own keys. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="pane"
      class:focused={focused(index)}
      data-pane={index}
      style:flex={split && index === 0 ? `0 0 ${ratio * 100}%` : null}
      onpointerdowncapture={() => take(index)}
      onfocusin={() => take(index)}
    >
      {@render pane(session, focused(index), split ? () => onclosepane(index) : undefined)}
    </div>
  {/each}
</div>

<style>
  .panes { flex: 1; min-height: 0; display: flex; }
  .pane { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--canvas); }
  /* A floor, so neither header loses its buttons. */
  .split > .pane { min-width: min(400px, 50%); border-top: 2px solid transparent; }
  .split > .pane.focused { border-top-color: var(--ink); }
  .split > .pane:not(.focused) > :global(*) { opacity: 0.55; }
  .divider {
    flex: none; position: relative; z-index: 3; width: 1px; background: var(--border);
    cursor: col-resize; touch-action: none;
  }
  /* A wider target than the line. */
  .divider::after { content: ""; position: absolute; inset: 0 -4px; }
  .divider:hover, .divider:focus-visible { background: var(--ink-secondary); outline: none; }
</style>
