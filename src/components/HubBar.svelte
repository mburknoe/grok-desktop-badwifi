<script lang="ts">
  // The app bar for agents talking (F-042): questions for the person, and a Stop
  // that is there in every view while a chain is active.
  import { onMount } from "svelte";
  import AskPrompt from "./AskPrompt.svelte";
  import Icon from "./Icon.svelte";
  import { bindingText, subscribe } from "../lib/shortcutStore";
  import {
    CONTINUE_HOPS,
    chainText,
    continueChain,
    messaging,
    stopChain,
    watchMessaging,
  } from "../lib/terminal/messaging";

  let talk = $state(messaging());
  let keys = $state(bindingText("hub.stopAll"));

  onMount(() => {
    const stopState = watchMessaging(() => (talk = messaging()));
    const stopKeys = subscribe(() => (keys = bindingText("hub.stopAll")));
    return () => {
      stopState();
      stopKeys();
    };
  });
</script>

{#if talk.asks.length || talk.chains.length}
  <div class="hubbar" aria-live="polite">
    {#each talk.asks as ask (ask.id)}
      <div class="line asking"><AskPrompt {ask} /></div>
    {/each}
    {#each talk.chains as chain (chain.id)}
      <div class="line chain" class:paused={chain.paused}>
        <Icon name="link" size={14} />
        <span class="what">{chainText(chain)}</span>
        {#if chain.paused}
          <button type="button" class="primary" onclick={() => void continueChain(chain.id)}>Continue (+{CONTINUE_HOPS})</button>
        {/if}
        <button type="button" class="ghost" title={keys ? `Stop all agent chains: ${keys}` : "Stop"} onclick={() => void stopChain(chain.id)}>Stop</button>
      </div>
    {/each}
  </div>
{/if}

<style>
  .hubbar { flex: none; background: var(--pane); border-bottom: 1px solid var(--border); max-height: 40%; overflow: auto; }
  .line { padding: 6px 16px; }
  .line + .line { border-top: 1px solid var(--border); }
  .chain { display: flex; align-items: center; gap: 10px; color: var(--ink-secondary); }
  .chain.paused { color: var(--warn); }
  .what { flex: 1; min-width: 0; font-size: 13px; line-height: 20px; color: var(--ink); }
  button {
    font-size: 13px; font-weight: 525; line-height: 18px; padding: 4px 10px; cursor: pointer;
    border-radius: var(--radius-control);
  }
  .primary { background: var(--ink); color: var(--canvas); border: 1px solid var(--ink); }
  .ghost { background: transparent; color: var(--ink-secondary); border: 1px solid var(--border-strong); }
  .ghost:hover { color: var(--ink); }
</style>
