<script lang="ts">
  // F-082: a provider's brand mark (monochrome, currentColor), or a small gauge for unknown providers.
  import { AGENT_ICONS } from "../lib/agentIcons";

  let { mark, size = 14 }: { mark: string | null; size?: number } = $props();
  const paths = $derived(mark && Object.hasOwn(AGENT_ICONS, mark) ? AGENT_ICONS[mark] : null);
</script>

<svg class="mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
  {#if paths}
    <g fill="currentColor" fill-rule="evenodd">{#each paths as d}<path {d} />{/each}</g>
  {:else}
    <path d="M4 17a8 8 0 1 1 16 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
    <path d="M12 17l4-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
  {/if}
</svg>

<style>
  .mark { flex: none; display: block; }
</style>
