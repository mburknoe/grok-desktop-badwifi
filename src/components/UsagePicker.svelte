<script lang="ts">
  import { onMount } from "svelte";
  import { radioGroupKeydown } from "../lib/radioKeys";
  import { USAGE_MODES, commitUsageMode, loadUsageMode, onUsageMode, type UsageMode } from "../lib/usage/prefs";

  let mode = $state<UsageMode>(loadUsageMode());

  function pick(next: UsageMode) {
    mode = commitUsageMode(next);
  }

  onMount(() => onUsageMode((next) => (mode = next)));
</script>

<!-- Small schematic of the window per style: sidebar on the left, title strip and chat lines on the right. -->
<!-- svelte-ignore a11y_interactive_supports_focus -->
<div
  class="tiles"
  role="radiogroup"
  aria-label="Usage display"
  tabindex="-1"
  onkeydown={(e) => radioGroupKeydown(e, USAGE_MODES.length, (i) => pick(USAGE_MODES[i].id))}
>
  {#each USAGE_MODES as m (m.id)}
    {@const on = mode === m.id}
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabindex={on ? 0 : -1}
      class="tile"
      class:on
      data-mode={m.id}
      onclick={() => pick(m.id)}
    >
      <span class="schem" class:rail={m.id === "ring"} aria-hidden="true">
        <span class="s1">
          <i class="ln"></i><i class="ln"></i>
          {#if m.id !== "ring"}<i class="ln"></i>{/if}
          {#if m.id === "bar"}
            <span class="mb"><i style="width: 35%; background: var(--usage-build)"></i><i style="width: 25%; background: var(--usage-chat)"></i></span>
          {:else if m.id === "ring"}
            <svg class="mr" viewBox="0 0 44 44">
              <g transform="rotate(-90 22 22)">
                <circle cx="22" cy="22" r="16" fill="none" stroke="var(--border-strong)" stroke-width="6" />
                <circle cx="22" cy="22" r="16" fill="none" stroke="var(--usage-build)" stroke-width="6" stroke-dasharray="40 101" />
                <circle cx="22" cy="22" r="16" fill="none" stroke="var(--usage-chat)" stroke-width="6" stroke-dasharray="25 101" stroke-dashoffset="-41" />
              </g>
            </svg>
          {/if}
        </span>
        <span class="s2">
          <span class="st">
            {#if m.id === "pill"}
              <span class="mp"><i style="width: 35%; background: var(--usage-build)"></i><i style="width: 25%; background: var(--usage-chat)"></i></span>
            {/if}
          </span>
          <i class="chatln"></i>
          <i class="chatln short"></i>
        </span>
      </span>
      <span class="lb"><span class="dot" aria-hidden="true"></span>{m.label}</span>
    </button>
  {/each}
</div>

<style>
  .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }
  .tile {
    min-width: 0; cursor: pointer; text-align: left;
    display: flex; flex-direction: column; gap: 8px; padding: 8px 8px 10px;
    background: var(--canvas); color: var(--ink);
    border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .tile:hover { border-color: var(--border-strong); }
  .tile.on { border-color: var(--ink); box-shadow: 0 0 0 1px var(--ink); }
  .lb {
    display: flex; align-items: flex-start; gap: 6px; min-width: 0;
    font-size: 12px; line-height: 16px; font-weight: 525; overflow-wrap: anywhere;
  }
  .dot {
    position: relative; flex: none; width: 12px; height: 12px; margin-top: 2px;
    border: 1px solid var(--border-strong); border-radius: 50%;
  }
  .tile.on .dot::after {
    content: ""; position: absolute; inset: 2px; border-radius: 50%; background: var(--ink);
  }
  .schem {
    position: relative; display: flex; height: 62px; overflow: hidden;
    background: var(--canvas); border: 1px solid var(--border); border-radius: 6px;
  }
  .schem i { display: block; }
  .s1 { position: relative; width: 26%; border-right: 1px solid var(--border); }
  .schem.rail .s1 { width: 14%; }
  .s2 { flex: 1; display: flex; flex-direction: column; }
  .st {
    height: 12px; display: flex; align-items: center; justify-content: flex-end; padding-right: 4px;
    border-bottom: 1px solid var(--border);
  }
  .ln { height: 3px; margin: 5px 4px 0; border-radius: 2px; background: var(--border); }
  .chatln { height: 3px; margin: 8px 8px 0; border-radius: 2px; background: var(--border); }
  .chatln.short { width: 60%; }
  .mp {
    display: flex; align-items: center; gap: 1px; width: 20px; height: 6px; padding: 0 1px;
    background: var(--pane); border: 1px solid var(--border-strong); border-radius: 99px;
  }
  .mb {
    position: absolute; left: 4px; right: 4px; bottom: 4px; height: 3px;
    display: flex; gap: 1px; overflow: hidden; background: var(--border); border-radius: 2px;
  }
  .mp i, .mb i { height: 100%; border-radius: 2px; }
  .mr { position: absolute; left: 50%; bottom: 3px; width: 11px; height: 11px; transform: translateX(-50%); }
  @container settings (max-width: 759px) {
    .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  /* #184: WebKitGTK 2.52 tests the query above against the unzoomed width, so when
     zoomed fit the columns (4 at most) to the room there is, letting the choices wrap
     instead of squeezing labels into vertical letter stacks. 100% zoom is unaffected. */
  :global(.zoomed[style*="zoom"]) .tiles {
    grid-template-columns: repeat(auto-fill, minmax(max(min(120px, 100%), calc((100% - 24px) / 4)), 1fr));
  }
</style>
