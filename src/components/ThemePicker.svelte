<script lang="ts">
  import { onMount } from "svelte";
  import { noteLine, onExt, openThemesFolder, reloadThemes, themeFolder, type Note } from "../lib/ext";
  import { radioGroupKeydown } from "../lib/radioKeys";
  import {
    BUILTINS,
    applyTheme,
    customThemes,
    loadTheme,
    onTheme,
    swatchStyle,
    type UserTheme,
  } from "../lib/theme";

  // The original four follow the target mockup (System first); the rest follow
  // BUILTINS, which is also the cycle order.
  const FIRST: readonly string[] = ["system", "dark", "light", "ayu-dark"];
  const ORDER = [...FIRST, ...BUILTINS.map((theme) => theme.id).filter((id) => !FIRST.includes(id))];
  const COLUMNS = 3;

  type Card = { id: string; label: string; theme?: string; style?: string; note?: string };

  let current = $state(loadTheme());
  let dir = $state("");
  let notes = $state<Note[]>([]);
  let customs = $state<UserTheme[]>([]);

  const cards = $derived<Card[]>([
    ...ORDER.map((id) => {
      const label = BUILTINS.find((theme) => theme.id === id)?.label ?? id;
      // System has no palette of its own: it shows both halves and sits in the app's colors.
      return id === "system" ? { id, label } : { id, label, theme: id };
    }),
    ...customs.map((theme) => ({
      id: theme.id,
      label: theme.name,
      theme: theme.base,
      style: swatchStyle(theme),
      note: "yours",
    })),
  ]);

  function refresh() {
    const folder = themeFolder();
    dir = folder.dir;
    notes = folder.notes;
    customs = [...customThemes()];
    current = loadTheme();
  }

  // Two columns in a narrow window; Up and Down follow what is on screen.
  function columns(group: HTMLElement): number {
    const tracks = getComputedStyle(group).gridTemplateColumns.split(" ");
    return tracks.every((track) => track.endsWith("px")) ? tracks.length : COLUMNS;
  }

  function pick(id: string) {
    current = id;
    applyTheme(id);
  }

  onMount(() => {
    refresh();
    const stopTheme = onTheme(() => refresh());
    const stopExt = onExt(() => refresh());
    return () => {
      stopTheme();
      stopExt();
    };
  });
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div
  class="cards"
  role="radiogroup"
  aria-label="Theme"
  tabindex="-1"
  onkeydown={(e) => radioGroupKeydown(e, columns(e.currentTarget), (i) => pick(cards[i].id))}
  data-setting="appearance.theme"
  data-frame="outside"
>
  {#each cards as card (card.id)}
    {@const on = current === card.id}
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabindex={on || (!cards.some((c) => c.id === current) && card.id === "dark") ? 0 : -1}
      class="card"
      class:on
      class:system={card.id === "system"}
      data-theme={card.theme}
      style={card.style}
      onclick={() => pick(card.id)}
    >
      {#if card.id === "system"}
        <span class="sw" aria-hidden="true">
          <span class="half" data-theme="dark"><i style="background: var(--canvas)"></i><i style="background: var(--pane)"></i></span>
          <span class="half" data-theme="light"><i style="background: var(--canvas)"></i><i style="background: var(--pane)"></i></span>
        </span>
      {:else}
        <span class="sw" aria-hidden="true">
          <i style="background: var(--canvas)"></i>
          <i style="background: var(--pane)"></i>
          <i style="background: var(--ink)"></i>
          <i style="background: var(--accent)"></i>
        </span>
      {/if}
      <span class="lb">
        <span class="dot" aria-hidden="true"></span>
        <span class="name">{card.label}</span>
        {#if card.note}<small>{card.note}</small>{/if}
      </span>
    </button>
  {/each}
  <button
    type="button"
    class="folder"
    data-setting="appearance.folder"
    title={dir || "Themes folder unavailable"}
    onclick={() => void openThemesFolder()}>Open themes folder</button>
</div>

<p class="foot">
  <span>Drop a .json theme in that folder, then</span>
  <button type="button" class="act" onclick={() => void reloadThemes()}>reload themes</button>.
  <span>A bad file is skipped.</span>
</p>
{#if notes.length > 0}
  {#each notes.slice(0, 8) as note, i (`${note.file}-${i}`)}
    <p class="quiet">{noteLine(note)}</p>
  {/each}
{/if}

<style>
  .cards {
    position: relative;
    /* Resolved here, in the app's theme, so a card in another theme still gets a visible ring. */
    --gd-ring: var(--ink);
    --gd-ring-soft: var(--border-strong);
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px;
  }
  .card, .folder {
    position: relative; min-width: 0; cursor: pointer; text-align: left;
    border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .card {
    display: flex; flex-direction: column; gap: 8px; padding: 10px;
    background: var(--canvas); color: var(--ink);
    font-size: 13px; line-height: 16px; font-weight: 525;
  }
  .card:hover { border-color: var(--gd-ring-soft); }
  .card.on { border-color: var(--gd-ring); box-shadow: 0 0 0 1px var(--gd-ring); }
  .card:focus-visible { outline-color: var(--gd-ring); }
  .sw {
    display: flex; height: 26px; overflow: hidden;
    border: 1px solid var(--border); border-radius: 6px;
  }
  .sw i { flex: 1; display: block; }
  .half { flex: 2; display: flex; }
  .lb { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  small { margin-left: auto; font-size: 12px; font-weight: 425; color: var(--ink-tertiary); }
  .dot {
    position: relative; flex: none; width: 12px; height: 12px;
    border: 1px solid var(--border-strong); border-radius: 50%;
  }
  .card.on .dot::after {
    content: ""; position: absolute; inset: 2px; border-radius: 50%; background: var(--ink);
  }
  .folder {
    display: grid; place-items: center; padding: 10px; min-height: 72px;
    background: none; border-style: dashed; border-color: var(--border-strong);
    color: var(--ink-secondary); font-size: 13px; line-height: 16px; font-weight: 525; text-align: center;
  }
  .folder:hover { color: var(--ink); background: var(--pane); }
  .foot {
    margin: 10px 0 4px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary);
  }
  .act {
    background: none; border: 0; padding: 0; cursor: pointer;
    font: inherit; color: var(--ink-secondary); text-decoration: underline; text-underline-offset: 2px;
  }
  .act:hover { color: var(--ink); }
  .quiet { margin: 0 0 4px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  @container settings (max-width: 759px) {
    .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
</style>
