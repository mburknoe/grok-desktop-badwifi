<script lang="ts">
  import { onMount } from "svelte";
  import Sidebar from "./components/Sidebar.svelte";
  import UsageBar from "./components/UsageBar.svelte";
  import ChatView from "./routes/ChatView.svelte";
  import SettingsView from "./routes/SettingsView.svelte";
  import TerminalView from "./routes/TerminalView.svelte";
  import {
    answerPermission,
    endSession,
    initTerminal,
    newSession,
    openSession,
    sendPrompt,
    setCwd,
    snapshot,
    stopTurn,
    watch,
    type PermissionAsk,
    type Session,
  } from "./lib/terminal/runtime";

  let collapsed = $state(false);
  let view = $state<"chat" | "settings" | "terminal">("chat");
  let back = $state<"chat" | "terminal">("chat");
  let sessions = $state<Session[]>([]);
  let activeId = $state<string | null>(null);
  let permissions = $state<Record<string, PermissionAsk | null>>({});

  onMount(() => {
    const stop = watch(() => {
      const next = snapshot();
      sessions = next.sessions;
      activeId = next.activeId;
      permissions = next.permissions;
    });
    void initTerminal();
    return stop;
  });

  function toggleSettings() {
    if (view === "settings") view = back;
    else {
      if (view === "chat" || view === "terminal") back = view;
      view = "settings";
    }
  }

  function onKey(e: KeyboardEvent) {
    // Placeholder bindings; F-004 makes shortcuts data-driven.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      collapsed = !collapsed;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === ",") {
      e.preventDefault();
      toggleSettings();
    }
    if (e.key === "Escape" && view === "settings") {
      e.preventDefault();
      view = back;
    }
  }

  const active = $derived(sessions.find((session) => session.id === activeId) ?? null);
</script>

<svelte:window onkeydown={onKey} />

<div class="shell">
  <Sidebar
    bind:collapsed
    bind:view
    sessions={sessions.map((session) => ({ id: session.id, title: session.title }))}
    {activeId}
    onopen={(id) => { openSession(id); view = "terminal"; }}
    onnew={() => { void newSession().then(() => (view = "terminal")); }}
    ontogglesettings={toggleSettings}
  />
  <main class="main">
    {#if view === "settings"}
      <SettingsView onclose={() => (view = back)} />
    {:else if view === "terminal"}
      <TerminalView
        session={active}
        permission={active ? permissions[active.id] ?? null : null}
        onsend={(text) => (active ? sendPrompt(active.id, text) : false)}
        onstop={() => active && stopTurn(active.id)}
        onend={() => active && void endSession(active.id)}
        onanswer={(optionId) => active && answerPermission(active.id, optionId)}
        oncwd={(cwd) => active && setCwd(active.id, cwd)}
        onnew={() => { void newSession(); }}
      />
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
