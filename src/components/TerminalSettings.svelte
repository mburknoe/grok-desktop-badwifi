<script lang="ts">
  // F-029: optional grok CLI path. Rust validates and stores it; empty means PATH.
  import { onMount } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import { refreshAgents } from "../lib/agents";
  import { notifyOn, setNotifyOn } from "../lib/terminal/notify";

  // F-058
  let notify = $state(notifyOn());

  function toggleNotify() {
    notify = !notify;
    setNotifyOn(notify);
  }

  let saved = $state("");
  let draft = $state("");
  let message = $state("");
  let bad = $state(false);
  let found = $state<boolean | null>(null);
  let busy = $state(false);

  async function probe() {
    found = await invoke<boolean>("terminal_cli_found").catch(() => null);
  }

  onMount(() => {
    void invoke<string>("terminal_cli_path_get")
      .then((value) => {
        saved = value;
        draft = value;
      })
      .catch(() => {});
    void probe();
  });

  async function save(value: string) {
    busy = true;
    try {
      saved = await invoke<string>("terminal_cli_path_set", { path: value });
      draft = saved;
      bad = false;
      message = saved ? "Saved. New sessions use this file." : "Cleared. New sessions search PATH.";
    } catch (error) {
      bad = true;
      message = typeof error === "string" ? error : "Could not save that path.";
    } finally {
      busy = false;
      void probe();
      void refreshAgents();
    }
  }
</script>

<div class="group">
  <h2>Terminal</h2>
  <p class="hint">
    {found === null
      ? "Terminal runs the local grok CLI."
      : found
        ? "grok CLI found. Terminal sessions use it."
        : "grok CLI not found. Install it, or point to it below."}
  </p>
  <div class="opt block" data-setting="terminal.cli">
    <label class="name" data-title="terminal.cli" for="gd-cli-path">grok CLI path</label>
    <p class="hint">Optional. Leave empty to search PATH. Use the full path to the grok program{navigator.userAgent.includes("Windows") ? " (grok.exe)" : ""}.</p>
    <form
      class="row"
      onsubmit={(event) => {
        event.preventDefault();
        void save(draft);
      }}
    >
      <input
        id="gd-cli-path"
        type="text"
        autocomplete="off"
        spellcheck="false"
        placeholder="Search PATH"
        bind:value={draft}
      />
      <button type="submit" class="act" disabled={busy || draft.trim() === saved}>Save</button>
      {#if saved}
        <button type="button" class="act" disabled={busy} onclick={() => void save("")}>Clear</button>
      {/if}
    </form>
    {#if message}<p class="hint msg" class:bad role="status">{message}</p>{/if}
  </div>
  <div class="opt" data-setting="terminal.notify">
    <div>
      <div class="name" id="gd-notify" data-title="terminal.notify">Notify when an agent needs input or finishes</div>
      <p class="hint">For sessions you are not looking at. A system notification too while the window is in the background.</p>
    </div>
    <button type="button" class="switch" class:on={notify} role="switch" aria-checked={notify} aria-labelledby="gd-notify" onclick={toggleNotify}>
      <span class="track"><span class="knob"></span></span>
    </button>
  </div>
</div>

<style>
  .group { margin-bottom: 26px; }
  h2 { margin: 0 0 4px; font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary); }
  .hint { margin: 0 0 12px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .opt {
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 12px 14px; margin-top: 8px;
  }
  .opt .hint { margin: 4px 0 0; }
  .name { display: block; font-size: 14px; line-height: 20px; font-weight: 525; color: var(--ink); }
  .row { display: flex; gap: 8px; margin-top: 10px; }
  input {
    flex: 1; min-width: 0; background: var(--canvas); color: var(--ink);
    border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 6px 8px; font-family: var(--font-mono); font-size: 13px; line-height: 20px;
  }
  input::placeholder { color: var(--ink-tertiary); font-family: var(--font-ui); }
  .act {
    flex: none; background: none; color: var(--ink); cursor: pointer;
    border: 1px solid var(--border-strong); border-radius: var(--radius-control);
    padding: 6px 12px; font-size: 14px; line-height: 20px; font-weight: 525;
  }
  .act:hover:not(:disabled) { background: var(--canvas); }
  .act:disabled { color: var(--ink-tertiary); cursor: default; }
  .msg { margin-top: 8px; color: var(--ink-secondary); }
  .msg.bad { color: var(--warn); }
</style>
