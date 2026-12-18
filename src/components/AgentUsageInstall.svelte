<script lang="ts">
  // F-082: Install and Copy install prompt, shown while ai-usagebar is not found.
  import { onDestroy } from "svelte";
  import { detectOs, installPrompt } from "../lib/agentUsage/model";
  import { installAgentUsage, openReleases, type AgentUsageState } from "../lib/agentUsage/store";

  let { usage }: { usage: AgentUsageState } = $props();
  let confirming = $state(false);
  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  async function confirm() {
    confirming = false;
    await installAgentUsage();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(installPrompt(detectOs()));
      copied = true;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copied = false), 2000);
    } catch {
      // No clipboard access: nothing to confirm.
    }
  }

  onDestroy(() => clearTimeout(copyTimer));
</script>

<div class="install">
  {#if confirming}
    <span class="ask">Download official ai-usagebar release into app data?</span>
    <button type="button" class="btn" onclick={() => void confirm()}>Confirm</button>
    <button type="button" class="btn" onclick={() => (confirming = false)}>Cancel</button>
  {:else}
    <button type="button" class="btn" disabled={usage.installing} onclick={() => (confirming = true)}>{usage.installing ? "Installing…" : "Install"}</button>
    <button type="button" class="btn" onclick={() => void copy()}>Copy install prompt</button>
    {#if copied}<span class="ok" role="status">Copied</span>{/if}
  {/if}
</div>
{#if usage.installError}
  <p class="err" role="alert">
    {usage.installError.replace(/\s*See https:\/\/\S+$/, "")}
    <button type="button" class="link" onclick={openReleases}>github.com/akitaonrails/ai-usagebar/releases</button>
  </p>
{/if}

<style>
  .install { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
  .ask { font-size: 12px; line-height: 16px; color: var(--ink-secondary); }
  .ok { font-size: 12px; color: var(--ink-secondary); }
  .btn {
    font: inherit; font-size: 12px; line-height: 16px; padding: 3px 10px; cursor: pointer;
    background: none; color: var(--ink); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .btn:hover:not(:disabled) { border-color: var(--border-strong); }
  .btn:disabled { color: var(--ink-tertiary); cursor: default; }
  .btn:focus-visible, .link:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .err { margin: 6px 0 0; font-size: 12px; line-height: 16px; color: var(--danger); }
  .link { background: none; border: 0; padding: 0; font: inherit; color: var(--ink-secondary); text-decoration: underline; cursor: pointer; }
</style>
