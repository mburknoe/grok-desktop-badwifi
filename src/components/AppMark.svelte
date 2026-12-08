<script lang="ts">
  // F-038: the chosen mark. Decorative; the text beside it names the app.
  import { onMount } from "svelte";
  import { currentAppIcon, onAppIcon } from "../lib/appIcon";

  let { size = 22 }: { size?: number } = $props();

  let mark = $state(currentAppIcon().mark);
  onMount(() => onAppIcon(() => (mark = currentAppIcon().mark)));
</script>

<img class="app-mark" src={mark} width={size} height={size} alt="" draggable="false" />

<style>
  .app-mark { display: block; flex: none; user-select: none; }
</style>
