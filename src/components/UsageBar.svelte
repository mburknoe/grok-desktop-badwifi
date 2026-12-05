<script lang="ts">
  import { onMount } from "svelte";
  import { fetchAccountUsage } from "../lib/usage/account";
  import { formatSession, type AccountUsage } from "../lib/usage/format";
  import { getTerminalUsage, subscribeTerminalUsage, type TerminalUsage } from "../lib/terminal/usage";
  import { toSegmented } from "../lib/usage/segments";
  import SegmentedUsage from "./SegmentedUsage.svelte";
  import { installWhenConvenient, subscribeUpdates, type UpdateView } from "../lib/updates";

  let { terminalActive = false, sessionId = null }: { terminalActive?: boolean; sessionId?: string | null } = $props();

  let account = $state<AccountUsage | null>(null);
  let published = $state<TerminalUsage | null>(getTerminalUsage());
  let update = $state<UpdateView>({
    phase: "idle",
    version: null,
    label: null,
    canRestart: false,
    enabled: true,
    prerelease: false,
  });
  const holder = { n: 0 };

  const meter = $derived(account ? toSegmented(account) : null);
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
    });
  }

  function refresh() {
    load(true, holder);
  }

  onMount(() => {
    const stopTerminal = subscribeTerminalUsage((usage) => {
      published = usage;
    });
    const stopUpdates = subscribeUpdates((view) => {
      update = view;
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
      stopTerminal();
      stopUpdates();
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  });
</script>

<footer class="usage">
  <div class="main">
    {#if meter}
      <SegmentedUsage
        total={meter.total}
        segments={meter.segments}
        resetAt={account?.resetAt ?? null}
        tooltipPlacement="inline"
        onactivate={refresh}
      />
    {:else if account}
      <button type="button" class="hit" onclick={refresh} aria-label="Refresh usage">
        {account.state === "not signed in" ? "Usage: not signed in" : "Usage unavailable"}
      </button>
    {/if}
    {#if sessionText}
      <span class="sep" aria-hidden="true"></span>
      <span class="val">{sessionText}</span>
    {/if}
  </div>
  {#if update.label}
    <span class="upd">{update.label}</span>
  {/if}
  {#if update.canRestart}
    <button type="button" class="later" onclick={() => void installWhenConvenient()}>
      Restart to update
    </button>
  {/if}
</footer>

<style>
  .usage {
    height: var(--usage-bar-height);
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding-right: 14px;
    border-top: 1px solid var(--border);
    background: var(--canvas);
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px;
    font-size: 12px;
    line-height: 16px;
    font-weight: 425;
  }
  .hit {
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    font: inherit;
    color: var(--ink-tertiary);
  }
  .hit:hover { color: var(--ink); }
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
  .upd {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    line-height: 16px;
    color: var(--ink-tertiary);
  }
  .later {
    flex: none;
    background: none;
    border: 0;
    padding: 0;
    color: var(--ink-tertiary);
    font-size: 12px;
    line-height: 16px;
    cursor: pointer;
  }
  .later:hover { color: var(--ink); }
</style>
