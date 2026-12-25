<script lang="ts">
  // F-038: Settings › Appearance › App icon (mockup 06).
  import { onMount } from "svelte";
  import AppMark from "./AppMark.svelte";
  import Icon from "./Icon.svelte";
  import { APP_ICONS, OS_APP_ICON, chooseAppIcon, currentAppIcon, onAppIcon } from "../lib/appIcon";
  import { radioGroupKeydown } from "../lib/radioKeys";

  const COLUMNS = 4;

  let current = $state(currentAppIcon().id);
  onMount(() => onAppIcon(() => (current = currentAppIcon().id)));

  // Two columns in a narrow window; Up and Down follow what is on screen.
  function columns(group: HTMLElement): number {
    const tracks = getComputedStyle(group).gridTemplateColumns.split(" ");
    return tracks.every((track) => track.endsWith("px")) ? tracks.length : COLUMNS;
  }
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div
  class="tiles"
  role="radiogroup"
  aria-label="App icon"
  tabindex="-1"
  onkeydown={(e) => radioGroupKeydown(e, columns(e.currentTarget), (i) => chooseAppIcon(APP_ICONS[i].id))}
  data-setting="appearance.icon"
  data-frame="outside"
>
  {#each APP_ICONS as item (item.id)}
    {@const on = current === item.id}
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabindex={on ? 0 : -1}
      class="tile"
      class:on
      onclick={() => chooseAppIcon(item.id)}
    >
      <span class="art"><img src={item.icon} width="68" height="68" alt="" draggable="false" /></span>
      <span class="lb">
        <span class="dot" aria-hidden="true"></span>
        <span class="name">{item.label}</span>
        {#if item.id === OS_APP_ICON}<small>OS icon</small>{/if}
      </span>
    </button>
  {/each}
</div>

<div class="shown">
  <span>Shown in the app as</span>
  <span class="use">
    <span class="bar" aria-hidden="true">
      <AppMark size={22} />
      <span class="tools"><Icon name="search" size={14} /><Icon name="sidebar" size={14} /></span>
    </span>
    Sidebar header
  </span>
  <span class="use"><AppMark size={40} /> Empty state</span>
  <span class="use"><AppMark size={34} /> About</span>
</div>

<style>
  .tiles { position: relative; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .tile {
    display: flex; flex-direction: column; align-items: center; gap: 10px; min-width: 0;
    padding: 14px 8px 11px; cursor: pointer; background: none; color: var(--ink);
    border: 1px solid var(--border); border-radius: var(--radius-control);
    font-size: 13px; line-height: 16px; font-weight: 525;
  }
  .tile:hover { border-color: var(--border-strong); }
  .tile.on { border-color: var(--ink); box-shadow: 0 0 0 1px var(--ink); }
  .art {
    display: grid; place-items: center; width: 86px; height: 86px;
    border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .lb { display: flex; align-items: center; justify-content: center; gap: 6px; max-width: 100%; white-space: nowrap; }
  .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  small { flex: none; font-size: 12px; font-weight: 425; color: var(--ink-tertiary); }
  .dot {
    position: relative; flex: none; width: 12px; height: 12px;
    border: 1px solid var(--border-strong); border-radius: 50%;
  }
  .tile.on .dot::after { content: ""; position: absolute; inset: 2px; border-radius: 50%; background: var(--ink); }
  .shown {
    display: flex; flex-wrap: wrap; align-items: center; gap: 12px 24px; margin-top: 12px; padding: 12px 14px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    font-size: 12px; line-height: 16px; color: var(--ink-tertiary);
  }
  .use { display: flex; align-items: center; gap: 10px; }
  .bar {
    display: flex; align-items: center; justify-content: space-between; width: 102px; height: 34px;
    padding: 0 10px; background: var(--canvas); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .tools { display: flex; gap: 4px; color: var(--ink-secondary); }
  @container settings (max-width: 759px) {
    .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  /* #183: WebKitGTK 2.52 tests the query above against the unzoomed width, so when
     zoomed fit the columns (4 at most) to the room there is. 134px holds any label. */
  :global(.zoomed[style*="zoom"]) .tiles {
    grid-template-columns: repeat(auto-fill, minmax(max(min(134px, 100%), calc((100% - 40px) / 4)), 1fr));
  }
</style>
