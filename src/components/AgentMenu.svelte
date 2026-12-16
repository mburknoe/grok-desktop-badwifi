<script lang="ts">
  // F-040: the New session menu. Agents that are off are left out; missing ones are
  // greyed with their install hint. Nothing is installed from here.
  import { onMount, tick } from "svelte";
  import AgentBadge from "./AgentBadge.svelte";
  import { agentsSnapshot, refreshAgents, watchAgents, type AgentInfo } from "../lib/agents";

  let {
    x,
    y,
    inSidebar = false,
    onpick,
    onsettings,
    onclose,
  }: {
    x: number;
    y: number;
    /** The chat WebView covers everything right of the sidebar, so the menu must fit in it. */
    inSidebar?: boolean;
    onpick: (agentId: string) => void;
    onsettings: () => void;
    /** `refocus`: closed from the keyboard, so focus should go back to the opener. */
    onclose: (refocus: boolean) => void;
  } = $props();

  let registry = $state(agentsSnapshot());
  let el = $state<HTMLDivElement>();
  // An unapproved manifest is not "enabled" yet, but it should be findable.
  const listed = $derived(registry.agents.filter((agent) => agent.enabled || !agent.approved));

  function usable(agent: AgentInfo): boolean {
    return agent.approved && agent.found;
  }

  function note(agent: AgentInfo): string {
    if (!agent.approved) return "Needs your approval in Settings";
    if (agent.found) return "";
    return agent.problem || (agent.install ? `Install: ${agent.install}` : `${agent.command} is not on PATH`);
  }

  function items(): HTMLButtonElement[] {
    return [...(el?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
  }

  onMount(() => {
    const stop = watchAgents(() => (registry = agentsSnapshot()));
    void refreshAgents()
      .then(tick)
      .then(() => items()[0]?.focus());
    const outside = (event: MouseEvent) => {
      if (event.target instanceof Node && !el?.contains(event.target)) onclose(false);
    };
    window.addEventListener("mousedown", outside);
    return () => {
      stop();
      window.removeEventListener("mousedown", outside);
    };
  });

  function onKey(event: KeyboardEvent) {
    // The menu's keys are its own: no app shortcut or sidebar move behind it.
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      onclose(true);
      return;
    }
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step || all.length === 0) return;
    event.preventDefault();
    all[(at + step + all.length) % all.length].focus();
  }
</script>

<div
  class="agentmenu"
  bind:this={el}
  role="menu"
  tabindex="-1"
  aria-label="New session with"
  style:left="{x}px"
  style:top="{y}px"
  style:width={inSidebar ? "min(300px, calc(var(--sidebar-width) - 16px))" : "300px"}
  style:max-height="calc(100vh - {y}px - 8px)"
  onkeydown={onKey}
>
  {#each listed as agent (agent.id)}
    <button
      type="button"
      role="menuitem"
      aria-disabled={!usable(agent)}
      onclick={() => {
        if (usable(agent)) onpick(agent.id);
        else if (!agent.approved) onsettings();
      }}
    >
      <AgentBadge id={agent.id} name={agent.name} />
      <span class="name">{agent.name}</span>
      <span class="state">{!agent.approved ? "Not approved" : agent.found ? (agent.id === registry.default ? "Default" : "Found") : "Not found"}</span>
      {#if note(agent)}<span class="why">{note(agent)}</span>{/if}
    </button>
  {/each}
  <button type="button" role="menuitem" class="foot" onclick={onsettings}>Agent settings…</button>
</div>

<style>
  .agentmenu {
    position: fixed; z-index: 6; overflow-y: auto; box-sizing: border-box;
    padding: 4px; background: var(--elevated); border: 1px solid var(--border-strong);
    border-radius: var(--radius-control);
  }
  button {
    display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; column-gap: 8px;
    width: 100%; padding: 6px 8px; border: 0; border-radius: 6px; background: none; cursor: pointer;
    color: var(--ink); font-size: 14px; line-height: 20px; text-align: left;
  }
  /* #135: the menu focuses items from script, which WebKitGTK does not mark :focus-visible. */
  button:hover, button:focus, button:focus-visible { background: var(--pane); outline: none; }
  /* While the pointer is on another item, only the hovered item is lit. */
  .agentmenu:hover button:focus:not(:hover) { background: none; }
  button[aria-disabled="true"] { color: var(--ink-tertiary); cursor: default; }
  .state { font-size: 12px; color: var(--ink-tertiary); }
  .why {
    grid-column: 2 / -1; font-size: 12px; line-height: 16px; color: var(--ink-tertiary);
    overflow-wrap: anywhere; user-select: text;
  }
  .foot { display: block; margin-top: 4px; border-top: 1px solid var(--border); border-radius: 0; color: var(--ink-secondary); }
</style>
