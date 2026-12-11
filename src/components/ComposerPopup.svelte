<script lang="ts">
  // F-062: the list above the composer for "/" commands and "@" files. The box
  // keeps the focus; the view passes its key events to `handleKey` first.
  import { invoke } from "@tauri-apps/api/core";
  import { tick } from "svelte";
  import { complete, rankCommands, rankFiles, triggerAt, type SlashCommand } from "../lib/terminal/commands";

  let {
    textarea,
    sessionId,
    cwd,
    commands = [],
    text,
    disabled = false,
    onreplace,
  }: {
    textarea: HTMLTextAreaElement | undefined;
    sessionId: string;
    cwd: string;
    commands?: SlashCommand[];
    text: string;
    disabled?: boolean;
    onreplace: (text: string) => void;
  } = $props();

  /** An index this old is listed again the next time "@" is typed. */
  const FRESH_MS = 10_000;

  let caret = $state(0);
  /** Typing opens the list; leaving the box closes it. */
  let typing = $state(false);
  /** The trigger Esc closed: it stays closed until another one starts. */
  let dismissed = $state("");
  let active = $state(0);
  let index = $state<{ cwd: string; files: string[]; truncated: boolean; at: number } | null>(null);
  let list = $state<HTMLDivElement>();

  const trigger = $derived(typing && !disabled ? triggerAt(text, caret) : null);
  const key = $derived(trigger ? `${trigger.kind}:${trigger.from}` : "");
  const rows = $derived.by(() => {
    if (!trigger || key === dismissed) return [];
    if (trigger.kind === "command") {
      return rankCommands(commands, trigger.query).map((command) => ({
        value: command.name,
        label: `/${command.name}`,
        detail: command.description,
      }));
    }
    if (index?.cwd !== cwd) return [];
    return rankFiles(index.files, trigger.query).map((file) => {
      const slash = file.lastIndexOf("/");
      return { value: file, label: file.slice(slash + 1), detail: file.slice(0, slash + 1) };
    });
  });
  const open = $derived(rows.length > 0);

  /** The input hint, shown after a command that was just put in the box. */
  const hint = $derived(disabled ? "" : (commands.find((command) => text === `/${command.name} `)?.hint ?? ""));
  let hintAt = $state({ left: 0, top: 0, width: 0 });

  $effect(() => {
    if (hint && textarea) hintAt = { left: textarea.offsetLeft, top: textarea.offsetTop, width: textarea.offsetWidth };
  });

  $effect(() => {
    sessionId;
    typing = false;
    dismissed = "";
  });

  $effect(() => {
    trigger?.query;
    key;
    active = 0;
  });

  $effect(() => {
    if (!key) dismissed = "";
  });

  // List the folder when an "@" starts, not on every letter after it.
  $effect(() => {
    if (!key.startsWith("file:") || !cwd) return;
    const folder = cwd;
    void load(folder);
  });

  let loading = "";
  async function load(folder: string) {
    const held = index;
    if (loading === folder || (held?.cwd === folder && Date.now() - held.at < FRESH_MS)) return;
    loading = folder;
    try {
      const found = await invoke<{ files: string[]; truncated: boolean }>("file_index", { cwd: folder });
      index = { cwd: folder, files: found.files, truncated: found.truncated, at: Date.now() };
    } catch {
      // Not a folder: there is nothing to offer.
    } finally {
      if (loading === folder) loading = "";
    }
  }

  $effect(() => {
    const box = textarea;
    if (!box) return;
    const moved = () => (caret = box.selectionStart ?? box.value.length);
    const typed = () => {
      typing = true;
      moved();
    };
    const left = () => (typing = false);
    const events: [string, () => void][] = [["input", typed], ["keyup", moved], ["click", moved], ["select", moved], ["blur", left]];
    for (const [name, run] of events) box.addEventListener(name, run);
    return () => {
      for (const [name, run] of events) box.removeEventListener(name, run);
    };
  });

  async function choose(value: string) {
    if (!trigger) return;
    const next = complete(text, caret, trigger, value);
    onreplace(next.text);
    caret = next.caret;
    await tick();
    textarea?.focus();
    textarea?.setSelectionRange(next.caret, next.caret);
  }

  async function show() {
    await tick();
    list?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }

  /** True when the key was the list's. */
  export function handleKey(event: KeyboardEvent): boolean {
    if (!open || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      active = (active + step + rows.length) % rows.length;
      void show();
    } else if (event.key === "Enter" || event.key === "Tab") {
      void choose(rows[Math.min(active, rows.length - 1)].value);
    } else if (event.key === "Escape") {
      dismissed = key;
    } else {
      return false;
    }
    event.preventDefault();
    // Esc must not also reach the app's own shortcut.
    event.stopPropagation();
    return true;
  }
</script>

{#if open && trigger}
  <div class="popup">
    <div class="list" bind:this={list} role="listbox" aria-label={trigger.kind === "command" ? "Commands" : "Files"}>
      {#each rows as row, at (row.value)}
        <!-- The box keeps the focus; the keys are handled there. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div
          class="row"
          class:file={trigger.kind === "file"}
          role="option"
          tabindex="-1"
          aria-selected={at === active}
          onmousedown={(event) => event.preventDefault()}
          onmousemove={() => (active = at)}
          onclick={() => choose(row.value)}
        >
          <span class="label">{row.label}</span>
          <span class="detail" title={row.detail || undefined}>{row.detail}</span>
        </div>
      {/each}
    </div>
    {#if trigger.kind === "file" && index?.truncated}
      <p class="note">Large folder: not every file is listed.</p>
    {/if}
  </div>
{/if}

{#if hint}
  <div class="hint" style:left="{hintAt.left}px" style:top="{hintAt.top}px" style:width="{hintAt.width}px">
    <span class="typed">{text}</span><span class="what">{hint}</span>
  </div>
{/if}

<style>
  .popup {
    position: absolute; z-index: 5; left: 0; right: 0; bottom: calc(100% + 6px); box-sizing: border-box;
    background: var(--elevated); border: 1px solid var(--border-strong); border-radius: var(--radius-control); padding: 4px;
  }
  .list { max-height: min(264px, 40vh); overflow-y: auto; }
  .row {
    display: flex; align-items: baseline; gap: 12px; padding: 6px 8px; border-radius: 6px; cursor: pointer;
    font-size: 14px; line-height: 20px; color: var(--ink);
  }
  .row[aria-selected="true"] { background: color-mix(in srgb, var(--ink) 8%, transparent); }
  .label { flex: none; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .file .label, .file .detail { font-family: var(--font-mono); font-size: 12px; }
  .detail {
    flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-size: 12px; color: var(--ink-tertiary);
  }
  .note { margin: 4px 8px 2px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  /* Laid over the box, in its own type, so the hint starts where the caret is. */
  .hint {
    position: absolute; box-sizing: border-box; padding: 6px 0; pointer-events: none;
    font-size: 15px; line-height: 24px; white-space: nowrap; overflow: hidden;
  }
  .typed { visibility: hidden; white-space: pre; }
  .what { color: var(--ink-tertiary); }
</style>
