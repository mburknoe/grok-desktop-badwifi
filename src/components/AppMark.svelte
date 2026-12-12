<script lang="ts">
  // F-038: the chosen mark. Decorative; the text beside it names the app.
  // F-049: marks flagged `lightNeedsPlate` sit on a token-colored plate on light themes.
  import { onMount } from "svelte";
  import { currentAppIcon, onAppIcon } from "../lib/appIcon";

  let { size = 22 }: { size?: number } = $props();

  let icon = $state(currentAppIcon());
  onMount(() => onAppIcon(() => (icon = currentAppIcon())));
</script>

<span class="app-mark-frame" class:plate={icon.lightNeedsPlate} style:width="{size}px" style:height="{size}px">
  <img class="app-mark" src={icon.mark} width={size} height={size} alt="" draggable="false" />
</span>

<style>
  .app-mark-frame { display: block; flex: none; box-sizing: border-box; }
  .app-mark { display: block; flex: none; user-select: none; }

  /* Light themes only (custom light themes paint data-theme="light"). */
  :global(:is([data-theme="light"], [data-theme="catppuccin-latte"], [data-theme="solarized-light"], [data-theme="github-light"]))
    .app-mark-frame.plate {
    display: flex; align-items: center; justify-content: center;
    background: var(--ink); border-radius: 22%;
  }
  :global(:is([data-theme="light"], [data-theme="catppuccin-latte"], [data-theme="solarized-light"], [data-theme="github-light"]))
    .app-mark-frame.plate .app-mark { width: 78%; height: 78%; }
</style>
