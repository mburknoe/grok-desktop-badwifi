<script lang="ts">
  import { onMount } from "svelte";
  import AppMark from "../components/AppMark.svelte";
  import { trackChatSlot } from "../lib/layout";
  import {
    offlineCopy,
    reloadChat,
    retryDelay,
    showOffline,
    watchLoadState,
    type LoadState,
  } from "../lib/chatLoad";

  // F-061: the native pane draws above the app, so it steps aside for an overlay.
  let { covered = false }: { covered?: boolean } = $props();

  let slot: HTMLDivElement;
  let loadState = $state<LoadState>("loading");
  let hadProblem = $state(false);
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const offline = $derived(showOffline(loadState, hadProblem));
  const copy = $derived(offlineCopy(loadState));

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function retry() {
    clearTimer();
    void reloadChat();
  }

  // Quiet automatic retries while grok.com stays unreachable: 15s, 30s, 60s, then every 2 min.
  function armRetry() {
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      attempt += 1;
      retry();
    }, retryDelay(attempt) * 1000);
  }

  function onState(next: LoadState) {
    loadState = next;
    if (next === "slow" || next === "failed") hadProblem = true;
    if (next === "ready") {
      hadProblem = false;
      attempt = 0;
      clearTimer();
    } else if (next === "failed") {
      armRetry();
    }
  }

  onMount(() => {
    const stop = watchLoadState(onState);
    const online = () => {
      if (loadState === "failed" || loadState === "slow") retry();
    };
    window.addEventListener("online", online);
    return () => {
      stop();
      clearTimer();
      window.removeEventListener("online", online);
    };
  });

  // The native pane covers the slot while it is tracked. Release it on a problem so
  // our own state shows instead of a white or stuck page.
  $effect(() => {
    if (offline || covered) return;
    return trackChatSlot(slot);
  });
</script>

<!-- The native grok.com webview is positioned over this element by src-tauri/src/layout.rs. -->
<div class="slot" bind:this={slot}>
  {#if covered}
    <!-- Nothing: a "Loading" note behind the overlay would be wrong. -->
  {:else if offline}
    <div class="offline" role="status" aria-live="polite">
      <AppMark size={72} />
      <p class="title">{copy.title}</p>
      <p class="hint">{copy.hint}</p>
      <button type="button" class="retry" disabled={copy.busy} onclick={retry}>
        {copy.busy ? "Connecting…" : "Retry"}
      </button>
    </div>
  {:else}
    <div class="loading">
      <AppMark size={72} />
      <p class="note">Loading grok.com…</p>
    </div>
  {/if}
</div>

<style>
  .slot { flex: 1; min-height: 0; display: grid; place-items: center; background: var(--canvas); }
  .loading { display: grid; justify-items: center; }
  .note { color: var(--ink-tertiary); font-size: 12px; }
  .offline { display: grid; justify-items: center; gap: 8px; max-width: 360px; padding: 24px; text-align: center; }
  .title { margin: 0; font-size: 20px; font-weight: 525; line-height: 26px; color: var(--ink); }
  .hint { margin: 0 0 8px; font-size: 14px; line-height: 20px; color: var(--ink-secondary); }
  .retry {
    font: inherit; font-size: 14px; line-height: 20px; color: var(--ink);
    background: none; border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 6px 14px; cursor: pointer;
  }
  .retry:hover:not(:disabled) { background: var(--pane); }
  .retry:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 2px; }
  .retry:disabled { color: var(--ink-tertiary); cursor: default; }
</style>
