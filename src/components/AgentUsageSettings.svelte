<script lang="ts">
  // F-082: Settings › Appearance › Global Agent Usage. Off by default; nothing runs while it is off.
  import { onMount } from "svelte";
  import AgentUsageInstall from "./AgentUsageInstall.svelte";
  import {
    ALIGNS,
    DISPLAYS,
    POSITIONS,
    commitAgentUsagePrefs,
    loadAgentUsagePrefs,
    onAgentUsagePrefs,
    type AgentUsageAlign,
    type AgentUsageDisplay,
    type AgentUsagePosition,
  } from "../lib/agentUsage/prefs";
  import { getAgentUsage, startAgentUsage, subscribeAgentUsage } from "../lib/agentUsage/store";
  import { radioGroupKeydown } from "../lib/radioKeys";

  let prefs = $state(loadAgentUsagePrefs());
  let usage = $state(getAgentUsage());

  onMount(() => {
    const stopPrefs = onAgentUsagePrefs((next) => (prefs = next));
    const stopState = subscribeAgentUsage((next) => (usage = next));
    return () => {
      stopPrefs();
      stopState();
    };
  });

  // Only while on: learn whether ai-usagebar is installed. Off means no commands at all.
  $effect(() => {
    if (!prefs.enabled) return;
    return startAgentUsage();
  });

  const missing = $derived(prefs.enabled && usage.report?.state === "missing");
  const pickPosition = (id: AgentUsagePosition) => (prefs = commitAgentUsagePrefs({ position: id }));
  const pickAlign = (id: AgentUsageAlign) => (prefs = commitAgentUsagePrefs({ align: id }));
  const pickDisplay = (id: AgentUsageDisplay) => (prefs = commitAgentUsagePrefs({ display: id }));
</script>

<div class="opt block" data-setting="appearance.agentUsage">
  <div class="top">
    <div class="name" id="gd-agent-usage-name" data-title="appearance.agentUsage">Global Agent Usage</div>
    <button
      type="button"
      class="switch"
      class:on={prefs.enabled}
      role="switch"
      aria-checked={prefs.enabled}
      aria-labelledby="gd-agent-usage-name"
      onclick={() => (prefs = commitAgentUsagePrefs({ enabled: !prefs.enabled }))}
    >
      <span class="track"><span class="knob"></span></span>
    </button>
  </div>
  <p class="hint">Plan limits and reset times for your coding agents, from ai-usagebar when installed. Off by default.</p>

  <div class="group" role="radiogroup" aria-label="Position" tabindex="-1" onkeydown={(e) => radioGroupKeydown(e, POSITIONS.length, (i) => pickPosition(POSITIONS[i].id))}>
    <span class="cap">Position</span>
    {#each POSITIONS as item (item.id)}
      {@const on = prefs.position === item.id}
      <button type="button" role="radio" aria-checked={on} tabindex={on ? 0 : -1} class="seg" class:on onclick={() => pickPosition(item.id)}>{item.label}</button>
    {/each}
  </div>
  <div class="group" role="radiogroup" aria-label="Alignment" tabindex="-1" onkeydown={(e) => radioGroupKeydown(e, ALIGNS.length, (i) => pickAlign(ALIGNS[i].id))}>
    <span class="cap">Alignment</span>
    {#each ALIGNS as item (item.id)}
      {@const on = prefs.align === item.id}
      <button type="button" role="radio" aria-checked={on} tabindex={on ? 0 : -1} class="seg" class:on onclick={() => pickAlign(item.id)}>{item.label}</button>
    {/each}
  </div>

  <div class="group" role="radiogroup" aria-label="Display" tabindex="-1" onkeydown={(e) => radioGroupKeydown(e, DISPLAYS.length, (i) => pickDisplay(DISPLAYS[i].id))}>
    <span class="cap">Display</span>
    {#each DISPLAYS as item (item.id)}
      {@const on = prefs.display === item.id}
      <button type="button" role="radio" aria-checked={on} tabindex={on ? 0 : -1} class="seg" class:on onclick={() => pickDisplay(item.id)}>{item.label}</button>
    {/each}
  </div>

  {#if missing}
    <p class="hint">ai-usagebar not found — the readout shows live session context and the Grok weekly figure.</p>
    <AgentUsageInstall {usage} />
  {:else if prefs.enabled && usage.report?.state === "ready"}
    <p class="hint">Source: ai-usagebar{usage.report.version ? ` ${usage.report.version}` : ""}</p>
  {/if}
</div>

<style>
  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .group { display: flex; align-items: center; gap: 6px; margin-top: 10px; }
  .cap { width: 76px; font-size: 12px; line-height: 16px; color: var(--ink-secondary); }
  .seg {
    font: inherit; font-size: 12px; line-height: 16px; padding: 4px 12px; cursor: pointer;
    background: var(--canvas); color: var(--ink); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .seg:hover { border-color: var(--border-strong); }
  .seg.on { border-color: var(--ink); box-shadow: 0 0 0 1px var(--ink); }
  .seg:focus-visible, .switch:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .switch { flex: none; background: none; border: 0; padding: 2px; cursor: pointer; }
  .track { display: block; width: 36px; height: 20px; border-radius: 999px; border: 1px solid var(--border-strong); background: var(--canvas); position: relative; }
  .knob { position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--ink); }
  .switch.on .track { background: var(--ink); border-color: var(--ink); }
  .switch.on .knob { background: var(--canvas); transform: translateX(16px); }
</style>
