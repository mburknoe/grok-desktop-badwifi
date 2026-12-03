<script lang="ts">
  import { onMount, tick } from "svelte";
  import { snapshot, watch } from "../lib/terminal/runtime";
  import {
    LABEL_COLORS,
    displayTitle,
    groupItems,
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
    forgetOrgItem,
    initOrg,
    markOpened,
    moveItem,
    openChat,
    orgSnapshot,
    pinItem,
    removeFolder,
    renameOrgFolder,
    renameOrgItem,
    watchOrg,
  } from "../lib/org/runtime";

  let {
    view = $bindable("chat"),
    activeId = null,
    onopen = () => {},
  }: {
    view: "chat" | "settings" | "terminal";
    activeId?: string | null;
    onopen?: (id: string) => void;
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

  const groups = $derived(groupItems(store));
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
      applyTerminal(snapshot().sessions.map((session) => ({ id: session.id, title: session.title })));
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
    return () => {
      stopOrg();
      stopTerm();
      window.removeEventListener("mousedown", onDown);
    };
  });

  function onKey(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (!menu && !editingId && !renamingFolderId && !namingFolder) return;
    event.preventDefault();
    menu = null;
    editingId = null;
    renamingFolderId = null;
    namingFolder = false;
  }

  function openItem(item: OrgItem) {
    if (editingId === item.id) return;
    markOpened(item.id);
    if (item.kind === "chat" && item.url) {
      view = "chat";
      void openChat(item.url);
      return;
    }
    if (item.kind === "terminal") {
      view = "terminal";
      onopen(item.id);
    }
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

<div class="org">
  {#if groups.pinned.length > 0}
    <p class="label">Pinned</p>
    {#each groups.pinned as item (item.id)}
      {@render row(item)}
    {/each}
  {/if}

  {#each groups.folders as entry (entry.folder.id)}
    <div class="folder">
      <span class="bar" style:background={labelVar(entry.folder.color)}></span>
      {#if renamingFolderId === entry.folder.id}
        <input
          class="rename"
          bind:this={folderEl}
          bind:value={folderText}
          aria-label="Folder name"
          onkeydown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitFolderRename(entry.folder.id);
            }
          }}
          onblur={() => commitFolderRename(entry.folder.id)}
        />
      {:else}
        <button
          type="button"
          class="folder-name"
          aria-expanded={!entry.folder.collapsed}
          onclick={() => collapseFolder(entry.folder.id, !entry.folder.collapsed)}
        >
          <svg class="chevron" class:open={!entry.folder.collapsed} width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M4 2.5 8 6 4 9.5" />
          </svg>
          {entry.folder.name}
        </button>
      {/if}
      <button
        type="button"
        class="more"
        aria-label="Folder actions"
        onmousedown={(event) => event.stopPropagation()}
        onclick={(event) => placeMenu("folder", entry.folder.id, event.currentTarget)}
      >
        {@render kebab()}
      </button>
    </div>
    {#if !entry.folder.collapsed}
      {#each entry.items as item (item.id)}
        {@render row(item)}
      {/each}
    {/if}
  {/each}

  {#if groups.recent.length > 0}
    <p class="label">Recent</p>
    {#each groups.recent as item (item.id)}
      {@render row(item)}
    {/each}
  {:else if store.items.length === 0}
    <p class="empty">Chats and sessions you open show up here.</p>
  {/if}

  {#if namingFolder}
    <input
      class="rename"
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

{#snippet row(item: OrgItem)}
  <div class="row" class:on={rowActive(item)}>
    <span class="bar" style:background={labelVar(item.color)}></span>
    {#if editingId === item.id}
      <input
        class="rename"
        bind:this={editEl}
        bind:value={editText}
        aria-label="Name"
        onkeydown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commitRename(item.id);
          }
        }}
        onblur={() => commitRename(item.id)}
      />
    {:else}
      <button
        type="button"
        class="hit"
        onclick={() => openItem(item)}
        oncontextmenu={(event) => {
          event.preventDefault();
          placeMenu("item", item.id, event.currentTarget);
        }}
      >
        <span class="title">{displayTitle(item)}</span>
        {#if item.kind === "terminal"}<span class="kind">Terminal</span>{/if}
      </button>
    {/if}
    <button
      type="button"
      class="more"
      aria-label="Item actions"
      onmousedown={(event) => event.stopPropagation()}
      onclick={(event) => {
        event.stopPropagation();
        placeMenu("item", item.id, event.currentTarget);
      }}
    >
      {@render kebab()}
    </button>
  </div>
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
  .org { display: flex; flex-direction: column; min-width: 0; }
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
  .note { padding: 4px 8px 8px; }
  .row, .folder {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    margin: 0 0 2px;
  }
  .bar { width: 2px; height: 14px; flex: none; }
  .hit, .folder-name, .add, .more, .texty {
    background: none;
    border: 0;
    padding: 0;
    color: var(--ink-secondary);
    cursor: pointer;
    text-align: left;
  }
  .hit {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 3px 0;
    font-size: 13px;
    line-height: 16px;
    font-weight: 425;
  }
  .title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .kind { flex: none; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .row.on .hit, .hit:hover, .folder-name:hover, .add:hover { color: var(--ink); }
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
  .row:hover .more, .folder:hover .more, .more:focus-visible { opacity: 1; }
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
  .rename::placeholder { color: var(--ink-tertiary); }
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
