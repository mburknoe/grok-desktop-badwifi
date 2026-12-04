<script lang="ts">
  import { onMount } from "svelte";
  import {
    noteLine,
    onExt,
    openPluginsFolder,
    pluginFolder,
    reloadPlugins,
    requestCommand,
    setPluginEnabled,
    type Note,
  } from "../lib/ext";
  import type { PluginRecord } from "../lib/plugins";

  let dir = $state("");
  let notes = $state<Note[]>([]);
  let plugins = $state<PluginRecord[]>([]);

  function refresh() {
    const folder = pluginFolder();
    dir = folder.dir;
    notes = folder.notes;
    plugins = [...folder.plugins];
  }

  onMount(() => {
    refresh();
    return onExt(() => refresh());
  });
</script>

<div class="plugins">
  <h2>Plugins</h2>
  <p class="hint">Off until you turn one on. A plugin can add themes and commands. It does not run its own code.</p>
  <p class="path">{dir || "Plugins folder unavailable"}</p>
  <div class="actions">
    <button type="button" class="act" onclick={() => void openPluginsFolder()}>Open folder</button>
    <button type="button" class="act" onclick={() => void reloadPlugins()}>Reload plugins</button>
  </div>

  {#if plugins.length === 0}
    <p class="hint">No plugins yet. Copy a plugin folder here, then reload.</p>
  {/if}

  {#each plugins as plugin (plugin.id)}
    <div class="opt">
      <div class="copy">
        <div class="name" id={`gd-plugin-${plugin.id}`}>{plugin.name}</div>
        <p class="hint">{plugin.version}</p>
        {#each plugin.commands as command (command.id)}
          <div class="cmd">
            <span>{command.label}</span>
            <button type="button" class="text" disabled={!plugin.enabled} onclick={() => requestCommand(command.id)}>Run</button>
          </div>
        {/each}
        {#if plugin.commands.length === 0}
          <p class="hint">No commands. Themes from this plugin show under Appearance when it is on.</p>
        {/if}
      </div>
      <button
        type="button"
        class="switch"
        class:on={plugin.enabled}
        role="switch"
        aria-checked={plugin.enabled}
        aria-labelledby={`gd-plugin-${plugin.id}`}
        onclick={() => void setPluginEnabled(plugin.id, !plugin.enabled)}
      >
        <span class="track"><span class="knob"></span></span>
      </button>
    </div>
  {/each}

  {#each notes.slice(0, 8) as note, i (`${note.file}-${i}`)}
    <p class="hint">{noteLine(note)}</p>
  {/each}
</div>

<style>
  .plugins { max-width: 460px; margin-bottom: 28px; }
  h2 { margin: 0 0 4px; font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary); }
  .hint { margin: 0 0 8px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .path {
    margin: 0 0 8px;
    font-family: var(--font-mono); font-size: 12px; line-height: 16px; font-weight: 425;
    color: var(--ink-secondary); word-break: break-all;
  }
  .actions { display: flex; gap: 8px; margin-bottom: 8px; }
  .act, .text {
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    color: var(--ink); cursor: pointer; padding: 6px 10px;
    font-size: 13px; line-height: 16px; font-weight: 525;
  }
  .act:hover, .text:hover { border-color: var(--border-strong); }
  .text:disabled { color: var(--ink-tertiary); cursor: default; border-color: var(--border); }
  .opt {
    display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 10px 12px; margin-top: 8px;
  }
  .copy { min-width: 0; }
  .name { font-size: 14px; line-height: 20px; font-weight: 525; color: var(--ink); }
  .opt .hint { margin: 4px 0 0; }
  .cmd { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }
  .cmd span { font-size: 13px; line-height: 16px; color: var(--ink-secondary); }
  .switch { flex: none; background: none; border: 0; padding: 2px; cursor: pointer; }
  .track {
    display: block; width: 36px; height: 20px; border-radius: 999px;
    border: 1px solid var(--border-strong); background: var(--canvas); position: relative;
  }
  .knob {
    position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%;
    background: var(--ink);
  }
  .switch.on .track { background: var(--ink); border-color: var(--ink); }
  .switch.on .knob { background: var(--canvas); transform: translateX(16px); }
</style>
