<script lang="ts">
  import { presentTool } from "../lib/terminal/toolCard";
  import type { ToolCard } from "../lib/terminal/protocol";

  let { tool }: { tool: ToolCard } = $props();
  const view = $derived(presentTool(tool));
</script>

<article class="tool">
  {#if view.body}
    <details>
      <summary>
        <span class="title">{view.title}</span>
        {#if view.summary}<span class="summary">{view.summary}</span>{/if}
        <span class="status" data-s={view.status}>{view.status}</span>
      </summary>
      <pre>{view.body}</pre>
    </details>
  {:else}
    <div class="row">
      <span class="title">{view.title}</span>
      {#if view.summary}<span class="summary">{view.summary}</span>{/if}
      <span class="status" data-s={view.status}>{view.status}</span>
    </div>
  {/if}
</article>

<style>
  .tool {
    margin: 0 0 12px;
    background: var(--pane);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
  }
  .row, summary {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
  }
  summary {
    list-style: none;
    cursor: pointer;
  }
  summary::-webkit-details-marker { display: none; }
  .title {
    flex: none;
    max-width: 46%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    font-weight: 650;
    line-height: 16px;
    color: var(--ink-secondary);
  }
  .summary {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: 12px;
    font-weight: 425;
    line-height: 16px;
    color: var(--ink);
  }
  .status {
    flex: none;
    margin-left: auto;
    font-size: 12px;
    font-weight: 425;
    line-height: 16px;
    color: var(--ink-tertiary);
  }
  .status[data-s="done"] { color: var(--success); }
  .status[data-s="failed"] { color: var(--danger); }
  pre {
    margin: 0;
    padding: 0 12px 10px;
    white-space: pre-wrap;
    word-break: break-word;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 16px;
    color: var(--ink);
    max-height: 240px;
    overflow: auto;
  }
</style>
