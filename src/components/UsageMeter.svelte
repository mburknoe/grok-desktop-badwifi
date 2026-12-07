<script lang="ts">
  import { onMount } from "svelte";
  import SegmentedUsage from "./SegmentedUsage.svelte";
  import { fetchAccountUsage } from "../lib/usage/account";
  import type { AccountUsage } from "../lib/usage/format";
  import type { UsageVariant } from "../lib/usage/prefs";
  import { toSegmented } from "../lib/usage/segments";

  let { variant, ontip }: { variant: UsageVariant; ontip?: (text: string) => void } = $props();

  let account = $state<AccountUsage | null>(null);
  let ticket = 0;
  const meter = $derived(account ? toSegmented(account) : null);

  function load(force: boolean) {
    const mine = ++ticket;
    void fetchAccountUsage(force).then((next) => {
      if (mine === ticket) account = next;
    });
  }

  onMount(() => {
    let timer = 0;
    const onFocus = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => load(true), 400);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    load(false);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  });
</script>

{#if account}
  <SegmentedUsage
    {variant}
    total={meter?.total ?? null}
    segments={meter?.segments ?? []}
    resetAt={account.resetAt}
    unavailable={account.state === "not signed in"
      ? "Usage needs the grok CLI. Run grok login in a terminal, then click here."
      : "Usage unavailable right now. Click to try again."}
    onactivate={() => load(true)}
    {ontip}
  />
{/if}
