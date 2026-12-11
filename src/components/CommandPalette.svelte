<script lang="ts">
  // F-061: the Ctrl+K palette. The box keeps focus the whole time; the list is picked with
  // aria-activedescendant. The app hides the native chat pane while this is open.
  import { onMount, tick } from "svelte";
  import Icon, { type IconName } from "./Icon.svelte";
  import {
    collectCommands,
    loadRecent,
    noteRecent,
    rankCommands,
    titleParts,
    type Command,
    type PaletteInput,
  } from "../lib/palette";

  let {
    onclose,
    onrun,
  }: {
    onclose: () => void;
    /** Close the palette, then run it. */
    onrun: (run: () => void | Promise<void>) => void;
  } = $props();

  let commands = $state.raw<Command[]>([]);
  let query = $state("");
  let picked = $state(0);
  let asking = $state<PaletteInput | null>(null);
  let answer = $state("");
  let box = $state<HTMLInputElement>();
  const recent = loadRecent();

  // The list appearing under a resting pointer must not move the selection.
  let pointer = "";
  function hover(event: MouseEvent, at: number) {
    const now = `${event.screenX},${event.screenY}`;
    if (pointer && pointer !== now) picked = at;
    pointer = now;
  }

  const sections = $derived(rankCommands(commands, query, recent));
  const flat = $derived(sections.flatMap((section) => section.hits));
  const current = $derived(Math.min(picked, flat.length - 1));

  onMount(() => {
    box?.focus();
    void collectCommands((next) => (commands = next));
  });

  async function run(command: Command) {
    noteRecent(command.id);
    if (command.input) {
      asking = command.input;
      answer = command.input.value;
      await tick();
      box?.focus();
      box?.select();
      return;
    }
    if (command.run) onrun(command.run);
  }

  async function move(next: number) {
    if (flat.length === 0) return;
    picked = (next + flat.length) % flat.length;
    await tick();
    document.getElementById(`gd-palette-${picked}`)?.scrollIntoView?.({ block: "nearest" });
  }

  function onKey(event: KeyboardEvent) {
    // Chords go on to the app's shortcuts, so Ctrl+K closes this again.
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    // Plain keys are the palette's, not the sidebar's.
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (asking) {
        asking = null;
        void tick().then(() => box?.focus());
      } else {
        onclose();
      }
    } else if (event.key === "Tab") {
      event.preventDefault();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (asking) {
        const { submit } = asking;
        const text = answer;
        onrun(() => submit(text));
      } else if (flat[current]) {
        void run(flat[current].command);
      }
    } else if (!asking && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      void move(current + (event.key === "ArrowDown" ? 1 : -1));
    }
  }
</script>

<!-- A click outside closes. Keys are handled on the dialog, where focus stays. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="scrim" onmousedown={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="palette"
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    aria-label="Command palette"
    onkeydown={onKey}
    onmousedown={(e) => {
      if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
    }}
  >
    <div class="top">
      <Icon name="search" size={16} />
      {#if asking}
        <input bind:this={box} bind:value={answer} type="text" aria-label={asking.label} autocomplete="off" spellcheck="false" />
        <span class="what">{asking.label}</span>
      {:else}
        <input
          bind:this={box}
          type="text"
          role="combobox"
          aria-label="Search commands"
          aria-expanded="true"
          aria-controls="gd-palette-list"
          aria-autocomplete="list"
          aria-activedescendant={flat[current] ? `gd-palette-${current}` : undefined}
          placeholder="Search sessions, chats, settings and actions"
          autocomplete="off"
          spellcheck="false"
          value={query}
          oninput={(e) => {
            query = e.currentTarget.value;
            picked = 0;
          }}
        />
        <span class="what">Command palette</span>
      {/if}
    </div>
    {#if !asking}
      <div class="list" id="gd-palette-list" role="listbox" aria-label="Commands">
        {#each sections as section (section.group)}
          <div role="group" aria-label={section.group}>
            <div class="group" aria-hidden="true">{section.group}</div>
            {#each section.hits as hit (hit.command.id)}
              {@const at = flat.indexOf(hit)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div
                class="item"
                id={`gd-palette-${at}`}
                role="option"
                tabindex="-1"
                aria-selected={at === current}
                onmousemove={(e) => hover(e, at)}
                onclick={() => void run(hit.command)}
              >
                <Icon name={(hit.command.icon ?? "keys") as IconName} size={15} />
                <span class="text">
                  <span class="title">{#each titleParts(hit.command.title, hit.marks) as part}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
                  {#if hit.command.subtitle}<span class="sub">{hit.command.subtitle}</span>{/if}
                </span>
                {#if hit.command.keys?.length}
                  <span class="keys">{#each hit.command.keys as key}<kbd>{key}</kbd>{/each}</span>
                {/if}
              </div>
            {/each}
          </div>
        {:else}
          <p class="none" role="status">No results</p>
        {/each}
      </div>
    {/if}
    <div class="hints">
      {#if !asking}<span><kbd>↑</kbd><kbd>↓</kbd> move</span>{/if}
      <span><kbd>Enter</kbd> {asking ? "save" : "run"}</span>
      <span class="esc"><kbd>Esc</kbd> {asking ? "back" : "close"}</span>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed; inset: 0; z-index: 100;
    display: flex; justify-content: center; align-items: flex-start; padding: 72px 16px 16px;
    background: color-mix(in srgb, var(--canvas) 55%, transparent);
  }
  .palette {
    width: min(690px, 100%); max-height: min(560px, 100%);
    display: flex; flex-direction: column; overflow: hidden;
    background: var(--elevated); color: var(--ink);
    border: 1px solid var(--border-strong); border-radius: 14px;
  }
  .top { flex: none; display: flex; align-items: center; gap: 10px; padding: 14px 16px; border-bottom: 1px solid var(--border); color: var(--ink-secondary); }
  input {
    flex: 1; min-width: 0; font: inherit; font-size: 15px; line-height: 20px; color: var(--ink);
    background: none; border: 0; padding: 0; outline: none;
  }
  input::placeholder { color: var(--ink-tertiary); }
  .what { flex: none; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .list { flex: 1; min-height: 0; overflow: auto; padding: 4px 6px 8px; }
  .group { padding: 8px 10px 4px; font-size: 12px; font-weight: 650; line-height: 16px; color: var(--ink-tertiary); }
  .item { display: flex; align-items: center; gap: 12px; padding: 5px 10px; border-radius: var(--radius-control); cursor: pointer; color: var(--ink-secondary); }
  /* A tint of ink: --pane equals --elevated in the light themes. */
  .item[aria-selected="true"] { background: color-mix(in srgb, var(--ink) 8%, transparent); color: var(--ink); }
  .text { flex: 1; min-width: 0; display: grid; }
  .title, .sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title { font-size: 14px; line-height: 20px; color: var(--ink); }
  .sub { font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  mark { background: none; color: inherit; font-weight: 650; }
  .keys { flex: none; display: flex; gap: 4px; }
  kbd {
    border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0 5px;
    font-family: var(--font-mono); font-size: 11px; line-height: 16px; color: var(--ink-secondary);
  }
  .none { margin: 0; padding: 14px 10px; font-size: 13px; color: var(--ink-secondary); }
  .hints { flex: none; display: flex; gap: 16px; padding: 8px 16px; border-top: 1px solid var(--border); font-size: 12px; line-height: 18px; color: var(--ink-tertiary); }
  .hints kbd { margin-right: 4px; }
  .esc { margin-left: auto; }
</style>
