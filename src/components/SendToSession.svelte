<script lang="ts">
  // "Send to session…" (F-043). Sits above the chat pane, like Find, so the native
  // grok.com view shrinks instead of covering it and its selection stays usable.
  // The text from the page is untrusted and is only ever shown as text.
  import { onMount, tick } from "svelte";
  import AgentBadge from "./AgentBadge.svelte";
  import Icon from "./Icon.svelte";
  import { SOURCES, readChat, readFailure, type Source, type Target } from "../lib/handoff";

  let {
    sessions,
    activeId = null,
    start = "auto",
    ondraft,
    onsend,
    onclose,
  }: {
    sessions: Target[];
    activeId?: string | null;
    /** "auto" is the selection if there is one, else the last answer. */
    start?: Source | "auto";
    ondraft: (session: string, text: string) => void;
    /** Resolves to why it was not sent, or "" when it was. */
    onsend: (session: string, text: string) => Promise<string>;
    onclose: () => void;
  } = $props();

  let source = $state<Source>("selection");
  let text = $state("");
  let truncated = $state(false);
  let problem = $state("");
  let failed = $state("");
  let busy = $state(true);
  let chosen = $state("");
  let form: HTMLFormElement | undefined = $state();
  let reads = 0;

  const target = $derived(
    sessions.find((s) => s.id === chosen && s.open) ??
      sessions.find((s) => s.id === activeId && s.open) ??
      sessions.find((s) => s.open) ??
      null,
  );
  const ready = $derived(!busy && !!text && !!target);

  async function read(next: Source, fallback = false) {
    const mine = ++reads;
    busy = true;
    source = next;
    failed = "";
    const got = await readChat(next);
    if (mine !== reads) return;
    if ("reason" in got) {
      if (fallback && got.reason === "none") return read("answer");
      text = "";
      truncated = false;
      problem = readFailure(next, got.reason);
    } else {
      text = got.text;
      truncated = got.truncated;
      problem = "";
    }
    busy = false;
  }

  onMount(() => {
    void read(start === "auto" ? "selection" : start, start === "auto");
    void tick().then(() => form?.querySelector<HTMLInputElement>("input:checked")?.focus());
  });

  function put(event: SubmitEvent) {
    event.preventDefault();
    if (ready && target) ondraft(target.id, text);
  }

  async function sendNow() {
    if (!ready || !target) return;
    busy = true;
    failed = await onsend(target.id, text);
    busy = false;
  }

  function onKey(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    // Arrows, Enter and Esc here are the panel's, not the sidebar's.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form class="handoff" aria-label="Send to session" bind:this={form} onsubmit={put} onkeydown={onKey}>
  <header>
    <h2>Send to session…</h2>
    <div class="sources" role="group" aria-label="What to send">
      {#each SOURCES as item (item.id)}
        <button type="button" aria-pressed={source === item.id} onclick={() => void read(item.id)}>{item.label}</button>
      {/each}
    </div>
    <button type="button" class="icon" title="Close (Esc)" aria-label="Close" onclick={onclose}><Icon name="close" size={16} /></button>
  </header>
  {#if problem}
    <p class="note" role="status">{problem}</p>
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <pre class="preview" tabindex="0" aria-label="Text from the chat">{text}</pre>
    {#if truncated}<p class="note">Cut to the first 32 KB.</p>{/if}
  {/if}
  <fieldset>
    <legend>Terminal session</legend>
    {#each sessions as s (s.id)}
      <label class:off={!s.open}>
        <input type="radio" name="gd-handoff-session" value={s.id} checked={target?.id === s.id} disabled={!s.open} onchange={() => (chosen = s.id)} />
        <AgentBadge id={s.agentId} name={s.agentId} />
        <span class="name">{s.name}</span>
        <span class="state">{s.state}</span>
      </label>
    {:else}
      <p class="note">No Terminal session yet. Start one in Terminal first.</p>
    {/each}
  </fieldset>
  <footer>
    <button type="submit" class="primary" disabled={!ready}>Put in input</button>
    <button type="button" class="ghost" disabled={!ready} onclick={() => void sendNow()}>Send now</button>
    {#if failed}<span class="note fail" role="alert">{failed}</span>{/if}
  </footer>
</form>

<style>
  .handoff {
    flex: 0 1 auto; max-height: 70%; overflow: auto;
    display: flex; flex-direction: column; gap: 8px; padding: 10px 16px 12px;
    background: var(--elevated); border-bottom: 1px solid var(--border); color: var(--ink);
  }
  header, footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; flex: none; }
  h2 { margin: 0; font-size: 14px; font-weight: 525; line-height: 20px; }
  .sources { display: flex; gap: 4px; flex: 1; }
  button {
    font: inherit; font-size: 13px; font-weight: 525; line-height: 18px; padding: 4px 10px; cursor: pointer;
    border-radius: var(--radius-control); border: 1px solid var(--border); background: transparent; color: var(--ink-secondary);
  }
  button:hover:not(:disabled) { color: var(--ink); }
  button:focus-visible, input:focus-visible, .preview:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .sources button[aria-pressed="true"] { border-color: var(--border-strong); background: var(--pane); color: var(--ink); }
  .primary { background: var(--ink); color: var(--canvas); border-color: var(--ink); }
  .primary:hover:not(:disabled) { color: var(--canvas); }
  .ghost { border-color: var(--border-strong); }
  button:disabled { background: transparent; border-color: var(--border); color: var(--ink-tertiary); cursor: default; }
  .icon { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; }
  .preview {
    flex: none; margin: 0; max-height: 96px; overflow: auto; padding: 8px 10px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    font-family: var(--font-mono); font-size: 12px; line-height: 16px; white-space: pre-wrap; overflow-wrap: anywhere;
  }
  .note { margin: 0; font-size: 12px; line-height: 16px; color: var(--ink-secondary); }
  .fail { color: var(--danger); }
  fieldset { flex: none; margin: 0; padding: 0; border: 0; max-height: 124px; overflow: auto; }
  legend { padding: 0 0 4px; font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary); }
  label { display: flex; align-items: center; gap: 8px; padding: 4px; border-radius: var(--radius-control); cursor: pointer; font-size: 13px; line-height: 18px; }
  label:hover:not(.off), label:focus-within { background: var(--pane); }
  label.off { color: var(--ink-tertiary); cursor: default; }
  input { accent-color: var(--accent); margin: 0; }
  .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .state { margin-left: auto; font-size: 12px; color: var(--ink-tertiary); }
</style>
