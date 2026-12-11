<script lang="ts">
  // F-057: the status label in the session header, next to the agent.
  import { onMount } from "svelte";
  import StatusMark from "./StatusMark.svelte";
  import { STATUS_LABEL } from "../lib/terminal/status";
  import { sessionStatuses, watchStatuses } from "../lib/terminal/statusStore";

  let { id }: { id: string } = $props();

  let statuses = $state(sessionStatuses());
  onMount(() => watchStatuses((next) => (statuses = next)));
  const status = $derived(statuses[id] ?? "idle");
</script>

{#if status !== "idle"}
  <span class="session-status" data-status={status} role="status">
    <StatusMark {status} decorative />{STATUS_LABEL[status]}
  </span>
{/if}

<style>
  .session-status {
    flex: none; display: flex; align-items: center; gap: 6px; white-space: nowrap;
    font-size: 12px; line-height: 16px; color: var(--ink-secondary);
  }
  [data-status="needs"] { color: var(--warn); }
  [data-status="done"] { color: var(--success); }
  [data-status="error"] { color: var(--danger); }
</style>
