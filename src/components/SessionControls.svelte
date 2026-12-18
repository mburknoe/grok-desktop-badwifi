<script lang="ts">
  // F-056: one chip per setting the agent offers, inside the composer island.
  // Nothing offered, nothing shown. A chip only ever shows what the agent last said.
  import { tick, type Snippet } from "svelte";
  import { currentName, inDanger, isDanger, type ConfigOption, type ConfigValue } from "../lib/terminal/config";

  let {
    options,
    disabled = false,
    onset,
    extra,
    acceptAll,
    onaccept,
  }: {
    options: ConfigOption[];
    /** No agent process to change. */
    disabled?: boolean;
    onset: (configId: string, value: ConfigValue) => void;
    /** More items after the chips (F-062, F-063). */
    extra?: Snippet;
    /** F-069: Accept all for this session. Undefined hides the button. */
    acceptAll?: boolean;
    onaccept?: (on: boolean) => void;
  } = $props();

  let open = $state<{ id: string; left: number; bottom: number; room: number } | null>(null);
  let menu = $state<HTMLDivElement>();
  let opener: HTMLButtonElement | undefined;
  const shown = $derived(disabled ? null : (options.find((o) => o.id === open?.id && o.type === "select") ?? null));

  function items(): HTMLButtonElement[] {
    return [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];
  }

  async function press(option: ConfigOption, button: HTMLButtonElement) {
    if (option.type === "boolean") {
      onset(option.id, !option.current);
      return;
    }
    if (open?.id === option.id) {
      open = null;
      return;
    }
    const rect = button.getBoundingClientRect();
    opener = button;
    open = {
      id: option.id,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 308)),
      bottom: window.innerHeight - rect.top + 4,
      room: Math.max(120, rect.top - 12),
    };
    await tick();
    const all = items();
    (all.find((item) => item.getAttribute("aria-checked") === "true") ?? all[0])?.focus();
  }

  function close(refocus: boolean) {
    open = null;
    if (refocus) opener?.focus();
  }

  function pick(option: ConfigOption, value: string) {
    close(true);
    if (value !== option.current) onset(option.id, value);
  }

  function outside(event: MouseEvent) {
    const target = event.target as Node;
    if (open && !menu?.contains(target) && !opener?.contains(target)) close(false);
  }

  function onKey(event: KeyboardEvent) {
    // The menu's keys are its own: no app shortcut behind it.
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close(true);
      return;
    }
    const all = items();
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step || all.length === 0) return;
    event.preventDefault();
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus();
  }
</script>

<svelte:window onmousedown={outside} onresize={() => close(false)} />

<div class="controls">
  {#each options as option (option.id)}
    <button
      type="button"
      class="chip"
      class:danger={inDanger(option)}
      class:on={option.type === "boolean" && option.current}
      title={option.description || undefined}
      {disabled}
      aria-haspopup={option.type === "select" ? "menu" : undefined}
      aria-expanded={option.type === "select" ? shown?.id === option.id : undefined}
      aria-pressed={option.type === "boolean" ? option.current : undefined}
      onclick={(event) => press(option, event.currentTarget)}
    >
      <span class="label">{option.name}</span>
      <span class="value">{currentName(option)}</span>
      {#if option.type === "select"}
        <svg width="10" height="10" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m5 7 4 4 4-4" /></svg>
      {/if}
    </button>
  {/each}
  {#if acceptAll !== undefined}
    <button
      type="button"
      class="accept"
      class:danger={acceptAll}
      aria-pressed={acceptAll}
      title={acceptAll ? "Accept all is on for this session: every permission request is approved. Click to turn off." : "Approve every permission request in this session without asking"}
      {disabled}
      onclick={() => onaccept?.(!acceptAll)}
    >
      <span class="label">Accept all</span>
      <span class="value">{acceptAll ? "On" : "Off"}</span>
    </button>
  {/if}
  {@render extra?.()}
</div>

{#if shown && shown.type === "select" && open}
  <div
    class="menu"
    bind:this={menu}
    role="menu"
    tabindex="-1"
    aria-label={shown.name}
    style:left="{open.left}px"
    style:bottom="{open.bottom}px"
    style:max-height="{open.room}px"
    onkeydown={onKey}
  >
    {#each shown.groups as group, index (index)}
      {#if group.name}<p class="group" role="presentation">{group.name}</p>{/if}
      {#each group.choices as choice (choice.value)}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={choice.value === shown.current}
          class:danger={shown.category === "mode" && isDanger(choice)}
          onclick={() => pick(shown, choice.value)}
        >
          <span class="name">{choice.name}</span>
          <span class="check" aria-hidden="true">{choice.value === shown.current ? "✓" : ""}</span>
          {#if choice.description}<span class="why">{choice.description}</span>{/if}
        </button>
      {/each}
    {/each}
  </div>
{/if}

<style>
  .controls { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; align-self: center; gap: 6px; }
  :is(.chip, .accept) {
    display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 3px 10px; cursor: pointer;
    background: transparent; color: var(--ink-secondary); border: 1px solid var(--border); border-radius: 13px;
    font: inherit; font-size: 12px; line-height: 16px; white-space: nowrap;
  }
  :is(.chip, .accept):hover:not(:disabled) { color: var(--ink); border-color: var(--border-strong); }
  :is(.chip, .accept):focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  :is(.chip, .accept):disabled { color: var(--ink-tertiary); cursor: default; }
  :is(.chip, .accept).on { border-color: var(--border-strong); }
  .value { overflow: hidden; text-overflow: ellipsis; color: var(--ink); font-weight: 525; }
  :is(.chip, .accept):disabled .value { color: inherit; }
  :is(.chip, .accept).danger { color: var(--danger); border-color: var(--danger); }
  :is(.chip, .accept).danger:hover:not(:disabled) { color: var(--danger); border-color: var(--danger); }
  :is(.chip, .accept).danger .value { color: var(--danger); }
  .menu {
    position: fixed; z-index: 6; width: 300px; overflow-y: auto; box-sizing: border-box;
    padding: 4px; background: var(--elevated); border: 1px solid var(--border-strong);
    border-radius: var(--radius-control);
  }
  .group { margin: 6px 8px 2px; font-size: 12px; font-weight: 650; line-height: 16px; color: var(--ink-tertiary); }
  .menu button {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; width: 100%; padding: 6px 8px;
    border: 0; border-radius: 6px; background: none; cursor: pointer; text-align: left;
    color: var(--ink); font: inherit; font-size: 14px; line-height: 20px;
  }
  /* Same as #135: the menu focuses items from script, which WebKitGTK does not mark :focus-visible. */
  .menu button:hover, .menu button:focus, .menu button:focus-visible { background: var(--pane); outline: none; }
  /* While the pointer is on another item, only the hovered item is lit. */
  .menu:hover button:focus:not(:hover) { background: none; }
  .menu button.danger { color: var(--danger); }
  .why { grid-column: 1 / -1; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
</style>
