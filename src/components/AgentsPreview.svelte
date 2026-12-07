<script lang="ts">
  // F-040 and F-042 as drawn in docs/design/target/settings-pages. Until AGENT_HUB_LIVE is set
  // these are a picture of what is coming: disabled, out of the Tab order, nothing saved.
  // No agent detection exists yet, so no row claims to be found or missing.
  import { AGENT_HUB_LIVE } from "../lib/settings/pages";

  const AGENTS = [
    { mark: "G", name: "Grok Build", command: "grok agent --no-leader stdio", on: true },
    { mark: "C", name: "Claude Code", command: "claude-agent-acp", on: false },
    { mark: "X", name: "Codex CLI", command: "codex-acp", on: false },
    { mark: "G", name: "Gemini CLI", command: "gemini --acp", on: false },
    { mark: "O", name: "OpenCode", command: "opencode acp", on: false },
  ];
  const off = !AGENT_HUB_LIVE;
</script>

<div class="blk" class:coming={off}>
  <h2><span data-title="terminal.agents">Agents</span> {#if off}<span class="soon">Coming later</span>{/if}</h2>
  <p class="hint">Agents found on this computer. The app never installs them; a missing one shows its install hint.</p>
  <div class="agents" data-setting="terminal.agents">
    <table aria-label="Agents">
      <thead>
        <tr><th>Agent</th><th class="cmd">Launch command</th><th>Status</th><th>Default</th><th>On</th></tr>
      </thead>
      <tbody>
        {#each AGENTS as agent, i (agent.name)}
          <tr>
            <td><span class="an"><span class="lg" aria-hidden="true">{agent.mark}</span>{agent.name}</span></td>
            <td class="cmd">{agent.command}</td>
            <td><span class="st"><i aria-hidden="true"></i>Not checked</span></td>
            <td><input type="radio" name="gd-default-agent" aria-label={`Default agent: ${agent.name}`} checked={i === 0} disabled={off} /></td>
            <td class="end">
              <button type="button" class="switch" class:on={agent.on} role="switch" aria-checked={agent.on} aria-label={`Use ${agent.name}`} disabled={off}>
                <span class="track"><span class="knob"></span></span>
              </button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    <div class="af">
      <span>5 more built-in agents · Copilot, Cursor, goose, Qwen, Kimi</span>
      <button type="button" class="ghost" disabled={off}>Add agent from plugin…</button>
    </div>
  </div>
</div>

<div class="blk" class:coming={off}>
  <h2>Sessions talking to each other {#if off}<span class="soon">Coming later</span>{/if}</h2>
  <div class="opt" data-setting="terminal.messaging">
    <div class="copy">
      <div class="name" id="gd-messaging" data-title="terminal.messaging">Let sessions message each other</div>
      <p class="hint">Each first contact between two sessions still asks you.</p>
    </div>
    <button type="button" class="switch on" role="switch" aria-checked="true" aria-labelledby="gd-messaging" disabled={off}>
      <span class="track"><span class="knob"></span></span>
    </button>
  </div>
  <div class="opt middle" data-setting="terminal.hops">
    <div class="copy">
      <div class="name" data-title="terminal.hops">Hop limit</div>
      <p class="hint">Messages agents may exchange in one chain before it pauses. 1–32, default 8.</p>
    </div>
    <span class="step" role="group" aria-label="Hop limit">
      <button type="button" aria-label="Lower hop limit" disabled={off}>−</button>
      <b>8</b>
      <button type="button" aria-label="Raise hop limit" disabled={off}>+</button>
    </span>
  </div>
</div>

<style>
  .coming .agents, .coming .opt { opacity: 0.72; }
  .coming .switch:disabled { opacity: 1; }
  .soon {
    display: inline-flex; align-items: center; height: 18px; padding: 0 7px; margin-left: 4px;
    border: 1px dashed var(--border-strong); border-radius: 9px; color: var(--ink-tertiary);
    font-size: 11px; line-height: 16px; font-weight: 525; white-space: nowrap;
  }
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
  .an { display: flex; align-items: center; gap: 10px; font-size: 14px; font-weight: 525; white-space: nowrap; }
  .lg {
    flex: none; display: grid; place-items: center; width: 22px; height: 22px;
    border: 1px solid var(--border-strong); border-radius: 6px;
    font-family: var(--font-mono); font-size: 11px; color: var(--ink-secondary);
  }
  td.cmd { font-family: var(--font-mono); font-size: 12px; color: var(--ink-secondary); }
  .st { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ink-tertiary); white-space: nowrap; }
  .st i { width: 6px; height: 6px; border-radius: 50%; background: var(--border-strong); }
  input[type="radio"] {
    appearance: none; position: relative; display: block; width: 14px; height: 14px; margin: 0;
    border: 1px solid var(--border-strong); border-radius: 50%;
  }
  input[type="radio"]:checked { border-color: var(--ink); }
  input[type="radio"]:checked::after { content: ""; position: absolute; inset: 2px; border-radius: 50%; background: var(--ink); }
  .af {
    display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px;
    border-top: 1px solid var(--border); font-size: 12px; color: var(--ink-tertiary);
  }
  .af .ghost { font-size: 13px; padding: 5px 12px; }
  .opt.middle { align-items: center; }
  .step {
    flex: none; display: inline-flex; align-items: center; overflow: hidden;
    border: 1px solid var(--border-strong); border-radius: var(--radius-control);
  }
  .step button { width: 30px; height: 30px; padding: 0; border: 0; background: none; color: var(--ink-secondary); }
  .step b {
    min-width: 40px; height: 30px; text-align: center; line-height: 30px;
    border-inline: 1px solid var(--border); font-family: var(--font-mono); font-size: 13px; font-weight: 525;
  }
  @container settings (max-width: 759px) {
    .cmd { display: none; }
  }
</style>
