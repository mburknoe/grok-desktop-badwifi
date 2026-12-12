<script lang="ts">
  import OrgList from "./OrgList.svelte";
  import type { Target } from "../lib/sidebarNav";

  let {
    activeId = null,
    view = "chat",
    onactivate,
  }: {
    activeId?: string | null;
    view: "chat" | "settings" | "terminal";
    onactivate: (target: Target, focus: boolean) => void;
  } = $props();
</script>

<OrgList {activeId} {view} {onactivate} />
