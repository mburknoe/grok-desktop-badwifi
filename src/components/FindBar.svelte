<script lang="ts">
  // Find in page (Ctrl+F). Sits above the pane, so the native grok.com view shrinks instead of covering it.
  import { onDestroy, onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import { clearAppFind, clearChatFind, findInApp, findInChat } from "../lib/chatTools";

  let { target, onclose }: { target: "chat" | "app"; onclose: () => void } = $props();

  let input: HTMLInputElement;
  let text = $state("");
  let missed = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function step(backwards: boolean, restart: boolean) {
    const query = text;
    // Read before find in the app document moves the selection out of the box.
    const caret = [input.selectionStart, input.selectionEnd] as const;
    const hit = target === "chat" ? await findInChat(query, backwards, restart) : findInApp(query, backwards, restart);
    if (query === text) missed = !!query && !hit;
    // window.find takes the selection out of the box; put it back so typing still lands.
    if (target === "app") {
      input?.focus();
      input?.setSelectionRange(...caret);
    }
  }

  function onInput() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void step(false, true), 150);
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    } else if (event.key === "Enter") {
      event.preventDefault();
      void step(event.shiftKey, false);
    }
  }

  export function focus() {
    input?.focus();
    input?.select();
  }

  onMount(() => focus());
  onDestroy(() => {
    if (timer) clearTimeout(timer);
    if (target === "chat") clearChatFind();
    else clearAppFind();
  });
</script>

<div class="find" role="search">
  <input
    id="gd-find"
    type="text"
    placeholder="Find in page"
    aria-label="Find in page"
    aria-invalid={missed}
    autocomplete="off"
    spellcheck="false"
    bind:this={input}
    bind:value={text}
    oninput={onInput}
    onkeydown={onKey}
  />
  {#if missed}<span class="miss" role="status">No matches</span>{/if}
  <button type="button" class="icon up" title="Previous (Shift+Enter)" aria-label="Previous match" onclick={() => void step(true, false)}>
    <Icon name="chevron" size={16} />
  </button>
  <button type="button" class="icon" title="Next (Enter)" aria-label="Next match" onclick={() => void step(false, false)}>
    <Icon name="chevron" size={16} />
  </button>
  <button type="button" class="icon" title="Close (Esc)" aria-label="Close find" onclick={onclose}>
    <Icon name="close" size={16} />
  </button>
</div>

<style>
  .find {
    flex: none;
    display: flex;
    align-items: center;
    gap: 4px;
    height: 40px;
    padding: 0 8px 0 12px;
    background: var(--canvas);
    border-bottom: 1px solid var(--border);
  }
  input {
    flex: 0 1 280px;
    min-width: 0;
    height: 28px;
    padding: 0 10px;
    font: inherit;
    font-size: 13px;
    color: var(--ink);
    background: var(--pane);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    outline: none;
  }
  input:focus-visible { border-color: var(--border-strong); }
  input[aria-invalid="true"] { border-color: var(--danger); }
  .miss { font-size: 12px; color: var(--ink-tertiary); margin: 0 4px; white-space: nowrap; }
  .icon {
    display: grid; place-items: center;
    width: 28px; height: 28px;
    padding: 0; border: 0; border-radius: var(--radius-control);
    background: none; color: var(--ink-secondary); cursor: pointer;
  }
  .icon:hover { background: var(--pane); color: var(--ink); }
  .icon:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .up :global(svg) { transform: rotate(180deg); }
</style>
