<script lang="ts">
  // F-042, as drawn in docs/design/target/settings-pages. The hub enforces and saves both.
  import { onMount } from "svelte";
  import { MAX_HOPS, messaging, saveMessaging, watchMessaging } from "../lib/terminal/messaging";

  let talk = $state(messaging());
  onMount(() => watchMessaging(() => (talk = messaging())));
</script>

<div class="blk">
  <h2>Sessions talking to each other</h2>
  <div class="opt" data-setting="terminal.messaging">
    <div class="copy">
      <div class="name" id="gd-messaging" data-title="terminal.messaging">Let sessions message each other</div>
      <p class="hint">Each first contact between two sessions still asks you.</p>
    </div>
    <button
      type="button"
      class="switch"
      class:on={talk.enabled}
      role="switch"
      aria-checked={talk.enabled}
      aria-labelledby="gd-messaging"
      onclick={() => void saveMessaging(!talk.enabled, talk.hopLimit)}
    >
      <span class="track"><span class="knob"></span></span>
    </button>
  </div>
  <div class="opt middle" data-setting="terminal.hops">
    <div class="copy">
      <div class="name" data-title="terminal.hops">Hop limit</div>
      <p class="hint">Messages agents may exchange in one chain before it pauses. 1–32, default 8.</p>
    </div>
    <span class="step" role="group" aria-label="Hop limit">
      <button type="button" aria-label="Lower hop limit" disabled={talk.hopLimit <= 1} onclick={() => void saveMessaging(talk.enabled, talk.hopLimit - 1)}>−</button>
      <b>{talk.hopLimit}</b>
      <button type="button" aria-label="Raise hop limit" disabled={talk.hopLimit >= MAX_HOPS} onclick={() => void saveMessaging(talk.enabled, talk.hopLimit + 1)}>+</button>
    </span>
  </div>
</div>

<style>
  .opt.middle { align-items: center; }
  .step {
    flex: none; display: inline-flex; align-items: center; overflow: hidden;
    border: 1px solid var(--border-strong); border-radius: var(--radius-control);
  }
  .step button { width: 30px; height: 30px; padding: 0; border: 0; background: none; color: var(--ink-secondary); cursor: pointer; }
  .step button:disabled { color: var(--ink-tertiary); cursor: default; }
  .step b {
    min-width: 40px; height: 30px; text-align: center; line-height: 30px;
    border-inline: 1px solid var(--border); font-family: var(--font-mono); font-size: 13px; font-weight: 525;
  }
</style>
