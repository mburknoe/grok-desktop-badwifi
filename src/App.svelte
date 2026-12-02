<script lang="ts">
  import Sidebar from "./components/Sidebar.svelte";
  import UsageBar from "./components/UsageBar.svelte";
  import ChatView from "./routes/ChatView.svelte";
  import SettingsView from "./routes/SettingsView.svelte";

  let collapsed = $state(false);
  let view = $state<"chat" | "settings">("chat");

  function onKey(e: KeyboardEvent) {
    // Placeholder bindings; F-004 makes shortcuts data-driven.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      collapsed = !collapsed;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === ",") {
      e.preventDefault();
      view = view === "settings" ? "chat" : "settings";
    }
    if (e.key === "Escape" && view === "settings") {
      e.preventDefault();
      view = "chat";
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="shell">
  <Sidebar bind:collapsed bind:view />
  <main class="main">
    {#if view === "settings"}
      <SettingsView onclose={() => (view = "chat")} />
    {:else}
      <ChatView />
    {/if}
    <UsageBar />
  </main>
</div>

<style>
  .shell { display: flex; height: 100%; }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
</style>
