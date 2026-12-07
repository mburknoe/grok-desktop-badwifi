<script lang="ts">
  import { percentLabel, resetText, type UsageSegment } from "../lib/usage/segments";
  import type { UsageVariant } from "../lib/usage/prefs";

  let {
    variant,
    total,
    segments = [],
    resetAt = null,
    unavailable = "Usage unavailable",
    caption = "",
    onactivate,
    onrefresh,
    busy = false,
    ontip,
  }: {
    variant: UsageVariant;
    /** Null means there is no figure. Nothing numeric is drawn. */
    total: number | null;
    segments?: UsageSegment[];
    resetAt?: string | null;
    unavailable?: string;
    /** Sidebar bar only: a short visible line that says why there is no figure. */
    caption?: string;
    onactivate?: () => void;
    /** Sidebar bar only: a small refresh button beside the figure. */
    onrefresh?: () => void;
    /** A background refresh is running. Only the refresh icon shows it. */
    busy?: boolean;
    /** When set, the host shows the tooltip text and none is drawn here. */
    ontip?: (text: string) => void;
  } = $props();

  const RADIUS = 16;
  const LENGTH = 2 * Math.PI * RADIUS;
  const uid = $props.id();
  const tipId = `${uid}-tip`;
  // -1 is the reset time (percentage and track); 0.. is a segment.
  let hovered = $state<number | null>(null);
  let focused = $state<number | null>(null);
  let dismissed = $state(false);

  const active = $derived(dismissed ? null : (hovered ?? focused));
  const reset = $derived(total === null ? unavailable : `Weekly limit · ${resetText(resetAt)}`);
  const tip = $derived.by(() => {
    if (active === null) return "";
    const segment = segments[active];
    return segment ? `${segment.label} · ${percentLabel(segment.pct)} — ${segment.description}` : reset;
  });
  // No figure: no number at all (F-028). The track or ring goes faint and the tip says why.
  const shown = $derived(total === null ? (variant === "bar" ? caption : "") : percentLabel(total));
  const totalName = $derived(total === null ? unavailable : `${shown} of the weekly limit used. ${reset}`);
  const used = $derived(segments.reduce((sum, segment) => sum + segment.pct, 0));
  const rest = $derived(Math.max(0, 100 - used));
  const restName = $derived(total === null ? unavailable : `${percentLabel(rest)} remaining. ${reset}`);
  const arcs = $derived(
    segments.map((segment, index) => ({
      segment,
      start: segments.slice(0, index).reduce((sum, before) => sum + before.pct, 0),
    })),
  );

  $effect(() => {
    ontip?.(tip);
  });
  // A meter that goes away must not leave its tooltip behind in the host.
  $effect(() => () => ontip?.(""));

  function name(segment: UsageSegment): string {
    return `${segment.label}: ${percentLabel(segment.pct)} of the weekly limit. ${segment.description}`;
  }

  function target(index: number) {
    return {
      "aria-describedby": active === index && !ontip ? tipId : undefined,
      onpointerenter: () => { hovered = index; dismissed = false; },
      onpointerleave: () => { hovered = null; },
      onfocus: () => { focused = index; dismissed = false; },
      onblur: () => { focused = null; },
      onclick: () => onactivate?.(),
      onkeydown: (event: KeyboardEvent) => {
        // SVG parts are not real buttons, so Enter and Space are handled here.
        if ((event.key === "Enter" || event.key === " ") && event.currentTarget instanceof SVGElement) {
          event.preventDefault();
          onactivate?.();
          return;
        }
        // Only swallow Esc while a tooltip is open, so the app still gets it otherwise.
        if (event.key !== "Escape" || active === null) return;
        event.stopPropagation();
        dismissed = true;
      },
    };
  }
</script>

<div class="meter {variant}" class:off={total === null} role="group" aria-label="Weekly usage">
  {#if variant === "ring"}
    <div class="ring">
      <svg width="44" height="44" viewBox="0 0 44 44">
        <g transform="rotate(-90 22 22)">
          <circle class="arc empty" cx="22" cy="22" r={RADIUS} role="button" tabindex="0" aria-label={restName} {...target(-1)} />
          {#each arcs as { segment, start }, index (segment.label)}
            <circle
              class="arc seg"
              cx="22"
              cy="22"
              r={RADIUS}
              role="button"
              tabindex="0"
              style:stroke="var({segment.colorToken})"
              stroke-dasharray="{Math.max(1, (segment.pct / 100) * LENGTH - 2)} {LENGTH}"
              stroke-dashoffset={-(start / 100) * LENGTH}
              aria-label={name(segment)}
              {...target(index)}
            />
          {/each}
        </g>
      </svg>
      <button type="button" class="pct" aria-label={totalName} {...target(-1)}>{shown}</button>
    </div>
  {:else}
    <div class="track">
      {#each segments as segment, index (segment.label)}
        <button
          type="button"
          class="part seg"
          style:width="{segment.pct}%"
          style:background="var({segment.colorToken})"
          aria-label={name(segment)}
          {...target(index)}
        ></button>
      {/each}
      {#if rest > 0}
        <button type="button" class="part rest" aria-label={restName} {...target(-1)}></button>
      {/if}
    </div>
    <div class="head">
      {#if variant === "bar" && onrefresh}
        <button
          type="button"
          class="refresh"
          class:spin={busy}
          aria-label={busy ? "Refreshing usage" : "Refresh usage"}
          title={busy ? "Refreshing usage" : "Refresh usage"}
          onclick={() => onrefresh?.()}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" /><path d="M13.5 2.5v3h-3" />
          </svg>
        </button>
      {/if}
      <button type="button" class="pct" aria-label={totalName} {...target(-1)}>{shown}</button>
    </div>
  {/if}
  {#if !ontip}
    <span class="tip" id={tipId} role="tooltip" hidden={!tip}>{tip}</span>
  {/if}
</div>

<style>
  .meter {
    position: relative;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 16px;
  }
  button { border: 0; padding: 0; cursor: pointer; font: inherit; background: none; }
  .pct { color: var(--ink-secondary); }
  .pct:hover { color: var(--ink); }
  .pct:focus-visible { outline: 1px solid var(--border-strong); }

  .track {
    display: flex;
    gap: 2px;
    height: 4px;
    border-radius: 99px;
    overflow: hidden;
    background: var(--border);
  }
  .part { height: 100%; min-width: 2px; border-radius: 99px; }
  .part:hover, .part:focus-visible { outline: 1px solid var(--ink); outline-offset: -1px; }
  .seg { flex: 0 1 auto; }
  .rest { flex: 1 1 0; min-width: 0; }

  /* Title-bar pill: 120px including the percentage. */
  .pill {
    width: 120px;
    height: 22px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 99px;
    background: var(--pane);
    font-size: 11px;
  }
  .pill .track { flex: 1; min-width: 0; }

  /* Sidebar footer: percentage at the right, 4px bar underneath. */
  .bar { display: flex; flex-direction: column-reverse; gap: 4px; width: 100%; }
  .head { display: contents; }
  .bar .head { display: flex; align-items: center; justify-content: flex-end; gap: 6px; min-height: 16px; }
  .refresh {
    margin-right: auto; width: 16px; height: 16px; display: grid; place-items: center;
    border-radius: 4px; color: var(--ink-tertiary);
  }
  .refresh:hover { color: var(--ink); }
  .refresh:focus-visible { outline: 1px solid var(--border-strong); }
  .refresh.spin svg { animation: spin 900ms linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .refresh.spin svg { animation: none; } }

  .ring { position: relative; width: 44px; height: 44px; }
  .ring svg { display: block; }
  .arc { fill: none; stroke-width: 3.75; cursor: pointer; outline: none; }
  .empty { stroke: var(--border); }
  .arc:hover, .arc:focus-visible { stroke-width: 6; }
  .ring .pct {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    font-size: 10px;
    color: var(--ink);
  }

  /*
   * The grok.com child webview paints over everything outside native chrome, so a
   * tooltip must stay inside the sidebar or the title strip.
   */
  .tip {
    position: absolute;
    z-index: 10;
    width: max-content;
    max-width: 232px;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--elevated);
    color: var(--ink);
    font-family: var(--font-ui);
    font-size: 12px;
    line-height: 16px;
    text-align: left;
  }
  .bar .tip, .ring ~ .tip { bottom: calc(100% + 6px); left: 0; }
  .pill .tip {
    right: calc(100% + 8px);
    top: 50%;
    transform: translateY(-50%);
    max-width: min(420px, calc(100vw - 420px));
    max-height: 34px;
    overflow: hidden;
    padding: 2px 8px;
    line-height: 14px;
  }
  .tip[hidden] { display: none; }

  /* No figure (F-028): faint, dashed, no text. Still hoverable for the reason. */
  .off .track { opacity: 0.6; }
  .off.bar .pct { font-family: var(--font-ui); font-size: 11px; color: var(--ink-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .off.bar .pct:hover { color: var(--ink-secondary); }
  .off .empty { stroke-dasharray: 2 4; }
  .off.ring .pct, .off .ring .pct { width: 28px; height: 28px; border-radius: 50%; }
  .off.pill .pct { display: none; }
</style>
