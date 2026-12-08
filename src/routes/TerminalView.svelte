<script lang="ts">
  import { tick } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import Markdown from "../components/Markdown.svelte";
  import ToolCallCard from "../components/ToolCallCard.svelte";
  import { hideAgentTags } from "../lib/markdown";
  import type { PermissionAsk, Session } from "../lib/terminal/runtime";

  let {
    session,
    name = "",
    permission = null,
    onsend,
    onstop,
    onend,
    onanswer,
    oncwd,
    onnew,
    oncontinue = () => {},
    onresume = () => {},
  }: {
    session: Session | null;
    name?: string;
    permission?: PermissionAsk | null;
    onsend: (text: string) => Promise<boolean> | boolean;
    onstop: () => void;
    onend: () => void;
    onanswer: (optionId: string) => void;
    oncwd: (cwd: string) => void;
    onnew: () => void;
    oncontinue?: () => void;
    onresume?: () => void;
  } = $props();

  let draft = $state("");
  let scroller: HTMLDivElement | undefined = $state();

  const busy = $derived(session?.phase === "busy" || session?.phase === "starting");
  // Say up front when the CLI is missing, not only after the first Send.
  let cliMissing = $state(false);
  const locked = $derived(
    !session ||
      (session.phase === "draft" && cliMissing) || session.phase === "readonly" || session.phase === "ended" || session.phase === "starting" || session.phase === "busy",
  );
  const empty = $derived(!session || session.blocks.length === 0);
  const drafting = $derived(session?.phase === "draft");

  $effect(() => {
    if (!drafting) return;
    let live = true;
    invoke<boolean>("terminal_cli_found")
      .then((found) => {
        if (live) cliMissing = !found;
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  });

  $effect(() => {
    session?.blocks.length;
    session?.note;
    permission?.rpcId;
    void tick().then(() => {
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
  });

  async function submit() {
    const text = draft.trim();
    if (!text || locked) return;
    const sent = draft;
    draft = "";
    const ok = await onsend(text);
    if (!ok) draft = sent;
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  }
</script>

<section class="term">
  {#if !session}
    <div class="scroll" bind:this={scroller}>
      <div class="col empty">
        <h1>Terminal</h1>
        <p class="hint">Start a local grok session. If you are not signed in, run `grok login` in a terminal.</p>
        <button class="primary" onclick={onnew}>New session</button>
      </div>
    </div>
  {:else}
    <header class="bar">
      <h1 title={name}>{name}</h1>
      {#if session.phase === "draft" || session.phase === "error"}
        <input
          class="cwd"
          aria-label="Working directory"
          value={session.cwd}
          onchange={(e) => oncwd((e.currentTarget as HTMLInputElement).value)}
        />
      {:else}
        <p class="cwd">{session.cwd}</p>
      {/if}
      <button class="ghost" onclick={onend} disabled={session.phase === "ended"}>End</button>
    </header>
    <div class="scroll" bind:this={scroller}>
      <div class="col" class:empty>
        {#if empty}
          <h1 class="greet">Terminal</h1>
          <p class="hint">Plain transcript from the local grok CLI. Run `grok login` in a terminal if you are not signed in.</p>
        {/if}
        <!-- Block keys repeat across sessions; the id keeps an opened Thinking block from carrying over. -->
        {#each session.blocks as block (`${session.id}:${block.key}`)}
          {#if block.kind === "user"}
            <p class="user">{block.text}</p>
          {:else if block.kind === "agent"}
            <div class="agent"><Markdown text={block.text} /></div>
          {:else if block.kind === "thought"}
            {#if hideAgentTags(block.text).trim()}
              <details class="thought">
                <summary>Thinking</summary>
                <div class="thought-body"><Markdown text={block.text} /></div>
              </details>
            {/if}
          {:else if block.kind === "plan"}
            <article class="tool">
              <header>Plan</header>
              <pre>{block.text}</pre>
            </article>
          {:else if block.kind === "tool"}
            <ToolCallCard tool={block.tool} />
          {:else}
            <p class="status">{block.text}</p>
          {/if}
        {/each}
        {#if session.note}
          <p class="status">{session.note}</p>
        {:else if drafting && cliMissing}
          <p class="status">grok CLI not found. Install it, or set its path in Settings &gt; Terminal.</p>
        {/if}
        {#if session.phase === "readonly"}
          <div class="resume">
            <button type="button" class="primary" onclick={oncontinue}>Continue</button>
            <p class="status">Starts a new agent session in the same folder. This transcript stays.</p>
          </div>
        {:else if session.phase === "ended"}
          <div class="resume">
            <button type="button" class="ghost" onclick={session.acpSessionId ? onresume : oncontinue}>Resume</button>
          </div>
        {/if}
        {#if permission}
          <article class="tool ask">
            <header>Permission</header>
            <p class="ask-title">{permission.title}</p>
            {#if permission.detail}<pre>{permission.detail}</pre>{/if}
            <div class="opts">
              {#each permission.options as option (option.optionId)}
                <button
                  class={option.kind.startsWith("allow") ? "primary" : "ghost"}
                  onclick={() => onanswer(option.optionId)}
                >{option.name}</button>
              {/each}
            </div>
          </article>
        {/if}
      </div>
    </div>
    <form class="dock" class:island={empty} onsubmit={(e) => { e.preventDefault(); void submit(); }}>
      <textarea
        id="gd-terminal-composer"
        rows="1"
        placeholder={session.phase === "readonly" ? "Read-only" : session.phase === "ended" ? "Session ended" : "Send a prompt"}
        bind:value={draft}
        disabled={locked}
        onkeydown={onKey}
      ></textarea>
      {#if session.phase === "busy"}
        <button type="button" class="send" onclick={onstop} aria-label="Stop" title="Stop">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1.5" fill="currentColor" /></svg>
        </button>
      {:else}
        <button type="submit" class="send" disabled={locked || !draft.trim()} aria-label="Send" title="Send">
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14V4M4.5 8.5 9 4l4.5 4.5" /></svg>
        </button>
      {/if}
    </form>
  {/if}
</section>

<style>
  .term { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--canvas); color: var(--ink); }
  .bar {
    flex: none; display: flex; align-items: center; gap: 12px;
    padding: 10px 16px; border-bottom: 1px solid var(--border);
  }
  .bar h1 {
    margin: 0; font-size: 14px; font-weight: 525; line-height: 20px;
    max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .cwd {
    flex: 1; min-width: 0; margin: 0;
    font-family: var(--font-mono); font-size: 12px; line-height: 16px; color: var(--ink-tertiary);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    background: transparent; border: 0; padding: 0;
  }
  input.cwd { color: var(--ink-secondary); }
  .scroll { flex: 1; min-height: 0; overflow: auto; }
  .col { width: min(800px, 100%); margin: 0 auto; padding: 28px 20px 16px; }
  .col.empty { display: flex; flex-direction: column; justify-content: center; min-height: 100%; }
  .greet, .empty h1 { margin: 0 0 8px; font-size: 28px; font-weight: 525; line-height: normal; }
  .hint { margin: 0 0 16px; font-size: 14px; line-height: 20px; color: var(--ink-secondary); max-width: 46ch; }
  .user, .agent { margin: 0 0 16px; font-size: 15px; font-weight: 425; line-height: 24px; }
  .user { white-space: pre-wrap; }
  .thought { margin: 0 0 12px; font-size: 13px; line-height: 20px; color: var(--ink-tertiary); }
  .thought summary { width: fit-content; margin-left: -4px; padding: 0 4px; cursor: pointer; border-radius: 4px; }
  .thought summary:hover { color: var(--ink-secondary); }
  .thought summary:focus-visible { outline: 1px solid var(--border-strong); outline-offset: 2px; }
  .thought-body { margin: 6px 0 0 4px; padding-left: 12px; border-left: 1px solid var(--border); }
  .resume { display: flex; align-items: center; gap: 12px; margin: 0 0 12px; }
  .resume .status { margin: 0; }
  .status { margin: 0 0 12px; font-size: 12px; line-height: 16px; color: var(--ink-secondary); }
  .tool {
    margin: 0 0 12px; padding: 10px 12px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .tool header {
    display: flex; justify-content: space-between; gap: 8px;
    font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary);
  }
  .tool pre {
    margin: 8px 0 0; white-space: pre-wrap; word-break: break-word;
    font-family: var(--font-mono); font-size: 12px; line-height: 16px; color: var(--ink);
    max-height: 240px; overflow: auto;
  }
  .ask { border-color: var(--border-strong); }
  .ask-title { margin: 8px 0 0; font-size: 15px; line-height: 24px; }
  .opts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .primary, .ghost, .send {
    font-size: 14px; font-weight: 525; line-height: 20px; cursor: pointer;
    border-radius: var(--radius-control);
  }
  .primary { background: var(--ink); color: var(--canvas); border: 1px solid var(--ink); padding: 6px 12px; }
  .ghost { background: transparent; color: var(--ink-secondary); border: 1px solid var(--border); padding: 6px 12px; }
  .ghost:hover { color: var(--ink); }
  .ghost:disabled { color: var(--ink-tertiary); cursor: default; }
  .dock {
    flex: none; width: min(800px, calc(100% - 32px)); margin: 0 auto 16px;
    display: flex; gap: 8px; align-items: flex-end;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-island);
    padding: 10px 10px 10px 16px;
  }
  textarea {
    flex: 1; resize: none; min-height: 24px; max-height: 160px;
    background: transparent; color: var(--ink); border: 0; padding: 6px 0;
    -webkit-appearance: none; appearance: none; box-shadow: none;
    font: inherit; font-size: 15px; line-height: 24px;
  }
  textarea:focus { outline: none; }
  .dock:focus-within { border-color: var(--border-strong); }
  textarea::placeholder { color: var(--ink-tertiary); }
  textarea:disabled { color: var(--ink-tertiary); }
  .send {
    width: 36px; height: 36px; border-radius: 50%; padding: 0;
    background: var(--ink); color: var(--canvas); border: 0;
    display: grid; place-items: center; flex: none;
  }
  .send:disabled { background: var(--border); color: var(--ink-tertiary); cursor: default; }
</style>
