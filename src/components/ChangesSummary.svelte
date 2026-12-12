<!-- F-060: the line under a turn that changed files. -->
<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { TurnSummary } from "../lib/terminal/changes";

  let { summary, running = false, onreview }: { summary: TurnSummary; running?: boolean; onreview: () => void } = $props();
</script>

<div class="summary">
  <Icon name="page" size={14} />
  <span class="text">
    {summary.files} {summary.files === 1 ? "file" : "files"}{running ? " changed so far" : " changed"}
    {#if summary.added || summary.removed}
      <span class="plus">+{summary.added}</span> <span class="minus">−{summary.removed}</span>
    {/if}
  </span>
  <button type="button" onclick={onreview}>Review changes</button>
</div>

<style>
  .summary {
    display: flex; align-items: center; gap: 8px; margin: 0 0 20px; padding: 8px 12px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    font-size: 13px; line-height: 16px;
  }
  .text { flex: 1; min-width: 0; }
  .plus { color: var(--success); }
  .minus { color: var(--danger); }
  button {
    font: inherit; font-weight: 525; cursor: pointer; padding: 3px 10px;
    background: transparent; color: var(--ink-secondary); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  button:hover { color: var(--ink); }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
</style>
