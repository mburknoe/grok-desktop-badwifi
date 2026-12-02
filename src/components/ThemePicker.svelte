<script lang="ts">
  import { THEMES, applyTheme, loadTheme, type ThemeId } from "../lib/theme";
  let current = $state<ThemeId>(loadTheme());
  function pick(id: ThemeId) {
    current = id;
    applyTheme(id);
  }
</script>

<div class="picker" role="radiogroup" aria-label="Theme">
  {#each THEMES as t}
    <button role="radio" aria-checked={current === t.id} class:on={current === t.id} onclick={() => pick(t.id)}>
      {t.label}
    </button>
  {/each}
</div>

<style>
  .picker { display: flex; flex-direction: column; gap: 2px; }
  button {
    background: none; border: 0; text-align: left; cursor: pointer;
    padding: 5px 8px; border-radius: var(--radius-control);
    font-size: 13px; line-height: 16px; color: var(--ink-secondary);
  }
  button:hover { background: var(--pane); color: var(--ink); }
  button.on { background: var(--pane); color: var(--ink); font-weight: 525; }
</style>
