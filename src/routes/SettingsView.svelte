<script lang="ts">
  import ThemePicker from "../components/ThemePicker.svelte";

  let { onclose }: { onclose: () => void } = $props();
</script>

<section class="settings">
  <header>
    <button class="back" onclick={onclose} aria-label="Back">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
        <path d="M10 3 5 8l5 5" />
      </svg>
    </button>
    <h1>Settings</h1>
  </header>

  <div class="group">
    <h2>Appearance</h2>
    <p class="hint">Grok Dark is the default. Your choice is saved on this device.</p>
    <ThemePicker />
  </div>
</section>

<style>
  .settings {
    flex: 1; min-height: 0; overflow: auto;
    background: var(--canvas); color: var(--ink);
    padding: 20px 28px 32px;
  }
  header { display: flex; align-items: center; gap: 10px; margin-bottom: 28px; }
  h1 { margin: 0; font-size: 20px; font-weight: 525; line-height: 26px; }
  .back {
    background: none; border: 0; border-radius: var(--radius-control);
    padding: 6px; display: grid; place-items: center; cursor: pointer; color: var(--ink-secondary);
  }
  .back:hover { background: var(--pane); color: var(--ink); }
  .group { max-width: 420px; }
  h2 {
    margin: 0 0 4px; font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary);
  }
  .hint { margin: 0 0 12px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
</style>
