<script lang="ts">
  import { onMount } from "svelte";
  import { radioGroupKeydown } from "../lib/radioKeys";
  import HistoryDiagnostics from "../components/HistoryDiagnostics.svelte";
  import PluginSettings from "../components/PluginSettings.svelte";
  import ScheduleSettings from "../components/ScheduleSettings.svelte";
  import ShortcutSettings from "../components/ShortcutSettings.svelte";
  import TerminalSettings from "../components/TerminalSettings.svelte";
  import ThemePicker from "../components/ThemePicker.svelte";
  import UsagePicker from "../components/UsagePicker.svelte";
  import {
    MAX_WIDTH_MAX,
    MAX_WIDTH_MIN,
    READING_WIDTH,
    chatWidthMode,
    commitChatLayout,
    withChatWidthMode,
    type ChatWidthMode,
    loadChatLayout,
    onChatLayout,
    type ChatLayoutPrefs,
  } from "../lib/chatLayout";
  import { getVersion } from "@tauri-apps/api/app";
  import {
    IDLE_UPDATE,
    checkForUpdates,
    installWhenConvenient,
    setPrerelease,
    setUpdatesEnabled,
    checkedAgo,
    subscribeUpdates,
    type UpdateView,
  } from "../lib/updates";

  let { onclose }: { onclose: () => void } = $props();

  // F-030: Mike wants the width as a choice, full width by default.
  const WIDTHS: { id: ChatWidthMode; label: string }[] = [
    { id: "full", label: "Full width" },
    { id: "reading", label: "Reading column" },
    { id: "stock", label: "grok.com default" },
  ];
  const WIDTH_HINT: Record<ChatWidthMode, string> = {
    full: "Wide tables and code use the whole pane.",
    reading: `Text in a ${READING_WIDTH}px column, as in the mockups.`,
    stock: "grok.com's own layout, unchanged.",
  };

  const initialLayout = loadChatLayout();
  let layout = $state<ChatLayoutPrefs>(initialLayout);
  let maxDraft = $state(initialLayout.maxWidth === null ? "" : String(initialLayout.maxWidth));
  let maxInvalid = $state(false);
  let updatesOn = $state(true);
  let upd = $state<UpdateView>({ ...IDLE_UPDATE });
  let appVersion = $state("");
  let troubleOpen = $state(false);
  let nowSecs = $state(Math.floor(Date.now() / 1000));
  const checking = $derived(upd.phase === "checking" || upd.phase === "downloading");
  const updateText = $derived.by(() => {
    const v = upd.version ?? "";
    switch (upd.phase) {
      case "checking": return "Checking…";
      case "downloading": return v ? `Downloading ${v}…` : "Downloading…";
      case "ready": return v ? `${v} is downloaded and ready to install.` : "An update is downloaded and ready to install.";
      case "available":
        return `${v ? `Update ${v} is available.` : "An update is available."} This install cannot replace itself. Download it from GitHub Releases.`;
      case "installed": return "Installed. Reopen the app to run it.";
      case "current": return "You are on the latest version.";
      case "none": return "No newer build is published yet.";
      case "failed": return "Could not reach GitHub. Try again in a moment.";
      default: return "";
    }
  });

  onMount(() => {
    const stopLayout = onChatLayout((prefs) => {
      layout = prefs;
      maxDraft = prefs.maxWidth === null ? "" : String(prefs.maxWidth);
      maxInvalid = false;
    });
    const stopUpdates = subscribeUpdates((view) => {
      updatesOn = view.enabled;
      upd = view;
    });
    void getVersion().then((v) => (appVersion = v)).catch(() => {});
    const tick = setInterval(() => (nowSecs = Math.floor(Date.now() / 1000)), 30_000);
    return () => {
      clearInterval(tick);
      stopLayout();
      stopUpdates();
    };
  });

  const widthMode = $derived(chatWidthMode(layout));

  function setWidth(mode: ChatWidthMode) {
    setLayout(withChatWidthMode(layout, mode));
    maxDraft = layout.maxWidth === null ? "" : String(layout.maxWidth);
    maxInvalid = false;
  }

  function setLayout(next: ChatLayoutPrefs) {
    layout = commitChatLayout(next);
  }

  function onMax(raw: string) {
    maxDraft = raw;
    const trimmed = raw.trim();
    if (trimmed === "") {
      maxInvalid = false;
      setLayout({ ...layout, maxWidth: null });
      return;
    }
    if (!/^\d+$/.test(trimmed)) {
      maxInvalid = true;
      return;
    }
    const n = Number(trimmed);
    if (n < MAX_WIDTH_MIN || n > MAX_WIDTH_MAX) {
      maxInvalid = true;
      return;
    }
    maxInvalid = false;
    setLayout({ ...layout, maxWidth: n });
  }
</script>

<section class="settings">
  <header>
    <button class="back" onclick={onclose} aria-label="Back">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
        <path d="M10 3 5 8l5 5" />
      </svg>
    </button>
    <h1>Settings</h1>
  </header>

  <div class="cols">
  <div class="col">
  <div class="group">
    <h2>View</h2>
    <p class="hint">Grok Dark is the default. System follows this device. Your choice is saved here.</p>
    <ThemePicker />
    <div class="opt usage">
      <div class="name" id="gd-usage-name">Usage display</div>
      <p class="hint">Weekly limit. The sidebar bar becomes a ring while the sidebar is collapsed.</p>
      <UsagePicker />
    </div>
  </div>

  <div class="group">
    <h2>Chat pane</h2>
    <p class="hint">Full width, the hidden grok.com sidebar and the page theme are on until you change them.</p>

    <div class="opt">
      <div class="copy wide">
        <div class="name" id="gd-chat-width">Chat width</div>
        <p class="hint">{WIDTH_HINT[widthMode]}</p>
        <!-- svelte-ignore a11y_interactive_supports_focus -->
        <div class="seg" role="radiogroup" aria-labelledby="gd-chat-width" tabindex="-1"
          onkeydown={(e) => radioGroupKeydown(e, WIDTHS.length, (i) => setWidth(WIDTHS[i].id))}>
          {#each WIDTHS as option (option.id)}
            <button
              type="button"
              role="radio"
              aria-checked={widthMode === option.id}
              tabindex={widthMode === option.id ? 0 : -1}
              class:on={widthMode === option.id}
              onclick={() => setWidth(option.id)}
            >{option.label}</button>
          {/each}
        </div>
        {#if widthMode === "full"}
          <label class="max">
            <span>Max width</span>
            <input
              type="text"
              inputmode="numeric"
              autocomplete="off"
              spellcheck="false"
              placeholder="Fill pane"
              aria-describedby="gd-max-hint"
              value={maxDraft}
              oninput={(e) => onMax(e.currentTarget.value)}
            />
          </label>
          <p class="hint" id="gd-max-hint" class:bad={maxInvalid}>
            {maxInvalid
              ? `Use ${MAX_WIDTH_MIN}–${MAX_WIDTH_MAX}, or leave empty to fill the pane.`
              : "Optional. Empty fills the pane. A number caps the column, in pixels."}
          </p>
        {/if}
      </div>
    </div>

    <div class="opt">
      <div class="copy">
        <div class="name" id="gd-hide-sidebar">Hide grok.com sidebar</div>
        <p class="hint">
          Our sidebar already has its chats, projects and account entries. Turn this off to see grok.com's own sidebar too. A shortcut for it is under Shortcuts.
        </p>
      </div>
      <button
        type="button"
        class="switch"
        class:on={layout.hideSidebar}
        role="switch"
        aria-checked={layout.hideSidebar}
        aria-labelledby="gd-hide-sidebar"
        onclick={() => setLayout({ ...layout, hideSidebar: !layout.hideSidebar })}
      >
        <span class="track"><span class="knob"></span></span>
      </button>
    </div>

    <div class="opt">
      <div class="copy">
        <div class="name" id="gd-theme-page">Theme the grok.com page</div>
        <p class="hint">The chat page follows the app theme. Turn off if grok.com looks wrong after one of its updates.</p>
      </div>
      <button
        type="button"
        class="switch"
        class:on={layout.themePage}
        role="switch"
        aria-checked={layout.themePage}
        aria-labelledby="gd-theme-page"
        onclick={() => setLayout({ ...layout, themePage: !layout.themePage })}
      >
        <span class="track"><span class="knob"></span></span>
      </button>
    </div>
  </div>

  <ShortcutSettings />
  </div>

  <div class="col">
  <div class="group">
    <h2>Updates</h2>
    <p class="hint">New builds come from GitHub Releases for Windows and Linux.</p>
    <div class="opt">
      <div class="copy">
        <div class="name" id="gd-quiet-updates">Automatic updates</div>
        <p class="hint">Checks on launch and every few hours, downloads in the background, and shows a small prompt at the bottom of the window. An update also installs the next time you open the app.</p>
      </div>
      <button
        type="button"
        class="switch"
        class:on={updatesOn}
        role="switch"
        aria-checked={updatesOn}
        aria-labelledby="gd-quiet-updates"
        onclick={() => void setUpdatesEnabled(!updatesOn)}
      >
        <span class="track"><span class="knob"></span></span>
      </button>
    </div>
    <div class="opt">
      <div class="copy">
        <div class="name" id="gd-test-builds">Include test builds</div>
        <p class="hint">Alpha and beta milestone builds. Turn off to follow stable releases only.</p>
      </div>
      <button
        type="button"
        class="switch"
        class:on={upd.prerelease}
        role="switch"
        aria-checked={upd.prerelease}
        aria-labelledby="gd-test-builds"
        disabled={!updatesOn}
        onclick={() => void setPrerelease(!upd.prerelease)}
      >
        <span class="track"><span class="knob"></span></span>
      </button>
    </div>
    <div class="opt stack">
      <div class="copy">
        <div class="name">
          Version {appVersion || "…"}
          {#if updatesOn && (upd.phase === "ready" || upd.phase === "available")}
            <span class="badge">Update available</span>
          {/if}
        </div>
        <p class="hint" role="status" aria-live="polite">
          {updatesOn ? updateText || "Check now to see if a newer build is out." : "Turn on automatic updates to check."}
        </p>
      </div>
      <div class="actions">
        {#if upd.canRestart}
          <button type="button" class="primary" onclick={() => void installWhenConvenient()}>
            Restart to update
          </button>
        {/if}
        <button
          type="button"
          class="ghost"
          disabled={!updatesOn || checking}
          onclick={() => void checkForUpdates()}
        >
          Check for updates
        </button>
      </div>
    </div>
    <div class="opt plain">
      <div class="copy">
        <div class="name quiet-name">{checkedAgo(upd.checkedAt, nowSecs)}</div>
        <p class="hint">Channel: {upd.prerelease ? "test builds" : "stable"} · github.com/mburknoe/grok-desktop-badwifi</p>
      </div>
    </div>
  </div>

  <TerminalSettings />

  <PluginSettings />

  <ScheduleSettings />

  <details class="group trouble" bind:open={troubleOpen}>
    <summary>Troubleshooting</summary>
    {#if troubleOpen}<HistoryDiagnostics />{/if}
  </details>
  </div>
  </div>
</section>

<style>
  .settings {
    flex: 1; min-height: 0; overflow: auto;
    background: var(--canvas); color: var(--ink);
    padding: 20px 28px 32px;
  }
  header { display: flex; align-items: center; gap: 10px; margin-bottom: 28px; }
  h1 { margin: 0; font-size: 20px; font-weight: 525; line-height: 26px; }
  .back {
    background: none; border: 0; border-radius: var(--radius-control);
    padding: 6px; display: grid; place-items: center; cursor: pointer; color: var(--ink-secondary);
  }
  .back:hover { background: var(--pane); color: var(--ink); }
  .group { max-width: 460px; margin-bottom: 28px; }
  .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); column-gap: 56px; max-width: 1140px; }
  .col { min-width: 0; }
  .cols .group { max-width: none; }
  .trouble summary {
    cursor: pointer; font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary);
    margin-bottom: 8px;
  }
  .trouble summary:hover { color: var(--ink); }
  .trouble summary { list-style: none; display: flex; align-items: center; gap: 6px; border-radius: var(--radius-control); }
  .trouble summary::-webkit-details-marker { display: none; }
  .trouble summary::before {
    content: ""; width: 6px; height: 6px; margin: 0 2px;
    border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor;
    transform: rotate(-45deg); transition: transform 120ms;
  }
  .trouble[open] summary::before { transform: rotate(45deg); }
  .trouble summary:focus:not(:focus-visible) { outline: none; }
  h2 {
    margin: 0 0 4px; font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary);
  }
  .hint { margin: 0 0 12px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .opt {
    display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 10px 12px; margin-top: 8px;
  }
  .copy { min-width: 0; }
  .copy.wide { flex: 1; }
  .seg {
    display: flex; margin-top: 10px; padding: 2px; gap: 2px;
    border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--canvas);
  }
  .seg button {
    flex: 1; min-width: 0; padding: 5px 8px; cursor: pointer;
    background: none; border: 0; border-radius: calc(var(--radius-control) - 2px);
    color: var(--ink-secondary); font-size: 13px; line-height: 18px; font-weight: 525; white-space: nowrap;
  }
  .seg button:hover { color: var(--ink); }
  .seg button.on { background: var(--pane); color: var(--ink); box-shadow: 0 0 0 1px var(--border-strong); }
  .usage { display: block; margin-top: 14px; padding: 12px 14px 14px; }
  .name { font-size: 14px; line-height: 20px; font-weight: 525; color: var(--ink); }
  .opt .hint { margin: 4px 0 0; }
  .max {
    display: flex; align-items: center; gap: 8px; margin-top: 10px;
    font-size: 13px; line-height: 16px; font-weight: 525; color: var(--ink-secondary);
  }
  .max input {
    width: 7.5rem; background: var(--canvas); color: var(--ink);
    border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 6px 8px; font-size: 14px; line-height: 20px; font-weight: 425;
  }
  .max input:disabled { color: var(--ink-tertiary); }
  .hint.bad { color: var(--warn); }
  .switch {
    flex: none; background: none; border: 0; padding: 2px; cursor: pointer;
  }
  .track {
    display: block; width: 36px; height: 20px; border-radius: 999px;
    border: 1px solid var(--border-strong); background: var(--canvas);
    position: relative;
  }
  .knob {
    position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%;
    background: var(--ink);
  }
  .switch:disabled { opacity: 0.4; cursor: default; }
  .actions { display: flex; flex: none; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
  .opt.stack { flex-direction: column; gap: 10px; }
  .opt.stack .actions { justify-content: flex-start; }
  .opt.plain { background: none; }
  .quiet-name { font-weight: 425; color: var(--ink-secondary); }
  .badge {
    display: inline-block; margin-left: 6px; padding: 0 6px; vertical-align: 1px;
    border: 1px solid var(--success); border-radius: 999px;
    font-size: 11px; line-height: 15px; font-weight: 525; color: var(--success);
  }
  .primary, .ghost {
    border-radius: var(--radius-control); padding: 6px 12px; cursor: pointer;
    font-size: 14px; line-height: 20px; font-weight: 525; white-space: nowrap;
  }
  .primary { background: var(--ink); color: var(--canvas); border: 1px solid var(--ink); }
  .ghost { background: none; color: var(--ink); border: 1px solid var(--border-strong); }
  .ghost:hover:not(:disabled) { background: var(--canvas); }
  .ghost:disabled { color: var(--ink-tertiary); cursor: default; }
  .switch.on .track { background: var(--ink); border-color: var(--ink); }
  .switch.on .knob { background: var(--canvas); transform: translateX(16px); }
</style>
