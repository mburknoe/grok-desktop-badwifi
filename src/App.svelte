<script lang="ts">
  import Sidebar from "./components/Sidebar.svelte";
  import UsageBar from "./components/UsageBar.svelte";
  import ChatView from "./routes/ChatView.svelte";

  let collapsed = $state(false);

  function onKey(e: KeyboardEvent) {
    // Placeholder binding; F-004 makes shortcuts data-driven.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      collapsed = !collapsed;
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="shell">
  <Sidebar bind:collapsed />
  <main class="main">
    <ChatView />
    <UsageBar />
  </main>
</div>

<style>
  .shell { display: flex; height: 100%; }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
</style>
