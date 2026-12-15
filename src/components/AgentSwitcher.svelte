<script lang="ts">
  // F-064: the header's agent button and its menu. One ACP session is one agent,
  // so the choices are a new session, or a handoff to a new one.
  import { onMount, tick } from "svelte";
  import AgentBadge from "./AgentBadge.svelte";
  import Icon from "./Icon.svelte";
  import { agentName, agentsSnapshot, refreshAgents, watchAgents, type AgentInfo } from "../lib/agents";
  import { copyText, installPrompt } from "../lib/agentInstall";

  let {
    agentId,
    running = false,
    busy = false,
    canHandoff = false,
    onnew,
    onhandoff,
    onsettings,
    oninstall = () => {},
  }: {
    agentId: string;
    /** The session has a live agent process. */
    running?: boolean;
    /** A turn is in progress; handoff waits for it. */
    busy?: boolean;
    /** There is something in the transcript to hand over. */
    canHandoff?: boolean;
    onnew: (agentId: string) => void;
    onhandoff: (agentId: string) => void;
    onsettings: () => void;
    /** F-076: send the install prompt for a missing agent to this session's agent, or the default one. */
    oninstall?: (agentId: string) => void;
  } = $props();

  let registry = $state(agentsSnapshot());
  let open = $state(false);
  let menu = $state<HTMLDivElement>();
  let trigger = $state<HTMLButtonElement>();
  /** The agent whose install prompt was just copied. */
  let copied = $state("");
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  async function copyInstall(agent: AgentInfo) {
    if (!(await copyText(installPrompt(agent)))) return;
    copied = agent.id;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (copied = ""), 1500);
  }

  onMount(() => watchAgents(() => (registry = agentsSnapshot())));

  const label = $derived(registry.agents.find((agent) => agent.id === agentId)?.name ?? agentName(agentId));
  // The current agent first; others that are on, or waiting for approval.
  // Ones you can pick come before ones you would have to install.
  const others = $derived(
    registry.agents
      .filter((agent) => agent.id !== agentId && (agent.enabled || !agent.approved))
      .sort((a, b) => Number(usable(b)) - Number(usable(a))),
  );

  function usable(agent: AgentInfo): boolean {
    return agent.approved && agent.found;
  }

  function items(): HTMLButtonElement[] {
    return [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
  }

  function close(refocus = false) {
    open = false;
    if (refocus) trigger?.focus();
  }

  async function toggle() {
    if (open) {
      close();
      return;
    }
    open = true;
    await refreshAgents();
    await tick();
    // F-065: in the right-hand pane the menu would run past the window.
    const over = menu ? menu.getBoundingClientRect().right - (window.innerWidth - 8) : 0;
    if (menu && over > 0) menu.style.left = `${-over}px`;
    items()[0]?.focus();
  }

  function run(action: () => void) {
    close();
    action();
  }

  function onKey(event: KeyboardEvent) {
    // The menu's keys are its own: no app shortcut behind it.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    }
    // Tab walks the buttons inside the menu, like the arrows; Esc leaves.
    const step =
      event.key === "Tab" ? (event.shiftKey ? -1 : 1) : ["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : ["ArrowUp", "ArrowLeft"].includes(event.key) ? -1 : 0;
    const all = items();
    if (!step || all.length === 0) return;
    event.preventDefault();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    all[at < 0 ? 0 : (at + step + all.length) % all.length].focus();
  }

  function outside(event: MouseEvent) {
    if (open && event.target instanceof Node && !menu?.contains(event.target) && !trigger?.contains(event.target)) close();
  }
</script>

<svelte:window onmousedown={outside} />

<span class="switcher">
  <button
    type="button"
    class="trigger"
    bind:this={trigger}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-label="Agent: {label}"
    onclick={() => void toggle()}
  >
    <AgentBadge id={agentId} name={label} />{label}<Icon name="chevron" size={14} />
  </button>
  {#if open}
    <div class="menu" bind:this={menu} role="menu" tabindex="-1" aria-label="Agent for this session" onkeydown={onKey}>
      <p class="title">Agent for this session</p>
      <div class="row current">
        <AgentBadge id={agentId} name={label} />
        <span class="name">{label}</span>
        <span class="why">{running ? "Running in this session" : "This session's agent"}</span>
        <span class="tick" role="img" aria-label="Current agent">✓</span>
      </div>
      <div class="list" role="none">
      {#each others as agent (agent.id)}
        <div class="row" class:off={!usable(agent)} role="group" aria-label={agent.name}>
          <AgentBadge id={agent.id} name={agent.name} />
          <span class="name">{agent.name}</span>
          {#if !agent.approved}
            <span class="why">Needs your approval in Settings</span>
          {:else if !agent.found}
            <span class="why">
              Not found
              <span class="hint">{agent.problem || agent.install || `${agent.command} is not on PATH`}</span>
            </span>
            <span class="actions below">
              <button type="button" role="menuitem" class="act" onclick={() => run(() => oninstall(agent.id))}>Install</button>
              <button type="button" role="menuitem" class="act" onclick={() => void copyInstall(agent)}>{copied === agent.id ? "Copied" : "Copy install prompt"}</button>
            </span>
          {:else}
            <span class="why">{agent.id === registry.default ? "Found · default" : "Found"}</span>
            <span class="actions">
              <button type="button" role="menuitem" class="act" onclick={() => run(() => onnew(agent.id))}>New session</button>
              {#if canHandoff}
                <button type="button" role="menuitem" class="act" disabled={busy} onclick={() => run(() => onhandoff(agent.id))}>Hand off</button>
              {/if}
            </span>
          {/if}
        </div>
      {/each}
      </div>
      {#if canHandoff}
        <p class="info">
          <Icon name="info" size={16} />
          {busy
            ? "Hand off when it finishes."
            : "Hand off starts a new session in this folder with a summary and the list of changed files. This session stays as it is."}
        </p>
      {/if}
      <button type="button" role="menuitem" class="foot" onclick={() => run(onsettings)}><Icon name="gear" size={16} />Agent settings…</button>
    </div>
  {/if}
</span>

<style>
  .switcher { position: relative; flex: none; }
  button { font: inherit; cursor: pointer; color: var(--ink); background: none; }
  button:disabled { color: var(--ink-tertiary); cursor: default; }
  button:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .trigger {
    display: flex; align-items: center; gap: 6px; padding: 3px 8px; white-space: nowrap;
    border: 1px solid var(--border); border-radius: var(--radius-control);
    font-size: 12px; line-height: 16px; color: var(--ink-secondary);
  }
  .trigger:hover, .trigger[aria-expanded="true"] { color: var(--ink); border-color: var(--border-strong); }
  .menu {
    position: absolute; z-index: 6; top: calc(100% + 4px); left: 0; box-sizing: border-box;
    width: min(430px, 80vw); max-height: min(520px, calc(100vh - 140px)); display: flex; flex-direction: column; padding: 4px;
    background: var(--elevated); border: 1px solid var(--border-strong); border-radius: var(--radius-control);
  }
  .list { min-height: 0; overflow-y: auto; }
  .menu > :not(.list) { flex: none; }
  .title { margin: 0; padding: 6px 8px; font-size: 12px; font-weight: 650; line-height: 16px; color: var(--ink-tertiary); }
  .row {
    display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; column-gap: 8px;
    padding: 5px 8px; border-radius: 6px;
  }
  .row.current, .row:not(.off):hover, .row:focus-within { background: var(--pane); }
  .row > :global(.badge) { grid-row: 1 / 3; }
  .name { grid-column: 2; font-size: 14px; line-height: 20px; }
  .why { grid-column: 2; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); overflow-wrap: anywhere; }
  .off .name { color: var(--ink-tertiary); }
  .hint { display: block; user-select: text; }
  .tick { grid-column: 3; grid-row: 1 / 3; color: var(--ink-secondary); }
  .actions { grid-column: 3; grid-row: 1 / 3; display: flex; gap: 8px; }
  .actions.below { grid-column: 2 / 4; grid-row: 3; margin-top: 4px; }
  .act { padding: 2px 10px; font-size: 12px; line-height: 16px; border: 1px solid var(--border); border-radius: var(--radius-control); }
  .act:not(:disabled):hover { border-color: var(--border-strong); }
  .info, .foot { display: flex; align-items: center; gap: 8px; border-top: 1px solid var(--border); }
  .info { margin: 4px 0 0; padding: 8px; font-size: 12px; line-height: 16px; color: var(--ink-secondary); }
  .foot { width: 100%; padding: 8px; border-width: 1px 0 0; font-size: 14px; line-height: 20px; text-align: left; color: var(--ink-secondary); }
  .foot:hover { color: var(--ink); background: var(--pane); }
</style>
