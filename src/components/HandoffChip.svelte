<script lang="ts">
  // F-064: the link between a session and the one it was handed to or from.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import { agentName } from "../lib/agents";
  import { orgSnapshot, watchOrg } from "../lib/org/runtime";
  import { openSession, snapshot, watch } from "../lib/terminal/runtime";
  import { sessionName } from "../lib/terminal/session";

  let { id, dir }: { id: string; dir: "from" | "to" } = $props();

  let sessions = $state(snapshot().sessions);
  let items = $state(orgSnapshot().items);
  onMount(() => {
    const stops = [watch(() => (sessions = snapshot().sessions)), watchOrg(() => (items = orgSnapshot().items))];
    return () => stops.forEach((stop) => stop());
  });

  // A deleted session leaves no chip.
  const other = $derived(sessions.find((session) => session.id === id));
  const name = $derived(other ? (items.find((item) => item.id === id)?.customTitle ?? sessionName(other)) : "");
</script>

{#if other}
  <p>
    <button type="button" onclick={() => openSession(id)} title={name}>
      <Icon name="link" size={12} />
      <span>Handed off {dir} {agentName(other.agentId)} · {name}</span>
    </button>
  </p>
{/if}

<style>
  p { margin: 0 0 16px; }
  button {
    display: inline-flex; align-items: center; gap: 6px; max-width: 100%; padding: 2px 8px; cursor: pointer;
    background: none; border: 1px solid var(--border-strong); border-radius: 10px;
    font: inherit; font-size: 12px; line-height: 16px; font-weight: 525; color: var(--ink-secondary);
  }
  button:hover { color: var(--ink); }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
