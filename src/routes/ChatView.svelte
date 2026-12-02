<script lang="ts">
  import { onMount } from "svelte";
  import { trackChatSlot } from "../lib/layout";

  let slot: HTMLDivElement;
  onMount(() => trackChatSlot(slot));
</script>

<!-- The native grok.com webview is positioned over this element by src-tauri/src/layout.rs. -->
<div class="slot" bind:this={slot}>
  <p class="note">Loading grok.com…</p>
</div>

<style>
  .slot { flex: 1; min-height: 0; display: grid; place-items: center; background: var(--canvas); }
  .note { color: var(--ink-tertiary); font-size: 12px; }
</style>
