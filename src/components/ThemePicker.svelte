<script lang="ts">
  import { onMount } from "svelte";
  import { THEMES, applyTheme, loadTheme, onTheme, type ThemeId } from "../lib/theme";
  let current = $state<ThemeId>(loadTheme());
  function pick(id: ThemeId) {
    current = id;
    applyTheme(id);
  }
  onMount(() => onTheme((id) => (current = id)));
</script>

<div class="picker" role="radiogroup" aria-label="Theme">
  {#each THEMES as t}
    <button type="button" role="radio" aria-checked={current === t.id} class:on={current === t.id} onclick={() => pick(t.id)}>
      <span class="dot" aria-hidden="true"></span>
      <span>{t.label}</span>
    </button>
  {/each}
</div>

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
  .dot {
    width: 14px; height: 14px; flex: none;
    border: 1.5px solid var(--border-strong); border-radius: 50%;
    background: var(--pane);
  }
  button.on .dot { background: var(--ink); box-shadow: inset 0 0 0 3px var(--pane); }
</style>
