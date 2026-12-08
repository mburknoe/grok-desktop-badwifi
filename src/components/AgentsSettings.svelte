<script lang="ts">
  // F-040: the agents table. Rust detects, validates and stores; this shows it and
  // asks before a user manifest may run. The app never installs an agent.
  import { onMount, tick } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import AgentBadge from "./AgentBadge.svelte";
  import {
    GROK,
    agentsSnapshot,
    changeAgent,
    launchLine,
    refreshAgents,
    watchAgents,
    type AgentInfo,
  } from "../lib/agents";

  let { active = true }: { active?: boolean } = $props();

  let registry = $state(agentsSnapshot());
  let open = $state<string | null>(null);
  let draft = $state("");
  let message = $state<{ id: string; text: string } | null>(null);
  /** The manifest waiting for a yes, exactly as it was when the dialog opened. */
  let asking = $state<AgentInfo | null>(null);
  let cancel = $state<HTMLButtonElement>();
  let opener: HTMLElement | null = null;

  onMount(() => watchAgents(() => (registry = agentsSnapshot())));

  $effect(() => {
    if (active) void refreshAgents();
  });

  function status(agent: AgentInfo): string {
    if (!agent.approved) return "Needs approval";
    if (agent.found) return "Found";
    return agent.problem ? "Can't run" : "Not found";
  }

  function details(agent: AgentInfo) {
    message = null;
    open = open === agent.id ? null : agent.id;
    draft = agent.path;
  }

  async function change(id: string, ...args: Parameters<typeof changeAgent>): Promise<boolean> {
    message = null;
    try {
      await changeAgent(...args);
      return true;
    } catch (error) {
      message = { id, text: typeof error === "string" ? error : "Could not save." };
      void refreshAgents();
      return false;
    }
  }

  async function ask(agent: AgentInfo, from: EventTarget | null) {
    opener = from instanceof HTMLElement ? from : null;
    asking = $state.snapshot(agent) as AgentInfo;
    await tick();
    cancel?.focus();
  }

  async function dismiss() {
    asking = null;
    await tick();
    opener?.focus();
  }

  async function approve() {
    const agent = asking;
    if (!agent) return;
    asking = null;
    await change(agent.id, "agents_approve", { id: agent.id, hash: agent.hash });
    await tick();
    opener?.focus();
  }

  function toggle(agent: AgentInfo, event: MouseEvent) {
    if (!agent.approved) void ask(agent, event.currentTarget);
    else void change(agent.id, "agents_set_enabled", { id: agent.id, enabled: !agent.enabled });
  }

  async function savePath(id: string, path: string) {
    if (await change(id, "agents_set_path", { id, path })) {
      draft = path ? (registry.agents.find((agent) => agent.id === id)?.path ?? "") : "";
      message = { id, text: path ? "Saved. New sessions use this file." : "Cleared. New sessions search PATH." };
    }
  }

  function dialogKey(event: KeyboardEvent) {
    // Esc closes the dialog, not Settings.
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      void dismiss();
    }
  }
</script>

<div class="blk">
  <h2><span data-title="terminal.agents">Agents</span></h2>
  <p class="hint">
    Agents found on this computer. The app never installs them; a missing one shows its install hint.
    Turning one off hides it from New session; saved sessions and schedules still use it.
  </p>
  <div class="agents" data-setting="terminal.agents">
    <table aria-label="Agents">
      <thead>
        <tr><th>Agent</th><th class="cmd">Launch command</th><th>Status</th><th>Default</th><th>On</th></tr>
      </thead>
      <tbody>
        {#each registry.agents as agent (agent.id)}
          <tr class:missing={!agent.found}>
            <td>
              <button type="button" class="an" aria-expanded={open === agent.id} onclick={() => details(agent)}>
                <AgentBadge id={agent.id} name={agent.name} size={22} />{agent.name}
              </button>
            </td>
            <td class="cmd" title={launchLine(agent)}>{launchLine(agent)}</td>
            <td><span class="st" class:ok={agent.found && agent.approved}><i aria-hidden="true"></i>{status(agent)}</span></td>
            <td>
              <input
                type="radio"
                name="gd-default-agent"
                aria-label={`Default agent: ${agent.name}`}
                checked={registry.default === agent.id}
                disabled={!agent.enabled}
                onchange={() => void change(agent.id, "agents_set_default", { id: agent.id })}
              />
            </td>
            <td class="end">
              <button
                type="button"
                class="switch"
                class:on={agent.enabled}
                role="switch"
                aria-checked={agent.enabled}
                aria-label={`Use ${agent.name}`}
                onclick={(event) => toggle(agent, event)}
              >
                <span class="track"><span class="knob"></span></span>
              </button>
            </td>
          </tr>
          {#if open === agent.id || !agent.found || !agent.approved || message?.id === agent.id}
            <tr class="sub">
              <td colspan="5">
                {#if !agent.approved}
                  <p>
                    From a file in the agents folder. It cannot run until you approve it.
                    <button type="button" class="link" onclick={(event) => void ask(agent, event.currentTarget)}>Review and approve…</button>
                  </p>
                {/if}
                {#if agent.problem}<p class="bad">{agent.problem}</p>{/if}
                {#if !agent.found && agent.install}<p>Install: <code>{agent.install}</code></p>{/if}
                {#if open === agent.id}
                  {#if agent.resolved}<p>Runs <code>{agent.resolved}</code></p>{/if}
                  {#if agent.id === GROK}
                    <p>Its path is the grok CLI path above.</p>
                  {:else}
                    <form
                      onsubmit={(event) => {
                        event.preventDefault();
                        void savePath(agent.id, draft);
                      }}
                    >
                      <input type="text" aria-label={`Path to ${agent.name}`} autocomplete="off" spellcheck="false" placeholder="Search PATH" bind:value={draft} />
                      <button type="submit" class="ghost" disabled={draft.trim() === agent.path}>Save</button>
                      {#if agent.path}<button type="button" class="ghost" onclick={() => void savePath(agent.id, "")}>Clear</button>{/if}
                    </form>
                  {/if}
                  {#if agent.docs}
                    <p><button type="button" class="link" title={agent.docs} onclick={() => void invoke("agents_open_docs", { id: agent.id }).catch(() => {})}>Docs</button></p>
                  {/if}
                {/if}
                {#if message?.id === agent.id}<p class="msg" role="status">{message.text}</p>{/if}
              </td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
    {#each registry.notes as note (note.file + note.reason)}
      <p class="note">Skipped {note.file}: {note.reason}</p>
    {/each}
    <div class="af">
      <span>Add agent… opens the agents folder. Put a .json manifest there, press Reload, then approve it.</span>
      <span class="actions">
        <button type="button" class="ghost" onclick={() => void refreshAgents()}>Reload</button>
        <button type="button" class="ghost" onclick={() => void invoke("agents_open_folder").catch(() => {})}>Add agent…</button>
      </span>
    </div>
  </div>
</div>

{#if asking}
  <div class="scrim">
    <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="gd-approve-title" aria-describedby="gd-approve-what" tabindex="-1" onkeydown={dialogKey}>
      <h3 id="gd-approve-title">Let {asking.name} run?</h3>
      <p id="gd-approve-what">
        This starts a program on your computer with your account's access, and it sees the app's environment variables.
        Approve only a file you trust. Editing the file asks again.
      </p>
      <dl>
        <dt>Command</dt>
        <dd><code>{asking.command}</code></dd>
        {#if asking.resolved}
          <dt>Found at</dt>
          <dd><code>{asking.resolved}</code></dd>
        {/if}
        <dt>Arguments</dt>
        <dd>{#each asking.args as arg, i (i)}<code>{arg}</code>{:else}None{/each}</dd>
        <dt>Sets variables</dt>
        <dd>{#each asking.env as pair (pair)}<code>{pair}</code>{:else}None{/each}</dd>
        <dt>Uses variables</dt>
        <dd>{#each asking.envPassthrough as name, i (i)}<code>{name}</code>{:else}None named{/each}</dd>
      </dl>
      <div class="actions end">
        <button type="button" class="ghost" bind:this={cancel} onclick={() => void dismiss()}>Cancel</button>
        <button type="button" class="primary" onclick={() => void approve()}>Approve</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .agents {
    position: relative; margin-top: 8px; background: var(--pane);
    border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 0 6px; text-align: left; }
  th:first-child, td:first-child { padding-left: 12px; }
  th:last-child, td:last-child { padding-right: 12px; }
  th { height: 30px; font-size: 12px; line-height: 16px; font-weight: 425; color: var(--ink-tertiary); }
  th:last-child { width: 36px; }
  td { height: 42px; border-top: 1px solid var(--border); }
  td.end { text-align: right; }
  .an {
    display: flex; align-items: center; gap: 10px; padding: 0; border: 0; background: none; cursor: pointer;
    color: var(--ink); font-size: 14px; font-weight: 525; white-space: nowrap; border-radius: 4px;
  }
  .missing .an { color: var(--ink-tertiary); }
  td.cmd { font-family: var(--font-mono); font-size: 12px; color: var(--ink-secondary); overflow-wrap: anywhere; }
  .missing td.cmd { color: var(--ink-tertiary); }
  .st { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ink-tertiary); white-space: nowrap; }
  .st i { width: 6px; height: 6px; border-radius: 50%; background: var(--border-strong); }
  .st.ok { color: var(--ink-secondary); }
  .st.ok i { background: var(--success); }
  input[type="radio"] {
    appearance: none; position: relative; display: block; width: 14px; height: 14px; margin: 0;
    border: 1px solid var(--border-strong); border-radius: 50%; cursor: pointer;
  }
  input[type="radio"]:disabled { opacity: 0.4; cursor: default; }
  input[type="radio"]:checked { border-color: var(--ink); }
  input[type="radio"]:checked::after { content: ""; position: absolute; inset: 2px; border-radius: 50%; background: var(--ink); }
  .sub td { height: auto; border-top: 0; padding: 0 12px 10px 44px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .sub p { margin: 0 0 4px; overflow-wrap: anywhere; }
  .sub .bad { color: var(--warn); }
  .sub .msg { color: var(--ink-secondary); }
  code { font-family: var(--font-mono); font-size: 12px; color: var(--ink-secondary); user-select: text; overflow-wrap: anywhere; }
  form { display: flex; gap: 8px; margin: 4px 0 8px; }
  input[type="text"] {
    flex: 1; min-width: 0; background: var(--canvas); color: var(--ink);
    border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 5px 8px; font-family: var(--font-mono); font-size: 12px; line-height: 18px;
  }
  .ghost { font-size: 13px; padding: 5px 12px; }
  .link { padding: 0; border: 0; background: none; cursor: pointer; color: var(--accent); font-size: 12px; }
  .note { margin: 0; padding: 6px 12px; border-top: 1px solid var(--border); font-size: 12px; color: var(--warn); }
  .af {
    display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px;
    border-top: 1px solid var(--border); font-size: 12px; color: var(--ink-tertiary);
  }
  .actions { display: flex; flex: none; gap: 8px; }
  .actions.end { justify-content: flex-end; margin-top: 14px; }
  .scrim {
    position: fixed; inset: 0; z-index: 10; display: grid; place-items: center; padding: 16px;
    background: color-mix(in srgb, var(--canvas) 75%, transparent);
  }
  .dialog {
    width: min(480px, 100%); max-height: 100%; overflow: auto; box-sizing: border-box; padding: 18px;
    background: var(--elevated); border: 1px solid var(--border-strong); border-radius: var(--radius-control);
  }
  h3 { margin: 0 0 8px; font-size: 16px; line-height: 22px; font-weight: 525; }
  .dialog p { margin: 0 0 12px; font-size: 13px; line-height: 20px; color: var(--ink-secondary); }
  dl { margin: 0; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px 14px; font-size: 12px; line-height: 16px; }
  dt { color: var(--ink-tertiary); }
  dd { margin: 0; display: flex; flex-direction: column; gap: 2px; color: var(--ink-tertiary); white-space: pre-wrap; }
  @container settings (max-width: 759px) {
    .cmd { display: none; }
    .af { flex-direction: column; align-items: flex-start; }
  }
</style>
