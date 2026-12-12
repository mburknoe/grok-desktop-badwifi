<script lang="ts">
  // F-063: how full the context is, on the right of the chip row, and Compact when
  // it is nearly full. Every figure is the agent's own; what it did not say is left out.
  import { onMount } from "svelte";
  import { registerCommands } from "../lib/palette";
  import { COMPACT_AT, type ContextMeter, type UsageSnapshot } from "../lib/terminal/usage";
  import { fmt } from "../lib/usage/format";

  let {
    meter,
    usage,
    canCompact = false,
    disabled = false,
    focused = true,
    oncompact,
  }: {
    meter: ContextMeter;
    usage: UsageSnapshot;
    /** The agent lists a `compact` command. */
    canCompact?: boolean;
    /** A prompt cannot be sent now. */
    disabled?: boolean;
    /** False for the unfocused pane of a split, which stays out of the palette. */
    focused?: boolean;
    oncompact: () => void;
  } = $props();

  const uid = $props.id();
  const offer = $derived(canCompact && meter.percent >= COMPACT_AT);
  const label = $derived(`${meter.percent}% of context used`);

  const money = (amount: number, currency: string) => {
    const figure = amount > 0 && amount < 0.01 ? "<0.01" : amount.toFixed(2);
    return currency === "USD" ? figure.replace(/^(<?)/, "$1$$") : `${figure} ${currency}`;
  };

  const rows = $derived(
    (
      [
        ["Input", usage.inputTokens],
        ["Output", usage.outputTokens],
        ["Cached", usage.cachedReadTokens],
        ["Reasoning", usage.reasoningTokens],
      ] as const
    ).flatMap(([name, value]) => (value === null ? [] : [[name, fmt(value)] as const])),
  );
  /** The CLI counts 1e10 ticks to the dollar, for one turn. */
  const turnCost = $derived(usage.costUsdTicks === null ? "" : money(usage.costUsdTicks / 1e10, "USD"));
  const sessionCost = $derived(usage.cost ? money(usage.cost.amount, usage.cost.currency) : "");

  onMount(() =>
    registerCommands(`compact:${uid}`, () =>
      focused && offer && !disabled
        ? [{ id: "session:compact", group: "This session", title: "Compact context", listed: true, keywords: "free space tokens summarize", run: oncompact }]
        : [],
    ),
  );
</script>

<div class="context" data-level={meter.level}>
  {#if offer}
    <button type="button" class="compact" {disabled} title="Send /compact to free context space" onclick={oncompact}>Compact</button>
  {/if}
  <span class="wrap">
    <button type="button" class="ring" aria-label={label} aria-describedby="{uid}-tip">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle class="track" cx="8" cy="8" r="6" />
        {#if meter.percent > 0}
          <circle class="fill" cx="8" cy="8" r="6" pathLength="100" stroke-dasharray="{Math.min(100, meter.percent)} 100" transform="rotate(-90 8 8)" />
        {/if}
      </svg>
      <span>{meter.percent}% context</span>
    </button>
    <span class="tip" role="tooltip" id="{uid}-tip">
      <span class="head">{fmt(meter.used)} of {fmt(meter.size)} tokens in context</span>
      {#if rows.length || turnCost}
        <span class="group">Last turn</span>
        {#each rows as [name, value] (name)}
          <span class="row"><span>{name}</span><span>{value}</span></span>
        {/each}
        {#if turnCost}<span class="row"><span>Cost</span><span>{turnCost}</span></span>{/if}
      {/if}
      {#if sessionCost}<span class="row total"><span>Session cost</span><span>{sessionCost}</span></span>{/if}
    </span>
  </span>
</div>

<style>
  .context { margin-left: auto; display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 16px; }
  .wrap { position: relative; display: inline-flex; }
  button { font: inherit; white-space: nowrap; border-radius: 13px; }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .compact { padding: 3px 10px; cursor: pointer; background: transparent; color: var(--ink); border: 1px solid var(--border-strong); font-weight: 525; }
  .compact:disabled { color: var(--ink-tertiary); border-color: var(--border); cursor: default; }
  .ring { display: inline-flex; align-items: center; gap: 6px; padding: 3px 4px; background: none; border: 0; color: var(--ink-secondary); cursor: default; }
  circle { fill: none; stroke-width: 2; }
  .track { stroke: var(--border-strong); opacity: 0.55; }
  .fill { stroke: currentColor; }
  [data-level="warn"] .ring { color: var(--warn); }
  [data-level="danger"] .ring { color: var(--danger); }
  .tip {
    position: absolute; right: 0; bottom: calc(100% + 6px); z-index: 6; display: none; flex-direction: column; gap: 2px;
    width: max-content; min-width: 180px; padding: 8px 10px;
    background: var(--elevated); color: var(--ink); border: 1px solid var(--border-strong); border-radius: var(--radius-control);
  }
  .wrap:hover .tip, .wrap:focus-within .tip { display: flex; }
  .head { font-weight: 525; }
  .group { margin-top: 4px; font-weight: 650; color: var(--ink-tertiary); }
  .row { display: flex; justify-content: space-between; gap: 16px; color: var(--ink-secondary); }
  .total { margin-top: 4px; }
</style>
