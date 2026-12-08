<script lang="ts">
  // F-038: Settings › About (mockup 07).
  import { onMount } from "svelte";
  import { getVersion } from "@tauri-apps/api/app";
  import AppMark from "./AppMark.svelte";

  let version = $state("");
  onMount(() => {
    void (async () => {
      try {
        version = await getVersion();
      } catch {
        // Outside the shell the card shows without a version.
      }
    })();
  });
</script>

<div class="about" data-setting="about.app" data-frame="outside">
  <AppMark size={80} />
  <h2 data-title="about.app">Grok Desktop</h2>
  {#if version}<p class="version">Version {version}</p>{/if}
  <p>Unofficial desktop client for grok.com and the grok CLI</p>
  <p class="repo">github.com/mburknoe/grok-desktop-badwifi</p>
</div>

<style>
  .about {
    position: relative; display: flex; flex-direction: column; align-items: center; gap: 4px;
    margin-bottom: 26px; padding: 22px 20px; text-align: center;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  h2 { margin: 10px 0 0; font-size: 20px; line-height: 26px; font-weight: 525; }
  p { margin: 0; max-width: 40ch; font-size: 13px; line-height: 20px; color: var(--ink-secondary); }
  .repo { margin-top: 8px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); user-select: text; }
</style>
