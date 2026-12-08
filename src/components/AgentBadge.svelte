<script lang="ts">
  // F-040: which agent a session talks to. A lettered square, tokens only.
  import { agentMark, agentName } from "../lib/agents";

  let { id, name = agentName(id), size = 16 }: { id: string; name?: string; size?: number } = $props();
</script>

<span class="badge" style:width="{size}px" style:height="{size}px" title={name} role="img" aria-label={name}>{agentMark(id, name)}</span>

<style>
  .badge {
    flex: none; display: grid; place-items: center; box-sizing: border-box;
    border: 1px solid var(--border-strong); border-radius: 4px;
    font-family: var(--font-mono); font-size: 10px; line-height: 1; color: var(--ink-secondary);
  }
</style>
