<script lang="ts">
  import { onMount } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import {
    botDiagnostics,
    historySnapshot,
    reloadHistory,
    watchHistory,
    type HistoryView,
  } from "../lib/history/runtime";
  import { listRequestWord, parseProbe, type HistoryProbe } from "../lib/history/model";

  let history = $state<HistoryView>(historySnapshot());
  let probe = $state<HistoryProbe>({ status: "error", paths: [], conversations: false });
  let busy = $state(false);
  let copied = $state("");

  async function copyMarkup() {
    try {
      const rows = await invoke<number>("history_bot_markup");
      copied = rows > 0 ? `Copied ${rows} bot ${rows === 1 ? "row" : "rows"}.` : "No bot rows on this page.";
    } catch {
      copied = "Could not copy. Is the chat pane on grok.com?";
    }
  }

  const listRequest = $derived(listRequestWord(history));
  const httpStatus = $derived(
    history.reason === "http" && history.httpStatus >= 100 && history.httpStatus <= 599
      ? String(history.httpStatus)
      : "none",
  );
  const probeWord = $derived(
    probe.status === "ok" ? "ok" : probe.status === "off_host" ? "not on grok.com" : "error",
  );
  // Re-read whenever the history view changes.
  const bots = $derived(history && botDiagnostics());
  const pathSeen = $derived(probe.conversations ? "seen" : "not seen");

  onMount(() => {
    const stop = watchHistory(() => {
      history = historySnapshot();
    });
    void refresh();
    return stop;
  });

  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      await reloadHistory();
      history = historySnapshot();
      probe = parseProbe(await invoke<string>("history_probe"));
    } catch {
      probe = { status: "error", paths: [], conversations: false };
    } finally {
      busy = false;
    }
  }
</script>

<div class="diag">
  <div class="name sub">History diagnostics</div>
  <p class="hint">Labels only. No chat titles and no request bodies.</p>
  <button type="button" class="act" onclick={() => void refresh()} disabled={busy}>Refresh</button>
  <p class="line"><span class="name">List request</span> {listRequest}</p>
  <p class="line"><span class="name">HTTP status</span> {httpStatus}</p>
  <p class="line"><span class="name">Probe</span> {probeWord}</p>
  <p class="line"><span class="name">Conversations list path</span> {pathSeen}</p>
  <p class="line"><span class="name">Bots</span> {bots}</p>
  <button type="button" class="act" onclick={() => void copyMarkup()}>Copy bot row markup</button>
  <p class="hint">Includes bot names and the text in those rows. Tokens, emails and data URLs are removed.</p>
  <p class="line" role="status">{copied}</p>
  <p class="name paths">Resource paths</p>
  {#if probe.paths.length === 0}
    <p class="line">none</p>
  {:else}
    {#each probe.paths as path (path)}
      <p class="line path">{path}</p>
    {/each}
  {/if}
</div>

<style>
  .diag { margin-bottom: 28px; }
  .hint { margin: 0 0 8px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .act {
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    color: var(--ink); cursor: pointer; padding: 6px 10px; margin-bottom: 8px;
    font-size: 13px; line-height: 16px; font-weight: 525;
  }
  .act:hover { border-color: var(--border-strong); }
  .act:disabled { color: var(--ink-tertiary); cursor: default; border-color: var(--border); }
  .line { margin: 0 0 4px; font-size: 13px; line-height: 18px; color: var(--ink); }
  .name { font-weight: 525; color: var(--ink-secondary); }
  .sub { margin: 0 0 4px; font-size: 13px; line-height: 16px; }
  .paths { margin: 8px 0 4px; font-size: 13px; line-height: 16px; }
  .path { font-family: var(--font-mono); font-size: 12px; line-height: 16px; color: var(--ink-secondary); word-break: break-all; }
</style>
