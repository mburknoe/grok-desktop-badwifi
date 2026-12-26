<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { GROUPS, allActions } from "../lib/shortcuts";
  import {
    armRecorder,
    bindingChips,
    cancelRecorder,
    getEffective,
    resetAction,
    resetAll,
    subscribe,
    tryRebind,
  } from "../lib/shortcutStore";

  // False while another settings page is shown: an armed row must not keep taking keys.
  let { active = true }: { active?: boolean } = $props();

  let rev = $state(0);
  let armed = $state<string | null>(null);
  let message = $state("");

  onMount(() => subscribe(() => rev++));
  onDestroy(() => disarm());

  function disarm() {
    if (!armed) return;
    cancelRecorder();
    armed = null;
  }

  $effect(() => {
    if (!active) disarm();
  });

  function shown(id: string): string[] {
    rev;
    if (armed === id) return [];
    return bindingChips(id);
  }

  function isDefault(id: string, def: string): boolean {
    rev;
    return getEffective()[id] === def;
  }

  function groups(): string[] {
    rev;
    return allActions().some((action) => action.group === "Plugins") ? [...GROUPS, "Plugins"] : [...GROUPS];
  }

  function arm(id: string) {
    message = "";
    armed = id;
    armRecorder((chord) => {
      armed = null;
      if (!chord) {
        message = "";
        return;
      }
      void tryRebind(id, chord).then((err) => {
        message = err ?? "";
        rev++;
      });
    });
  }
</script>

<div class="shortcuts">
  <div class="head">
    <h2>Keyboard shortcuts</h2>
    <button type="button" class="text" data-setting="shortcuts.resetAll" onclick={() => { message = ""; void resetAll().then(() => rev++); }}>Reset all</button>
  </div>
  <p class="hint">Click a row, then press the new combination. Esc cancels. Typing keys are refused.</p>
  {#if message}<p class="msg">{message}</p>{/if}

  {#each groups() as group}
    <h3>{group}</h3>
    <ul>
      {#each allActions().filter((action) => action.group === group) as action (action.id)}
        <li class:armed={armed === action.id} data-setting={`shortcut.${action.id}`}>
          <button type="button" class="row" aria-label={`Change ${action.label}`} onclick={() => arm(action.id)}>
            <span class="name" data-title={`shortcut.${action.id}`}>{action.label}</span>
            <span class="keys">
              {#if armed === action.id}
                <span class="wait">Press keys</span>
              {:else if shown(action.id).length === 0}
                <span class="wait">Unbound</span>
              {:else}
                {#each shown(action.id) as chip, i (`${action.id}-${i}`)}
                  <span class="chip">{chip}</span>
                {/each}
              {/if}
            </span>
          </button>
          <button
            type="button"
            class="text"
            disabled={isDefault(action.id, action.def)}
            onclick={() => { message = ""; void resetAction(action.id).then(() => rev++); }}
          >Reset</button>
        </li>
      {/each}
    </ul>
  {/each}
</div>

<style>
  .shortcuts { margin-bottom: 26px; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  h2 {
    margin: 0; font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary);
  }
  h3 {
    margin: 16px 0 6px; font-size: 12px; font-weight: 650; line-height: 16px; color: var(--ink-tertiary);
  }
  .hint { margin: 4px 0 0; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .msg { margin: 8px 0 0; font-size: 12px; line-height: 16px; color: var(--warn); }
  ul { list-style: none; margin: 0; padding: 0; }
  li {
    display: flex; align-items: center; gap: 8px;
    border: 1px solid var(--border); border-radius: var(--radius-control);
    background: var(--pane); margin-top: 6px; padding: 2px 4px 2px 2px;
  }
  li.armed { border-color: var(--border-strong); }
  .row {
    flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 12px;
    background: none; border: 0; border-radius: var(--radius-control); cursor: pointer;
    text-align: left; padding: 8px 8px;
  }
  li:hover { border-color: var(--border-strong); }
  .name { font-size: 14px; line-height: 20px; font-weight: 425; color: var(--ink); }
  /* #185: min-width 0 lets the chips wrap onto more lines when the row is narrow
     (e.g. 200% zoom) instead of spilling over the row Reset button. */
  .keys { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; min-width: 0; }
  .chip {
    border: 1px solid var(--border); background: var(--canvas); color: var(--ink);
    border-radius: var(--radius-control); padding: 1px 6px;
    font-family: var(--font-mono); font-size: 12px; line-height: 16px; font-weight: 425;
  }
  .wait { font-size: 12px; line-height: 16px; color: var(--ink-secondary); }
  .text {
    flex: none; background: none; border: 0; cursor: pointer;
    color: var(--ink-secondary); font-size: 12px; line-height: 16px; font-weight: 525;
    padding: 6px 8px; border-radius: var(--radius-control);
  }
  .text:hover { color: var(--ink); background: var(--canvas); }
  .text:disabled { color: var(--ink-tertiary); cursor: default; background: none; }
</style>
