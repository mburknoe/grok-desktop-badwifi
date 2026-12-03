<script lang="ts">
  import { onMount, tick } from "svelte";
  import { registerSidebar } from "../lib/sidebarBridge";
  import { setSidebarActive } from "../lib/shortcutStore";
  import {
    buildRows,
    indexForKey,
    move,
    targetOf,
    type Flags,
    type Target,
  } from "../lib/sidebarNav";

  let {
    sessions = [],
    activeId = null,
    view = "chat",
    onactivate,
  }: {
    sessions?: { id: string; title: string }[];
    activeId?: string | null;
    view: "chat" | "settings" | "terminal";
    onactivate: (target: Target, focus: boolean) => void;
  } = $props();

  let flags = $state<Flags>({ chatsOpen: true, terminalOpen: true });
  let index = $state(0);
  let root = $state<HTMLElement | null>(null);

  let rows = $derived(buildRows(sessions, flags));

  $effect(() => {
    const key = rows[index]?.key;
    rows;
    if (key) index = indexForKey(rows, key, index);
    else index = 0;
  });

  async function focusCurrent() {
    await tick();
    const row = root?.querySelector<HTMLElement>(`[data-row="${index}"]`);
    row?.focus();
  }

  function go(dir: "up" | "down" | "left" | "right") {
    const next = move(sessions, { flags, index }, dir);
    flags = next.flags;
    index = next.index;
    void focusCurrent();
  }

  function activate(focus: boolean) {
    const row = rows[index];
    if (!row) return;
    onactivate(targetOf(row), focus);
    if (!focus) void focusCurrent();
  }

  function command(id: string) {
    if (id === "sidebar.up") go("up");
    else if (id === "sidebar.down") go("down");
    else if (id === "sidebar.left") go("left");
    else if (id === "sidebar.right") go("right");
    else if (id === "sidebar.open") activate(false);
    else if (id === "sidebar.focusInput") activate(true);
  }

  onMount(() => registerSidebar({ focusCurrent: () => void focusCurrent(), command }));

  function onFocusIn() {
    setSidebarActive(true);
  }

  function onFocusOut(event: FocusEvent) {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !root?.contains(next)) setSidebarActive(false);
  }

  function select(i: number, focus: boolean) {
    index = i;
    activate(focus);
  }
</script>

<div
  class="tree"
  bind:this={root}
  role="tree"
  aria-label="Sidebar"
  onfocusin={onFocusIn}
  onfocusout={onFocusOut}
>
  {#each rows as row, i (row.key)}
    <div
      class="row"
      class:header={row.depth === 0}
      class:child={row.depth === 1}
      class:on={(row.kind === "chat" && view === "chat") || (row.kind === "session" && view === "terminal" && activeId === row.sessionId) || (row.kind === "terminal" && view === "terminal" && row.depth === 0)}
      role="treeitem"
      aria-selected={i === index}
      aria-expanded={row.depth === 0 ? (row.section === "chats" ? flags.chatsOpen : flags.terminalOpen) : undefined}
      aria-level={row.depth + 1}
      tabindex={i === index ? 0 : -1}
      data-row={i}
      onclick={() => select(i, false)}
      onkeydown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}
    >{row.label}</div>
    {#if row.kind === "chat"}
      <p class="empty">Recent chats will appear here.</p>
    {/if}
    {#if row.kind === "new" && sessions.length === 0}
      <p class="empty">No sessions yet.</p>
    {/if}
  {/each}
</div>

<style>
  .tree { display: flex; flex-direction: column; }
  .row {
    display: block; width: 100%; margin: 0 0 4px; padding: 2px 4px;
    background: none; border: 0; border-radius: var(--radius-control);
    text-align: left; cursor: pointer; color: var(--ink-secondary);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-size: 13px; line-height: 16px; font-weight: 425;
  }
  .header { font-weight: 650; margin-top: 10px; }
  .child { padding-left: 12px; }
  .row:hover, .row.on { color: var(--ink); }
  .row.on { font-weight: 525; }
  .row:focus { outline: 1px solid var(--border-strong); outline-offset: 2px; }
  .empty { margin: 0 0 8px 12px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
</style>
