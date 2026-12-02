<script lang="ts">
  import { onMount } from "svelte";
  import { commitChatLayout, loadChatLayout, onChatLayout, type ChatLayoutPrefs } from "../lib/chatLayout";

  let {
    collapsed = $bindable(false),
    view = $bindable("chat"),
  }: { collapsed: boolean; view: "chat" | "settings" } = $props();

  let layout = $state<ChatLayoutPrefs>(loadChatLayout());
  onMount(() => onChatLayout((prefs) => (layout = prefs)));

  let grokSidebarLabel = $derived(
    layout.hideSidebar ? "Show grok.com sidebar" : "Hide grok.com sidebar",
  );

  function toggleGrokSidebar() {
    layout = commitChatLayout({ ...layout, hideSidebar: !layout.hideSidebar });
  }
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
      <button class="nav" class:on={view === "chat"} onclick={() => (view = "chat")}>Chats</button>
      <p class="empty">Recent chats will appear here.</p>
      <div class="section">Terminal</div>
      <p class="empty">No sessions yet.</p>
    </nav>
  {:else}
    <div class="body"></div>
  {/if}
  <div class="foot">
    <button
      type="button"
      class="icon footbtn"
      onclick={toggleGrokSidebar}
      aria-label={grokSidebarLabel}
      title={grokSidebarLabel}
    >
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5">
        <rect x="2" y="3" width="14" height="12" rx="2" />
        <path d="M7 3v12" />
      </svg>
      {#if !collapsed}<span>{grokSidebarLabel}</span>{/if}
    </button>
    <button
      type="button"
      class="icon settings"
      class:on={view === "settings"}
      onclick={() => (view = view === "settings" ? "chat" : "settings")}
      aria-label="Settings"
      aria-pressed={view === "settings"}
      title="Settings"
    >
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5">
        <circle cx="9" cy="9" r="2.25" />
        <path d="M9 2.5v1.5M9 14v1.5M2.5 9h1.5M14 9h1.5M4.4 4.4l1.06 1.06M12.54 12.54l1.06 1.06M4.4 13.6l1.06-1.06M12.54 5.46l1.06-1.06" />
      </svg>
      {#if !collapsed}<span>Settings</span>{/if}
    </button>
  </div>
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
  .icon:hover, .icon.on { background: var(--pane); color: var(--ink); }
  .body { flex: 1; padding: 4px 14px; overflow: auto; }
  .section, .nav {
    font-size: 13px; line-height: 16px; font-weight: 650; color: var(--ink-secondary);
    margin: 14px 0 6px;
  }
  .nav {
    display: block; width: 100%; background: none; border: 0; padding: 0;
    text-align: left; cursor: pointer; font: inherit; font-size: 13px; font-weight: 650;
  }
  .nav:hover, .nav.on { color: var(--ink); }
  .empty { margin: 0; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .foot { padding: 10px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 4px; }
  .settings, .footbtn { width: 100%; display: flex; align-items: center; gap: 8px; justify-content: flex-start; }
  .settings span, .footbtn span { font-size: 13px; line-height: 16px; font-weight: 525; text-align: left; }
  .sidebar.collapsed .settings, .sidebar.collapsed .footbtn { justify-content: center; padding: 6px; }
</style>
