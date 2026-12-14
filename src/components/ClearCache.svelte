<script lang="ts">
  import { clearAppCache } from "../lib/history/runtime";

  let clearing = $state(false);

  async function clear() {
    clearing = true;
    try {
      await clearAppCache();
    } finally {
      clearing = false;
    }
  }
</script>

<div class="clear" data-setting="about.reload">
  <div class="name" data-title="about.reload">Reload and clear app cache</div>
  <p class="hint">Reads the sidebar again and reloads grok.com. You stay signed in, and your settings and pins are kept.</p>
  <button type="button" onclick={() => void clear()} disabled={clearing}>{clearing ? "Reloading…" : "Reload and clear cache"}</button>
</div>

<style>
  .clear { margin-bottom: 28px; }
  .name { margin: 0 0 4px; font-size: 13px; line-height: 16px; font-weight: 525; color: var(--ink-secondary); }
  .hint { margin: 0 0 8px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  button {
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    color: var(--ink); cursor: pointer; padding: 6px 10px;
    font-size: 13px; line-height: 16px; font-weight: 525;
  }
  button:hover { border-color: var(--border-strong); }
  button:disabled { color: var(--ink-tertiary); cursor: default; border-color: var(--border); }
</style>
