<script lang="ts">
  // F-040: which agent a session talks to. F-075: the agent's brand mark (monochrome, currentColor) when
  // we have one, else a lettered square. Tokens only.
  import { agentMark, agentName } from "../lib/agents";
  import { AGENT_ICONS } from "../lib/agentIcons";

  let { id, name = agentName(id), size = 16 }: { id: string; name?: string; size?: number } = $props();
  const paths = $derived(Object.hasOwn(AGENT_ICONS, id) ? AGENT_ICONS[id] : null);
</script>

{#if paths}
  <svg class="mark" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" role="img" aria-label={name}><title>{name}</title>{#each paths as d}<path {d} />{/each}</svg>
{:else}
  <span class="badge" style:width="{size}px" style:height="{size}px" title={name} role="img" aria-label={name}>{agentMark(id, name)}</span>
{/if}

<style>
  .mark { flex: none; display: block; color: var(--ink-secondary); }
  .badge {
    flex: none; display: grid; place-items: center; box-sizing: border-box;
    border: 1px solid var(--border-strong); border-radius: 4px;
    font-family: var(--font-mono); font-size: 10px; line-height: 1; color: var(--ink-secondary);
  }
</style>
