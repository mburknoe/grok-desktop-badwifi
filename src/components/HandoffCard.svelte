<script lang="ts">
  // F-081: a message between sessions, drawn as a handoff card (Option A).
  // Incoming cards (received, reply) have a solid border; outgoing ones (sent, not delivered) are dashed and muted.
  // F-080 will add bot senders: set a party's kind to "bot" and the card gets the bot mark and tag.
  import AgentBadge from "./AgentBadge.svelte";
  import Markdown from "./Markdown.svelte";

  export interface Party {
    name: string;
    agent?: string;
    /** Reserved for F-080 Agent Hub bot addresses. */
    kind?: "session" | "bot";
  }

  let {
    dir,
    other,
    self,
    hop,
    limit,
    text,
  }: {
    dir: "in" | "out" | "reply" | "denied";
    /** The other session. */
    other: Party;
    /** This session. */
    self: Party;
    hop?: number;
    limit?: number;
    text: string;
  } = $props();

  const outgoing = $derived(dir === "out" || dir === "denied");
  const label = $derived(
    dir === "out" ? "Sent" : dir === "denied" ? "Not delivered" : dir === "reply" ? "Reply" : "Received",
  );
  const from = $derived(outgoing ? self : other);
  const to = $derived(outgoing ? other : self);
  const bot = $derived(!outgoing && other.kind === "bot");
</script>

{#snippet party(p: Party)}
  {#if p.kind === "bot"}
    <span class="bot" aria-hidden="true">{p.name.slice(0, 1).toUpperCase()}</span>
  {:else if p.agent}
    <span class="badge"><AgentBadge id={p.agent} size={12} /></span>
  {/if}
  <span class="name" title={p.name}>{p.name}</span>
{/snippet}

<div class="peer handoff" class:outgoing data-dir={dir} data-bot={bot ? "" : undefined}>
  <div class="hh">
    <span class="dir">
      <svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        {#if outgoing}<path d="M4 9h10M10 5l4 4-4 4" />{:else}<path d="M14 9H4M8 5 4 9l4 4" />{/if}
      </svg>
      {label}
    </span>
    {@render party(from)}
    <span class="arrow" aria-hidden="true">→</span>
    {@render party(to)}
    {#if bot}<span class="tag">Grok Bot</span>{/if}
    {#if hop !== undefined && limit !== undefined}<span class="hop">hop {hop}/{limit}</span>{/if}
  </div>
  <div class="hb">
    {#if dir === "reply"}
      <Markdown {text} />
    {:else}
      <p>{text}</p>
    {/if}
  </div>
</div>

<style>
  .handoff {
    margin: 0 0 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--pane);
    overflow: hidden;
  }
  .hh {
    display: flex; align-items: center; gap: 8px; min-width: 0;
    padding: 6px 12px; border-bottom: 1px solid var(--border);
    font-size: 12px; line-height: 16px; color: var(--ink-secondary);
  }
  .dir { display: inline-flex; align-items: center; gap: 5px; font-weight: 525; flex: none; color: var(--ink); }
  .outgoing .dir { color: var(--ink-secondary); }
  .arrow { color: var(--ink-tertiary); font-family: var(--font-mono); flex: none; }
  .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hop { margin-left: auto; flex: none; font-family: var(--font-mono); font-size: 11px; color: var(--ink-tertiary); }
  .badge {
    flex: none; display: grid; place-items: center; width: 18px; height: 18px;
    border: 1px solid var(--border-strong); border-radius: 4px;
  }
  .bot {
    flex: none; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%;
    background: var(--avatar-2); color: var(--canvas); font-size: 10px; font-weight: 650;
  }
  .tag {
    flex: none; padding: 0 6px; border: 1px solid var(--border-strong); border-radius: 8px;
    font-size: 11px; line-height: 16px;
  }
  .hb { padding: 7px 12px 8px; font-size: 15px; font-weight: 425; line-height: 24px; }
  .hb p { margin: 0; white-space: pre-wrap; }
  .outgoing { background: transparent; border-style: dashed; }
  .outgoing .hb { color: var(--ink-secondary); }
  /* F-080: messages from a Grok Bot. */
  .handoff[data-bot] { border-left: 3px solid var(--avatar-2); }
</style>
