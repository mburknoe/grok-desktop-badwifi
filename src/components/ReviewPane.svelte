<!-- F-060: the Changes tab. Files the session changed, their diffs, revert, keep and line comments. -->
<script lang="ts">
  // The view makes a new one per session, so nothing read for one reaches another.
  import { tick, untrack } from "svelte";
  import DiffView from "./DiffView.svelte";
  import { formatComments, revertHunk, totals, type FileEntry, type LineComment } from "../lib/terminal/changes";
  import { diffTexts, type Diff, type DiffLine } from "../lib/terminal/diff";
  import { redactDiff, scrub } from "../lib/terminal/protocol";
  import {
    addComment,
    commentsOf,
    dropComments,
    isKept,
    keep,
    loadFile,
    review,
    revertFile,
    revertWarning,
    writeFile,
    type Resolved,
  } from "../lib/terminal/review.svelte";

  let {
    session,
    files,
    busy = false,
    canSend,
    onsend,
  }: {
    session: string;
    files: FileEntry[];
    /** The agent is working: nothing is reverted under it. */
    busy?: boolean;
    canSend: boolean;
    onsend: (text: string) => Promise<boolean> | boolean;
  } = $props();

  type Loaded = { file?: Resolved; diff?: Diff; error?: string };
  let loaded = $state<Record<string, Loaded>>({});
  /** The file a Revert is waiting on, and the one in front. */
  let confirming = $state("");
  let selected = $state("");
  let editing = $state<{ path: string; line: number; removed: boolean; text: string } | null>(null);
  let problem = $state("");
  let working = $state(false);
  let sending = $state(false);
  let reload = $state(0);
  let body: HTMLDivElement | undefined = $state();
  let asked = 0;

  const reasonOf = (error: unknown) => (typeof error === "string" ? error : error instanceof Error ? error.message : "That did not work.");

  async function load(id: string, entries: FileEntry[]) {
    const run = ++asked;
    const next: Record<string, Loaded> = {};
    await Promise.all(
      entries.map(async (entry) => {
        if (entry.outside) {
          next[entry.path] = { error: "Outside the session folder. Only the agent's own diff is shown." };
          return;
        }
        try {
          const file = await loadFile(id, entry);
          const diff =
            file.source === "none" ? undefined : redactDiff(diffTexts(file.original, file.current ?? ""), entry.path);
          next[entry.path] = { file, diff };
        } catch (error) {
          next[entry.path] = { error: reasonOf(error) };
        }
      }),
    );
    if (run === asked) loaded = next;
  }

  // Read the files again when the agent changes one or finishes.
  const signature = $derived(`${session}|${busy}|${files.map((f) => `${f.path}:${f.version}`).join("|")}`);
  $effect(() => {
    signature;
    reload;
    untrack(() => void load(session, files));
  });

  $effect(() => {
    review.ask;
    const path = untrack(() => review.focus);
    if (path) untrack(() => void show(path));
  });

  async function show(path: string) {
    selected = path;
    await tick();
    body?.querySelector(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView?.({ block: "start" });
  }

  const counted = $derived(
    files.map((entry) => {
      const diff = loaded[entry.path]?.diff;
      return { entry, added: diff ? diff.added : entry.added, removed: diff ? diff.removed : entry.removed };
    }),
  );
  const total = $derived(totals(counted));
  const comments = $derived(commentsOf(session));

  const revertable = (path: string) => {
    const item = loaded[path];
    return !!item?.diff && !!item.file && item.file.original !== item.file.current;
  };

  async function act(work: () => Promise<void>) {
    if (working || busy) return;
    working = true;
    problem = "";
    try {
      await work();
    } catch (error) {
      problem = reasonOf(error);
    }
    confirming = "";
    working = false;
    reload += 1;
  }

  const revert = (path: string) =>
    act(async () => {
      const file = loaded[path]?.file;
      if (file) await revertFile(session, path, file);
    });

  const hunkRevert = (path: string, lines: DiffLine[]) =>
    act(async () => {
      const file = loaded[path]?.file;
      if (!file || file.original === null || file.current === null) return;
      await writeFile(session, path, file.current, revertHunk(file.original, file.current, lines));
    });

  async function comment(path: string, line: DiffLine) {
    const removed = line.new === null;
    const number = (removed ? line.old : line.new)!;
    const have = comments.find((c) => c.path === path && c.line === number && c.removed === removed);
    editing = { path, line: number, removed, text: have?.text ?? "" };
    await tick();
    body?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  }

  function save() {
    if (editing) addComment(session, { ...editing });
    editing = null;
  }

  function onCommentKey(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      editing = null;
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      save();
      if (event.ctrlKey || event.metaKey) void send();
    }
  }

  async function send() {
    const batch: LineComment[] = commentsOf(session).slice();
    if (!batch.length || !canSend || sending) return;
    sending = true;
    const id = session;
    if (await onsend(formatComments(batch))) dropComments(id, batch);
    else problem = "The comments were not sent. They are still here.";
    sending = false;
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.defaultPrevented) {
      event.preventDefault();
      void send();
    }
  }

  function backOut(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    confirming = "";
  }

  const focusOnMount = (node: HTMLElement) => node.focus();
  const at = (path: string, line: DiffLine) => {
    const removed = line.new === null;
    return { path, removed, line: (removed ? line.old : line.new)! };
  };
  const same = (a: { path: string; line: number; removed: boolean }, b: { path: string; line: number; removed: boolean }) =>
    a.path === b.path && a.line === b.line && a.removed === b.removed;
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (Ctrl+Enter from anywhere in the tab) -->
<div class="review" onkeydown={onKey}>
  <div class="total">
    <strong>{total.files} {total.files === 1 ? "file" : "files"}</strong>
    <span class="plus">+{total.added}</span> <span class="minus">−{total.removed}</span>
    <button type="button" class="ghost refresh" onclick={() => (reload += 1)}>Refresh</button>
  </div>
  <div class="body" bind:this={body}>
    {#if files.length === 0}
      <p class="note">This session has not changed any files.</p>
    {:else}
      <ul class="list">
        {#each counted as row (row.entry.path)}
          <li>
            <button type="button" class:on={selected === row.entry.path} onclick={() => void show(row.entry.path)}>
              <span class="path">{scrub(row.entry.path)}</span>
              {#if isKept(session, row.entry)}<span class="mark">kept</span>{/if}
              {#if row.added !== null}<span class="plus">+{row.added}</span> <span class="minus">−{row.removed}</span>{/if}
              {#if row.entry.writing}<span class="mark">writing</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#each files as entry (entry.path)}
      {@const item = loaded[entry.path]}
      {@const marked = isKept(session, entry)}
      <section data-path={entry.path} aria-label={scrub(entry.path)}>
        <div class="actions">
          <!-- A diff has its own path header. -->
          <span class="path">{item?.diff && item.file?.original !== item.file?.current ? "" : scrub(entry.path)}</span>
          <button type="button" class="ghost" aria-pressed={marked} onclick={() => keep(session, [entry], !marked)}>
            {marked ? "Kept" : "Keep"}
          </button>
          <button type="button" class="ghost" disabled={busy || working || !revertable(entry.path)} onclick={() => (confirming = entry.path)}>
            Revert file
          </button>
        </div>
        {#if confirming === entry.path && item?.file}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc cancels) -->
          <div class="confirm" role="alertdialog" aria-label="Confirm revert" tabindex="-1" onkeydown={backOut}>
            <p>{revertWarning(scrub(entry.path), item.file)}</p>
            <button type="button" class="ghost" use:focusOnMount onclick={() => (confirming = "")}>Cancel</button>
            <button type="button" class="ghost danger" disabled={busy || working} onclick={() => void revert(entry.path)}>Revert</button>
          </div>
        {/if}
        {#if !item}
          <p class="note">Reading…</p>
        {:else if item.diff && item.file}
          {#if item.file.original === item.file.current}
            <p class="note">Same as before this session's changes.</p>
          {:else}
            {#if item.file.source === "git"}<p class="note">Compared with git, so it may include changes from before this session.</p>{/if}
            {#if item.file.current === null}<p class="note">The file is deleted.</p>{/if}
            {@const file = item.file}
            <DiffView path={scrub(entry.path)} diff={item.diff} fill online={(line) => void comment(entry.path, line)}>
              {#snippet hunkActions(hunk)}
                {#if file.original !== null && file.current !== null && !item.diff?.truncated}
                  <button type="button" class="hunk" disabled={busy || working} onclick={() => void hunkRevert(entry.path, hunk.lines)}>
                    Revert hunk
                  </button>
                {/if}
              {/snippet}
              {#snippet below(line)}
                {@const here = at(entry.path, line)}
                {#if editing && same(editing, here)}
                  <div class="comment">
                    <textarea aria-label={`Comment on line ${here.line}`} rows="2" bind:value={editing.text} onkeydown={onCommentKey}></textarea>
                    <button type="button" class="ghost" onclick={save}>Save comment</button>
                    <button type="button" class="ghost" onclick={() => (editing = null)}>Cancel</button>
                  </div>
                {:else}
                  {#each comments.filter((c) => same(c, here)) as note (note.line)}
                    <div class="comment">
                      <p><strong>You</strong> on line {note.line}</p>
                      <p class="words">{note.text}</p>
                      <button type="button" class="ghost" onclick={() => void comment(entry.path, line)}>Edit</button>
                      <button type="button" class="ghost" onclick={() => addComment(session, { ...note, text: "" })}>Delete</button>
                    </div>
                  {/each}
                {/if}
              {/snippet}
            </DiffView>
          {/if}
        {:else}
          <p class="note">{item.error ?? "No earlier version of this file is known, so it can't be reverted here."}</p>
          <!-- What the agent sent, edit by edit. -->
          {#each entry.edits as edit, i (i)}
            <DiffView path={scrub(entry.path)} oldText={edit.oldText} newText={edit.newText} startLine={null} fill />
          {/each}
        {/if}
      </section>
    {/each}
  </div>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  {#if files.length > 0}
    <footer>
      <span class="note">{comments.length ? `${comments.length} ${comments.length === 1 ? "comment" : "comments"} · not sent yet` : "Click a line to comment"}</span>
      <button type="button" class="ghost" onclick={() => keep(session, files)}>Keep all</button>
      <button type="button" class="primary" disabled={!comments.length || !canSend || sending} onclick={() => void send()}>
        Send comments to agent
      </button>
    </footer>
  {/if}
</div>

<style>
  .review { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: 13px; line-height: 16px; }
  .total { display: flex; align-items: center; gap: 8px; padding: 10px 16px 0; }
  .refresh { margin-left: auto; }
  .body { flex: 1; min-height: 0; overflow: auto; padding: 10px 12px; }
  .plus { color: var(--success); }
  .minus { color: var(--danger); }
  button { font: inherit; cursor: pointer; border-radius: var(--radius-control); }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: -2px; }
  button:disabled { cursor: default; color: var(--ink-tertiary); }
  .ghost { background: transparent; color: var(--ink-secondary); border: 1px solid var(--border); padding: 3px 10px; }
  .ghost:enabled:hover { color: var(--ink); }
  .ghost[aria-pressed="true"] { color: var(--success); }
  .danger { color: var(--danger); }
  .danger:enabled:hover { color: var(--danger); border-color: var(--danger); }
  .primary { background: var(--ink); color: var(--canvas); border: 1px solid var(--ink); padding: 5px 12px; font-weight: 525; }
  .primary:disabled { background: var(--border); border-color: var(--border); }
  .list { list-style: none; margin: 0 0 12px; padding: 0; border: 1px solid var(--border); border-radius: var(--radius-control); }
  .list li + li { border-top: 1px solid var(--border); }
  .list button {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; text-align: left;
    background: transparent; color: var(--ink-secondary); border: 0;
  }
  .list button:hover, .list button.on { background: var(--pane); color: var(--ink); }
  .path { flex: 1; min-width: 0; overflow-wrap: anywhere; font-family: var(--font-mono); font-size: 12px; }
  .mark { color: var(--ink-tertiary); font-size: 12px; }
  section { margin: 0 0 14px; scroll-margin-top: 4px; }
  .actions { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; }
  .confirm, .comment {
    display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 10px; background: var(--pane);
    font-family: var(--font-ui, inherit);
  }
  .confirm { margin: 0 0 6px; border: 1px solid var(--border-strong); border-radius: var(--radius-control); }
  .confirm:focus { outline: none; }
  .confirm p, .comment p, .comment textarea { flex-basis: 100%; margin: 0; }
  .comment { border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  .comment p { color: var(--ink-secondary); }
  .comment .words { color: var(--ink); white-space: pre-wrap; overflow-wrap: anywhere; }
  textarea {
    resize: vertical; font: inherit; background: var(--canvas); color: var(--ink);
    border: 1px solid var(--border); border-radius: var(--radius-control); padding: 6px 8px;
  }
  textarea:focus { outline: none; border-color: var(--border-strong); }
  .hunk { padding: 0 6px; background: transparent; color: var(--ink-secondary); border: 0; }
  .hunk:enabled:hover { color: var(--ink); }
  .note { margin: 0 0 6px; color: var(--ink-secondary); font-size: 12px; }
  .problem { margin: 0; padding: 6px 16px; color: var(--danger); }
  footer { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-top: 1px solid var(--border); }
  footer .note { flex: 1; margin: 0; }
</style>
