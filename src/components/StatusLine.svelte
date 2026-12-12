<script lang="ts">
  // The bottom line exists only while it has something to say.
  import { onMount } from "svelte";
  import { formatSession } from "../lib/usage/format";
  import { getTerminalUsage, subscribeTerminalUsage, type TerminalUsage } from "../lib/terminal/usage";
  import { installWhenConvenient, subscribeUpdates, type UpdateView } from "../lib/updates";

  let {
    sessionId = null,
    tip = "",
    action = null,
  }: {
    sessionId?: string | null;
    tip?: string;
    /** A button for the view on screen, such as "Send to session…" in Chat. */
    action?: { label: string; title: string; run: () => void } | null;
  } = $props();

  let published = $state<TerminalUsage | null>(getTerminalUsage());
  let update = $state<UpdateView | null>(null);

  const sessionText = $derived(
    published && sessionId && published.sessionId === sessionId ? formatSession(published) : null,
  );

  onMount(() => {
    const stopTerminal = subscribeTerminalUsage((usage) => (published = usage));
    const stopUpdates = subscribeUpdates((view) => (update = view));
    return () => {
      stopTerminal();
      stopUpdates();
    };
  });
</script>

{#if tip || action || sessionText || update?.label || update?.canRestart}
  <footer class="status">
    {#if tip}
      <span class="text" role="status">{tip}</span>
    {:else if sessionText}
      <span class="text">{sessionText}</span>
    {/if}
    <span class="gap"></span>
    {#if action}
      <button type="button" class="action" title={action.title} onclick={action.run}>{action.label}</button>
    {/if}
    {#if update?.label}
      <span class="text">{update.label}</span>
    {/if}
    {#if update?.canRestart}
      <button type="button" onclick={() => void installWhenConvenient()}>Restart to update</button>
    {/if}
  </footer>
{/if}

<style>
  .status {
    height: var(--usage-bar-height);
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px;
    border-top: 1px solid var(--border);
    background: var(--canvas);
    font-size: 12px;
    line-height: 16px;
    color: var(--ink-tertiary);
  }
  .text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .gap { flex: 1; }
  button { flex: none; background: none; border: 0; padding: 0; cursor: pointer; font: inherit; color: inherit; }
  button:hover { color: var(--ink); }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .action { border: 1px solid var(--border); border-radius: var(--radius-control); padding: 1px 8px; color: var(--ink-secondary); }
</style>
