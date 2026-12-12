<script lang="ts">
  // F-058: says when a session you are not looking at needs you or has finished.
  // At most two toasts here; an OS notification too while the window is away.
  import { invoke } from "@tauri-apps/api/core";
  import { listen } from "@tauri-apps/api/event";
  import { onMount, untrack } from "svelte";
  import AgentBadge from "./AgentBadge.svelte";
  import Icon from "./Icon.svelte";
  import StatusMark from "./StatusMark.svelte";
  import { agentName } from "../lib/agents";
  import { askText, messaging, watchMessaging } from "../lib/terminal/messaging";
  import {
    NOTIFY_LABEL,
    evaluate,
    firstLine,
    isMuted,
    noticeLine,
    notifyOn,
    setMuted,
    watchNotifyPrefs,
    type Memory,
    type NotifyEvent,
    type NotifyKind,
  } from "../lib/terminal/notify";
  import { answerPermission, snapshot, watch } from "../lib/terminal/runtime";
  import { statusOf } from "../lib/terminal/status";

  const SHOW_MS = 6000;
  const MOST = 2;

  let {
    view,
    activeId,
    nameOf,
    onopen,
  }: {
    view: "chat" | "terminal" | "settings";
    activeId: string | null;
    nameOf: (id: string) => string;
    onopen: (id: string) => void;
  } = $props();

  interface Toast {
    n: number;
    id: string;
    kind: NotifyKind;
    key: string;
    agentId: string;
    name: string;
    line: string;
    /** The agent's own allow_once option, when this is its permission. */
    allow: string | null;
  }

  let toasts = $state<Toast[]>([]);
  let memory: Memory = new Map();
  let count = 0;

  // Not reactive: a timer per toast, stopped while the pointer or the keyboard is on it.
  const timers = new Map<number, { left: number; since: number; handle: number }>();

  function run(n: number) {
    const timer = timers.get(n);
    if (!timer || timer.handle) return;
    timer.since = Date.now();
    timer.handle = window.setTimeout(() => drop((toast) => toast.n === n), timer.left);
  }

  function hold(n: number) {
    const timer = timers.get(n);
    if (!timer?.handle) return;
    window.clearTimeout(timer.handle);
    timer.handle = 0;
    timer.left = Math.max(1000, timer.left - (Date.now() - timer.since));
  }

  function forget(n: number) {
    window.clearTimeout(timers.get(n)?.handle);
    timers.delete(n);
  }

  function drop(gone: (toast: Toast) => boolean) {
    const out = toasts.filter(gone);
    if (!out.length) return;
    for (const toast of out) forget(toast.n);
    toasts = toasts.filter((toast) => !out.includes(toast));
  }

  function pendingOf(id: string): string[] {
    const permission = snapshot().permissions[id];
    const asks = messaging().asks.filter((ask) => ask.to.id === id).map((ask) => `a:${ask.id}`);
    return permission ? [`p:${permission.rpcId}`, ...asks] : asks;
  }

  const inView = (id: string) => view === "terminal" && activeId === id;

  async function windowActive(): Promise<boolean> {
    try {
      return await invoke<boolean>("notify_window_active");
    } catch {
      return document.hasFocus();
    }
  }

  async function announce(event: NotifyEvent) {
    if (!notifyOn() || isMuted(event.id)) return;
    const active = await windowActive();
    // Things may have moved on while asking.
    const { sessions, permissions } = snapshot();
    const session = sessions.find((item) => item.id === event.id);
    if (!session || (active && inView(event.id))) return;
    if (event.key && !pendingOf(event.id).includes(event.key)) return;
    const permission = permissions[event.id];
    const own = !!permission && event.key === `p:${permission.rpcId}`;
    const ask = messaging().asks.find((item) => `a:${item.id}` === event.key);
    const question = own ? permission.title : ask ? askText(ask) : "";
    const toast: Toast = {
      n: ++count,
      id: event.id,
      kind: event.kind,
      key: event.key,
      agentId: session.agentId,
      // A title can come from the first prompt, so it is scrubbed like any other text.
      name: firstLine(nameOf(event.id)) || "Session",
      line: noticeLine(event.kind, session, question),
      allow: own ? (permission.options.find((option) => option.kind === "allow_once")?.optionId ?? null) : null,
    };
    drop((other) => other.id === toast.id);
    drop((other) => toasts.indexOf(other) <= toasts.length - MOST);
    toasts = [...toasts, toast];
    timers.set(toast.n, { left: SHOW_MS, since: 0, handle: 0 });
    run(toast.n);
    if (!active) {
      const body = `${agentName(toast.agentId)} · ${NOTIFY_LABEL[toast.kind]}: ${toast.line}`;
      void invoke("notify_os", { session: toast.id, title: toast.name, body }).catch(() => {});
    }
  }

  function check() {
    const { sessions, permissions, loaded } = snapshot();
    if (!loaded) return;
    const subjects = sessions.map((session) => {
      const pending = pendingOf(session.id);
      const status = statusOf(session, { permission: !!permissions[session.id], ask: pending.some((key) => key.startsWith("a:")) });
      return { id: session.id, phase: session.phase, status, pending };
    });
    const result = evaluate(memory, subjects);
    memory = result.memory;
    // Answered or deleted: the toast has nothing left to say.
    drop((toast) => !memory.has(toast.id) || (!!toast.key && !memory.get(toast.id)!.pending.includes(toast.key)));
    for (const event of result.events) void announce(event);
  }

  async function seen() {
    const id = activeId;
    if (!id || !inView(id) || !toasts.some((toast) => toast.id === id)) return;
    if (await windowActive()) drop((toast) => toast.id === id);
  }

  // A session that comes into view needs no toast.
  $effect(() => {
    view;
    activeId;
    untrack(() => void seen());
  });

  function open(id: string) {
    drop((toast) => toast.id === id);
    onopen(id);
  }

  function allowOnce(toast: Toast) {
    // Only the question the toast showed.
    if (toast.allow && pendingOf(toast.id).includes(toast.key)) answerPermission(toast.id, toast.allow);
    drop((other) => other.n === toast.n);
  }

  function mute(id: string) {
    setMuted(id, true);
  }

  onMount(() => {
    check();
    const stopRuntime = watch(check);
    const stopMessaging = watchMessaging(check);
    const stopPrefs = watchNotifyPrefs(() => drop((toast) => !notifyOn() || isMuted(toast.id)));
    let unlisten: (() => void) | null = null;
    let gone = false;
    // A click on the OS notification. Rust has already raised the window.
    void listen<string>("notify-open", (event) => {
      if (snapshot().sessions.some((session) => session.id === event.payload)) open(event.payload);
    })
      .then((stop) => {
        if (gone) stop();
        else unlisten = stop;
      })
      .catch(() => {});
    return () => {
      gone = true;
      unlisten?.();
      stopRuntime();
      stopMessaging();
      stopPrefs();
      for (const n of [...timers.keys()]) forget(n);
    };
  });
</script>

<svelte:window onfocus={() => void seen()} />

<!-- The grok.com pane draws above the app, so in Chat the toasts take their own row under it. -->
<div class="toasts" class:docked={view === "chat"} aria-live="polite">
  {#each toasts as toast (toast.n)}
    <div
      class="toast"
      role="group"
      aria-label="{toast.name}: {NOTIFY_LABEL[toast.kind]}"
      onpointerenter={() => hold(toast.n)}
      onpointerleave={() => run(toast.n)}
      onfocusin={() => hold(toast.n)}
      onfocusout={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) run(toast.n);
      }}
    >
      <div class="head">
        <AgentBadge id={toast.agentId} />
        <span class="name">{toast.name}</span>
        <span class="state" data-kind={toast.kind}><StatusMark status={toast.kind} decorative />{NOTIFY_LABEL[toast.kind]}</span>
        <button type="button" class="x" aria-label="Dismiss" onclick={() => drop((other) => other.n === toast.n)}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <p class="line">{toast.line}</p>
      <div class="actions">
        <button type="button" class="primary" onclick={() => open(toast.id)}>Open session</button>
        {#if toast.allow}
          <button type="button" class="ghost" onclick={() => allowOnce(toast)}>Allow once</button>
        {/if}
        <button type="button" class="mute" onclick={() => mute(toast.id)}>Mute</button>
      </div>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed; right: 20px; bottom: 32px; z-index: 20;
    width: min(380px, calc(100vw - 40px)); display: flex; flex-direction: column; gap: 8px;
  }
  .toasts.docked { position: static; flex: none; align-self: flex-end; margin-right: 12px; }
  .toasts.docked:not(:empty) { padding: 8px 0; }
  .toast {
    box-sizing: border-box; padding: 12px 14px; color: var(--ink);
    background: var(--elevated); border: 1px solid var(--border-strong); border-radius: var(--radius-control);
  }
  .head { display: flex; align-items: center; gap: 8px; }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 650; line-height: 16px; }
  .state { flex: none; display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 525; line-height: 16px; }
  .state[data-kind="needs"] { color: var(--warn); }
  .state[data-kind="done"] { color: var(--success); }
  .state[data-kind="error"] { color: var(--danger); }
  .line {
    margin: 8px 0 10px; font-size: 14px; line-height: 20px; overflow-wrap: anywhere;
    display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  }
  .actions { display: flex; align-items: center; gap: 8px; }
  button { font: inherit; font-size: 13px; font-weight: 525; line-height: 18px; cursor: pointer; border-radius: var(--radius-control); }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .primary { padding: 4px 10px; background: var(--ink); color: var(--canvas); border: 1px solid var(--ink); }
  .ghost { padding: 4px 10px; background: none; color: var(--ink); border: 1px solid var(--border-strong); }
  .mute, .x { background: none; border: 0; color: var(--ink-tertiary); padding: 2px 4px; }
  .mute { margin-left: auto; }
  .mute:hover, .x:hover { color: var(--ink); }
</style>
