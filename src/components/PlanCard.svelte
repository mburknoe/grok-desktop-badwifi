<!-- F-065: the agent's plan as a checklist. Blocks saved without entries show their text. -->
<script lang="ts">
  import { codeParts, doneCount } from "../lib/terminal/plan";
  import type { PlanEntry } from "../lib/terminal/protocol";

  let { entries = [], text = "" }: { entries?: PlanEntry[]; text?: string } = $props();

  const done = $derived(doneCount(entries));
  const STATUS = { completed: "Done", in_progress: "In progress", pending: "Pending" } as const;
</script>

<article class="plan" aria-label="Plan" data-plan>
  <header>
    <span>Plan</span>
    {#if entries.length}<span>{done} of {entries.length} done</span>{/if}
  </header>
  {#if entries.length}
    <div class="bar" role="progressbar" aria-label="Plan progress" aria-valuemin="0" aria-valuemax={entries.length} aria-valuenow={done}>
      <span style:width="{(done / entries.length) * 100}%"></span>
    </div>
    <ul>
      {#each entries as entry, i (i)}
        <li data-status={entry.status}>
          <span class="mark" role="img" aria-label={STATUS[entry.status]}>
            {#if entry.status === "completed"}
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 6.5 2.8 2.8L10 3.5" /></svg>
            {:else}
              <span class="ring"></span>
            {/if}
          </span>
          <span class="content">{#each codeParts(entry.content) as part}{#if part.code}<code>{part.text}</code>{:else}{part.text}{/if}{/each}</span>
        </li>
      {/each}
    </ul>
  {:else}
    <pre>{text}</pre>
  {/if}
</article>

<style>
  .plan {
    margin: 0 0 12px; padding: 12px 14px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  header {
    display: flex; justify-content: space-between; gap: 8px;
    font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary);
  }
  .bar { height: 3px; margin: 10px 0; border-radius: 2px; background: var(--border); overflow: hidden; }
  .bar span { display: block; height: 100%; background: var(--ink); }
  ul { margin: 0; padding: 0; list-style: none; }
  li { display: flex; gap: 8px; align-items: flex-start; padding: 2px 0; font-size: 14px; line-height: 22px; color: var(--ink-secondary); }
  li[data-status="completed"] { color: var(--ink-tertiary); }
  li[data-status="in_progress"] { color: var(--ink); }
  .mark { flex: none; display: grid; place-items: center; width: 14px; height: 22px; }
  li[data-status="completed"] .mark { color: var(--success); }
  .ring { box-sizing: border-box; width: 8px; height: 8px; border-radius: 50%; border: 1px solid var(--ink-tertiary); }
  li[data-status="in_progress"] .ring { width: 11px; height: 11px; border: 2px solid var(--ink); border-top-color: var(--border-strong); }
  .content { min-width: 0; overflow-wrap: anywhere; }
  code { font-family: var(--font-mono); font-size: 12px; }
  pre {
    margin: 8px 0 0; white-space: pre-wrap; word-break: break-word;
    font-family: var(--font-mono); font-size: 12px; line-height: 16px; color: var(--ink);
    max-height: 240px; overflow: auto;
  }
</style>
