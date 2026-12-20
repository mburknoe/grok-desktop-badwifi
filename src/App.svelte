<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import Sidebar from "./components/Sidebar.svelte";
  import StatusLine from "./components/StatusLine.svelte";
  import UsageMeter from "./components/UsageMeter.svelte";
  import AgentUsageReadout from "./components/AgentUsageReadout.svelte";
  import { loadAgentUsagePrefs, onAgentUsagePrefs } from "./lib/agentUsage/prefs";
  import TerminalPanes from "./components/TerminalPanes.svelte";
  import { registerSplitCommands } from "./lib/paletteSplit";
  import { registerSessionCommands } from "./lib/paletteSession";
  import { scrollToPlan } from "./lib/terminal/plan";
  import { openReview } from "./lib/terminal/review.svelte";
  import { beside, loadRatio, loadSplit, onBeside, reconcile, saveRatio, saveSplit, type Split } from "./lib/terminal/panes";
  import ChatView from "./routes/ChatView.svelte";
  import { goToSettings, watchSettingsHash } from "./lib/settings/pages";
  import { commitChatLayout, loadChatLayout } from "./lib/chatLayout";
  import { buildRows, defaultFlags, linkTarget, stepChat, type Target } from "./lib/sidebarNav";
  import { composeSidebar, fixedLinks } from "./lib/history/model";
  import { activeChatUrl, openChat, orgSnapshot, watchOrg } from "./lib/org/runtime";
  import { sessionName } from "./lib/terminal/session";
  import { reloadChat } from "./lib/chatLoad";
  import { applyZoom, copyLast, loadZoom, stepZoom, zoomLabel } from "./lib/chatTools";
  import FindBar from "./components/FindBar.svelte";
  import SendToSession from "./components/SendToSession.svelte";
  import { fillChat, logDraft, sendFailure, targets, type Source } from "./lib/handoff";
  import { addFromChat } from "./lib/terminal/drafts.svelte";
  import HubBar from "./components/HubBar.svelte";
  import Toast from "./components/Toast.svelte";
  import CommandPalette from "./components/CommandPalette.svelte";
  import { registerBuiltinCommands } from "./lib/paletteBuiltins";
  import { messaging, stopAll, watchMessaging } from "./lib/terminal/messaging";
  import { historySnapshot, openBot } from "./lib/history/runtime";
  import { focusSidebar, sidebarCommand, sidebarHasFocus } from "./lib/sidebarBridge";
  import { initExtensions, pluginCommand, setCommandRunner } from "./lib/ext";
  import { initSchedules, toggleScheduledPause } from "./lib/scheduleRuntime";
  import { cancelChatFocus, claimChatFocus } from "./lib/chatFocus";
  import { cancelFocusWhenReady, focusWhenReady } from "./lib/composerFocus";
  import { fromChatPane, initShortcuts, onDomKey, setShortcutHandler } from "./lib/shortcutStore";
  import { cycleTheme } from "./lib/theme";
  import { fetchAccountUsage } from "./lib/usage/account";
  import { loadUsageMode, onUsageMode, toggleUsage, usageVariant } from "./lib/usage/prefs";
  import { startUpdates } from "./lib/updates";
  import { refreshAgents } from "./lib/agents";
  import { sendInstall } from "./lib/agentInstall";
  import {
    answerPermission,
    continueSession,
    endSession,
    initTerminal,
    newSession,
    handoffTo,
    openSession,
    setTerminalInView,
    setSessionBeside,
    runFixedPrompt,
    sendFromChat,
    sendPrompt,
    setCwd,
    snapshot,
    setAcceptAll,
    stopTurn,
    setConfig,
    watch,
    type PermissionAsk,
    type Session,
  } from "./lib/terminal/runtime";

  let collapsed = $state(false);
  let usageMode = $state(loadUsageMode());
  let usageTip = $state("");
  // F-082: Global Agent Usage. Nothing mounts, and nothing runs, while it is off.
  let agentPrefs = $state(loadAgentUsagePrefs());
  let agentUsageOpen = $state(false);
  const agentTop = $derived(agentPrefs.enabled && agentPrefs.position === "top");
  const agentBottom = $derived(agentPrefs.enabled && agentPrefs.position === "bottom");
  $effect(() => {
    if (!agentPrefs.enabled) agentUsageOpen = false;
  });
  const usage = $derived(usageVariant(usageMode, collapsed));
  let view = $state<"chat" | "settings" | "terminal">("chat");
  // Settings and Terminal load on first use (or when the app is idle), not at start.
  // The loaded component is kept, so reopening a view never waits or flashes.
  let SettingsView = $state<(typeof import("./routes/SettingsView.svelte"))["default"] | null>(null);
  let TerminalView = $state<(typeof import("./routes/TerminalView.svelte"))["default"] | null>(null);
  async function loadViews(): Promise<void> {
    const [settings, terminal] = await Promise.all([
      SettingsView ? null : import("./routes/SettingsView.svelte"),
      TerminalView ? null : import("./routes/TerminalView.svelte"),
    ]);
    if (settings) SettingsView = settings.default;
    if (terminal) TerminalView = terminal.default;
  }
  $effect(() => {
    if (view !== "chat" && (!SettingsView || !TerminalView)) void loadViews();
  });
  onMount(() => {
    const idle = window.setTimeout(() => void loadViews(), 1500);
    return () => window.clearTimeout(idle);
  });
  let back = $state<"chat" | "terminal">("chat");
  let sessions = $state<Session[]>([]);
  let orgItems = $state(orgSnapshot().items);
  let activeId = $state<string | null>(null);
  let permissions = $state<Record<string, PermissionAsk | null>>({});
  let acceptAll = $state<Record<string, boolean>>({});
  let talk = $state(messaging());
  let findOpen = $state(false);
  let findTarget = $state<"chat" | "app">("chat");
  let findBar = $state<{ focus: () => void } | null>(null);
  let zoom = $state(loadZoom());
  let flashText = $state("");
  let flashTimer: ReturnType<typeof setTimeout> | null = null;

  function flash(text: string, ms = 2500) {
    flashText = text;
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (flashText = ""), ms);
  }

  // F-057: a turn that ends while Terminal is off screen is marked "done".
  $effect(() => setTerminalInView(view === "terminal"));
  // #165: a composer focus still waiting must not land after leaving Terminal.
  $effect(() => {
    if (view !== "terminal") cancelFocusWhenReady();
  });

  // F-043: handing text between Terminal and the grok.com chat. Each step starts
  // with the person; the app never presses Send in the chat.
  let handoff = $state<{ start: Source | "auto"; n: number } | null>(null);
  let filling = false;

  $effect(() => {
    if (view !== "chat") handoff = null;
  });

  async function sendToChat(text: string) {
    if (!active || filling) return;
    filling = true;
    const from = active.id;
    // The pane has to be on screen first: a script in a hidden view can be lost.
    view = "chat";
    await tick();
    const result = await fillChat(from, text);
    if (!result.ok) view = "terminal";
    flash(result.note, 8000);
    filling = false;
  }

  async function openHandoff(start: Source | "auto") {
    if (sessions.length === 0) {
      flash("No Terminal session yet. Start one in Terminal first.", 8000);
      return;
    }
    view = "chat";
    handoff = { start, n: (handoff?.n ?? 0) + 1 };
    await focusUi();
  }

  // F-065: the split. The focused pane is the active session (see lib/terminal/panes).
  let split = $state.raw<Split | null>(loadSplit());
  let ratio = $state(loadRatio());
  $effect(() => saveSplit(split));
  $effect(() => {
    const other = split ? split.ids[split.focus === 0 ? 1 : 0] : null;
    untrack(() => setSessionBeside(other));
  });

  function followSessions(loaded: boolean) {
    if (!loaded || !split) return;
    const next = reconcile(split, new Set(sessions.map((session) => session.id)), activeId);
    split = next.split;
    if (next.open) openSession(next.open);
  }

  async function showBeside(id: string) {
    if (!sessions.some((session) => session.id === id)) return;
    const next = beside(split, activeId, id);
    if (!next && activeId === id) {
      flash("Pick a different session to open beside this one.");
      return;
    }
    if (next) split = next;
    await showSession(id);
  }

  function focusPane(index: number) {
    if (split) openSession(split.ids[index]);
  }

  async function closePane(index: number) {
    if (!split) return;
    const keep = split.ids[index === 0 ? 1 : 0];
    split = null;
    await showSession(keep);
  }

  async function showSession(id: string) {
    handoff = null;
    view = "terminal";
    openSession(id);
    await focusComposer();
  }

  // F-064: the note waits in the new session's composer; the person sends it.
  async function handToAgent(id: string, agent: string) {
    if (await handoffTo(id, agent)) await focusComposer();
    else flash("Couldn't start the new session. This one is unchanged.", 8000);
  }

  // F-076: the install prompt goes to this session's agent, else to a new session with the default one.
  async function installAgent(agentId: string, from: Session | null) {
    const agents = await refreshAgents();
    const target = agents.agents.find((agent) => agent.id === agentId);
    if (!target) return;
    const result = await sendInstall(target, { session: from, agents, newSession, sendPrompt });
    if (!result.ok) {
      flash(`Couldn't send the install prompt: ${result.why} Use Copy install prompt instead.`, 8000);
      return;
    }
    if (result.started) view = "terminal";
    await tick();
    document.getElementById("gd-terminal-transcript")?.focus();
  }

  // F-067: the palette can ask for these from Chat or Settings.
  async function showPlan() {
    view = "terminal";
    await focusUi();
    await tick();
    // A view that just mounted scrolls to its end first.
    await new Promise((done) => setTimeout(done, 0));
    scrollToPlan(document.querySelector(".panes .pane.focused"));
  }

  function chatToDraft(id: string, text: string) {
    addFromChat(id, text);
    logDraft(id, text);
    void showSession(id);
  }

  async function chatSendNow(id: string, text: string): Promise<string> {
    const result = await sendFromChat(id, text);
    if (result !== "sent") return sendFailure(result, sessions.find((s) => s.id === id)?.phase);
    await showSession(id);
    return "";
  }

  // F-061: the command palette. It remembers where focus was, to put it back.
  let paletteOpen = $state(false);
  // F-073: a prompt that is still loading must not pull focus from another view.
  $effect(() => {
    if (view !== "chat" || paletteOpen) cancelChatFocus();
  });
  let paletteReturn: HTMLElement | null = null;

  async function openPalette() {
    // From the grok.com pane, showing the pane again gives focus back by itself.
    const focused = document.activeElement;
    paletteReturn = !fromChatPane() && focused instanceof HTMLElement && focused !== document.body ? focused : null;
    paletteOpen = true;
    await focusUi();
  }

  async function closePalette() {
    paletteOpen = false;
    await tick();
    const target = paletteReturn;
    paletteReturn = null;
    if (!target?.isConnected) return;
    if (view === "chat") await focusUi();
    target.focus();
  }

  async function runFromPalette(command: () => void | Promise<void>) {
    await closePalette();
    await command();
  }

  /** Open a Settings page, and focus one setting on it once the page is there. */
  async function openSettingsAt(page: Parameters<typeof goToSettings>[0], setting: string | null) {
    goToSettings(page);
    openSettings();
    await focusUi();
    if (!setting) return;
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise((done) => setTimeout(done, 60));
      const row = document.querySelector<HTMLElement>(`[data-setting="${CSS.escape(setting)}"]`);
      if (!row) continue;
      // A row under Troubleshooting is hidden until that is open.
      row.closest("details")?.setAttribute("open", "");
      const usable = "button:not([disabled]), input:not([disabled]), textarea:not([disabled]), summary";
      (row.matches(usable) ? row : row.querySelector<HTMLElement>(usable))?.focus();
      row.scrollIntoView({ block: "nearest" });
      return;
    }
  }

  async function focusUi() {
    try {
      await invoke("shortcuts_focus_ui");
    } catch {
      // Already the focused webview, or outside the shell.
    }
  }

  // Find follows the pane it was opened on.
  $effect(() => {
    const next = view === "chat" ? "chat" : "app";
    if (findOpen && next !== findTarget) findOpen = false;
  });

  onMount(() => {
    setShortcutHandler((id) => {
      void run(id);
    });
    setCommandRunner((id) => {
      void run(id);
    });
    void initShortcuts();
    const stopPalette = registerBuiltinCommands({ run: (id) => run(id, true), activate, openSettings: openSettingsAt });
    const stopSession = registerSessionCommands({
      showChanges: async () => {
        view = "terminal";
        openReview();
        await focusUi();
      },
      showPlan,
      handoff: async (id, agent) => {
        view = "terminal";
        await focusUi();
        await handToAgent(id, agent);
      },
    });
    const stopSplit = [
      onBeside((id) => void showBeside(id)),
      registerSplitCommands({
        split: () => split,
        beside: showBeside,
        close: () => closePane(split?.focus === 0 ? 1 : 0),
      }),
    ];
    void initExtensions();
    void (async () => {
      await fetchAccountUsage(false);
      await initSchedules();
    })();
    const stopUsage = onUsageMode((mode) => {
      usageMode = mode;
    });
    const stopAgentUsage = onAgentUsagePrefs((next) => (agentPrefs = next));
    startUpdates();
    const stop = watch(() => {
      const next = snapshot();
      sessions = next.sessions;
      activeId = next.activeId;
      permissions = next.permissions;
      acceptAll = next.acceptAll;
      followSessions(next.loaded);
    });
    const stopOrg = watchOrg(() => {
      orgItems = orgSnapshot().items;
    });
    const stopTalk = watchMessaging(() => (talk = messaging()));
    void initTerminal();
    if (zoom !== 1) void applyZoom(zoom);
    return () => {
      stop();
      stopOrg();
      stopUsage();
      stopAgentUsage();
      stopTalk();
      stopPalette();
      stopSession();
      stopSplit.forEach((stopOne) => stopOne());
    };
  });

  function openSettings() {
    if (view === "settings") return;
    back = view;
    view = "settings";
  }

  function toggleSettings() {
    if (view === "settings") view = back;
    else openSettings();
  }

  // F-037: #settings/<page> links.
  onMount(() => watchSettingsHash(openSettings));

  async function stepSession(dir: number) {
    if (sessions.length === 0) {
      await newSession({ placeholder: true });
      return;
    }
    const current = sessions.findIndex((session) => session.id === activeId);
    const start = current < 0 ? (dir > 0 ? -1 : 0) : current;
    const next = sessions[(start + dir + sessions.length) % sessions.length];
    if (next) openSession(next.id);
  }

  /**
   * #165: the active session's composer takes the keyboard. The UI webview gets native focus
   * first (from the grok.com pane typing would go nowhere), and a composer that is not there
   * or not enabled yet is focused once it is, unless the person clicks or moves on first.
   */
  async function focusComposer(): Promise<boolean> {
    await focusUi();
    await tick();
    return focusWhenReady({ find: () => document.getElementById("gd-terminal-composer") });
  }

  async function activate(target: Target, focus: boolean) {
    if (target.type === "chat") {
      view = "chat";
      if (focus) await claimChatFocus()();
      return;
    }
    if (target.type === "terminal") {
      view = "terminal";
      if (focus) {
        if (!activeId && sessions[0]) openSession(sessions[0].id);
        else if (!activeId) await newSession({ placeholder: true });
        await focusComposer();
      }
      return;
    }
    if (target.type === "agent-settings") {
      goToSettings("terminal");
      openSettings();
      await focusUi();
      return;
    }
    if (target.type === "new") {
      view = "terminal";
      await newSession({ agent: target.agent });
      if (focus) await focusComposer();
      return;
    }
    if (target.type === "chat-item") {
      view = "chat";
      const land = focus ? claimChatFocus() : null;
      await openChat(target.url);
      await land?.();
      return;
    }
    if (target.type === "grok-url") {
      view = "chat";
      const land = focus ? claimChatFocus() : null;
      try {
        await invoke("history_open", { url: target.url });
      } catch {
        // The row stays. Show grok.com sidebar is still in the footer.
      }
      await land?.();
      return;
    }
    if (target.type === "grok-click") {
      view = "chat";
      const land = focus ? claimChatFocus() : null;
      try {
        if (target.bot) await openBot(target.bot);
        else await invoke("history_click", { index: target.index });
      } catch {
        const current = loadChatLayout();
        commitChatLayout({ ...current, hideSidebar: false });
        return;
      }
      await land?.();
      return;
    }
    if (target.type === "show-grok") {
      const current = loadChatLayout();
      commitChatLayout({ ...current, hideSidebar: false });
      return;
    }
    if (target.type !== "session") return;
    view = "terminal";
    openSession(target.id);
    if (focus) await focusComposer();
  }

  async function openShortcutList() {
    goToSettings("shortcuts");
    openSettings();
    await focusUi();
  }

  async function stepChats(dir: -1 | 1, focus: boolean) {
    const rows = buildRows(composeSidebar(orgSnapshot(), historySnapshot(), ""), {
      ...defaultFlags(),
      chatsMore: true,
      historyClosed: [],
    });
    const target = stepChat(rows, view === "chat" ? activeChatUrl() : "", dir);
    if (target) await activate(target, focus);
    else flash(dir > 0 ? "Already at the last chat in the sidebar" : "Already at the first chat in the sidebar");
  }

  async function openFind() {
    findTarget = view === "chat" ? "chat" : "app";
    if (findOpen) {
      await focusUi();
      findBar?.focus();
      return;
    }
    findOpen = true;
    await focusUi();
    // #165: the bar focuses itself on mount; again once this webview has the keyboard.
    await tick();
    findBar?.focus();
  }

  async function setZoom(dir: -1 | 0 | 1) {
    zoom = stepZoom(zoom, dir);
    await applyZoom(zoom);
    flash(zoomLabel(zoom));
  }

  // F-066: Esc in the sidebar goes back to what is on screen.
  async function leaveSidebar() {
    (document.activeElement as HTMLElement | null)?.blur();
    if (view === "chat") {
      try {
        await invoke("chat_focus_composer");
      } catch {
        // Outside the shell there is no page to focus.
      }
    } else if (view === "terminal") {
      await focusComposer();
    } else {
      document.querySelector<HTMLElement>(".pages [aria-current='page']")?.focus();
    }
  }

  async function run(id: string, fromPalette = false) {
    // Read before any await. Esc from the grok.com pane always goes to the sidebar,
    // even though a row is still this document's active element.
    const leaving = id === "sidebar.focus" && !fromChatPane() && sidebarHasFocus() && !document.querySelector(".sidebar [role='menu']");
    if (id === "palette.open") {
      await (paletteOpen ? closePalette() : openPalette());
      return;
    }
    cancelChatFocus();
    // A shortcut pressed over the palette closes it and does its job.
    if (paletteOpen) await closePalette();
    if (id === "help.shortcuts") {
      await openShortcutList();
      return;
    }
    if (id === "chat.prev" || id === "chat.next") {
      // Sidebar order: previous is the chat above, next the one below.
      await stepChats(id === "chat.next" ? 1 : -1, fromPalette);
      return;
    }
    if (id === "chat.focusInput") {
      if (view === "terminal") {
        await focusComposer();
        return;
      }
      view = "chat";
      await tick();
      try {
        await invoke("chat_focus_composer");
      } catch {
        // Focus stays where it was.
      }
      return;
    }
    if (id === "chat.searchGrok") {
      view = "chat";
      await tick();
      // Give the page the keyboard first, so its search box takes the typing.
      try {
        await invoke("chat_focus_composer");
      } catch {
        // Focus stays where it was.
      }
      let outcome = "missing";
      try {
        outcome = await invoke<string>("history_native_search");
      } catch {
        // Outside the shell, or the page is not grok.com.
      }
      if (outcome === "missing") flash("grok.com's search isn't available on this page");
      return;
    }
    if (id === "chat.find") {
      await openFind();
      return;
    }
    if (id === "chat.reload" || id === "chat.reloadKey") {
      view = "chat";
      await reloadChat();
      return;
    }
    if (id === "chat.copyAnswer" || id === "chat.copyCode") {
      flash(await copyLast(id === "chat.copyAnswer" ? "answer" : "code"));
      return;
    }
    if (id === "chat.sendToSession") {
      await openHandoff("answer");
      return;
    }
    if (id === "view.zoomIn" || id === "view.zoomOut" || id === "view.zoomReset") {
      await setZoom(id === "view.zoomIn" ? 1 : id === "view.zoomOut" ? -1 : 0);
      return;
    }
    if (id === "chat.new") {
      // Same as the sidebar's New chat: it opens in the existing chat pane, never a new window.
      const target = linkTarget(fixedLinks(historySnapshot().entries).newChat);
      if (target) await activate(target, true);
      return;
    }
    if (id === "view.chat") {
      view = "chat";
      if (fromPalette) await claimChatFocus()();
      return;
    }
    if (id === "view.terminal") {
      view = "terminal";
      if (activeId) await focusComposer();
      return;
    }
    if (id === "view.settings") {
      toggleSettings();
      return;
    }
    if (id === "sidebar.toggle") {
      collapsed = !collapsed;
      return;
    }
    if (id === "sidebar.grok") {
      const current = loadChatLayout();
      commitChatLayout({ ...current, hideSidebar: !current.hideSidebar });
      return;
    }
    if (id === "sidebar.focus") {
      if (leaving) {
        await leaveSidebar();
        return;
      }
      collapsed = false;
      try {
        await invoke("shortcuts_focus_ui");
      } catch {
        // DOM focus still runs when this webview is already focused.
      }
      await tick();
      focusSidebar();
      return;
    }
    if (id.startsWith("sidebar.")) {
      if (collapsed) {
        collapsed = false;
        await tick();
      }
      sidebarCommand(id);
      return;
    }
    if (id === "terminal.new") {
      handoff = null;
      view = "terminal";
      await newSession();
      await focusComposer();
      return;
    }
    if (id === "terminal.next" || id === "terminal.prev") {
      view = "terminal";
      await stepSession(id === "terminal.next" ? 1 : -1);
      await focusComposer();
      return;
    }
    if (id === "terminal.focus") {
      view = "terminal";
      if (!activeId) await newSession({ placeholder: true });
      await focusComposer();
      return;
    }
    if (id === "theme.cycle") {
      cycleTheme();
      return;
    }
    if (id === "usage.toggle") {
      toggleUsage();
      return;
    }
    if (id === "hub.stopAll") {
      void stopAll();
      return;
    }
    if (id === "schedule.pause") {
      void toggleScheduledPause();
      return;
    }
    const extra = pluginCommand(id);
    if (!extra) return;
    if (extra.kind === "registry") {
      if (extra.actionId && extra.actionId !== id) await run(extra.actionId, fromPalette);
      return;
    }
    view = "terminal";
    await runFixedPrompt(extra.prompt);
  }

  const nameOf = (session: Session) => orgItems.find((item) => item.id === session.id)?.customTitle ?? sessionName(session);
  const active = $derived(sessions.find((session) => session.id === activeId) ?? null);
  // Both panes of a split, or just the active session.
  const panes = $derived.by(() => {
    const found = split?.ids.map((id) => sessions.find((session) => session.id === id));
    return found?.every((session) => !!session) ? (found as Session[]) : [active];
  });

  // WebKitGTK opens its own Back/Forward/Stop/Reload menu on right-click, which does not belong in a
  // desktop app (Reload would restart the UI). Suppress it unless a row's own menu already did, or the
  // click is in a text field or on selected text, where the native editing/copy menu is useful.
  function onNativeMenu(event: MouseEvent) {
    if (event.defaultPrevented) return;
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only']")) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim() !== "") return;
    event.preventDefault();
  }
</script>

<svelte:window onkeydown={onDomKey} oncontextmenu={onNativeMenu} />

{#snippet terminalPane(shown: Session | null, focused: boolean, onclosepane: (() => void) | undefined)}
  {#if TerminalView}
    <!-- The header shows the same name as the sidebar row, including a local rename. -->
    <TerminalView
      session={shown}
      name={shown ? nameOf(shown) : ""}
      {focused}
      {onclosepane}
      permission={shown ? permissions[shown.id] ?? null : null}
      acceptAll={shown ? !!acceptAll[shown.id] : false}
      onacceptall={(on) => shown && setAcceptAll(shown.id, on)}
      asks={talk.asks.filter((ask) => ask.to.id === shown?.id)}
      queued={shown ? talk.queued[shown.id] ?? 0 : 0}
      held={shown ? talk.next.includes(shown.id) : false}
      onsend={(text, fromChat) => (shown ? sendPrompt(shown.id, text, fromChat) : false)}
      onsendchat={(text) => void sendToChat(text)}
      onstop={() => shown && stopTurn(shown.id)}
      onconfig={(configId, value) => shown && void setConfig(shown.id, configId, value)}
      onend={() => shown && void endSession(shown.id)}
      onanswer={(optionId) => shown && answerPermission(shown.id, optionId)}
      oncwd={(cwd) => shown && setCwd(shown.id, cwd)}
      onnew={(agent, folder) => { void newSession({ agent, folder }).then(() => focusComposer()); }}
      onhandoff={(agent) => { if (shown) void handToAgent(shown.id, agent); }}
      onagentsettings={() => { void activate({ type: "agent-settings" }, false); }}
      oninstall={(agent) => { void installAgent(agent, shown); }}
      oncontinue={() => shown && void continueSession(shown.id).then(() => focusComposer())}
      onresume={() => { if (shown) { openSession(shown.id); void focusComposer(); } }}
    />
  {/if}
{/snippet}

<div class="shell">
  <Sidebar
    bind:collapsed
    bind:view
    usage={usage === "pill" ? null : usage}
    onusagetip={(text) => (usageTip = text)}
    {activeId}
    ontogglesettings={toggleSettings}
    onsearch={() => { void run("palette.open"); }}
    onactivate={(target, focus) => { void activate(target, focus); }}
  />
  <main class="main">
    {#if usage === "pill" || agentTop}
      <div class="titlestrip">
        <div class="slot left">
          {#if agentTop && agentPrefs.align === "left"}<AgentUsageReadout align="left" place="down" bind:open={agentUsageOpen} />{/if}
        </div>
        <div class="slot center">
          {#if agentTop && agentPrefs.align === "center"}<AgentUsageReadout align="center" place="down" bind:open={agentUsageOpen} />{/if}
        </div>
        <div class="slot right">
          {#if agentTop && agentPrefs.align === "right"}<AgentUsageReadout align="right" place="down" bind:open={agentUsageOpen} />{/if}
          {#if usage === "pill"}<UsageMeter variant="pill" />{/if}
        </div>
      </div>
    {/if}
    <HubBar />
    {#if findOpen}
      <FindBar bind:this={findBar} target={findTarget} onclose={() => (findOpen = false)} />
    {/if}
    {#if view === "settings" || view === "terminal"}
      <div class="zoomed" style:zoom={zoom === 1 ? null : String(zoom)}>
    {#if view === "settings"}
      {#if SettingsView}
        <SettingsView onclose={() => (view = back)} onchat={() => (view = "chat")} />
      {/if}
    {:else if TerminalView}
      <TerminalPanes
        sessions={panes}
        focus={split?.focus ?? 0}
        {ratio}
        pane={terminalPane}
        onfocuspane={focusPane}
        onclosepane={(index) => void closePane(index)}
        onratio={(value) => saveRatio((ratio = value))}
      />
    {/if}
      </div>
    {:else}
      {#if handoff}
        {#key handoff.n}
          <SendToSession
            sessions={targets(sessions, nameOf)}
            {activeId}
            start={handoff.start}
            ondraft={chatToDraft}
            onsend={chatSendNow}
            onclose={() => (handoff = null)}
          />
        {/key}
      {/if}
      <ChatView covered={paletteOpen || agentUsageOpen} />
    {/if}
    <Toast
      {view}
      {activeId}
      nameOf={(id) => {
        const session = snapshot().sessions.find((item) => item.id === id);
        return session ? nameOf(session) : "";
      }}
      onopen={(id) => void showSession(id)}
    />
    <StatusLine
      agent={agentBottom ? { align: agentPrefs.align } : null}
      bind:agentOpen={agentUsageOpen}
      sessionId={view === "terminal" ? active?.acpSessionId ?? null : null}
      tip={flashText || (collapsed ? usageTip : "")}
      action={view === "chat" && !handoff && sessions.length
        ? { label: "Send to session…", title: "Send chat text to a Terminal session", run: () => void openHandoff("auto") }
        : null}
    />
  </main>
</div>

{#if paletteOpen}
  <CommandPalette onclose={() => void closePalette()} onrun={(command) => void runFromPalette(command)} />
{/if}

<style>
  .shell { display: flex; height: 100%; }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .zoomed { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .titlestrip {
    height: var(--title-strip-height);
    flex: none;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 8px;
    padding: 0 12px;
    background: var(--canvas);
    border-bottom: 1px solid var(--border);
  }
  .titlestrip .slot { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .titlestrip .slot.center { justify-content: center; }
  .titlestrip .slot.right { justify-content: flex-end; }
</style>
