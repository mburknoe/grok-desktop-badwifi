<script lang="ts">
  import { onMount } from "svelte";
  import { noteLine, onExt, openThemesFolder, reloadThemes, themeFolder, type Note } from "../lib/ext";
  import {
    BUILTINS,
    applyTheme,
    customThemes,
    loadTheme,
    onTheme,
    swatchStyle,
    systemBase,
    type UserTheme,
  } from "../lib/theme";

  let current = $state(loadTheme());
  let resolved = $state(systemBase());
  let dir = $state("");
  let notes = $state<Note[]>([]);
  let customs = $state<UserTheme[]>([]);

  function refresh() {
    const folder = themeFolder();
    dir = folder.dir;
    notes = folder.notes;
    customs = [...customThemes()];
    current = loadTheme();
    resolved = systemBase();
  }

  function pick(id: string) {
    current = id;
    applyTheme(id);
  }

  function swatchFor(id: string): string {
    return id === "system" ? resolved : id;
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

<div class="picker" role="radiogroup" aria-label="Theme">
  {#each BUILTINS as theme (theme.id)}
    <button type="button" role="radio" aria-checked={current === theme.id} class:on={current === theme.id} onclick={() => pick(theme.id)}>
      <span class="dot" aria-hidden="true"></span>
      <span class="label">{theme.label}</span>
      <span class="swatches" data-theme={swatchFor(theme.id)} aria-hidden="true">
        <i style="background: var(--canvas)"></i>
        <i style="background: var(--pane)"></i>
        <i style="background: var(--ink)"></i>
        <i style="background: var(--accent)"></i>
      </span>
    </button>
  {/each}
  {#each customs as theme (theme.id)}
    <button type="button" role="radio" aria-checked={current === theme.id} class:on={current === theme.id} onclick={() => pick(theme.id)}>
      <span class="dot" aria-hidden="true"></span>
      <span class="label">{theme.name}</span>
      <span class="swatches" data-theme={theme.base} style={swatchStyle(theme)} aria-hidden="true">
        <i style="background: var(--canvas)"></i>
        <i style="background: var(--pane)"></i>
        <i style="background: var(--ink)"></i>
        <i style="background: var(--accent)"></i>
      </span>
    </button>
  {/each}
</div>

<p class="path">{dir || "Themes folder unavailable"}</p>
<div class="actions">
  <button type="button" class="act" onclick={() => void openThemesFolder()}>Open folder</button>
  <button type="button" class="act" onclick={() => void reloadThemes()}>Reload themes</button>
</div>
{#if notes.length === 0}
  <p class="quiet">Drop a .json theme in that folder, then reload. A bad file is skipped.</p>
{:else}
  {#each notes.slice(0, 8) as note, i (`${note.file}-${i}`)}
    <p class="quiet">{noteLine(note)}</p>
  {/each}
{/if}

<style>
  .picker { display: flex; flex-direction: column; gap: 6px; }
  button {
    display: flex; align-items: center; gap: 10px;
    background: var(--pane); border: 1px solid var(--border);
    border-radius: var(--radius-control);
    text-align: left; cursor: pointer;
    padding: 10px 12px;
    font-size: 14px; line-height: 20px; font-weight: 425; color: var(--ink);
  }
  button:hover { border-color: var(--border-strong); }
  button.on { border-color: var(--border-strong); font-weight: 525; }
  .label { flex: 1; min-width: 0; }
  .dot {
    width: 14px; height: 14px; flex: none;
    border: 1.5px solid var(--border-strong); border-radius: 50%;
    background: var(--pane);
  }
  button.on .dot { background: var(--ink); box-shadow: inset 0 0 0 3px var(--pane); }
  .swatches { display: flex; gap: 4px; flex: none; }
  .swatches i {
    width: 12px; height: 12px; display: block;
    border: 1px solid var(--border); border-radius: 2px;
  }
  .path {
    margin: 12px 0 8px;
    font-family: var(--font-mono); font-size: 12px; line-height: 16px; font-weight: 425;
    color: var(--ink-secondary); word-break: break-all;
  }
  .actions { display: flex; gap: 8px; margin-bottom: 8px; }
  .act { width: auto; }
  .quiet { margin: 0 0 4px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
</style>
