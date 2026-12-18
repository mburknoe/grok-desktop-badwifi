<script lang="ts">
  // F-058: the session header's own menu. For now it mutes this session's notifications.
  import { onMount, tick } from "svelte";
  import Icon from "./Icon.svelte";
  import { isMuted, setMuted, watchNotifyPrefs } from "../lib/terminal/notify";

  let { id }: { id: string } = $props();

  // Bumped on every change, so the stored value is read again.
  let version = $state(0);
  onMount(() => watchNotifyPrefs(() => (version += 1)));
  const muted = $derived(version >= 0 && isMuted(id));

  let open = $state(false);
  let root = $state<HTMLSpanElement>();
  let trigger = $state<HTMLButtonElement>();
  let item = $state<HTMLButtonElement>();

  async function toggle() {
    open = !open;
    if (!open) return;
    await tick();
    item?.focus();
  }

  function close(refocus = false) {
    open = false;
    if (refocus) trigger?.focus();
  }

  function onKey(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close(true);
    }
  }

  function outside(event: MouseEvent) {
    if (open && event.target instanceof Node && !root?.contains(event.target)) close();
  }
</script>

<svelte:window onmousedown={outside} />

<span class="session-menu" bind:this={root}>
  <button
    type="button"
    class="trigger"
    bind:this={trigger}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-label={muted ? "Session menu, notifications muted" : "Session menu"}
    title={open ? undefined : muted ? "Notifications muted" : "Session menu"}
    onclick={() => void toggle()}
  >
    <Icon name={muted ? "bellOff" : "bell"} size={14} />
  </button>
  {#if open}
    <div class="menu" role="menu" tabindex="-1" aria-label="Session" onkeydown={onKey}>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={muted}
        bind:this={item}
        onclick={() => {
          setMuted(id, !muted);
          close(true);
        }}
      >
        <span>Mute notifications</span>
        <span class="tick" aria-hidden="true">{muted ? "✓" : ""}</span>
      </button>
    </div>
  {/if}
</span>

<style>
  .session-menu { position: relative; flex: none; }
  button { font: inherit; cursor: pointer; background: none; color: var(--ink); }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .trigger {
    display: grid; place-items: center; padding: 4px 6px; color: var(--ink-secondary);
    border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .trigger:hover, .trigger[aria-expanded="true"] { color: var(--ink); border-color: var(--border-strong); }
  .menu {
    position: absolute; z-index: 6; top: calc(100% + 4px); right: 0; width: 210px; padding: 4px;
    background: var(--elevated); border: 1px solid var(--border-strong); border-radius: var(--radius-control);
  }
  .menu button {
    width: 100%; display: flex; justify-content: space-between; gap: 8px; padding: 6px 8px;
    border: 0; border-radius: 6px; font-size: 14px; line-height: 20px; text-align: left;
  }
  /* Same as #135: the menu focuses its item from script, which WebKitGTK does not mark :focus-visible. */
  .menu button:hover, .menu button:focus, .menu button:focus-visible { background: var(--pane); outline: none; }
  /* While the pointer is on the item, only the hovered item is lit. */
  .menu:hover button:focus:not(:hover) { background: none; }
  .tick { color: var(--ink-secondary); }
</style>
