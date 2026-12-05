<script lang="ts">
  import { percentLabel, resetText, type UsageSegment } from "../lib/usage/segments";

  let {
    total,
    segments,
    resetAt = null,
    tooltipPlacement = "above",
    onactivate,
  }: {
    total: number;
    segments: UsageSegment[];
    resetAt?: string | null;
    /** "inline" keeps the tooltip in the same row, for hosts with no room above. */
    tooltipPlacement?: "above" | "inline";
    onactivate?: () => void;
  } = $props();

  const uid = $props.id();
  const tipId = `${uid}-tip`;
  // -1 is the reset time (percentage and track); 0.. is a segment.
  let hovered = $state<number | null>(null);
  let focused = $state<number | null>(null);
  let dismissed = $state(false);

  const active = $derived(dismissed ? null : (hovered ?? focused));
  const reset = $derived(resetText(resetAt));
  const tip = $derived.by(() => {
    if (active === null) return "";
    const segment = segments[active];
    return segment ? `${segment.label} · ${percentLabel(segment.pct)} · ${segment.description}` : reset;
  });
  const rest = $derived(Math.max(0, 100 - segments.reduce((sum, segment) => sum + segment.pct, 0)));

  function target(index: number) {
    return {
      onpointerenter: () => { hovered = index; dismissed = false; },
      onpointerleave: () => { hovered = null; },
      onfocus: () => { focused = index; dismissed = false; },
      onblur: () => { focused = null; },
      onclick: () => onactivate?.(),
      onkeydown: (event: KeyboardEvent) => {
        // Only swallow Esc while a tooltip is open, so the app still gets it otherwise.
        if (event.key !== "Escape" || active === null) return;
        event.stopPropagation();
        dismissed = true;
      },
    };
  }
</script>

<div class="meter" class:inline={tooltipPlacement === "inline"} role="group" aria-label="Weekly usage">
  <div class="track">
    {#each segments as segment, index (segment.label)}
      <button
        type="button"
        class="part seg"
        style:width="{segment.pct}%"
        style:background="var({segment.colorToken})"
        aria-label="{segment.label}: {percentLabel(segment.pct)} of the weekly limit. {segment.description}"
        aria-describedby={active === index ? tipId : undefined}
        {...target(index)}
      ></button>
    {/each}
    {#if rest > 0}
      <button
        type="button"
        class="part rest"
        aria-label="{percentLabel(rest)} remaining. {reset}"
        aria-describedby={active === -1 ? tipId : undefined}
        {...target(-1)}
      ></button>
    {/if}
  </div>
  <button
    type="button"
    class="pct"
    aria-label="{percentLabel(total)} of the weekly limit used. {reset}"
    aria-describedby={active === -1 ? tipId : undefined}
    {...target(-1)}
  >{percentLabel(total)}</button>
  <span class="tip" id={tipId} role="tooltip" hidden={!tip}>{tip}</span>
</div>

<style>
  .meter {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-size: 12px;
    line-height: 16px;
  }
  .track {
    display: flex;
    gap: 1px;
    width: 180px;
    flex: none;
    height: 6px;
    border-radius: 3px;
    overflow: hidden;
    background: var(--border);
  }
  button {
    border: 0;
    padding: 0;
    cursor: pointer;
    font: inherit;
  }
  .part { height: 100%; min-width: 2px; }
  .part:focus-visible { outline: 2px solid var(--ink); outline-offset: -2px; }
  .seg { flex: 0 1 auto; }
  .rest { flex: 1 1 0; min-width: 0; background: transparent; }
  .pct { flex: none; background: none; color: var(--ink-secondary); }
  .pct:hover { color: var(--ink); }
  .pct:focus-visible { outline: 1px solid var(--border-strong); }
  .tip {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 0;
    width: max-content;
    max-width: 320px;
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--elevated);
    color: var(--ink);
    z-index: 10;
  }
  .inline .tip {
    position: static;
    width: auto;
    max-width: none;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tip[hidden] { display: none; }
</style>
