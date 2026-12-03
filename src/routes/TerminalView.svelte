<script lang="ts">
  import { tick } from "svelte";
  import type { PermissionAsk, Session } from "../lib/terminal/runtime";

  let {
    session,
    permission = null,
    onsend,
    onstop,
    onend,
    onanswer,
    oncwd,
    onnew,
  }: {
    session: Session | null;
    permission?: PermissionAsk | null;
    onsend: (text: string) => Promise<boolean> | boolean;
    onstop: () => void;
    onend: () => void;
    onanswer: (optionId: string) => void;
    oncwd: (cwd: string) => void;
    onnew: () => void;
  } = $props();

  let draft = $state("");
  let scroller: HTMLDivElement | undefined = $state();

  const busy = $derived(session?.phase === "busy" || session?.phase === "starting");
  const locked = $derived(
    !session || session.phase === "readonly" || session.phase === "ended" || session.phase === "starting" || session.phase === "busy",
  );
  const empty = $derived(!session || session.blocks.length === 0);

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
      <h1>{session.title}</h1>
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
        {#each session.blocks as block (block.key)}
          {#if block.kind === "user"}
            <p class="user">{block.text}</p>
          {:else if block.kind === "agent"}
            <p class="agent">{block.text}</p>
          {:else if block.kind === "thought"}
            <p class="thought">{block.text}</p>
          {:else if block.kind === "plan"}
            <article class="tool">
              <header>Plan</header>
              <pre>{block.text}</pre>
            </article>
          {:else if block.kind === "tool"}
            <article class="tool">
              <header>
                <span>{block.tool.title}</span>
                {#if block.tool.status}<span class="meta">{block.tool.status}</span>{/if}
              </header>
              {#if block.tool.detail}<pre>{block.tool.detail}</pre>{/if}
              {#if block.tool.output}<pre>{block.tool.output}</pre>{/if}
            </article>
          {:else}
            <p class="status">{block.text}</p>
          {/if}
        {/each}
        {#if session.note}<p class="status">{session.note}</p>{/if}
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
        <button type="button" class="send" onclick={onstop} aria-label="Stop">Stop</button>
      {:else}
        <button type="submit" class="send" disabled={locked || !draft.trim()} aria-label="Send">Send</button>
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
  .user, .agent { margin: 0 0 16px; font-size: 15px; font-weight: 425; line-height: 24px; white-space: pre-wrap; }
  .thought { margin: 0 0 12px; font-size: 13px; line-height: 20px; color: var(--ink-tertiary); white-space: pre-wrap; }
  .status { margin: 0 0 12px; font-size: 12px; line-height: 16px; color: var(--ink-secondary); }
  .tool {
    margin: 0 0 12px; padding: 10px 12px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .tool header {
    display: flex; justify-content: space-between; gap: 8px;
    font-size: 13px; font-weight: 650; line-height: 16px; color: var(--ink-secondary);
  }
  .tool .meta { font-weight: 425; color: var(--ink-tertiary); }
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
    font: inherit; font-size: 15px; line-height: 24px;
  }
  textarea::placeholder { color: var(--ink-tertiary); }
  textarea:disabled { color: var(--ink-tertiary); }
  .send {
    width: 36px; height: 36px; border-radius: 50%; padding: 0;
    background: var(--ink); color: var(--canvas); border: 0;
  }
  .send:disabled { background: var(--border); color: var(--ink-tertiary); cursor: default; }
</style>
