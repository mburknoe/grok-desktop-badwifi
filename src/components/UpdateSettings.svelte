<script lang="ts">
  // Settings > Updates (F-012, F-015).
  import { onMount } from "svelte";
  import { getVersion } from "@tauri-apps/api/app";
  import { versionLabel } from "../lib/versionLabel";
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

  let updatesOn = $state(true);
  let upd = $state<UpdateView>({ ...IDLE_UPDATE });
  let appVersion = $state("");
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
    const stopUpdates = subscribeUpdates((view) => {
      updatesOn = view.enabled;
      upd = view;
    });
    // Outside the shell (tests, a plain browser) the version stays blank.
    void (async () => (appVersion = await getVersion()))().catch(() => {});
    const tick = setInterval(() => (nowSecs = Math.floor(Date.now() / 1000)), 30_000);
    return () => {
      clearInterval(tick);
      stopUpdates();
    };
  });
</script>

<div class="blk">
  <p class="hint">New builds come from GitHub Releases for Windows and Linux.</p>
  <div class="opt" data-setting="updates.auto">
    <div class="copy">
      <div class="name" id="gd-quiet-updates" data-title="updates.auto">Automatic updates</div>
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
  <div class="opt" data-setting="updates.test">
    <div class="copy">
      <div class="name" id="gd-test-builds" data-title="updates.test">Include test builds</div>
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
  <div class="opt stack" data-setting="updates.version">
    <div class="copy">
      <div class="name">
        <span data-title="updates.version">Version {appVersion ? versionLabel(appVersion) : "…"}</span>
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
        <button type="button" class="primary" data-setting="updates.restart" onclick={() => void installWhenConvenient()}>
          Restart to update
        </button>
      {/if}
      <button
        type="button"
        class="ghost"
        data-setting="updates.check"
        disabled={!updatesOn || checking}
        onclick={() => void checkForUpdates()}
      >
        Check for updates
      </button>
    </div>
  </div>
  <div class="opt plain" data-setting="updates.channel">
    <div class="copy">
      <div class="name quiet-name" data-title="updates.channel">{checkedAgo(upd.checkedAt, nowSecs)}</div>
      <p class="hint">Channel: {upd.prerelease ? "test builds" : "stable"} · github.com/mburknoe/grok-desktop-badwifi</p>
    </div>
  </div>
</div>
