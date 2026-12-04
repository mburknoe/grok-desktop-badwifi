<script lang="ts">
  import { onMount, tick } from "svelte";
  import { registerSidebar } from "../lib/sidebarBridge";
  import { setSidebarActive } from "../lib/shortcutStore";
  import {
    buildRows,
    defaultFlags,
    move,
    targetOf,
    type Flags,
    type Row,
    type Target,
    type TreeModel,
  } from "../lib/sidebarNav";
  import { snapshot, watch } from "../lib/terminal/runtime";
  import { composeSidebar, historyPhase } from "../lib/history/model";
  import {
    historySnapshot,
    listenForHistoryRetry,
    loadMoreHistory,
    refreshHistory,
    watchHistory,
    type HistoryView,
  } from "../lib/history/runtime";
  import {
    LABEL_COLORS,
    displayTitle,
    labelVar,
    type LabelColor,
    type OrgFolder,
    type OrgItem,
    type OrgStore,
    emptyStore,
  } from "../lib/org/model";
  import {
    activeChatUrl,
    addFolder,
    applyTerminal,
    collapseFolder,
    colorFolder,
    colorItem,
    ensureConversation,
    forgetOrgItem,
    initOrg,
    moveItem,
    orgSnapshot,
    pinItem,
    removeFolder,
    renameOrgFolder,
    renameOrgItem,
    watchOrg,
  } from "../lib/org/runtime";

  let {
    view = "chat",
    activeId = null,
    onactivate = () => {},
  }: {
    view: "chat" | "settings" | "terminal";
    activeId?: string | null;
    onactivate?: (target: Target, focus: boolean) => void;
  } = $props();

  let store = $state<OrgStore>(emptyStore());
  let chatUrl = $state("");
  let menu = $state<{ kind: "item" | "folder"; id: string; x: number; y: number } | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);
  let editingId = $state<string | null>(null);
  let editText = $state("");
  let editEl = $state<HTMLInputElement | null>(null);
  let renamingFolderId = $state<string | null>(null);
  let folderText = $state("");
  let folderEl = $state<HTMLInputElement | null>(null);
  let namingFolder = $state(false);
  let newFolderText = $state("");
  let newFolderEl = $state<HTMLInputElement | null>(null);
  let history = $state<HistoryView>(historySnapshot());
  let query = $state("");
  let sentinel = $state<HTMLElement | null>(null);
  let liveQuery = "";

  let flags = $state<Flags>(defaultFlags());
  let index = $state(0);
  let currentKey = $state("chats");
  let root = $state<HTMLElement | null>(null);
  let marks = $state<Record<string, "scheduled" | "waiting">>({});

  let tree = $derived<TreeModel>(composeSidebar(store, history, query));
  let rows = $derived(buildRows(tree, flags));
  let historyQuiet = $derived(history.status === "unavailable" || history.status === "off_host");
  let historyNote = $derived(historyPhase(history));
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    const found = rows.findIndex((row) => row.key === currentKey);
    if (found >= 0) {
      if (found !== index) index = found;
      return;
    }
    if (rows.length === 0) return;
    const next = Math.min(index, rows.length - 1);
    index = next;
    currentKey = rows[next].key;
  });
  const menuItem = $derived.by(() => {
    if (!menu || menu.kind !== "item") return null;
    const id = menu.id;
    return store.items.find((item) => item.id === id) ?? null;
  });
  const menuFolder = $derived.by(() => {
    if (!menu || menu.kind !== "folder") return null;
    const id = menu.id;
    return store.folders.find((folder) => folder.id === id) ?? null;
  });

  onMount(() => {
    const stopOrg = watchOrg(() => {
      store = orgSnapshot();
      chatUrl = activeChatUrl();
    });
    const pullTerminal = () => {
      const snap = snapshot();
      applyTerminal(snap.sessions.map((session) => ({ id: session.id, title: session.title })));
      const next: Record<string, "scheduled" | "waiting"> = {};
      for (const session of snap.sessions) {
        if (!session.scheduled) continue;
        next[session.id] = snap.permissions[session.id] ? "waiting" : "scheduled";
      }
      marks = next;
    };
    const stopTerm = watch(pullTerminal);
    void initOrg().then(() => {
      store = orgSnapshot();
      chatUrl = activeChatUrl();
      pullTerminal();
    });
    const onDown = (event: MouseEvent) => {
      if (!menu || !menuEl) return;
      if (event.target instanceof Node && menuEl.contains(event.target)) return;
      menu = null;
    };
    window.addEventListener("mousedown", onDown);
    const stopHistory = watchHistory(() => {
      history = historySnapshot();
    });
    listenForHistoryRetry();
    void refreshHistory("", "", "startup");
    const unregister = registerSidebar({ focusCurrent: () => void focusCurrent(), command });
    return () => {
      unregister();
      stopOrg();
      stopTerm();
      stopHistory();
      if (searchTimer) clearTimeout(searchTimer);
      window.removeEventListener("mousedown", onDown);
    };
  });

  $effect(() => {
    const node = sentinel;
    if (!node) return;
    const scroller = node.closest(".body");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMoreHistory();
      },
      { root: scroller instanceof Element ? scroller : null, rootMargin: "160px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  });

  function scheduleSearch(event: Event) {
    const value = event.currentTarget instanceof HTMLInputElement ? event.currentTarget.value : query;
    liveQuery = value.trim();
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      void refreshHistory(liveQuery, "", "search");
    }, 300);
  }

  function retryHistory(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    void refreshHistory(liveQuery, "", "retry");
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (!menu && !editingId && !renamingFolderId && !namingFolder) return;
    event.preventDefault();
    event.stopPropagation();
    menu = null;
    editingId = null;
    renamingFolderId = null;
    namingFolder = false;
  }

  function itemById(id: string | undefined): OrgItem | null {
    if (!id) return null;
    return store.items.find((item) => item.id === id) ?? null;
  }

  async function focusCurrent() {
    await tick();
    root?.querySelector<HTMLElement>(`[data-row="${index}"]`)?.focus();
  }

  function remember(nextIndex: number, key: string | undefined) {
    index = nextIndex;
    if (key) currentKey = key;
  }

  function go(dir: "up" | "down" | "left" | "right") {
    const next = move(tree, { flags, index }, dir);
    const nextTree: TreeModel = next.folderToggle
      ? {
          ...tree,
          folders: tree.folders.map((folder) =>
            folder.id === next.folderToggle?.id ? { ...folder, collapsed: next.folderToggle.collapsed } : folder,
          ),
        }
      : tree;
    const rebuilt = buildRows(nextTree, next.flags);
    flags = next.flags;
    if (next.folderToggle) collapseFolder(next.folderToggle.id, next.folderToggle.collapsed);
    remember(next.index, rebuilt[next.index]?.key);
    void focusCurrent();
  }

  function activate(focus: boolean) {
    const row = rows[index];
    if (!row) return;
    if (row.kind === "item" && editingId === row.itemId) return;
    if (row.kind === "folder" && renamingFolderId === row.folderId) return;
    if (row.collapsible) {
      go(row.expanded ? "left" : "right");
      return;
    }
    const target = targetOf(row);
    if (!target) return;
    onactivate(target, focus);
    if (!focus && target.type !== "search") void focusCurrent();
  }

  function command(id: string) {
    if (id === "sidebar.up") go("up");
    else if (id === "sidebar.down") go("down");
    else if (id === "sidebar.left") go("left");
    else if (id === "sidebar.right") go("right");
    else if (id === "sidebar.open") activate(false);
    else if (id === "sidebar.focusInput") activate(true);
  }

  function select(i: number, focus: boolean) {
    remember(i, rows[i]?.key);
    activate(focus);
  }

  function onFocusIn() {
    setSidebarActive(true);
  }

  function onFocusOut(event: FocusEvent) {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !root?.contains(next)) setSidebarActive(false);
  }

  function openItemActions(row: Row, anchor: HTMLElement) {
    const id = row.itemId;
    if (!id) return;
    let orgId = store.items.some((item) => item.id === id) ? id : null;
    if (!orgId && row.group === "history") {
      orgId = ensureConversation(id, row.label);
      if (orgId) store = orgSnapshot();
    }
    if (orgId && store.items.some((item) => item.id === orgId)) placeMenu("item", orgId, anchor);
  }

  function placeMenu(kind: "item" | "folder", id: string, anchor: HTMLElement) {
    const sidebar = anchor.closest(".sidebar");
    const bounds = sidebar?.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    const width = 220;
    const left = bounds?.left ?? 0;
    const right = bounds?.right ?? left + 260;
    let x = rect.right - width;
    if (x < left + 4) x = left + 4;
    if (x + width > right - 4) x = Math.max(left + 4, right - width - 4);
    let y = rect.bottom + 4;
    if (y > window.innerHeight - 160) y = Math.max(8, rect.top - 4);
    menu = { kind, id, x, y };
  }

  async function startRename(item: OrgItem) {
    menu = null;
    editingId = item.id;
    editText = item.customTitle ?? item.title;
    await tick();
    editEl?.focus();
    editEl?.select();
  }

  function commitRename(id: string) {
    if (editingId !== id) return;
    editingId = null;
    renameOrgItem(id, editText);
  }

  async function startFolderRename(folder: OrgFolder) {
    menu = null;
    renamingFolderId = folder.id;
    folderText = folder.name;
    await tick();
    folderEl?.focus();
    folderEl?.select();
  }

  function commitFolderRename(id: string) {
    if (renamingFolderId !== id) return;
    renamingFolderId = null;
    renameOrgFolder(id, folderText);
  }

  async function startNewFolder() {
    menu = null;
    namingFolder = true;
    newFolderText = "";
    await tick();
    newFolderEl?.focus();
  }

  function commitNewFolder() {
    if (!namingFolder) return;
    namingFolder = false;
    const name = newFolderText.trim();
    if (!name) return;
    addFolder(name, crypto.randomUUID());
  }

  function rowActive(item: OrgItem): boolean {
    if (item.kind === "terminal") return view === "terminal" && activeId === item.id;
    return view === "chat" && !!item.url && item.url === chatUrl;
  }
</script>

<svelte:window onkeydown={onKey} />

<div
  class="tree"
  bind:this={root}
  role="tree"
  aria-label="Sidebar"
  onfocusin={onFocusIn}
  onfocusout={onFocusOut}
>
  {#each rows as row, i (row.key)}
    {#if row.kind === "terminal"}
      {#if namingFolder}
        <input
          class="rename folder-draft"
          data-sidebar-rename
          bind:this={newFolderEl}
          bind:value={newFolderText}
          aria-label="New folder name"
          placeholder="Folder name"
          onkeydown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitNewFolder();
            }
          }}
          onblur={() => commitNewFolder()}
        />
      {:else}
        <button type="button" class="add" onclick={startNewFolder}>New folder</button>
      {/if}
    {/if}
    {#if row.kind === "item"}
      {@render orgItem(row, i)}
    {:else if row.kind === "folder"}
      {@render orgFolder(row, i)}
    {:else if row.kind === "search"}
      <div
        class="navrow"
        role="treeitem"
        aria-selected={i === index}
        aria-level={row.depth + 1}
        tabindex={i === index ? 0 : -1}
        data-row={i}
        onclick={() => select(i, false)}
        onkeydown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      >
        <input
          id="gd-history-search"
          class="searchbox"
          type="search"
          placeholder="Search"
          aria-label="Search chats"
          bind:value={query}
          onclick={(event) => event.stopPropagation()}
          oninput={scheduleSearch}
        />
      </div>
    {:else}
      <div
        class="navrow"
        class:header={row.depth === 0}
        class:child={row.depth === 1}
        class:on={(row.kind === "chat" && view === "chat") || (row.kind === "terminal" && view === "terminal")}
        role="treeitem"
        aria-selected={i === index}
        aria-expanded={row.collapsible ? !!row.expanded : undefined}
        aria-level={row.depth + 1}
        tabindex={i === index ? 0 : -1}
        data-row={i}
        onclick={() => select(i, false)}
        onkeydown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      >{row.label}</div>
      {#if row.kind === "chats" && historyQuiet}
        <p class="empty">
          <span>History unavailable{historyNote ? ` ${historyNote}` : ""}</span>
          <button type="button" class="retry" onclick={retryHistory}>Retry</button>
        </p>
      {/if}
      {#if row.kind === "chat"}
        <p class="empty">Recent chats will appear here.</p>
      {/if}
      {#if row.kind === "new" && !store.items.some((item) => item.kind === "terminal")}
        <p class="empty">No sessions yet.</p>
      {/if}
    {/if}
  {/each}
  {#if history.nextPageToken}
    <div class="sentinel" bind:this={sentinel}></div>
  {/if}
</div>

{#if menu && (menuItem || menuFolder)}
  <div
    class="menu"
    bind:this={menuEl}
    role="menu"
    style:left="{menu.x}px"
    style:top="{menu.y}px"
    style:max-height={"calc(100vh - " + menu.y + "px - 8px)"}
  >
    {#if menuItem}
      <button type="button" role="menuitem" onclick={() => { pinItem(menuItem.id, !menuItem.pinned); menu = null; }}>
        {menuItem.pinned ? "Unpin" : "Pin"}
      </button>
      <button type="button" role="menuitem" onclick={() => startRename(menuItem)}>Rename</button>
      {@render colors(menuItem.color, (color) => colorItem(menuItem.id, color))}
      <p class="label">Move to folder</p>
      {#each store.folders as folder (folder.id)}
        <button type="button" role="menuitem" onclick={() => { moveItem(menuItem.id, folder.id); menu = null; }}>
          {folder.name}
        </button>
      {/each}
      {#if menuItem.folderId}
        <button type="button" role="menuitem" onclick={() => { moveItem(menuItem.id, null); menu = null; }}>No folder</button>
      {/if}
      <button type="button" role="menuitem" onclick={startNewFolder}>New folder</button>
      <button type="button" role="menuitem" onclick={() => { forgetOrgItem(menuItem.id); menu = null; }}>Forget</button>
    {:else if menuFolder}
      <button type="button" role="menuitem" onclick={() => startFolderRename(menuFolder)}>Rename</button>
      {@render colors(menuFolder.color, (color) => colorFolder(menuFolder.id, color))}
      <button type="button" role="menuitem" onclick={startNewFolder}>New folder</button>
      <button type="button" role="menuitem" onclick={() => { removeFolder(menuFolder.id); menu = null; }}>Delete folder</button>
      <p class="note">Items stay in the list. They move to Recent.</p>
    {/if}
  </div>
{/if}

{#snippet orgItem(row: Row, i: number)}
  {@const item = itemById(row.itemId)}
  {#if item}
    <div
      class="row hitrow nest"
      class:on={rowActive(item)}
      role="treeitem"
      aria-selected={i === index}
      aria-level={row.depth + 1}
      tabindex={i === index ? 0 : -1}
      data-row={i}
      onclick={() => select(i, false)}
      oncontextmenu={(event) => {
        event.preventDefault();
        if (event.currentTarget instanceof HTMLElement) openItemActions(row, event.currentTarget);
      }}
      onkeydown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}
    >
      <span class="bar" style:background={labelVar(item.color)}></span>
      {#if editingId === item.id}
        <input
          class="rename"
          data-sidebar-rename
          bind:this={editEl}
          bind:value={editText}
          aria-label="Name"
          onclick={(event) => event.stopPropagation()}
          onkeydown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitRename(item.id);
            }
          }}
          onblur={() => commitRename(item.id)}
        />
      {:else}
        <span class="title">{displayTitle(item)}</span>
        {#if row.starred}<span class="kind">Starred</span>{/if}
        {#if item.kind === "terminal" && marks[item.id] !== "waiting"}<span class="kind">Terminal</span>{/if}
        {#if marks[item.id] === "waiting"}<span class="kind">waiting for approval</span>
        {:else if marks[item.id] === "scheduled"}<span class="kind">Scheduled</span>{/if}
      {/if}
      <button
        type="button"
        class="more"
        aria-label="Item actions"
        onmousedown={(event) => event.stopPropagation()}
        onclick={(event) => {
          event.stopPropagation();
          openItemActions(row, event.currentTarget);
        }}
      >
        {@render kebab()}
      </button>
    </div>
  {:else if row.group === "history" && row.itemId}
    <div
      class="row hitrow nest"
      class:on={view === "chat" && !!row.url && row.url === chatUrl}
      role="treeitem"
      aria-selected={i === index}
      aria-level={row.depth + 1}
      tabindex={i === index ? 0 : -1}
      data-row={i}
      onclick={() => select(i, false)}
      oncontextmenu={(event) => {
        event.preventDefault();
        if (event.currentTarget instanceof HTMLElement) openItemActions(row, event.currentTarget);
      }}
      onkeydown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}
    >
      <span class="bar" style:background={labelVar(undefined)}></span>
      <span class="title">{row.label}</span>
      {#if row.starred}<span class="kind">Starred</span>{/if}
      <button
        type="button"
        class="more"
        aria-label="Item actions"
        onmousedown={(event) => event.stopPropagation()}
        onclick={(event) => {
          event.stopPropagation();
          openItemActions(row, event.currentTarget);
        }}
      >
        {@render kebab()}
      </button>
    </div>
  {/if}
{/snippet}

{#snippet orgFolder(row: Row, i: number)}
  {@const folder = store.folders.find((entry) => entry.id === row.folderId) ?? null}
  {#if folder}
    <div
      class="row hitrow child"
      role="treeitem"
      aria-selected={i === index}
      aria-expanded={!folder.collapsed}
      aria-level={row.depth + 1}
      tabindex={i === index ? 0 : -1}
      data-row={i}
      onclick={() => select(i, false)}
      onkeydown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}
    >
      <span class="bar" style:background={labelVar(folder.color)}></span>
      {#if renamingFolderId === folder.id}
        <input
          class="rename"
          data-sidebar-rename
          bind:this={folderEl}
          bind:value={folderText}
          aria-label="Folder name"
          onclick={(event) => event.stopPropagation()}
          onkeydown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitFolderRename(folder.id);
            }
          }}
          onblur={() => commitFolderRename(folder.id)}
        />
      {:else}
        <span class="folder-name">
          <svg class="chevron" class:open={!folder.collapsed} width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M4 2.5 8 6 4 9.5" />
          </svg>
          {folder.name}
        </span>
      {/if}
      <button
        type="button"
        class="more"
        aria-label="Folder actions"
        onmousedown={(event) => event.stopPropagation()}
        onclick={(event) => {
          event.stopPropagation();
          placeMenu("folder", folder.id, event.currentTarget);
        }}
      >
        {@render kebab()}
      </button>
    </div>
  {/if}
{/snippet}

{#snippet colors(current: string | undefined, pick: (color: LabelColor | null) => void)}
  <div class="swatches" role="group" aria-label="Color">
    {#each LABEL_COLORS as color (color.id)}
      <button
        type="button"
        class="swatch"
        style:border-color={labelVar(color.id)}
        aria-label={color.name}
        aria-pressed={current === color.id}
        onclick={() => pick(color.id)}
      ></button>
    {/each}
    <button type="button" class="texty" onclick={() => pick(null)}>None</button>
  </div>
  <p class="note">Colors stay on this device. They will not show on grok.com or other computers.</p>
{/snippet}

{#snippet kebab()}
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <circle cx="3.5" cy="7" r="1" fill="currentColor" />
    <circle cx="7" cy="7" r="1" fill="currentColor" />
    <circle cx="10.5" cy="7" r="1" fill="currentColor" />
  </svg>
{/snippet}

<style>
  .tree { display: flex; flex-direction: column; min-width: 0; }
  .navrow {
    display: block;
    width: 100%;
    margin: 0 0 4px;
    padding: 2px 4px;
    background: none;
    border: 0;
    border-radius: var(--radius-control);
    text-align: left;
    cursor: pointer;
    color: var(--ink-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    line-height: 16px;
    font-weight: 425;
  }
  .navrow.header { font-weight: 650; margin-top: 10px; }
  .navrow.child { padding-left: 12px; }
  .navrow:hover, .navrow.on { color: var(--ink); }
  .navrow.on { font-weight: 525; }
  .navrow:focus, .hitrow:focus { outline: 1px solid var(--border-strong); outline-offset: 2px; }
  .hitrow.child { padding-left: 12px; }
  .hitrow.nest { padding-left: 24px; }
  .folder-draft { margin: 8px 0 4px; }
  .label {
    margin: 14px 0 4px;
    font-size: 13px;
    line-height: 16px;
    font-weight: 650;
    color: var(--ink-secondary);
  }
  .empty, .note {
    margin: 0;
    font-size: 12px;
    line-height: 16px;
    font-weight: 425;
    color: var(--ink-tertiary);
  }
  .retry {
    margin: 0 0 0 8px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink-secondary);
    font-size: 12px;
    line-height: 16px;
    font-weight: 425;
    cursor: pointer;
  }
  .retry:hover { color: var(--ink); }
  .retry:focus-visible { outline: 1px solid var(--border-strong); outline-offset: 2px; }
  .note { padding: 4px 8px 8px; }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    margin: 0 0 2px;
    color: var(--ink-secondary);
    cursor: pointer;
  }
  .bar { width: 2px; height: 14px; flex: none; }
  .folder-name, .add, .more, .texty {
    background: none;
    border: 0;
    padding: 0;
    color: var(--ink-secondary);
    cursor: pointer;
    text-align: left;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 3px 0;
    font-size: 13px;
    line-height: 16px;
    font-weight: 425;
  }
  .kind { flex: none; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .row.on, .row:hover, .row:hover .folder-name, .add:hover { color: var(--ink); }
  .tree > .empty { margin: 0 0 8px 12px; }
  .folder-name {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 0;
    font-size: 13px;
    line-height: 16px;
    font-weight: 650;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chevron { flex: none; transition: transform 120ms ease; }
  .chevron.open { transform: rotate(90deg); }
  .more {
    flex: none;
    display: grid;
    place-items: center;
    padding: 2px;
    color: var(--ink-tertiary);
    opacity: 0;
  }
  .row:hover .more, .more:focus-visible { opacity: 1; }
  .add {
    margin: 10px 0 4px;
    font-size: 13px;
    line-height: 16px;
    color: var(--ink-tertiary);
  }
  .rename {
    flex: 1;
    min-width: 0;
    margin: 2px 0;
    padding: 2px 6px;
    font: inherit;
    font-size: 13px;
    line-height: 16px;
    color: var(--ink);
    background: var(--pane);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-control);
  }
  .rename::placeholder, .searchbox::placeholder { color: var(--ink-tertiary); }
  .searchbox {
    width: 100%;
    margin: 0;
    padding: 4px 6px;
    font: inherit;
    font-size: 13px;
    line-height: 16px;
    color: var(--ink);
    background: var(--pane);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
  }
  .searchbox:focus { border-color: var(--border-strong); outline: none; }
  .sentinel { height: 1px; }
  .menu {
    position: fixed;
    z-index: 5;
    width: 220px;
    overflow: auto;
    padding: 4px;
    background: var(--elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
  }
  .menu > button, .texty {
    display: block;
    width: 100%;
    padding: 6px 8px;
    font-size: 13px;
    line-height: 16px;
    font-weight: 425;
    color: var(--ink);
  }
  .menu > button:hover, .texty:hover { background: var(--pane); }
  .menu .label { padding: 8px 8px 2px; }
  .swatches { display: flex; align-items: center; gap: 6px; padding: 4px 8px; }
  .swatch {
    width: 14px;
    height: 14px;
    padding: 0;
    border-radius: 99px;
    border: 2px solid var(--border);
    background: none;
    cursor: pointer;
  }
  .swatch[aria-pressed="true"] { outline: 1px solid var(--border-strong); outline-offset: 2px; }
  .texty { width: auto; }
</style>
