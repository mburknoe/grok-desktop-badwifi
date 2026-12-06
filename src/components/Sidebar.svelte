<script lang="ts">
  import { onMount, tick } from "svelte";
  import AccountRow from "./AccountRow.svelte";
  import Icon from "./Icon.svelte";
  import SidebarTree from "./SidebarTree.svelte";
  import UsageMeter from "./UsageMeter.svelte";
  import type { UsageVariant } from "../lib/usage/prefs";
  import { commitChatLayout, loadChatLayout, onChatLayout, type ChatLayoutPrefs } from "../lib/chatLayout";
  import { bindingText, subscribe } from "../lib/shortcutStore";
  import { targetOf, type SideLink, type Target } from "../lib/sidebarNav";
  import { sidebarCommand } from "../lib/sidebarBridge";
  import { accountLinks, fixedLinks } from "../lib/history/model";
  import { historySnapshot, watchHistory } from "../lib/history/runtime";

  let {
    collapsed = $bindable(false),
    view = $bindable("chat"),
    activeId = null,
    usage = null,
    onusagetip = () => {},
    ontogglesettings = () => {},
    onactivate = () => {},
  }: {
    collapsed: boolean;
    view: "chat" | "settings" | "terminal";
    activeId?: string | null;
    usage?: Exclude<UsageVariant, "pill"> | null;
    onusagetip?: (text: string) => void;
    ontogglesettings?: () => void;
    onactivate?: (target: Target, focus: boolean) => void;
  } = $props();

  let layout = $state<ChatLayoutPrefs>(loadChatLayout());
  let keys = $state(0);
  let history = $state(historySnapshot());
  const links = $derived(fixedLinks(history.entries));
  // A 401 is the only proof of being signed out; a good API list is the only proof of the opposite.
  const session = $derived(
    history.reason === "http" && history.httpStatus === 401
      ? "signed-out"
      : history.status === "ok" && history.source === "api"
        ? "signed-in"
        : "unknown",
  );
  const account = $derived(accountLinks(history.entries, session === "signed-in"));

  onMount(() => {
    const stopLayout = onChatLayout((prefs) => (layout = prefs));
    const stopKeys = subscribe(() => keys++);
    const stopHistory = watchHistory(() => (history = historySnapshot()));
    return () => {
      stopLayout();
      stopKeys();
      stopHistory();
    };
  });

  let grokSidebarLabel = $derived(
    layout.hideSidebar ? "Show grok.com sidebar" : "Hide grok.com sidebar",
  );

  async function focusSearch() {
    if (collapsed) collapsed = false;
    await tick();
    sidebarCommand("sidebar.search");
  }

  function open(link: SideLink) {
    const target = targetOf({ key: link.id, kind: "link", section: "chats", depth: 0, label: link.label, url: link.url, clickIndex: link.clickIndex });
    if (target) onactivate(target, false);
  }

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
    {#if !collapsed}
      <svg class="mark" width="22" height="22" viewBox="0 0 1024 1024" aria-hidden="true">
        <circle cx="512" cy="512" r="258" fill="none" stroke="currentColor" stroke-width="64" />
        <path d="M268 786 L756 238" stroke="var(--canvas)" stroke-width="170" />
        <path d="M286 770 L738 262" stroke="currentColor" stroke-width="64" />
      </svg>
      <button class="icon tool first" type="button" onclick={() => void focusSearch()} aria-label="Search chats" title="Search chats">
        <Icon name="search" size={17} />
      </button>
    {/if}
    <button class="icon tool" type="button" onclick={() => (collapsed = !collapsed)} aria-label="Toggle sidebar" title={toggleTitle}>
      <Icon name="sidebar" />
    </button>
  </div>
  {#if !collapsed}
    <nav class="body">
      <SidebarTree
        {activeId}
        {view}
        onactivate={(target, focus) => onactivate(target, focus)}
      />
    </nav>
  {:else}
    <nav class="body rail" aria-label="Shortcuts">
      <button type="button" class="icon tool new" onclick={() => open(links.newChat)} aria-label="New chat" title="New chat">
        <Icon name="plus" />
      </button>
      <button type="button" class="icon tool" onclick={() => void focusSearch()} aria-label="Search chats" title="Search chats">
        <Icon name="search" />
      </button>
      <button type="button" class="icon tool" onclick={() => open(links.imagine)} aria-label="Imagine" title="Imagine">
        <Icon name="imagine" />
      </button>
      <button type="button" class="icon tool" onclick={() => open(links.library)} aria-label="Library" title="Library">
        <Icon name="library" />
      </button>
    </nav>
  {/if}
  <div class="foot">
    {#if !collapsed}{@render meter()}{/if}
    <button
      type="button"
      class="icon footbtn"
      onclick={toggleGrokSidebar}
      aria-label={grokSidebarLabel}
      title={grokTitle}
    >
      <Icon name="sidebar" />
      {#if !collapsed}<span>{grokSidebarLabel}</span>{/if}
    </button>
    <button
      type="button"
      class="icon footbtn"
      class:on={view === "settings"}
      onclick={ontogglesettings}
      aria-label="Settings"
      aria-pressed={view === "settings"}
      title={settingsTitle}
    >
      <Icon name="gear" />
      {#if !collapsed}<span>Settings</span>{/if}
    </button>
    {#if collapsed}
      {@render meter()}
    {:else}
      <AccountRow {session} links={account} onopen={open} />
    {/if}
  </div>
</aside>

{#snippet meter()}
  {#if usage}
    <div class="usage">
      <!-- A collapsed sidebar is too narrow for a tooltip, so the status line shows it. -->
      <UsageMeter variant={usage} ontip={collapsed ? onusagetip : undefined} />
    </div>
  {/if}
{/snippet}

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
  .head { height: 44px; flex: none; display: flex; align-items: center; gap: 2px; padding: 0 10px 0 14px; }
  .mark { flex: none; color: var(--ink); }
  .collapsed .head { justify-content: center; padding: 0; }
  .icon {
    background: none; border: 0; border-radius: var(--radius-control);
    padding: 6px; display: grid; place-items: center; cursor: pointer; color: var(--ink-secondary);
  }
  .icon:hover, .icon.on { background: var(--pane); color: var(--ink); }
  .tool { width: 30px; height: 30px; flex: none; }
  .tool.first { margin-left: auto; }
  .tool.new, .tool.new:hover { background: var(--ink); color: var(--canvas); }
  .body { flex: 1; min-height: 0; padding: 4px 10px; overflow: auto; }
  .rail { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 0 0; }
  .foot { padding: 8px 10px 10px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 2px; }
  .footbtn { width: 100%; min-height: 32px; display: flex; align-items: center; gap: 10px; justify-content: flex-start; padding: 0 10px; }
  .footbtn span { font-size: 13px; line-height: 16px; font-weight: 525; text-align: left; }
  .usage { padding: 6px 10px 2px; }
  .collapsed .foot { align-items: center; padding: 8px 0 12px; }
  .collapsed .footbtn { width: 34px; justify-content: center; padding: 0; }
  .collapsed .usage { display: flex; justify-content: center; padding: 6px 0 0; }
</style>
