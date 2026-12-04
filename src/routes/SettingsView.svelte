<script lang="ts">
  import { onMount } from "svelte";
  import HistoryDiagnostics from "../components/HistoryDiagnostics.svelte";
  import PluginSettings from "../components/PluginSettings.svelte";
  import ScheduleSettings from "../components/ScheduleSettings.svelte";
  import ShortcutSettings from "../components/ShortcutSettings.svelte";
  import ThemePicker from "../components/ThemePicker.svelte";
  import { commitUsageVisible, loadUsageVisible, onUsageVisible } from "../lib/usage/prefs";
  import {
    MAX_WIDTH_MAX,
    MAX_WIDTH_MIN,
    commitChatLayout,
    loadChatLayout,
    onChatLayout,
    type ChatLayoutPrefs,
  } from "../lib/chatLayout";
  import { setUpdatesEnabled, subscribeUpdates } from "../lib/updates";

  let { onclose }: { onclose: () => void } = $props();
  let usageVisible = $state(loadUsageVisible());

  const initialLayout = loadChatLayout();
  let layout = $state<ChatLayoutPrefs>(initialLayout);
  let maxDraft = $state(initialLayout.maxWidth === null ? "" : String(initialLayout.maxWidth));
  let maxInvalid = $state(false);
  let updatesOn = $state(true);

  onMount(() => {
    const stopLayout = onChatLayout((prefs) => {
      layout = prefs;
      maxDraft = prefs.maxWidth === null ? "" : String(prefs.maxWidth);
      maxInvalid = false;
    });
    const stopUsage = onUsageVisible((visible) => {
      usageVisible = visible;
    });
    const stopUpdates = subscribeUpdates((view) => (updatesOn = view.enabled));
    return () => {
      stopLayout();
      stopUsage();
      stopUpdates();
    };
  });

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

  <div class="group">
    <h2>Appearance</h2>
    <p class="hint">Grok Dark is the default. System follows this device. Your choice is saved here.</p>
    <ThemePicker />
  </div>

  <PluginSettings />

  <ScheduleSettings />

  <div class="group">
    <h2>Chat pane</h2>
    <p class="hint">Both are on until you turn them off. Off returns the stock grok.com layout.</p>

    <div class="opt">
      <div class="copy">
        <div class="name" id="gd-full-width">Full-width chat</div>
        <p class="hint">Wide tables and code use the pane.</p>
        <label class="max">
          <span>Max width</span>
          <input
            type="text"
            inputmode="numeric"
            autocomplete="off"
            spellcheck="false"
            placeholder="Fill pane"
            aria-describedby="gd-max-hint"
            disabled={!layout.fullWidth}
            value={maxDraft}
            oninput={(e) => onMax(e.currentTarget.value)}
          />
        </label>
        <p class="hint" id="gd-max-hint" class:bad={maxInvalid}>
          {maxInvalid
            ? `Use ${MAX_WIDTH_MIN}–${MAX_WIDTH_MAX}, or leave empty to fill the pane.`
            : "Empty fills the pane. A number caps the column, in pixels."}
        </p>
      </div>
      <button
        type="button"
        class="switch"
        class:on={layout.fullWidth}
        role="switch"
        aria-checked={layout.fullWidth}
        aria-labelledby="gd-full-width"
        onclick={() => setLayout({ ...layout, fullWidth: !layout.fullWidth })}
      >
        <span class="track"><span class="knob"></span></span>
      </button>
    </div>

    <div class="opt">
      <div class="copy">
        <div class="name" id="gd-hide-sidebar">Hide grok.com sidebar</div>
        <p class="hint">
          New chat, search, history, and grok.com settings stay on that sidebar. Show it from the button in ours.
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
  </div>

  <div class="group">
    <h2>Updates</h2>
    <p class="hint">On by default. Checks and downloads in the background. No prompts.</p>
    <div class="opt">
      <div class="copy">
        <div class="name" id="gd-quiet-updates">Quiet updates</div>
        <p class="hint">Leave this on. Status stays in the bar. An update installs the next time you open the app.</p>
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
  </div>

  <HistoryDiagnostics />

  <ShortcutSettings />

  <div class="group">
    <h2>Usage</h2>
    <p class="hint">On until you hide it. Chat and Terminal share the same bar.</p>
    <div class="opt">
      <div class="copy">
        <div class="name" id="gd-usage-bar">Usage bar</div>
        <p class="hint">A real figure when the CLI has one. Unavailable when it does not.</p>
      </div>
      <button
        type="button"
        class="switch"
        class:on={usageVisible}
        role="switch"
        aria-checked={usageVisible}
        aria-labelledby="gd-usage-bar"
        onclick={() => {
          usageVisible = commitUsageVisible(!usageVisible);
        }}
      >
        <span class="track"><span class="knob"></span></span>
      </button>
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
  .switch.on .track { background: var(--ink); border-color: var(--ink); }
  .switch.on .knob { background: var(--canvas); transform: translateX(16px); }
</style>
