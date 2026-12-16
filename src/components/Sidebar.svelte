<script lang="ts">
  import { onMount } from "svelte";
  import AccountRow from "./AccountRow.svelte";
  import AppMark from "./AppMark.svelte";
  import Icon from "./Icon.svelte";
  import SidebarTree from "./SidebarTree.svelte";
  import UsageMeter from "./UsageMeter.svelte";
  import type { UsageVariant } from "../lib/usage/prefs";
  import { bindingText, subscribe } from "../lib/shortcutStore";
  import { linkTarget, type SideLink, type Target } from "../lib/sidebarNav";
    import { accountLinks, fixedLinks, USAGE_URL } from "../lib/history/model";
  import { historySnapshot, watchHistory } from "../lib/history/runtime";
  import { loadIdentity, NO_IDENTITY, type AccountIdentity } from "../lib/usage/identity";

  let {
    collapsed = $bindable(false),
    view = $bindable("chat"),
    activeId = null,
    usage = null,
    onusagetip = () => {},
    ontogglesettings = () => {},
    onactivate = () => {},
    onsearch = () => {},
  }: {
    collapsed: boolean;
    view: "chat" | "settings" | "terminal";
    activeId?: string | null;
    usage?: Exclude<UsageVariant, "pill"> | null;
    onusagetip?: (text: string) => void;
    ontogglesettings?: () => void;
    onactivate?: (target: Target, focus: boolean) => void;
    /** Opens the command palette, which searches chats, bots and the rest on this computer. */
    onsearch?: () => void;
  } = $props();

  let identity = $state<AccountIdentity>({ ...NO_IDENTITY });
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
  // The usage figure opens grok.com's own Usage settings.
  const usagePage: SideLink = { id: "usage", label: "Usage", url: USAGE_URL };

  onMount(() => {
    const stopKeys = subscribe(() => keys++);
    const stopHistory = watchHistory(() => (history = historySnapshot()));
    void loadIdentity().then((next) => (identity = next));
    return () => {
      stopKeys();
      stopHistory();
    };
  });

  // A `grok login` after launch shows up the next time the session is confirmed.
  let lastSession = "unknown";
  $effect(() => {
    if (session === "signed-in" && lastSession !== "signed-in") void loadIdentity().then((next) => (identity = next));
    lastSession = session;
  });

  function open(link: SideLink) {
    const target = linkTarget(link);
    if (target) onactivate(target, false);
  }


  let toggleTitle = $derived.by(() => {
    keys;
    return `Toggle sidebar (${bindingText("sidebar.toggle")})`;
  });
  let searchTitle = $derived.by(() => {
    keys;
    return `Search (${bindingText("palette.open")})`;
  });
  let settingsTitle = $derived.by(() => {
    keys;
    return `Settings (${bindingText("view.settings")})`;
  });
</script>

<!-- #118: the list is only as tall as its rows, so guard the whole sidebar from WebKitGTK's
     Back/Reload menu. Rows with their own menu handle the event first. Text fields keep theirs. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside
  class="sidebar"
  class:collapsed
  oncontextmenu={(event) => {
    if (event.target instanceof Element && event.target.closest("input, textarea")) return;
    event.preventDefault();
  }}
>
  <div class="head">
    {#if !collapsed}
      <AppMark size={24} />
      <button class="icon tool first" type="button" onclick={() => onsearch()} aria-label="Search chats" title={searchTitle}>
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
      <button type="button" class="icon tool" onclick={() => onsearch()} aria-label="Search chats" title={searchTitle}>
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
    {#if collapsed}
      {@render cog()}
      {@render meter()}
    {:else}
      {@render meter()}
      <AccountRow {session} name={identity.name} email={identity.email} links={account} onopen={open} trailing={cog} />
    {/if}
  </div>
</aside>

{#snippet cog()}
  <!-- F-032: Settings is one click on a cog, as on grok.com's own account row. -->
  <button
    type="button"
    class="icon tool cog"
    class:on={view === "settings"}
    onclick={ontogglesettings}
    aria-label="Settings"
    aria-pressed={view === "settings"}
    title={settingsTitle}
  >
    <Icon name="gear" />
  </button>
{/snippet}

{#snippet meter()}
  {#if usage}
    <div class="usage">
      <!-- A collapsed sidebar is too narrow for a tooltip, so the status line shows it. -->
      <UsageMeter
        variant={usage}
        ontip={collapsed ? onusagetip : undefined}
        onopen={() => open(usagePage)}
      />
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
  .cog { width: 34px; height: 34px; }
  .usage { padding: 6px 10px 2px; }
  .collapsed .foot { align-items: center; padding: 8px 0 12px; }
  .collapsed .usage { display: flex; justify-content: center; padding: 6px 0 0; }
</style>
