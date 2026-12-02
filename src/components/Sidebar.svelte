<script lang="ts">
  import ThemePicker from "./ThemePicker.svelte";
  let { collapsed = $bindable(false) }: { collapsed: boolean } = $props();
</script>

<aside class="sidebar" class:collapsed>
  <div class="head">
    <button class="icon" onclick={() => (collapsed = !collapsed)} aria-label="Toggle sidebar" title="Toggle sidebar (Ctrl+B)">
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5">
        <rect x="2" y="3" width="14" height="12" rx="2" /><path d="M7 3v12" />
      </svg>
    </button>
  </div>
  {#if !collapsed}
    <nav class="body">
      <div class="section">Chats</div>
      <p class="empty">Recent chats will appear here.</p>
      <div class="section">Terminal</div>
      <p class="empty">No sessions yet.</p>
    </nav>
    <div class="foot"><ThemePicker /></div>
  {/if}
</aside>

<style>
  .sidebar {
    width: var(--sidebar-width);
    flex: none;
    display: flex;
    flex-direction: column;
    background: var(--canvas);
    border-right: 1px solid var(--border);
    transition: width 120ms ease;
  }
  .sidebar.collapsed { width: var(--sidebar-width-collapsed); }
  .head { padding: 10px; display: flex; }
  .icon {
    background: none; border: 0; border-radius: var(--radius-control);
    padding: 6px; display: grid; place-items: center; cursor: pointer; color: var(--ink-secondary);
  }
  .icon:hover { background: var(--pane); color: var(--ink); }
  .body { flex: 1; padding: 4px 14px; overflow: auto; }
  .section { font-size: 13px; line-height: 16px; font-weight: 650; color: var(--ink-secondary); margin: 14px 0 6px; }
  .empty { margin: 0; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .foot { padding: 12px 14px; border-top: 1px solid var(--border); }
</style>
