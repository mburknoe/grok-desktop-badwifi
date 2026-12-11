<!-- F-059: one pending permission request, with what it would change or run. -->
<script lang="ts">
  import DiffView from "./DiffView.svelte";
  import { approvalButtons, kindLabel, shortPath } from "../lib/terminal/approval";
  import type { PermissionAsk } from "../lib/terminal/protocol";

  let {
    permission,
    cwd = "",
    mode = "",
    keys = true,
    onanswer,
  }: {
    permission: PermissionAsk;
    /** The session folder, to shorten paths. */
    cwd?: string;
    /** The session's mode as the agent reports it (F-056). Hidden when unknown. */
    mode?: string;
    /** F-065: false in the pane without focus, so one key press answers one card. */
    keys?: boolean;
    onanswer: (optionId: string) => void;
  } = $props();

  const buttons = $derived(approvalButtons(permission.options));
  const kind = $derived(kindLabel(permission.kind));
  const diffs = $derived(permission.diffs ?? []);
  // The raw input is only worth showing when nothing better says what happens.
  const detail = $derived(
    diffs.length || permission.command || (permission.kind === "switch_mode" && permission.notes)
      ? ""
      : permission.detail,
  );
  // Paths that neither a diff header, the title nor the detail already names.
  const paths = $derived(
    diffs.length
      ? []
      : (permission.paths ?? []).filter(
          (path) => !permission.title.includes(shortPath(path, cwd)) && path !== detail,
        ),
  );

  /** Where a letter is typing, or belongs to something opened over the page. */
  const TYPING = "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role=dialog], [role=alertdialog], [role=menu], [role=listbox]";

  function onKey(event: KeyboardEvent) {
    if (!keys) return;
    if (event.defaultPrevented || event.repeat || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest(TYPING)) return;
    if (document.querySelector("[aria-modal=true]")) return;
    const button = buttons.find((item) => item.key && item.key === event.key.toUpperCase());
    if (!button) return;
    event.preventDefault();
    onanswer(button.optionId);
  }
</script>

<svelte:window onkeydown={onKey} />

<article class="approval" aria-label="Permission request">
  <header>
    <span>Permission{kind ? ` · ${kind}` : ""}</span>
    <span class="wait"><span class="dot" aria-hidden="true"></span>Waiting for you</span>
  </header>
  {#if permission.title !== permission.command}
    <p class="title">{permission.title}</p>
  {/if}
  {#each paths as path (path)}
    <p class="path">{shortPath(path, cwd)}</p>
  {/each}
  {#if permission.command}
    <pre class="command">{permission.command}</pre>
    {#if permission.cwd}<p class="path">in {permission.cwd}</p>{/if}
  {/if}
  {#if detail}<pre>{detail}</pre>{/if}
  {#each permission.notes ?? [] as note, i (i)}
    <p class="note">{note}</p>
  {/each}
  {#each diffs as item, i (i)}
    <div class="change">
      <DiffView path={shortPath(item.path, cwd)} diff={item.diff} startLine={item.startLine} />
    </div>
  {/each}
  <div class="opts">
    {#each buttons as button (button.optionId)}
      <button
        type="button"
        class={button.look}
        title={button.hint || undefined}
        aria-keyshortcuts={(keys && button.key) || undefined}
        onclick={() => onanswer(button.optionId)}
      >
        {button.label}
        {#if keys && button.key}<kbd aria-hidden="true">{button.key}</kbd>{/if}
      </button>
    {/each}
    {#if mode}<span class="mode">Mode: {mode}</span>{/if}
  </div>
</article>

<style>
  .approval {
    margin: 0 0 12px; padding: 12px 14px;
    background: var(--pane); border: 1px solid var(--border-strong); border-radius: var(--radius-control);
  }
  header {
    display: flex; justify-content: space-between; gap: 8px;
    font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary);
  }
  .wait { display: inline-flex; align-items: center; gap: 6px; color: var(--warn); white-space: nowrap; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--warn); }
  .title { margin: 8px 0 0; font-size: 15px; line-height: 24px; overflow-wrap: anywhere; }
  .path {
    margin: 4px 0 0; font-family: var(--font-mono); font-size: 12px; line-height: 16px;
    color: var(--ink-secondary); overflow-wrap: anywhere;
  }
  pre {
    margin: 8px 0 0; white-space: pre-wrap; overflow-wrap: anywhere;
    font-family: var(--font-mono); font-size: 12px; line-height: 18px; color: var(--ink);
    max-height: 240px; overflow: auto;
  }
  .command { padding: 8px 10px; background: var(--canvas); border: 1px solid var(--border); border-radius: var(--radius-control); }
  .note {
    margin: 8px 0 0; font-size: 13px; line-height: 20px; color: var(--ink-secondary);
    white-space: pre-wrap; overflow-wrap: anywhere; max-height: 240px; overflow: auto;
  }
  .change { margin-top: 10px; }
  .opts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }
  button {
    display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; cursor: pointer;
    font-size: 14px; font-weight: 525; line-height: 20px; border-radius: var(--radius-control);
  }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .primary { background: var(--ink); color: var(--canvas); border: 1px solid var(--ink); }
  .secondary { background: transparent; color: var(--ink); border: 1px solid var(--border-strong); }
  .ghost { background: transparent; color: var(--ink-secondary); border: 1px solid var(--border); }
  .ghost:hover { color: var(--ink); }
  kbd {
    min-width: 18px; padding: 0 4px; border: 1px solid currentColor; border-radius: 4px; opacity: 0.65;
    font-family: var(--font-mono); font-size: 11px; line-height: 16px; text-align: center;
  }
  .mode { margin-left: auto; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
</style>
