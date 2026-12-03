<script lang="ts">
  import { onMount } from "svelte";
  import SidebarTree from "./SidebarTree.svelte";
  import { commitChatLayout, loadChatLayout, onChatLayout, type ChatLayoutPrefs } from "../lib/chatLayout";
  import { bindingText, subscribe } from "../lib/shortcutStore";
  import type { Target } from "../lib/sidebarNav";

  let {
    collapsed = $bindable(false),
    view = $bindable("chat"),
    sessions = [],
    activeId = null,
    onopen = () => {},
    onnew = () => {},
    ontogglesettings = () => {},
    onactivate = () => {},
  }: {
    collapsed: boolean;
    view: "chat" | "settings" | "terminal";
    sessions?: { id: string; title: string }[];
    activeId?: string | null;
    onopen?: (id: string) => void;
    onnew?: () => void;
    ontogglesettings?: () => void;
    onactivate?: (target: Target, focus: boolean) => void;
  } = $props();

  let layout = $state<ChatLayoutPrefs>(loadChatLayout());
  let keys = $state(0);
  onMount(() => {
    const stopLayout = onChatLayout((prefs) => (layout = prefs));
    const stopKeys = subscribe(() => keys++);
    return () => {
      stopLayout();
      stopKeys();
    };
  });

  let grokSidebarLabel = $derived(
    layout.hideSidebar ? "Show grok.com sidebar" : "Hide grok.com sidebar",
  );

  function toggleGrokSidebar() {
    layout = commitChatLayout({ ...layout, hideSidebar: !layout.hideSidebar });
  }

  let toggleTitle = $derived.by(() => {
    keys;
    return `Toggle sidebar (${bindingText("sidebar.toggle")})`;
  });
  let settingsTitle = $derived.by(() => {
    keys;
    return `Settings (${bindingText("view.settings")})`;
  });
  let grokTitle = $derived.by(() => {
    keys;
    return `${grokSidebarLabel} (${bindingText("sidebar.grok")})`;
  });
</script>

<aside class="sidebar" class:collapsed>
  <div class="head">
    <button class="icon" onclick={() => (collapsed = !collapsed)} aria-label="Toggle sidebar" title={toggleTitle}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5">
        <rect x="2" y="3" width="14" height="12" rx="2" /><path d="M7 3v12" />
      </svg>
    </button>
  </div>
  {#if !collapsed}
    <nav class="body">
      <SidebarTree
        {sessions}
        {activeId}
        {view}
        onactivate={(target, focus) => onactivate(target, focus)}
      />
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
      title={grokTitle}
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
      onclick={ontogglesettings}
      aria-label="Settings"
      aria-pressed={view === "settings"}
      title={settingsTitle}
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
  .foot { padding: 10px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 4px; }
  .settings, .footbtn { width: 100%; display: flex; align-items: center; gap: 8px; justify-content: flex-start; }
  .settings span, .footbtn span { font-size: 13px; line-height: 16px; font-weight: 525; text-align: left; }
  .sidebar.collapsed .settings, .sidebar.collapsed .footbtn { justify-content: center; padding: 6px; }
</style>
