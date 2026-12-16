<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import AgentBadge from "./AgentBadge.svelte";
  import AgentMenu from "./AgentMenu.svelte";
  import Icon from "./Icon.svelte";
  import StatusMark from "./StatusMark.svelte";
  import { sessionStatuses, watchStatuses } from "../lib/terminal/statusStore";
  import { agentName, agentsSnapshot, refreshAgents, watchAgents } from "../lib/agents";
  import { registerSidebar } from "../lib/sidebarBridge";
  import { requestBeside } from "../lib/terminal/panes";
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
  import { loadSections, saveSections } from "../lib/sidebarSections";
  import { linked, messaging, revoke, watchMessaging } from "../lib/terminal/messaging";
  import { deleteSession, snapshot, watch } from "../lib/terminal/runtime";
  import { terminalRefs } from "../lib/terminal/session";
import { sameMap } from "../lib/sameMap";
  import { transcriptMatcher } from "../lib/localSearch";
  import { composeSidebar, historyHint, historyMessage, signInLink } from "../lib/history/model";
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
    dropTerminalItem,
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
  // The control that opened the menu, so Esc can give focus back to it.
  let menuOpener: HTMLElement | null = null;
  /** Terminal item whose Delete was clicked once. A second click removes it. */
  let confirmDelete = $state<string | null>(null);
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
  // The box stays out of the way until the header or rail search button asks for it.
  let searchOpen = $state(false);
  // Ctrl+K: local titles and Terminal transcripts, instant and offline.
  // Ctrl+Shift+K: grok.com's own history search, which also matches message text.
  let searchMode = $state<"local" | "grok">("local");
  let sentinel = $state<HTMLElement | null>(null);
  let liveQuery = "";

  let flags = $state<Flags>({ ...defaultFlags(), ...loadSections() });
  let index = $state(0);
  let currentKey = $state("chats");
  let root = $state<HTMLElement | null>(null);
  // F-066: the sidebar is being driven by keys, so the current row is highlighted.
  // :focus-visible alone does not show when focus arrives from another webview.
  let byKeys = $state(false);
  let marks = $state<Record<string, "scheduled" | "waiting">>({});
  let agentOf = $state<Record<string, string>>({});
  // F-057: marks follow the store at once; the row order waits for a rename or menu to close.
  let statuses = $state(sessionStatuses());
  let order = $state(sessionStatuses());
  onMount(() => watchStatuses((next) => (statuses = next)));
  $effect(() => {
    if (!editingId && !menu) order = statuses;
  });
  // F-042: who is in a chain, what is queued, and what can be revoked.
  let talk = $state(messaging());
  const inChain = $derived(linked(talk));
  onMount(() => watchMessaging(() => (talk = messaging())));
  let agents = $state(agentsSnapshot());
  /** Where the New session agent menu is open. */
  let picker = $state<{ x: number; y: number } | null>(null);

  let tree = $derived.by<TreeModel>(() => {
    const local = searchOpen && searchMode === "local";
    const full = composeSidebar(store, history, query, {
      local,
      textHit: local ? transcriptMatcher(snapshot().sessions, query) : undefined,
    });
    const shown = searchOpen ? full : { ...full, top: full.top?.filter((link) => link.kind !== "search") };
    return { ...shown, sessionStatus: order };
  });
  let rows = $derived(buildRows(tree, flags));
  let historyQuiet = $derived(history.status === "unavailable" || history.status === "off_host");
  let historyTitle = $derived(historyHint(history));
  let historyText = $derived(historyMessage(history));
  let signedOut = $derived(history.reason === "http" && (history.httpStatus === 401 || history.httpStatus === 403));

  function signIn() {
    const link = signInLink(history.entries);
    if (link.url) onactivate({ type: "grok-url", url: link.url }, false);
  }
  // Chats is open with nothing under it (F-024): show one quiet hint instead of a placeholder row.
  let chatsEmpty = $derived.by(() => {
    const at = rows.findIndex((row) => row.key === "chats");
    return at >= 0 && !!rows[at].expanded && (rows[at + 1]?.depth ?? 0) === 0;
  });
  // Do not page in older chats while Chats is collapsed or cut short by Show more.
  let wantsMore = $derived(
    flags.chatsOpen && (flags.chatsMore === true || !rows.some((row) => row.key === "chats:more")),
  );
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => saveSections(flags));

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
  // A list change can move or replace the focused row, which drops focus to the
  // page and leaves the arrow keys dead. Put it back on the current row.
  $effect.pre(() => {
    void rows;
    if (!root?.contains(document.activeElement)) return;
    const wasByKeys = untrack(() => byKeys);
    void tick().then(() => {
      const now = document.activeElement;
      if (now && now !== document.body) return;
      byKeys = wasByKeys;
      void focusCurrent();
    });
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
      applyTerminal(terminalRefs(snap.sessions), snap.loaded);
      const next: Record<string, "scheduled" | "waiting"> = {};
      const agents: Record<string, string> = {};
      for (const session of snap.sessions) {
        agents[session.id] = session.agentId;
        if (!session.scheduled) continue;
        next[session.id] = snap.permissions[session.id] ? "waiting" : "scheduled";
      }
      // This runs on every streamed terminal event. Keep the old objects when nothing
      // changed so the sidebar tree and rows are not derived again for each chunk.
      if (!sameMap(agentOf, agents)) agentOf = agents;
      if (!sameMap(marks, next)) marks = next;
    };
    const stopTerm = watch(pullTerminal);
    const stopAgents = watchAgents(() => (agents = agentsSnapshot()));
    void refreshAgents();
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
    const unregister = registerSidebar({
      focusCurrent: () => {
        byKeys = true;
        void focusCurrent();
      },
      command,
    });
    return () => {
      unregister();
      stopOrg();
      stopTerm();
      stopAgents();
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
    if (searchTimer) clearTimeout(searchTimer);
    if (searchMode === "local") return;
    liveQuery = value.trim();
    searchTimer = setTimeout(() => {
      void refreshHistory(liveQuery, "", "search");
    }, 300);
  }

  async function openSearch(mode: "local" | "grok") {
    const was = searchMode;
    searchMode = mode;
    searchOpen = true;
    if (was !== mode) {
      if (mode === "grok" && query.trim()) {
        liveQuery = query.trim();
        void refreshHistory(liveQuery, "", "search");
      } else if (mode === "local" && liveQuery) {
        // Back to the full list from grok.com's search results.
        liveQuery = "";
        void refreshHistory("", "", "search");
      }
    }
    await tick();
    const box = document.getElementById("gd-history-search");
    if (box instanceof HTMLInputElement) {
      box.focus();
      box.select();
    }
  }

  function closeSearch() {
    searchOpen = false;
    if (searchTimer) clearTimeout(searchTimer);
    const searched = liveQuery !== "";
    query = "";
    liveQuery = "";
    if (searched) void refreshHistory("", "", "search");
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

  // F-057: re-sorting moves rows in the DOM, which drops focus. Give it back.
  $effect.pre(() => {
    order;
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || focused.getAttribute("role") !== "treeitem" || !root?.contains(focused)) return;
    void tick().then(() => {
      if (!focused.isConnected || document.activeElement !== focused) void focusCurrent();
    });
  });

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

  /** F-074: the avatar's accessible name and tooltip. */
  const STATUS_NAMES = { working: "Working", attention: "Needs you", unread: "Unread" } as const;

  function initial(label: string): string {
    return label.match(/[A-Za-z0-9]/)?.[0].toUpperCase() ?? "";
  }

  function slot(value: number | undefined): string {
    if (!value || value < 1 || value > 6) return "1";
    return String(value);
  }

  function activate(focus: boolean) {
    const row = rows[index];
    if (!row) return;
    if (row.kind === "more" && row.groupId) {
      const open = row.label === "Show less";
      flags = {
        ...flags,
        botsMore: row.groupId === "bots" ? !open : flags.botsMore,
        projectsMore: row.groupId === "projects" ? !open : flags.projectsMore,
        chatsMore: row.groupId === "chats" ? !open : flags.chatsMore,
      };
      void focusCurrent();
      return;
    }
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
    if (!id.startsWith("sidebar.search")) byKeys = true;
    if (id === "sidebar.search") void openSearch("local");
    else if (id === "sidebar.searchGrok") void openSearch("grok");
    else if (id === "sidebar.up") go("up");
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

  function onFocusOut(event: FocusEvent) {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !root?.contains(next)) byKeys = false;
  }

  function openItemActions(row: Row, anchor: HTMLElement) {
    const id = row.itemId;
    if (!id) return;
    let orgId = store.items.some((item) => item.id === id) ? id : null;
    if (!orgId && (row.group === "history" || row.group === "pinned")) {
      orgId = ensureConversation(id, row.label);
      if (orgId) store = orgSnapshot();
    }
    if (orgId && store.items.some((item) => item.id === orgId)) placeMenu("item", orgId, anchor);
  }

  async function removeSession(id: string) {
    if (confirmDelete !== id) {
      confirmDelete = id;
      return;
    }
    menu = null;
    confirmDelete = null;
    await deleteSession(id);
    dropTerminalItem(id);
  }

  const MENU_WIDTH = 232;

  async function placeMenu(kind: "item" | "folder", id: string, anchor: HTMLElement) {
    confirmDelete = null;
    menuOpener = anchor;
    const sidebar = anchor.closest(".sidebar");
    const bounds = sidebar?.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    const left = bounds?.left ?? 0;
    const right = bounds?.right ?? left + 260;
    let x = rect.right - MENU_WIDTH;
    if (x < left + 4) x = left + 4;
    if (x + MENU_WIDTH > right - 4) x = Math.max(left + 4, right - MENU_WIDTH - 4);
    menu = { kind, id, x, y: rect.bottom + 4 };
    await tick();
    // The menu is tall. Open it above the row when it does not fit below, else pin it to the window.
    if (menuEl && menu) {
      const height = menuEl.scrollHeight + 2;
      let y = rect.bottom + 4;
      if (y + height > window.innerHeight - 8) {
        y = rect.top - 4 - height >= 8 ? rect.top - 4 - height : Math.max(8, window.innerHeight - 8 - height);
        menu = { ...menu, y };
        await tick();
      }
    }
    menuStops()[0]?.focus();
  }

  function menuStops(): HTMLElement[] {
    return [...(menuEl?.querySelectorAll<HTMLElement>("[data-stop]") ?? [])];
  }

  function closeMenu(refocus: boolean) {
    menu = null;
    const opener = menuOpener;
    menuOpener = null;
    if (!refocus) return;
    if (opener?.isConnected) opener.focus();
    else void focusCurrent();
  }

  // The menu's keys are its own: no app shortcut or sidebar move behind it. Up and Down walk the
  // rows (the swatch row is one stop); Left and Right move inside the swatches.
  function onMenuKey(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    // WebKitGTK would open its own Back/Reload menu on top of ours.
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const swatches = [...(menuEl?.querySelectorAll<HTMLElement>("[data-swatch]") ?? [])];
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && active && swatches.includes(active)) {
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      swatches[(swatches.indexOf(active) + step + swatches.length) % swatches.length].focus();
      return;
    }
    const stops = menuStops();
    if (stops.length === 0) return;
    let target: HTMLElement | undefined;
    if (event.key === "Home") target = stops[0];
    else if (event.key === "End") target = stops[stops.length - 1];
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const current = active && swatches.includes(active) ? stops.find((stop) => swatches.includes(stop)) : active;
      const at = current ? stops.indexOf(current) : -1;
      const step = event.key === "ArrowDown" ? 1 : -1;
      target = stops[at < 0 ? (step > 0 ? 0 : stops.length - 1) : (at + step + stops.length) % stops.length];
    }
    if (!target) return;
    event.preventDefault();
    target.focus();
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

  function openPicker(anchor: Element) {
    menu = null;
    const rect = anchor.getBoundingClientRect();
    // Keep the whole list on screen even when the row sits low in the sidebar.
    const y = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 420));
    picker = { x: 8, y };
  }

  function closePicker(refocus: boolean) {
    picker = null;
    if (refocus) void focusCurrent();
  }

  function rowActive(item: OrgItem): boolean {
    if (item.kind === "terminal") return view === "terminal" && activeId === item.id;
    return view === "chat" && !!item.url && item.url === chatUrl;
  }

  // F-055: Bots, Projects, Chats and Terminal get the stronger section header (variant E).
  const SECTION_ICON: Record<string, "folder" | "chat" | "term" | "bot"> = {
    bots: "bot",
    projects: "folder",
    chats: "chat",
    terminal: "term",
  };
  function majorSection(kind: string): boolean {
    return kind === "bots" || kind === "projects" || kind === "chats" || kind === "terminal";
  }
  function sectionCount(kind: string): number {
    if (kind === "bots") return tree.bots?.length ?? 0;
    if (kind === "projects") return tree.projects?.length ?? 0;
    const isTerminal = (item: { kind: string }) => item.kind === "terminal";
    const inFolders = tree.folders.flatMap((folder) => [...folder.items]);
    if (kind === "terminal") {
      return [...tree.pinned, ...tree.recent, ...inFolders].filter(isTerminal).length;
    }
    const chats = [...tree.pinned, ...tree.recent, ...inFolders].filter((item) => !isTerminal(item)).length;
    const history = (tree.history ?? []).reduce((sum, group) => sum + group.items.length, 0);
    return chats + history;
  }
</script>

<svelte:window onkeydown={onKey} onblur={() => (byKeys = false)} />

<div
  class="tree"
  class:keys={byKeys}
  bind:this={root}
  role="tree"
  tabindex="-1"
  aria-label="Sidebar"
  onpointerdown={() => (byKeys = false)}
  onfocusout={onFocusOut}
  oncontextmenu={(event) => {
    // Rows with their own menu prevent default themselves. Everything else in the list (headings,
    // Show more, empty space) must not fall through to WebKitGTK's Back/Reload menu. Text fields keep theirs.
    if (event.target instanceof Element && event.target.closest("input, textarea")) return;
    event.preventDefault();
  }}
>
  {#each rows as row, i (row.key)}
    {#if row.kind === "terminal" && namingFolder}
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
    {/if}
    {#if row.heading}
      <p class="group-label" data-group={row.heading.group} role="presentation">{row.heading.label}</p>
    {/if}
    {#if row.kind === "item"}
      {@render orgItem(row, i)}
    {:else if row.kind === "new"}
      <!-- F-040: split button. The row starts the default agent; the arrow picks another. -->
      <div
        class="navrow tall newrow"
        role="treeitem"
        aria-selected={i === index}
        aria-level={row.depth + 1}
        tabindex={i === index ? 0 : -1}
        data-row={i}
        onclick={() => select(i, false)}
        oncontextmenu={(event) => {
          event.preventDefault();
          openPicker(event.currentTarget);
        }}
        onkeydown={(event) => {
          if (event.key === "Enter") event.preventDefault();
          // WebKitGTK shows its own Back/Reload menu for these unless the key is taken here.
          if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
            event.preventDefault();
            openPicker(event.currentTarget);
          }
        }}
      >
        <!-- F-049: no tooltip while the agent menu is open; it would cover the first item. -->
        <span class="label" title={picker ? undefined : `New ${agentName(agents.default)} session`}>{row.label}</span>
        <button
          type="button"
          class="pickagent"
          aria-label="Choose agent for new session"
          aria-haspopup="menu"
          aria-expanded={picker !== null}
          onmousedown={(event) => event.stopPropagation()}
          onclick={(event) => {
            event.stopPropagation();
            if (picker) picker = null;
            else openPicker(event.currentTarget);
          }}
        >
          <Icon name="chevron" size={14} />
        </button>
      </div>
      {#if !store.items.some((item) => item.kind === "terminal")}
        <p class="empty">No sessions yet.</p>
      {/if}
    {:else if row.kind === "folder"}
      {@render orgFolder(row, i)}
    {:else if row.kind === "search"}
      <div
        class="navrow tall"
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
          placeholder={searchMode === "local" ? "Search chat titles" : "Search grok.com"}
          aria-label={searchMode === "local" ? "Search chat titles and Terminal on this computer" : "Search chats on grok.com"}
          title={searchMode === "local" ? "Titles and Terminal transcripts on this computer. Ctrl+Shift+K searches grok.com." : "grok.com's search, including message text. Ctrl+K searches this computer."}
          bind:value={query}
          onclick={(event) => event.stopPropagation()}
          oninput={scheduleSearch}
          onkeydown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            closeSearch();
          }}
          onblur={(event) => {
            if (event.relatedTarget instanceof Element && event.relatedTarget.closest(".searchmode")) return;
            if (!query.trim()) closeSearch();
          }}
        />
        <button
          type="button"
          class="searchmode"
          aria-pressed={searchMode === "grok"}
          title={searchMode === "local" ? "Search grok.com instead (Ctrl+Shift+K)" : "Search this computer instead (Ctrl+K)"}
          onclick={(event) => {
            event.stopPropagation();
            void openSearch(searchMode === "local" ? "grok" : "local");
          }}
        >{searchMode === "local" ? "Local" : "grok.com"}</button>
      </div>
    {:else if row.key === "link:new-chat"}
      <div
        class="navrow tall cta"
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
        <span class="label">{row.label}</span>
        <span class="plus" aria-hidden="true"><Icon name="plus" size={14} /></span>
      </div>
    {:else if row.key === "link:imagine" || row.key === "link:library"}
      <div
        class="navrow primary"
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
        <Icon name={row.key === "link:imagine" ? "imagine" : "library"} size={17} />
        <span class="label">{row.label}</span>
      </div>
    {:else if row.kind === "bot" || row.kind === "project"}
      <div
        class="navrow tall"
        role="treeitem"
        aria-selected={i === index}
        aria-level={row.depth + 1}
        aria-label={row.status ? row.label : undefined}
        tabindex={i === index ? 0 : -1}
        data-row={i}
        onclick={() => select(i, false)}
        onkeydown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      >
        {#if row.kind === "bot"}
          <span
            class="avatar"
            class:working={row.status === "working"}
            class:dot={row.status === "attention" || row.status === "unread"}
            data-slot={slot(row.avatar)}
            role={row.status ? "img" : undefined}
            aria-label={row.status ? STATUS_NAMES[row.status] : undefined}
            title={row.status ? STATUS_NAMES[row.status] : undefined}
            aria-hidden={row.status ? undefined : "true"}
          >{initial(row.label)}</span>
        {:else}
          <span class="folder" data-slot={slot(row.avatar)} aria-hidden="true"><Icon name="folder" /></span>
        {/if}
        <span class="label">{row.label}</span>
      </div>
    {:else}
      <div
        class="navrow"
        class:section={row.kind === "chats" || row.kind === "bots" || row.kind === "projects" || row.kind === "terminal" || row.kind === "account" || row.kind === "other" || row.kind === "hgroup" || row.kind === "recent"}
        class:sub={row.kind === "hgroup" || row.kind === "recent"}
        class:major={majorSection(row.kind)}
        class:tall={row.kind === "link" || row.kind === "entry" || row.kind === "chat" || row.kind === "more"}
        class:more-row={row.kind === "more"}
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
      >
        {#if majorSection(row.kind)}
          <!-- F-055: variant E. Section icon, then the name, count and chevron. -->
          <span class="sicon" aria-hidden="true"><Icon name={SECTION_ICON[row.kind]} size={16} /></span>
        {/if}
        <span class="label">{row.label}</span>
        {#if row.kind === "terminal"}
          <button
            type="button"
            class="add inline"
            onclick={(event) => {
              event.stopPropagation();
              void startNewFolder();
            }}
          >New folder</button>
        {/if}
        {#if majorSection(row.kind)}
          <span class="count" aria-hidden="true">{sectionCount(row.kind)}</span>
        {/if}
        {#if row.kind === "bots" || row.kind === "projects" || row.kind === "chats" || row.kind === "terminal"}
          {@render chevron(!!row.expanded)}
        {:else if row.kind === "more"}
          {@render chevron(row.label === "Show less", "up")}
        {/if}
      </div>
      {#if row.kind === "chats" && row.expanded && historyQuiet}
        <p class="empty history-note">
          <span title={historyTitle}>{historyText}</span>
          {#if signedOut}
            <button type="button" class="retry" onclick={signIn}>Sign in</button>
          {:else}
            <button type="button" class="retry" onclick={retryHistory}>Retry</button>
          {/if}
        </p>
      {/if}
      {#if row.kind === "chats" && chatsEmpty && !historyQuiet}
        <p class="empty">Recent chats will appear here.</p>
      {/if}
    {/if}
  {/each}
  {#if history.nextPageToken && wantsMore}
    <div class="sentinel" bind:this={sentinel}></div>
  {/if}
</div>

{#if picker}
  <AgentMenu
    x={picker.x}
    y={picker.y}
    inSidebar
    onpick={(agent) => {
      picker = null;
      onactivate({ type: "new", agent }, true);
    }}
    onsettings={() => {
      picker = null;
      onactivate({ type: "agent-settings" }, false);
    }}
    onclose={closePicker}
  />
{/if}

{#if menu && (menuItem || menuFolder)}
  <!-- F-077: every action in one list; colors and folders are inline, no submenus. -->
  <div
    class="menu"
    bind:this={menuEl}
    role="menu"
    tabindex="-1"
    aria-label={menuItem ? "Chat actions" : "Folder actions"}
    style:left="{menu.x}px"
    style:top="{menu.y}px"
    style:max-height={"calc(100vh - " + menu.y + "px - 8px)"}
    onkeydown={onMenuKey}
  >
    {#if menuItem}
      <button type="button" class="mi" role="menuitem" data-stop onclick={() => { pinItem(menuItem.id, !menuItem.pinned); menu = null; }}>
        <Icon name="pin" size={16} /><span class="t">{menuItem.pinned ? "Unpin" : "Pin"}</span>
      </button>
      <button type="button" class="mi" role="menuitem" data-stop onclick={() => startRename(menuItem)}>
        <Icon name="rename" size={16} /><span class="t">Rename</span>
      </button>
      {#if menuItem.kind === "terminal" && !(view === "terminal" && activeId === menuItem.id)}
        <button type="button" class="mi" role="menuitem" data-stop onclick={() => { requestBeside(menuItem.id); menu = null; }}>
          <Icon name="sidebar" size={16} /><span class="t">Open beside</span>
        </button>
      {/if}
      <div class="sep"></div>
      {@render colors(menuItem.color, (color) => colorItem(menuItem.id, color))}
      <div class="sep"></div>
      <p class="lab">Move to folder</p>
      {#each store.folders as folder (folder.id)}
        <button type="button" class="mi" role="menuitem" data-stop onclick={() => { moveItem(menuItem.id, folder.id); menu = null; }}>
          <Icon name="folder" size={16} /><span class="t">{folder.name}</span>
          {#if menuItem.folderId === folder.id}<span class="r"><Icon name="check" size={14} /></span>{/if}
        </button>
      {/each}
      {#if menuItem.folderId}
        <button type="button" class="mi" role="menuitem" data-stop onclick={() => { moveItem(menuItem.id, null); menu = null; }}>
          <Icon name="close" size={16} /><span class="t">No folder</span>
        </button>
      {/if}
      <button type="button" class="mi" role="menuitem" data-stop onclick={startNewFolder}>
        <Icon name="plus" size={16} /><span class="t">New folder…</span>
      </button>
      {#if menuItem.kind === "terminal" && talk.revocable.includes(menuItem.id)}
        <button type="button" class="mi" role="menuitem" data-stop onclick={() => { void revoke(menuItem.id); menu = null; }}>
          <Icon name="bellOff" size={16} /><span class="t">Revoke message permissions</span>
        </button>
      {/if}
      <div class="sep"></div>
      {#if menuItem.kind === "terminal"}
        <button type="button" class="mi danger" role="menuitem" data-stop onclick={() => removeSession(menuItem.id)}>
          <Icon name="trash" size={16} /><span class="t">{confirmDelete === menuItem.id ? "Delete transcript?" : "Delete"}</span>
        </button>
      {:else}
        <button type="button" class="mi danger" role="menuitem" data-stop onclick={() => { forgetOrgItem(menuItem.id); menu = null; }}>
          <Icon name="trash" size={16} /><span class="t">Forget</span>
        </button>
      {/if}
    {:else if menuFolder}
      <button type="button" class="mi" role="menuitem" data-stop onclick={() => startFolderRename(menuFolder)}>
        <Icon name="rename" size={16} /><span class="t">Rename</span>
      </button>
      <div class="sep"></div>
      {@render colors(menuFolder.color, (color) => colorFolder(menuFolder.id, color))}
      <div class="sep"></div>
      <button type="button" class="mi" role="menuitem" data-stop onclick={startNewFolder}>
        <Icon name="plus" size={16} /><span class="t">New folder…</span>
      </button>
      <button type="button" class="mi danger" role="menuitem" data-stop onclick={() => { removeFolder(menuFolder.id); menu = null; }}>
        <Icon name="trash" size={16} /><span class="t">Delete folder</span>
      </button>
      <p class="foot">Items stay in the list. They move to Recent.</p>
    {/if}
  </div>
{/if}

{#snippet orgItem(row: Row, i: number)}
  {@const item = itemById(row.itemId)}
  {#if item}
    <div
      class="row hitrow"
      class:colored={!!item.color}
      class:open={menu?.id === item.id}
      style:--c={item.color ? labelVar(item.color) : undefined}
      class:on={rowActive(item)}
      role="treeitem"
      aria-selected={i === index}
      aria-level={row.depth + 1}
      tabindex={i === index ? 0 : -1}
      data-row={i}
      onclick={(event) => (event.altKey && item.kind === "terminal" ? requestBeside(item.id) : select(i, false))}
      oncontextmenu={(event) => {
        event.preventDefault();
        if (event.currentTarget instanceof HTMLElement) openItemActions(row, event.currentTarget);
      }}
      onkeydown={(event) => {
        if (event.key === "Enter") event.preventDefault();
        // WebKitGTK shows its own Back/Reload menu for these unless the key is taken here.
        if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) openItemActions(row, event.currentTarget);
        }
      }}
    >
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
        {#if item.kind === "terminal" && agentOf[item.id]}
          <AgentBadge id={agentOf[item.id]} name={agents.agents.find((agent) => agent.id === agentOf[item.id])?.name} />
        {/if}
        <span class="title">{item.customTitle?.trim() || row.label || displayTitle(item)}</span>
        {#if row.group === "pinned" || row.starred}<span class="pin" aria-label="Pinned"><Icon name="pin" size={14} /></span>{/if}
        {#if item.kind === "terminal" && row.section !== "terminal" && marks[item.id] !== "waiting"}<span class="kind">Terminal</span>{/if}
        {#if inChain.has(item.id)}<span class="pin link" role="img" aria-label="Talking with another session"><Icon name="link" size={14} /></span>{/if}
        {#if talk.queued[item.id]}<span class="kind queued">{talk.queued[item.id]} queued</span>{/if}
        {#if marks[item.id] === "waiting"}<span class="kind">waiting for approval</span>
        {:else if marks[item.id] === "scheduled"}<span class="kind">Scheduled</span>{/if}
        {#if item.kind === "terminal"}<StatusMark status={statuses[item.id] ?? "idle"} />{/if}
        {#if item.color}<span class="dot" aria-hidden="true"></span>{/if}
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
  {:else if (row.group === "history" || row.group === "pinned") && row.itemId}
    {@const label = itemById(row.itemId)?.color}
    <div
      class="row hitrow"
      class:colored={!!label}
      class:open={menu?.id === row.itemId}
      style:--c={label ? labelVar(label) : undefined}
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
        // WebKitGTK shows its own Back/Reload menu for these unless the key is taken here.
        if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) openItemActions(row, event.currentTarget);
        }
      }}
    >
      <span class="title">{row.label}</span>
      {#if row.starred}<span class="pin" aria-label="Pinned"><Icon name="pin" size={14} /></span>{/if}
      {#if label}<span class="dot" aria-hidden="true"></span>{/if}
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
      class:colored={!!folder.color}
      class:open={menu?.kind === "folder" && menu.id === folder.id}
      style:--c={folder.color ? labelVar(folder.color) : undefined}
      role="treeitem"
      aria-selected={i === index}
      aria-expanded={!folder.collapsed}
      aria-level={row.depth + 1}
      tabindex={i === index ? 0 : -1}
      data-row={i}
      onclick={() => select(i, false)}
      oncontextmenu={(event) => {
        event.preventDefault();
        if (event.currentTarget instanceof HTMLElement) placeMenu("folder", folder.id, event.currentTarget);
      }}
      onkeydown={(event) => {
        if (event.key === "Enter") event.preventDefault();
        // WebKitGTK shows its own Back/Reload menu for these unless the key is taken here.
        if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) placeMenu("folder", folder.id, event.currentTarget);
        }
      }}
    >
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
          {@render chevron(!folder.collapsed)}
          {folder.name}
        </span>
      {/if}
      {#if folder.color}<span class="dot" aria-hidden="true"></span>{/if}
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
  <p class="lab"><span>Color</span><span class="hint">This device only</span></p>
  <div class="swrow" role="group" aria-label="Color">
    {#each LABEL_COLORS as color (color.id)}
      <button
        type="button"
        class="sw"
        class:slate={color.id === "slate"}
        role="menuitemradio"
        aria-checked={current === color.id}
        aria-label={color.name}
        title={color.name}
        data-swatch
        data-stop={current === color.id ? "" : undefined}
        style:--c={labelVar(color.id)}
        onclick={() => pick(color.id)}
      >{#if current === color.id}<Icon name="check" size={14} />{/if}</button>
    {/each}
    <button
      type="button"
      class="sw none"
      role="menuitemradio"
      aria-checked={!current}
      aria-label="None"
      title="None"
      data-swatch
      data-stop={!current ? "" : undefined}
      onclick={() => pick(null)}
    ><Icon name="slash" size={14} /></button>
  </div>
{/snippet}

{#snippet chevron(open: boolean, closed: "side" | "up" = "side")}
  <span class="chevron" class:side={!open && closed === "side"} class:up={open && closed === "up"} aria-hidden="true">
    <Icon name="chevron" size={14} />
  </span>
{/snippet}

{#snippet kebab()}
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <circle cx="3.5" cy="7" r="1" fill="currentColor" />
    <circle cx="7" cy="7" r="1" fill="currentColor" />
    <circle cx="10.5" cy="7" r="1" fill="currentColor" />
  </svg>
{/snippet}

<style>
  .tree {
    display: flex; flex-direction: column; gap: 1px; min-width: 0;
    --row-hover: color-mix(in srgb, var(--ink) 6%, transparent);
    --row-active: color-mix(in srgb, var(--ink) 11%, transparent);
    --radius-row: 12px;
  }
  .navrow {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    margin: 0;
    padding: 0 8px;
    background: none;
    border: 0;
    border-radius: var(--radius-control);
    text-align: left;
    cursor: pointer;
    color: var(--ink-secondary);
    overflow: hidden;
    font-size: 14px;
    line-height: 20px;
    font-weight: 425;
  }
  /* F-032: rows match grok.com's: 36px, rounded box on hover, a firmer box on the open one. */
  .navrow.tall { min-height: 36px; flex: none; gap: 10px; padding: 0 12px; border-radius: var(--radius-row); }
  .navrow .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .navrow.section {
    min-height: 28px;
    flex: none;
    margin: 12px 0 0;
    padding: 0 12px;
    font-size: 13px;
    line-height: 16px;
    font-weight: 650;
  }
  /* F-055: variant E. Bots, Projects, Chats and Terminal start with a divider and
     extra space, and use a slightly larger, brighter header with an icon and count.
     Tokens only, so every theme follows. */
  .navrow.section.major {
    min-height: 39px;
    margin-top: 12px;
    padding: 10px 10px 0;
    border-top: 1px solid var(--border);
    border-radius: 0;
    font-size: 14px;
    line-height: 18px;
    color: var(--ink);
  }
  .sicon { flex: none; display: grid; color: var(--ink-secondary); }
  .count {
    flex: none;
    font-size: 12px;
    line-height: 16px;
    font-weight: 425;
    color: var(--ink-tertiary);
    font-variant-numeric: tabular-nums;
  }
  /* Date groups are quieter than section headers. */
  .navrow.section.sub {
    min-height: 24px;
    margin-top: 4px;
    font-size: 12px;
    font-weight: 425;
    color: var(--ink-tertiary);
  }
  .navrow.primary { min-height: 36px; flex: none; gap: 10px; padding: 0 12px; border-radius: var(--radius-row); color: var(--ink); font-weight: 525; }
  .navrow.primary :global(svg) { color: var(--ink-secondary); }
  .navrow.more-row { font-size: 13px; color: var(--ink-tertiary); }
  .navrow.cta {
    min-height: 38px;
    margin: 2px 0 8px;
    padding: 0 5px 0 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--pane);
    color: var(--ink);
    font-weight: 525;
  }
  .plus {
    width: 26px;
    height: 26px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 99px;
    background: var(--ink);
    color: var(--canvas);
  }
  .avatar, .folder {
    width: 20px;
    height: 20px;
    flex: none;
  }
  .avatar {
    display: grid;
    place-items: center;
    border-radius: 99px;
    background: var(--avatar-1);
    color: var(--canvas);
    font-size: 11px;
    line-height: 12px;
    font-weight: 650;
  }
  /* F-074: a ring while the bot works, a dot when it needs you or has news.
     Both sit outside the 20px circle, so the row does not change size. */
  .avatar.working, .avatar.dot { position: relative; }
  .avatar.working::after {
    content: "";
    position: absolute;
    inset: -3px;
    border: 2px solid var(--border-strong);
    border-top-color: var(--accent);
    border-right-color: var(--accent);
    border-radius: 99px;
    animation: bot-ring 1s linear infinite;
  }
  .avatar.dot::after {
    content: "";
    position: absolute;
    top: -2px;
    right: -2px;
    width: 8px;
    height: 8px;
    box-sizing: border-box;
    border: 1.5px solid var(--canvas);
    border-radius: 99px;
    background: var(--accent);
  }
  @keyframes bot-ring { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .avatar.working::after { animation: none; border-color: var(--accent); }
  }
  .avatar[data-slot="2"], .folder[data-slot="2"] { background: var(--avatar-2); color: var(--canvas); }
  .avatar[data-slot="3"], .folder[data-slot="3"] { background: var(--avatar-3); color: var(--canvas); }
  .avatar[data-slot="4"], .folder[data-slot="4"] { background: var(--avatar-4); color: var(--canvas); }
  .avatar[data-slot="5"], .folder[data-slot="5"] { background: var(--avatar-5); color: var(--canvas); }
  .avatar[data-slot="6"], .folder[data-slot="6"] { background: var(--avatar-6); color: var(--canvas); }
  .folder {
    width: 18px;
    display: grid;
    place-items: center;
    color: var(--avatar-1);
    background: none;
  }
  .folder[data-slot="1"] { color: var(--avatar-1); background: none; }
  .folder[data-slot="2"] { color: var(--avatar-2); background: none; }
  .folder[data-slot="3"] { color: var(--avatar-3); background: none; }
  .folder[data-slot="4"] { color: var(--avatar-4); background: none; }
  .folder[data-slot="5"] { color: var(--avatar-5); background: none; }
  .folder[data-slot="6"] { color: var(--avatar-6); background: none; }
  .navrow:hover, .navrow.on { color: var(--ink); }
  .navrow.tall:hover, .navrow.primary:hover { background: var(--row-hover); }
  .navrow.tall.on { background: var(--row-active); }
  .navrow.on { font-weight: 525; }
  /* Keyboard focus only: a mouse click must not leave a box around the row (F-033). */
  .navrow:focus, .hitrow:focus { outline: none; }
  .navrow:focus-visible, .hitrow:focus-visible { outline: 1px solid var(--border-strong); outline-offset: -1px; }
  .tree.keys [role="treeitem"][aria-selected="true"] {
    background: var(--row-active);
    color: var(--ink);
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }
  .tree.keys .row.colored[aria-selected="true"] {
    background: color-mix(in srgb, var(--c) var(--label-wash-on), transparent);
    box-shadow: none;
  }
  .folder-draft { margin: 8px 0 4px; }
  .empty {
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
  .history-note { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; row-gap: 2px; }
  .history-note .retry { margin: 0; }
  .retry:hover { color: var(--ink); }
  .retry:focus-visible { outline: 1px solid var(--border-strong); outline-offset: 2px; }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    min-height: 36px;
    position: relative;
    margin: 0;
    padding: 0 12px;
    border-radius: var(--radius-row);
    color: var(--ink-secondary);
    cursor: pointer;
  }
  .row:hover, .row.open { background: var(--row-hover); }
  .row.on { background: var(--row-active); }
  /* F-077: a colored row is a tinted block with a 1px outline and a trailing dot. The fills come from
     --label-wash* in tokens.css, which are lowered in themes whose text color needs it for AA contrast.
     Titles stay in the ink color. */
  .row.colored {
    color: var(--ink);
    background: color-mix(in srgb, var(--c) var(--label-wash), transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 38%, transparent);
  }
  .row.colored .folder-name { color: var(--ink); }
  .row.colored:hover, .row.colored.open {
    background: color-mix(in srgb, var(--c) var(--label-wash-hover), transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 52%, transparent);
  }
  .row.colored.on {
    background: color-mix(in srgb, var(--c) var(--label-wash-on), transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 75%, transparent);
  }
  .dot { flex: none; width: 8px; height: 8px; border-radius: 99px; background: var(--c); }
  .pin {
    flex: none;
    display: grid;
    place-items: center;
    color: var(--ink-tertiary);
  }
  .folder-name, .add, .more {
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
    font-size: 14px;
    line-height: 20px;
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
  .chevron { flex: none; display: grid; color: var(--ink-tertiary); transition: transform 120ms ease; }
  .chevron.side { transform: rotate(-90deg); }
  .chevron.up { transform: rotate(180deg); }
  /* Item actions overlay the right edge, leaving pins and tags flush until hover. */
  .more {
    position: absolute;
    right: 6px;
    flex: none;
    display: grid;
    place-items: center;
    padding: 2px;
    color: var(--ink-tertiary);
    opacity: 0;
  }
  .row:hover .more, .row.open .more, .more:focus-visible { opacity: 1; }
  .newrow { display: flex; align-items: center; justify-content: space-between; }
  .pickagent {
    flex: none; display: grid; place-items: center; width: 24px; height: 24px; margin-right: -6px; padding: 0;
    background: none; border: 0; border-left: 1px solid var(--border); cursor: pointer; color: var(--ink-tertiary);
  }
  .pickagent:hover, .pickagent[aria-expanded="true"] { background: var(--pane); color: var(--ink); }
  .row:hover .pin, .row:hover .kind, .row:hover .dot, .row:has(.more:focus-visible) .pin, .row:has(.more:focus-visible) .kind, .row:has(.more:focus-visible) .dot, .row.open .pin, .row.open .kind, .row.open .dot { visibility: hidden; }
  .row:hover .title, .row.open .title { padding-right: 14px; }
  /* F-057: the status mark gives way to the actions button, like pins and tags. */
  .row:hover :global(.status-mark), .row:has(.more:focus-visible) :global(.status-mark) { visibility: hidden; }
  .group-label { margin: 8px 0 2px; padding: 0 12px; font-size: 12px; line-height: 16px; font-weight: 650; color: var(--ink-tertiary); }
  .group-label[data-group="needs"] { color: var(--warn); }
  .add.inline {
    flex: none;
    margin: 0 2px 0 4px;
    padding: 0;
    font-size: 12px;
    white-space: nowrap;
  }
  .add {
    margin: 10px 0 4px;
    padding: 0 10px;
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
  .searchmode {
    flex: none;
    margin-left: 6px;
    padding: 3px 7px;
    font: inherit;
    font-size: 11px;
    line-height: 14px;
    color: var(--ink-secondary);
    background: none;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    cursor: pointer;
    white-space: nowrap;
  }
  .searchmode:hover { color: var(--ink); background: var(--pane); }
  .searchmode:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .sentinel { height: 1px; }
  /* F-077 menu: flat rows with icons, inline swatches, a red destructive row. Tokens only. */
  .menu {
    position: fixed;
    z-index: 5;
    width: 232px;
    overflow: auto;
    padding: 6px;
    background: var(--elevated);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: 0 10px 28px var(--menu-shadow);
  }
  .menu:focus { outline: none; }
  .mi {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 32px;
    margin: 0;
    padding: 0 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--ink);
    font: inherit;
    font-size: 13px;
    line-height: 16px;
    font-weight: 425;
    text-align: left;
    cursor: pointer;
    transition: background-color 80ms;
  }
  .mi :global(svg) { color: var(--ink-secondary); }
  .mi .t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mi .r { display: grid; color: var(--ink-tertiary); }
  .mi:hover { background: color-mix(in srgb, var(--ink) 8%, transparent); }
  .mi:hover :global(svg), .mi:focus-visible :global(svg) { color: var(--ink); }
  .mi:focus-visible { background: color-mix(in srgb, var(--ink) 11%, transparent); outline: 1px solid var(--accent); outline-offset: -1px; }
  .mi.danger, .mi.danger :global(svg) { color: var(--danger); }
  .mi.danger:hover, .mi.danger:focus-visible { background: color-mix(in srgb, var(--danger) 14%, transparent); }
  .sep { height: 1px; margin: 6px 4px; background: var(--border); }
  .menu .lab {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin: 0;
    padding: 6px 10px 4px;
    font-size: 12px;
    line-height: 16px;
    font-weight: 650;
    color: var(--ink-tertiary);
  }
  .menu .lab .hint { font-weight: 425; }
  .menu .foot { margin: 0; padding: 6px 10px 4px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .swrow { display: flex; align-items: center; gap: 7px; padding: 6px 10px 8px; }
  .sw {
    position: relative;
    flex: none;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 99px;
    background: var(--c);
    color: var(--canvas);
    cursor: pointer;
    transition: transform 80ms;
  }
  .sw.slate { color: var(--ink); }
  .sw:hover { transform: scale(1.1); }
  .sw[aria-checked="true"] { box-shadow: 0 0 0 2px var(--elevated), 0 0 0 3.5px var(--ink); }
  .sw:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sw.none { background: none; border: 1.5px solid var(--border-strong); color: var(--ink-secondary); }
</style>
