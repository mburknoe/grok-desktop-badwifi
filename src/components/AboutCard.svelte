<script lang="ts">
  // F-038: Settings › About (mockup 07).
  import { onMount } from "svelte";
  import { getVersion } from "@tauri-apps/api/app";
  import { versionLabel } from "../lib/versionLabel";
  import { invoke } from "@tauri-apps/api/core";
  import AppMark from "./AppMark.svelte";

  const REPO = "https://github.com/mburknoe/grok-desktop-badwifi";

  // System browser, never inside the app.
  function openRepo(event: MouseEvent): void {
    event.preventDefault();
    void invoke("app_open_repo").catch(() => {});
  }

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
  {#if version}<p class="version">Version {versionLabel(version)}</p>{/if}
  <p>Unofficial desktop client for grok.com and the grok CLI</p>
  <a class="repo" href={REPO} onclick={openRepo}>github.com/mburknoe/grok-desktop-badwifi</a>
</div>

<style>
  .about {
    position: relative; display: flex; flex-direction: column; align-items: center; gap: 4px;
    margin-bottom: 26px; padding: 22px 20px; text-align: center;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  h2 { margin: 10px 0 0; font-size: 20px; line-height: 26px; font-weight: 525; }
  p { margin: 0; max-width: 40ch; font-size: 13px; line-height: 20px; color: var(--ink-secondary); }
  .repo { margin-top: 8px; font-size: 12px; line-height: 16px; color: var(--ink-secondary); text-decoration: underline; }
  .repo:hover { color: var(--ink); }
  .repo:focus-visible { outline: 1px solid var(--border-strong); outline-offset: 2px; }
</style>
