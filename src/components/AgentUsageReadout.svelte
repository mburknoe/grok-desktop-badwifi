<script lang="ts">
  // F-082: the compact Global Agent Usage readout and its details popover.
  // Mounted only while the feature is on, so off means no commands and no timers.
  import { onMount } from "svelte";
  import AgentUsageMark from "./AgentUsageMark.svelte";
  import AgentUsagePopover from "./AgentUsagePopover.svelte";
  import {
    countdown,
    headlineOf,
    sessionsWithUsage,
    showText,
    summary,
    type GrokWeekly,
  } from "../lib/agentUsage/model";
  import { getAgentUsage, startAgentUsage, subscribeAgentUsage } from "../lib/agentUsage/store";
  import type { AgentUsageAlign } from "../lib/agentUsage/prefs";
  import { sessionName } from "../lib/terminal/session";
  import { snapshot, watch } from "../lib/terminal/runtime";

  let {
    align = "left",
    place = "up",
    open = $bindable(false),
  }: { align?: AgentUsageAlign; place?: "up" | "down"; open?: boolean } = $props();

  let usage = $state(getAgentUsage());
  let sessions = $state(readSessions());
  let now = $state(Date.now());
  let wrap: HTMLElement | undefined = $state();

  function readSessions() {
    const all = snapshot().sessions;
    return sessionsWithUsage(all, (id) => {
      const found = all.find((session) => session.id === id);
      return found ? sessionName(found) : "";
    });
  }

  const grok = $derived.by<GrokWeekly | null>(() => {
    const account = usage.account;
    if (account?.state !== "ok" || account.used === null || !account.limit || account.limit <= 0) return null;
    return { percent: Math.min(100, (account.used / account.limit) * 100), resetAt: account.resetAt };
  });
  const entries = $derived(usage.report?.entries ?? []);
  const headline = $derived(headlineOf(entries, sessions, grok));
  const left = $derived(headline && headline.level === "critical" ? countdown(headline.resetAt, now) : null);
  const title = $derived(summary(entries, headline));

  onMount(() => {
    const stop = startAgentUsage();
    const unsub = subscribeAgentUsage((next) => (usage = next));
    const unwatch = watch(() => (sessions = readSessions()));
    usage = getAgentUsage();
    return () => {
      stop();
      unsub();
      unwatch();
    };
  });

  // One timeout, only while a countdown is on screen. It ticks at most once a minute.
  $effect(() => {
    if (!left && !open) return;
    const timer = setTimeout(() => (now = Date.now()), 60_000);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (!open) return;
    now = Date.now();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") open = false;
    };
    const onDown = (event: PointerEvent) => {
      if (wrap && !wrap.contains(event.target as Node)) open = false;
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  });
</script>

<span class="wrap" bind:this={wrap}>
  <button
    type="button"
    class="readout {headline?.level ?? 'normal'}"
    {title}
    aria-haspopup="dialog"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    <AgentUsageMark mark={headline?.mark ?? null} />
    <span class="fig">{headline ? showText(headline) : "–"}</span>
    {#if headline && headline.extra > 0}<span class="extra">+{headline.extra}</span>{/if}
    {#if left}<span class="left">{left}</span>{/if}
  </button>
  {#if open}
    <div class="anchor {place} {align}">
      <AgentUsagePopover {usage} {sessions} {now} />
    </div>
  {/if}
</span>

<style>
  .wrap { position: relative; display: inline-flex; flex: none; min-width: 0; }
  .readout {
    display: inline-flex; align-items: center; gap: 5px; padding: 0 4px; height: 20px; cursor: pointer;
    background: none; border: 0; border-radius: var(--radius-control); font: inherit; font-size: 12px; line-height: 16px;
    color: var(--ink-secondary); white-space: nowrap;
  }
  .readout.high { color: var(--warn); }
  .readout.critical { color: var(--danger); }
  .readout:hover { background: var(--pane); }
  .readout:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .fig { font-variant-numeric: tabular-nums; }
  .extra, .left { font-variant-numeric: tabular-nums; }
  .extra { color: var(--ink-tertiary); }
  /* Narrow windows: drop +N first, then the countdown. */
  @media (max-width: 860px) { .extra { display: none; } }
  @media (max-width: 680px) { .left { display: none; } }
  .anchor { position: absolute; z-index: 30; }
  .anchor.up { bottom: calc(100% + 6px); }
  .anchor.down { top: calc(100% + 6px); }
  .anchor.left { left: 0; }
  .anchor.right { right: 0; }
  .anchor.center { left: 50%; transform: translateX(-50%); }
</style>
