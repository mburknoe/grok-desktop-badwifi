<script lang="ts">
  // F-037: Settings as pages, with a left nav and a search across every setting.
  // Every page stays mounted (only the current one is shown), so a half-typed
  // schedule survives a page change and search can point at any control.
  import { onMount, tick, untrack } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import "./settings.css";
  import AboutCard from "../components/AboutCard.svelte";
  import AgentsSettings from "../components/AgentsSettings.svelte";
  import AppIconPicker from "../components/AppIconPicker.svelte";
  import ChatSettings from "../components/ChatSettings.svelte";
  import ClearCache from "../components/ClearCache.svelte";
  import HistoryDiagnostics from "../components/HistoryDiagnostics.svelte";
  import Icon from "../components/Icon.svelte";
  import MessagingSettings from "../components/MessagingSettings.svelte";
  import PluginSettings from "../components/PluginSettings.svelte";
  import ScheduleSettings from "../components/ScheduleSettings.svelte";
  import ShortcutSettings from "../components/ShortcutSettings.svelte";
  import TerminalSettings from "../components/TerminalSettings.svelte";
  import ThemePicker from "../components/ThemePicker.svelte";
  import UpdateSettings from "../components/UpdateSettings.svelte";
  import UsagePicker from "../components/UsagePicker.svelte";
  import AgentUsageSettings from "../components/AgentUsageSettings.svelte";
  import { onExt, pluginFolder } from "../lib/ext";
  import { scheduleSnapshot, watchSchedules } from "../lib/scheduleRuntime";
  import {
    SETTINGS_PAGES,
    clearHash,
    escStep,
    onSettingsRequest,
    pageFromHash,
    pageLabel,
    saveLastPage,
    showHash,
    type PageId,
  } from "../lib/settings/pages";
  import { buildIndex, crumb, markParts, search, type Entry } from "../lib/settings/search";
  import { allActions } from "../lib/shortcuts";
  import { isRecording, subscribe as onShortcuts } from "../lib/shortcutStore";
  import { customThemes, onTheme } from "../lib/theme";
  import { subscribeUpdates } from "../lib/updates";

  /** Matches the container query below. */
  const NARROW = 760;

  let { onclose, onchat }: { onclose: () => void; onchat: () => void } = $props();

  let page = $state<PageId>(pageFromHash(window.location.hash));
  let query = $state("");
  let picked = $state(0);
  let searchFocused = $state(false);
  let troubleOpen = $state(false);
  let rev = $state(0);
  let canRestart = $state(false);

  let root: HTMLElement;
  let box: HTMLInputElement;
  let list: HTMLElement | undefined = $state();
  let scroller: HTMLElement;

  const index = $derived.by(() => {
    rev;
    return buildIndex({
      actions: allActions(),
      themes: customThemes().map((theme) => theme.name),
      plugins: pluginFolder().plugins,
      schedules: scheduleSnapshot().schedules,
      canRestart,
    });
  });
  const searching = $derived(query.trim() !== "");
  const results = $derived(search(index, query));
  const selected = $derived<Entry | null>(results[Math.min(picked, results.length - 1)] ?? null);
  // While searching, the page follows the selected result without becoming the saved page.
  const shown = $derived<PageId>(selected?.page ?? page);

  $effect(() => {
    saveLastPage(page);
    showHash(page);
    // The narrow tab strip scrolls sideways.
    navButton(page)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });

  $effect(() => {
    shown;
    untrack(() => {
      if (scroller) scroller.scrollTop = 0;
    });
  });

  // Outline the selected result, and underline the name of every result on the page.
  function paint(entry: Entry | null, tag: string, matches: readonly Entry[]): void {
    const el = entry ? target(entry) : null;
    for (const old of scroller.querySelectorAll("[data-gd-hit]")) if (old !== el) old.removeAttribute("data-gd-hit");
    const ids = new Set(matches.map((match) => match.id));
    for (const title of scroller.querySelectorAll("[data-title]")) {
      title.toggleAttribute("data-gd-mark", ids.has(title.getAttribute("data-title")!));
    }
    if (!entry) return;
    if (el && el.getAttribute("data-gd-hit") !== tag) {
      el.setAttribute("data-gd-hit", tag);
      el.scrollIntoView?.({ block: "nearest" });
    }
  }

  /** For a quoted attribute selector; plugin ids come from a manifest. */
  function quote(value: string): string {
    return value.replace(/["\\]/g, "\\$&");
  }

  function target(entry: Entry): HTMLElement | null {
    for (const id of [entry.id, entry.fallback]) {
      if (!id) continue;
      const el = scroller.querySelector<HTMLElement>(`[data-setting="${quote(id)}"]`);
      if (el) return el;
    }
    return null;
  }

  const tag = $derived(selected ? `Result ${results.indexOf(selected) + 1} of ${results.length}` : "");

  $effect(() => {
    const entry = selected;
    const text = tag;
    const matches = results;
    shown;
    let live = true;
    // Plugins and schedules can arrive after the search was typed.
    const watcher = new MutationObserver(() => paint(entry, text, matches));
    void tick().then(() => {
      if (!live) return;
      paint(entry, text, matches);
      watcher.observe(scroller, { childList: true, subtree: true });
    });
    return () => {
      live = false;
      watcher.disconnect();
    };
  });

  function open(id: PageId) {
    query = "";
    page = id;
  }

  function navButton(id: PageId): HTMLElement | null {
    return list?.querySelector<HTMLElement>(`[data-page="${id}"]`) ?? null;
  }

  /** Keep a result: leave search on its page and focus its control. */
  async function keep(entry: Entry) {
    query = "";
    page = entry.page;
    if (entry.id === "about.history" || entry.id === "about.reload") troubleOpen = true;
    await tick();
    const el = target(entry);
    if (!el) {
      navButton(entry.page)?.focus();
      return;
    }
    const usable = "button:not([disabled]), input:not([disabled]), textarea:not([disabled]), summary";
    const control = el.matches(usable)
      ? el
      : (el.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? el.querySelector<HTMLElement>(usable));
    if (control) {
      control.focus();
    } else {
      el.tabIndex = -1;
      el.focus();
    }
    el.scrollIntoView?.({ block: "nearest" });
  }

  function onSearchKey(event: KeyboardEvent) {
    if (!searching) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      picked = (Math.min(picked, results.length - 1) + step + results.length) % results.length;
      void tick().then(() => document.getElementById(`gd-result-${picked}`)?.scrollIntoView?.({ block: "nearest" }));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (selected) void keep(selected);
    }
  }

  function onNavKey(event: KeyboardEvent) {
    const at = SETTINGS_PAGES.findIndex((item) => navButton(item.id) === document.activeElement);
    if (at < 0) return;
    // The narrow tab strip runs sideways; the column opens a page with Right.
    const across = root.clientWidth > 0 && root.clientWidth < NARROW;
    const count = SETTINGS_PAGES.length;
    let next: number | null = null;
    if (event.key === "ArrowDown" || (across && event.key === "ArrowRight")) next = (at + 1) % count;
    else if (event.key === "ArrowUp" || (across && event.key === "ArrowLeft")) next = (at - 1 + count) % count;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    else if (event.key === "ArrowRight") {
      event.preventDefault();
      open(SETTINGS_PAGES[at].id);
      return;
    }
    if (next === null) return;
    event.preventDefault();
    navButton(SETTINGS_PAGES[next].id)?.focus();
  }

  // The narrow tab strip hides its scrollbar, and a vertical wheel does not move a sideways scroller
  // in WebKit, so turn the wheel sideways there. Wide layout and sideways swipes are left alone.
  function onPagesWheel(event: WheelEvent) {
    const el = list;
    if (!el || el.scrollWidth <= el.clientWidth || event.ctrlKey) return;
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY) || event.deltaY === 0) return;
    const unit = event.deltaMode === 1 ? 16 : 1;
    event.preventDefault();
    el.scrollLeft += event.deltaY * unit;
  }

  function isTextField(el: EventTarget | null): boolean {
    return el instanceof Element && el.closest("input:not([type='radio']):not([type='checkbox']), textarea, select, [contenteditable='true']") !== null;
  }

  // Capture phase, so Esc and / are settled here before the app shortcuts see them.
  function onKey(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const el = event.target;
    if (event.key === "/" && !isTextField(el) && !isRecording()) {
      event.preventDefault();
      event.stopPropagation();
      box.focus();
      box.select();
      return;
    }
    if (event.key !== "Escape" || event.shiftKey) return;
    // The sidebar, the find bar and their menus keep their own Esc.
    const ours = el === document.body || el === window || (el instanceof Node && root.contains(el));
    if (!ours) return;
    const step = escStep({ recording: isRecording(), query, inField: el !== box && isTextField(el) });
    if (step === "ignore") return;
    event.preventDefault();
    event.stopPropagation();
    if (step === "clear") query = "";
    else if (step === "blur") navButton(page)?.focus();
    else onchat();
  }

  onMount(() => {
    const bump = () => rev++;
    const stops = [
      onShortcuts(bump),
      onExt(bump),
      onTheme(bump),
      watchSchedules(bump),
      subscribeUpdates((view) => (canRestart = view.canRestart)),
      onSettingsRequest((id) => {
        open(id);
        void tick().then(() => navButton(id)?.focus({ preventScroll: true }));
      }),
    ];
    void (async () => {
      try {
        // Opened by a shortcut from the grok.com pane, keys would still go to that pane.
        await invoke("shortcuts_focus_ui");
      } catch {
        // Already the focused webview, or outside the shell.
      }
      await tick();
      navButton(page)?.focus({ preventScroll: true });
    })();
    return () => {
      for (const stop of stops) stop();
      clearHash();
    };
  });
</script>

<svelte:window onkeydowncapture={onKey} />

<section class="settings" bind:this={root}>
  <div class="layout">
    <nav class="sn" aria-label="Settings">
      <div class="top">
        <button type="button" class="back" onclick={onclose} aria-label="Back" title="Back">
          <Icon name="back" size={16} />
        </button>
        <h1>Settings</h1>
      </div>
      <div class="find">
        <Icon name="search" size={15} />
        <input
          bind:this={box}
          type="text"
          role="combobox"
          aria-label="Search settings"
          aria-expanded={searching && results.length > 0}
          aria-controls="gd-settings-results"
          aria-autocomplete="list"
          aria-activedescendant={selected ? `gd-result-${results.indexOf(selected)}` : undefined}
          placeholder="Search settings"
          autocomplete="off"
          spellcheck="false"
          value={query}
          oninput={(e) => {
            query = e.currentTarget.value;
            picked = 0;
          }}
          onkeydown={onSearchKey}
          onfocus={() => (searchFocused = true)}
          onblur={() => (searchFocused = false)}
        />
        {#if query}
          <button type="button" class="clear" aria-label="Clear search" onclick={() => { query = ""; box.focus(); }}>
            <Icon name="close" size={13} />
          </button>
        {:else}
          <kbd aria-hidden="true">/</kbd>
        {/if}
      </div>

      <div class="count" role="status" aria-live="polite">
        {#if searching}{results.length === 0 ? "No results" : results.length === 1 ? "1 result" : `${results.length} results`}{/if}
      </div>
      <ul id="gd-settings-results" class="results" role="listbox" aria-label="Search results" hidden={!searching}>
        {#each results as entry, i (entry.id)}
          <!-- Keys are handled on the combobox, which keeps focus. -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            id={`gd-result-${i}`}
            role="option"
            aria-selected={entry === selected}
            onmousedown={(e) => e.preventDefault()}
            onclick={() => void keep(entry)}
          >
            <span class="rt">
              <span>{#each markParts(entry.title, query) as part}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
            </span>
            <span class="rc">{crumb(entry)}</span>
          </li>
        {/each}
      </ul>

      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <ul class="pages" bind:this={list} onkeydown={onNavKey} onwheel={onPagesWheel} hidden={searching}>
        {#each SETTINGS_PAGES as item (item.id)}
          <li>
            <button
              type="button"
              data-page={item.id}
              aria-current={page === item.id ? "page" : undefined}
              tabindex={page === item.id ? 0 : -1}
              onclick={() => open(item.id)}
            >
              <Icon name={item.icon} size={16} />
              <span>{item.label}</span>
            </button>
          </li>
        {/each}
      </ul>

      <dl class="legend">
        <div><dt>Move</dt><dd><kbd>↑ ↓</kbd></dd></div>
        <div><dt>Open</dt><dd><kbd>Enter</kbd></dd></div>
        <div><dt>Back to chat</dt><dd><kbd>Esc</kbd></dd></div>
      </dl>
    </nav>

    <!-- Using a control on a previewed page keeps that page. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="pg gd-settings" bind:this={scroller} onpointerdown={() => (page = shown)} onfocusin={() => (page = shown)}>
      {#each SETTINGS_PAGES as item (item.id)}
        <div class="sheet" data-sheet={item.id} hidden={shown !== item.id}>
          <header>
            <h2>{pageLabel(item.id)}</h2>
            <span class="crumb">Settings › {pageLabel(item.id)}</span>
          </header>
          <div class="body" class:wide={item.id === "terminal"} data-setting={`page.${item.id}`} data-frame="outside">
            {#if item.id === "appearance"}
              <div class="blk">
                <h2 data-title="appearance.icon">App icon</h2>
                <p class="hint">Pick the mark shown inside the app: sidebar header, About and the empty state. The window, taskbar and .exe icon stays Default.</p>
                <AppIconPicker />
              </div>
              <div class="blk">
                <h2 data-title="appearance.theme">Theme</h2>
                <p class="hint">Grok Dark is the default. System follows this device. Your choice is saved here.</p>
                <ThemePicker />
              </div>
              <div class="blk">
                <div class="opt block" data-setting="appearance.usage">
                  <div class="name" id="gd-usage-name" data-title="appearance.usage">Usage display</div>
                  <p class="hint">Weekly limit. The sidebar bar becomes a ring while the sidebar is collapsed.</p>
                  <UsagePicker />
                </div>
              </div>
              <div class="blk">
                <AgentUsageSettings />
              </div>
            {:else if item.id === "chat"}
              <ChatSettings />
            {:else if item.id === "terminal"}
              <TerminalSettings />
              <AgentsSettings active={shown === "terminal"} />
              <MessagingSettings />
            {:else if item.id === "scheduled"}
              <ScheduleSettings />
            {:else if item.id === "shortcuts"}
              <ShortcutSettings active={shown === "shortcuts" && !searchFocused} />
            {:else if item.id === "plugins"}
              <PluginSettings />
            {:else if item.id === "updates"}
              <UpdateSettings />
            {:else}
              <AboutCard />
              <details class="trouble" data-setting="about.history" data-frame="outside" bind:open={troubleOpen}>
                <summary data-title="about.history">Troubleshooting</summary>
                <ClearCache />
                {#if troubleOpen}<HistoryDiagnostics />{/if}
              </details>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  </div>
</section>

<style>
  .settings {
    flex: 1; min-height: 0; display: flex; flex-direction: column;
    background: var(--canvas); color: var(--ink);
    container: settings / inline-size;
  }
  .layout { flex: 1; min-height: 0; display: flex; }
  [hidden] { display: none !important; }

  .sn {
    width: 220px; flex: none; display: flex; flex-direction: column; min-height: 0;
    padding: 14px 10px 12px; border-right: 1px solid var(--border);
  }
  .top { display: flex; align-items: center; gap: 6px; height: 32px; padding-left: 2px; margin-bottom: 10px; flex: none; }
  h1 { margin: 0; font-size: 16px; line-height: 22px; font-weight: 525; }
  .back, .clear {
    flex: none; display: grid; place-items: center; padding: 0; border: 0; background: none;
    border-radius: var(--radius-control); cursor: pointer; color: var(--ink-secondary);
  }
  .back { width: 28px; height: 28px; }
  .back:hover { background: var(--pane); color: var(--ink); }
  .clear { width: 18px; height: 18px; color: var(--ink-tertiary); }
  .clear:hover { color: var(--ink); }

  .find {
    flex: none; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 8px 0 10px;
    border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--pane);
    color: var(--ink-tertiary); margin-bottom: 12px;
  }
  .find:focus-within { border-color: var(--border-strong); color: var(--ink); }
  .find input {
    flex: 1; min-width: 0; padding: 0; border: 0; outline: none; background: none;
    color: var(--ink); font: inherit; font-size: 13px;
  }
  .find input::placeholder { color: var(--ink-tertiary); }
  kbd {
    font-family: var(--font-ui); font-size: 11px; line-height: 16px; color: var(--ink-tertiary);
    border: 1px solid var(--border); border-radius: 4px; padding: 0 5px; white-space: nowrap;
  }

  ul { list-style: none; margin: 0; padding: 0; }
  .pages { display: flex; flex-direction: column; gap: 1px; min-height: 0; overflow-y: auto; }
  .pages button {
    width: 100%; display: flex; align-items: center; gap: 10px; height: 32px; padding: 0 10px;
    border: 0; border-radius: var(--radius-control); background: none; cursor: pointer;
    color: var(--ink-secondary); font-size: 14px; text-align: left; white-space: nowrap;
  }
  .pages button :global(svg) { color: var(--ink-tertiary); }
  .pages button:hover { color: var(--ink); }
  .pages button[aria-current="page"] { background: var(--pane); color: var(--ink); font-weight: 525; }
  .pages button[aria-current="page"] :global(svg) { color: var(--ink); }
  /* #167: focus moves from script (Up/Down), which WebKitGTK does not mark :focus-visible. */
  .pages button:focus, .pages button:focus-visible { outline: none; box-shadow: inset 0 0 0 1px var(--border-strong); }
  /* While the pointer is on the list, only the hovered button shows the ring. */
  .pages:hover button:focus:not(:hover) { box-shadow: none; }

  .count { font-size: 12px; line-height: 16px; color: var(--ink-tertiary); padding: 0 10px; }
  .count:not(:empty) { margin: -2px 0 6px; }
  .results { min-height: 0; overflow-y: auto; }
  .results li { display: flex; flex-direction: column; gap: 1px; padding: 6px 10px; border-radius: var(--radius-control); cursor: pointer; }
  .results li[aria-selected="true"] { background: var(--pane); }
  .results li:hover { background: var(--pane); }
  .rt { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
  .results li[aria-selected="true"] .rt { font-weight: 525; }
  .rc { font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  mark {
    background: none; color: inherit; text-decoration: underline; text-decoration-thickness: 1.5px;
    text-underline-offset: 3px; text-decoration-color: var(--ink-secondary);
  }

  .legend {
    margin: auto 0 0; flex: none; display: grid; gap: 2px; padding: 10px 10px 0;
    border-top: 1px solid var(--border); font-size: 12px; line-height: 18px; color: var(--ink-tertiary);
  }
  .legend div { display: flex; justify-content: space-between; gap: 8px; }
  .legend dd { margin: 0; }

  .pg { flex: 1; min-width: 0; overflow: auto; padding: 22px 40px 32px; }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 22px; }
  header h2 { margin: 0; font-size: 20px; line-height: 26px; font-weight: 525; }
  .crumb { font-size: 12px; line-height: 16px; color: var(--ink-tertiary); white-space: nowrap; }
  .body { max-width: 680px; }
  .body.wide { max-width: 720px; }
  .trouble summary {
    list-style: none; display: flex; align-items: center; gap: 6px; margin-bottom: 8px; cursor: pointer;
    border-radius: var(--radius-control);
    font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary);
  }
  .trouble summary:hover { color: var(--ink); }
  .trouble summary::-webkit-details-marker { display: none; }
  .trouble summary::before {
    content: ""; width: 6px; height: 6px; margin: 0 2px;
    border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor;
    transform: rotate(-45deg); transition: transform 120ms;
  }
  .trouble[open] summary::before { transform: rotate(45deg); }

  /* Narrow window: a top row (back, title, search), then a page tab strip. */
  @container settings (max-width: 759px) {
    .layout { flex-direction: column; }
    .sn {
      width: auto; display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 16px;
      padding: 14px 20px 0; border-right: 0; border-bottom: 1px solid var(--border);
    }
    .top { margin: 0; padding: 0; }
    .find { margin: 0; }
    .pages, .results, .count { grid-column: 1 / -1; }
    .pages { flex-direction: row; gap: 2px; margin-top: 12px; overflow-x: auto; scrollbar-width: none; }
    .pages button {
      height: auto; padding: 8px 10px 9px; border-radius: 0; border-bottom: 2px solid transparent;
      font-size: 13px; line-height: 16px;
    }
    .pages button :global(svg) { display: none; }
    .pages button[aria-current="page"] { background: none; border-bottom-color: var(--ink); }
    .count:not(:empty) { margin: 10px 0 4px; }
    .results { max-height: 180px; padding-bottom: 8px; }
    .legend { display: none; }
    .pg { padding: 22px 24px 32px; }
    header { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  }
</style>
