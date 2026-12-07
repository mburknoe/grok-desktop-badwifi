<script lang="ts">
  import { onMount } from "svelte";
  import SegmentedUsage from "./SegmentedUsage.svelte";
  import { fetchAccountUsage } from "../lib/usage/account";
  import { usageMissText, type AccountUsage } from "../lib/usage/format";
  import type { UsageVariant } from "../lib/usage/prefs";
  import { toSegmented } from "../lib/usage/segments";

  let {
    variant,
    ontip,
    onopen,
  }: {
    variant: UsageVariant;
    ontip?: (text: string) => void;
    /** Clicking the figure opens grok.com's own usage page. Absent: a click refreshes. */
    onopen?: () => void;
  } = $props();

  let account = $state<AccountUsage | null>(null);
  let busy = $state(false);
  let ticket = 0;
  let lastLoad = 0;
  let misses = 0;
  let retryTimer = 0;
  // Focus fires on every click that moves between the sidebar and the chat
  // pane, so a focus refresh runs at most once a minute.
  const FOCUS_GAP_MS = 60_000;
  // A figure older than this is fetched again in the background.
  const STALE_MS = 5 * 60_000;
  // After a miss: try again soon, then back off. Bad Wi-Fi at launch heals by itself.
  const RETRY_MS = [8_000, 20_000, 60_000, 180_000];
  const meter = $derived(account ? toSegmented(account) : null);
  const miss = $derived(account ? usageMissText(account) : { short: "", long: "" });
  // No grok CLI login at all: a ring has no room to say so, so it stays out of the way.
  const hidden = $derived(variant !== "bar" && account?.state === "not signed in" && account.reason === "no-login");

  /** Never blocks: the fetch runs in Rust off the main thread, and the last figure stays up meanwhile. */
  function load(force: boolean) {
    const mine = ++ticket;
    lastLoad = Date.now();
    busy = true;
    window.clearTimeout(retryTimer);
    void fetchAccountUsage(force).then((next) => {
      if (mine !== ticket) return;
      busy = false;
      const good = next.state === "ok" && next.used !== null;
      if (good) {
        misses = 0;
        account = next;
        return;
      }
      // Keep a good figure through a passing failure; a sign-out still shows.
      if (!account || account.state !== "ok" || next.state === "not signed in") account = next;
      if (next.state === "unavailable") {
        const wait = RETRY_MS[Math.min(misses, RETRY_MS.length - 1)];
        misses++;
        retryTimer = window.setTimeout(() => load(false), wait);
      }
    });
  }

  onMount(() => {
    let timer = 0;
    const onFocus = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (Date.now() - lastLoad >= FOCUS_GAP_MS) load(true);
      }, 400);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - lastLoad >= STALE_MS) load(false);
    }, 60_000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    load(false);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(retryTimer);
      window.clearInterval(tick);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  });
</script>

{#if account && !hidden}
  <SegmentedUsage
    {variant}
    total={meter?.total ?? null}
    segments={meter?.segments ?? []}
    resetAt={account.resetAt}
    unavailable={busy && account.state !== "not signed in" ? "Checking usage…" : miss.long}
    caption={miss.short}
    {busy}
    onrefresh={() => load(true)}
    onactivate={onopen && meter ? onopen : () => load(true)}
    {ontip}
  />
{/if}
