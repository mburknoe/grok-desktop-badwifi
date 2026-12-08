<script lang="ts">
  // F-042 as drawn in docs/design/target/settings-pages. Until MESSAGING_LIVE is set this is
  // a picture of what is coming: disabled, out of the Tab order, nothing saved.
  import { MESSAGING_LIVE } from "../lib/settings/pages";

  const off = !MESSAGING_LIVE;
</script>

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
  .coming .opt { opacity: 0.72; }
  .coming .switch:disabled { opacity: 1; }
  .soon {
    display: inline-flex; align-items: center; height: 18px; padding: 0 7px; margin-left: 4px;
    border: 1px dashed var(--border-strong); border-radius: 9px; color: var(--ink-tertiary);
    font-size: 11px; line-height: 16px; font-weight: 525; white-space: nowrap;
  }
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
</style>
