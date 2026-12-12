<!--
  F-059: a unified line diff, shared with the review pane (F-060).
  Props:
    path         shown in the header
    oldText      null for a new file; with newText, the diff is computed and scrubbed here
    newText
    diff         or pass a precomputed (already scrubbed) Diff from lib/terminal/diff.ts
    startLine    first line number of both sides; null hides numbers (a snippet of unknown position)
    hunkActions  optional snippet(hunk, index) drawn at the right of each hunk header
    online       optional: makes each line's number a button (F-060 line comments)
    below        optional snippet(line) drawn under a line
    fill         no height cap or inner scroll; the parent scrolls
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { diffTexts, offsetDiff, segments, type Diff, type DiffLine, type Segment } from "../lib/terminal/diff";
  import { redactDiff } from "../lib/terminal/protocol";

  type Hunk = Extract<Segment, { kind: "hunk" }>;

  let {
    path,
    oldText = null,
    newText = "",
    diff,
    startLine = 1,
    hunkActions,
    online,
    below,
    fill = false,
  }: {
    path: string;
    oldText?: string | null;
    newText?: string;
    diff?: Diff;
    startLine?: number | null;
    hunkActions?: Snippet<[Hunk, number]>;
    online?: (line: DiffLine) => void;
    below?: Snippet<[DiffLine]>;
    fill?: boolean;
  } = $props();

  const CAP = 200;
  const numbered = $derived(startLine !== null);
  const source = $derived(diff ?? redactDiff(diffTexts(oldText, newText), path));
  const parts = $derived(segments(offsetDiff(source, startLine ?? 1).lines, 3, startLine ?? 1));
  let all = $state(false);
  /** Indexes of gaps the person opened. */
  let open = $state<number[]>([]);

  type Row =
    | { type: "gap"; at: number; count: number }
    | { type: "head"; hunk: Hunk; index: number }
    | { type: "line"; line: DiffLine };

  const rows = $derived.by(() => {
    const out: Row[] = [];
    let hunk = 0;
    parts.forEach((part, at) => {
      if (part.kind === "hunk") {
        out.push({ type: "head", hunk: part, index: hunk++ });
        for (const line of part.lines) out.push({ type: "line", line });
      } else if (open.includes(at)) {
        for (const line of part.lines) out.push({ type: "line", line });
      } else {
        out.push({ type: "gap", at, count: part.lines.length });
      }
    });
    return out;
  });
  const shown = $derived(all ? rows : rows.slice(0, CAP));
  const sign = { same: " ", add: "+", del: "−" };
</script>

<div class="diff" class:plain={!numbered}>
  <div class="file">
    <span class="path">{path}</span>
    <span class="count"><span class="plus">+{source.added}</span> <span class="minus">−{source.removed}</span></span>
  </div>
  <div class="body" class:fill>
    {#each shown as row, i (i)}
      {#if row.type === "head"}
        {#if numbered || hunkActions}
          <div class="head">
            <span>{numbered ? row.hunk.header : ""}</span>
            {#if hunkActions}{@render hunkActions(row.hunk, row.index)}{/if}
          </div>
        {/if}
      {:else if row.type === "gap"}
        <button type="button" class="gap" onclick={() => (open = [...open, row.at])}>
          {row.count} unchanged {row.count === 1 ? "line" : "lines"}
        </button>
      {:else}
        <div class="line" data-t={row.line.type}>
          {#if numbered && online}
            <button type="button" class="no" aria-label={`Comment on line ${row.line.new ?? row.line.old}`} onclick={() => online(row.line)}>{row.line.new ?? row.line.old}</button>
          {:else if numbered}<span class="no">{row.line.new ?? row.line.old}</span>{/if}
          <span class="sign">{sign[row.line.type]}</span>
          {#if online}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the number is the keyboard way in) -->
            <span class="text pick" onclick={() => window.getSelection()?.isCollapsed !== false && online(row.line)}>{row.line.text}</span>
          {:else}
            <span class="text">{row.line.text}</span>
          {/if}
        </div>
        {@render below?.(row.line)}
      {/if}
    {/each}
    {#if rows.length === 0}
      <p class="note">Empty file</p>
    {/if}
  </div>
  {#if shown.length < rows.length}
    <button type="button" class="gap" onclick={() => (all = true)}>Show all ({rows.length - shown.length} more rows)</button>
  {/if}
  {#if source.truncated}
    <p class="note warn">Too large to compare in full. Only the start is shown.</p>
  {/if}
  {#if source.eofOnly}
    <p class="note">Only the newline at the end of the file changes.</p>
  {/if}
</div>

<style>
  .diff {
    border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--canvas);
    overflow: hidden; font-family: var(--font-mono); font-size: 12px; line-height: 18px; color: var(--ink);
  }
  .file, .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 10px; }
  .file { border-bottom: 1px solid var(--border); color: var(--ink-secondary); padding: 8px 10px; }
  .path { min-width: 0; overflow-wrap: anywhere; }
  .count { flex: none; }
  .plus { color: var(--success); }
  .minus { color: var(--danger); }
  .body { max-height: 320px; overflow: auto; }
  .body.fill { max-height: none; }
  button.no { padding: 0; border: 0; background: none; font: inherit; cursor: pointer; }
  button.no:hover { color: var(--ink); }
  button.no:focus-visible { outline: 2px solid var(--border-strong); }
  .pick { cursor: pointer; }
  .head { color: var(--ink-tertiary); background: var(--pane); }
  .line { display: flex; gap: 8px; padding: 0 10px; }
  .line[data-t="add"] { background: color-mix(in srgb, var(--success) 14%, transparent); }
  .line[data-t="del"] { background: color-mix(in srgb, var(--danger) 14%, transparent); }
  .no { flex: none; min-width: 4ch; text-align: right; color: var(--ink-tertiary); user-select: none; }
  [data-t="add"] .no, [data-t="add"] .sign { color: var(--success); }
  [data-t="del"] .no, [data-t="del"] .sign { color: var(--danger); }
  .sign { flex: none; width: 1ch; user-select: none; }
  .text { flex: 1; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
  .gap {
    display: block; width: 100%; text-align: left; padding: 3px 10px; cursor: pointer;
    background: var(--pane); color: var(--ink-tertiary); border: 0; font: inherit;
  }
  .gap:hover { color: var(--ink); }
  .gap:focus-visible { outline: 2px solid var(--border-strong); outline-offset: -2px; }
  .note { margin: 0; padding: 4px 10px; color: var(--ink-secondary); }
  .warn { color: var(--warn); }
</style>
