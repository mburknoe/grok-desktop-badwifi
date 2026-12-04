<script lang="ts">
  import { onMount } from "svelte";
  import { fetchAccountUsage } from "../lib/usage/account";
  import { formatAccount, formatSession, type AccountUsage } from "../lib/usage/format";
  import { getTerminalUsage, subscribeTerminalUsage, type TerminalUsage } from "../lib/terminal/usage";

  let { terminalActive = false, sessionId = null }: { terminalActive?: boolean; sessionId?: string | null } = $props();

  let account = $state<AccountUsage | null>(null);
  let published = $state<TerminalUsage | null>(getTerminalUsage());
  let loaded = $state(false);
  const holder = { n: 0 };

  const accountText = $derived(account ? formatAccount(account) : "");
  const sessionText = $derived.by(() => {
    if (!terminalActive || !published) return null;
    if (!sessionId || published.sessionId !== sessionId) return null;
    return formatSession(published);
  });

  function load(force: boolean, gen: { n: number }) {
    const ticket = ++gen.n;
    void fetchAccountUsage(force).then((next) => {
      if (ticket !== gen.n) return;
      account = next;
      loaded = true;
    });
  }

  function refresh() {
    load(true, holder);
  }

  onMount(() => {
    const stop = subscribeTerminalUsage((usage) => {
      published = usage;
    });
    let timer = 0;
    const onFocus = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => load(true, holder), 400);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    load(false, holder);
    return () => {
      stop();
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  });
</script>

<footer class="usage">
  <button type="button" class="hit" onclick={refresh} aria-label="Refresh usage">
    <span class="label">Usage</span>
    {#if loaded}
      <span class="val">{accountText}</span>
    {/if}
    {#if sessionText}
      <span class="sep" aria-hidden="true"></span>
      <span class="val">{sessionText}</span>
    {/if}
  </button>
</footer>

<style>
  .usage {
    height: var(--usage-bar-height);
    flex: none;
    border-top: 1px solid var(--border);
    background: var(--canvas);
  }
  .hit {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px;
    background: none;
    border: 0;
    cursor: pointer;
    text-align: left;
    font-size: 12px;
    line-height: 16px;
    font-weight: 425;
    color: var(--ink-secondary);
  }
  .hit:hover { color: var(--ink); }
  .label { color: var(--ink-secondary); }
  .val {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ink-tertiary);
  }
  .sep {
    width: 1px;
    height: 12px;
    flex: none;
    background: var(--border);
  }
</style>
