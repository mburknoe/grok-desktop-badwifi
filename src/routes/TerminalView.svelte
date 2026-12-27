<script lang="ts">
  import AgentMenu from "../components/AgentMenu.svelte";
  import ApprovalCard from "../components/ApprovalCard.svelte";
  import ComposerPopup from "../components/ComposerPopup.svelte";
  import AgentSwitcher from "../components/AgentSwitcher.svelte";
  import HandoffChip from "../components/HandoffChip.svelte";
  import HandoffCard from "../components/HandoffCard.svelte";
  import AskPrompt from "../components/AskPrompt.svelte";
  import AppMark from "../components/AppMark.svelte";
  import ChangesSummary from "../components/ChangesSummary.svelte";
  import ReviewPane from "../components/ReviewPane.svelte";
  import SidePanel from "../components/SidePanel.svelte";
  import { collectChanges, turnSummaries } from "../lib/terminal/changes";
  import { closeReview, openReview, review } from "../lib/terminal/review.svelte";
  import Icon from "../components/Icon.svelte";
  import { onMount, tick } from "svelte";
  import Markdown from "../components/Markdown.svelte";
  import PlanCard from "../components/PlanCard.svelte";
  import { planProgress, scrollToPlan } from "../lib/terminal/plan";
  import SessionControls from "../components/SessionControls.svelte";
  import ContextRing from "../components/ContextRing.svelte";
  import { contextMeter } from "../lib/terminal/usage";
  import { byCategory, nextValue, type ConfigValue } from "../lib/terminal/config";
  import SessionStatus from "../components/SessionStatus.svelte";
  import SessionMenu from "../components/SessionMenu.svelte";
  import ToolCallCard from "../components/ToolCallCard.svelte";
  import { GROK, agentName, agentsSnapshot, refreshAgents, signInHint, watchAgents } from "../lib/agents";
  import { CHAT_LABEL } from "../lib/handoff";
  import { hideAgentTags } from "../lib/markdown";
  import { draftOf, setDraft } from "../lib/terminal/drafts.svelte";
  import type { Ask } from "../lib/terminal/messaging";
  import type { PermissionAsk, Session } from "../lib/terminal/runtime";

  let {
    session,
    name = "",
    permission = null,
    asks = [],
    queued = 0,
    held = false,
    onsend,
    onstop,
    onend,
    onanswer,
    oncwd,
    onnew,
    oncontinue = () => {},
    onresume = () => {},
    onagentsettings = () => {},
    oninstall = () => {},
    onsendchat,
    onconfig = () => {},
    acceptAll = false,
    onacceptall = () => {},
    onhandoff = () => {},
    focused = true,
    onclosepane,
  }: {
    session: Session | null;
    name?: string;
    permission?: PermissionAsk | null;
    /** Other sessions asking to message or read this one. */
    asks?: Ask[];
    /** Agent messages waiting for this session. */
    queued?: number;
    /** A prompt of yours is already waiting ahead of them. */
    held?: boolean;
    onsend: (text: string, fromChat?: boolean) => Promise<boolean> | boolean;
    onstop: () => void;
    onend: () => void;
    onanswer: (optionId: string) => void;
    oncwd: (cwd: string) => void;
    onnew: (agentId?: string, cwd?: string) => void;
    onhandoff?: (agentId: string) => void;
    onagentsettings?: () => void;
    /** F-076: ask an agent to install the missing one. */
    oninstall?: (agentId: string) => void;
    oncontinue?: () => void;
    onresume?: () => void;
    /** "Send to Chat": only ever from a click on a message or a selection. */
    onsendchat?: (text: string) => void;
    /** F-056: change one of the agent's settings. */
    onconfig?: (configId: string, value: ConfigValue) => void;
    /** F-069: approve every permission request of this session. */
    acceptAll?: boolean;
    onacceptall?: (on: boolean) => void;
    /** F-065: false for the pane of a split that does not have focus. */
    focused?: boolean;
    /** F-065: set in a split, where each pane can be closed. */
    onclosepane?: () => void;
  } = $props();

  const progress = $derived(planProgress(session?.blocks ?? []));

  const config = $derived(session?.config ?? []);
  const live = $derived(session?.phase === "ready" || session?.phase === "busy");
  /** F-063: null until the agent has said both how full the context is and how big. */
  const meter = $derived(contextMeter(session?.usage));

  const draft = $derived(session ? draftOf(session.id) : { text: "", fromChat: false });
  // The box has no auto-grow; show enough of a longer draft to review it.
  const rows = $derived(
    Math.min(6, draft.text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 80)), 0)),
  );
  /** Transcript text the person has selected. */
  let picked = $state("");

  function onSelection() {
    const selection = window.getSelection();
    const inside = (node: Node | null) => !!node && !!scroller?.contains(node);
    const held = selection && !selection.isCollapsed && inside(selection.anchorNode) && inside(selection.focusNode);
    picked = held ? selection.toString().trim() : "";
  }
  let scroller: HTMLDivElement | undefined = $state();

  const busy = $derived(session?.phase === "busy" || session?.phase === "starting");
  let agents = $state(agentsSnapshot());
  onMount(() => watchAgents(() => (agents = agentsSnapshot())));
  const agentId = $derived(session?.agentId ?? agents.default);
  const info = $derived(agents.agents.find((agent) => agent.id === agentId) ?? null);
  const agentLabel = $derived(info?.name ?? agentName(agentId));
  // Say up front when the agent is missing, not only after the first Send.
  const missing = $derived(!!info && !info.found);
  // While agent messages wait, you can still type: your prompt goes ahead of them.
  const jumping = $derived(session?.phase === "busy" && queued > 0 && !held);
  const locked = $derived(
    !session ||
      (session.phase === "draft" && missing) || session.phase === "readonly" || session.phase === "ended" || session.phase === "starting" || (session.phase === "busy" && !jumping),
  );
  let picker = $state<{ x: number; y: number } | null>(null);
  let pickButton = $state<HTMLButtonElement>();

  function togglePicker() {
    if (picker) {
      picker = null;
      return;
    }
    const rect = pickButton!.getBoundingClientRect();
    picker = { x: Math.max(8, rect.right - 300), y: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 420)) };
  }
  const empty = $derived(!session || session.blocks.length === 0);
  const drafting = $derived(session?.phase === "draft");

  $effect(() => {
    if (!session || drafting) void refreshAgents();
  });

  $effect(() => {
    session?.blocks.length;
    session?.note;
    permission?.rpcId;
    asks.length;
    void tick().then(toBottom);
  });

  // #200: a resize keeps the transcript at its end, but only if it was there.
  let pinned = true;
  let size = "";
  const sizeOf = (el: HTMLElement) => `${el.clientWidth}x${el.clientHeight}`;
  const atEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= 2;

  function toBottom() {
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
    pinned = true;
  }

  function onScroll() {
    // A scroll that comes with a resize is the browser's reflow, not the person.
    if (scroller && sizeOf(scroller) === size) pinned = atEnd(scroller);
  }

  $effect(() => {
    const el = scroller;
    if (!el || typeof ResizeObserver === "undefined") return;
    size = sizeOf(el);
    const observer = new ResizeObserver(() => {
      const resized = sizeOf(el) !== size;
      size = sizeOf(el);
      if (resized && pinned) el.scrollTop = el.scrollHeight;
      pinned = atEnd(el);
    });
    observer.observe(el);
    // The content too: opening a Thinking block can leave the end behind without a scroll.
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  });

  // F-060: what the session changed, per turn and in all.
  const summaries = $derived(session ? turnSummaries(session.blocks, session.cwd) : new Map());
  const changed = $derived(session && review.open ? collectChanges(session.blocks, session.cwd) : []);
  const lastKey = $derived(session?.blocks[session.blocks.length - 1]?.key);
  async function submit() {
    const text = draft.text.trim();
    if (!session || !text || locked) return;
    const id = session.id;
    const sent = draft;
    setDraft(id, "");
    const ok = await (sent.fromChat ? onsend(text, true) : onsend(text));
    if (!ok) setDraft(id, sent.text, sent.fromChat);
  }

  /** F-062: "/" commands and "@" files. It takes the list keys while it is open. */
  let box = $state<HTMLTextAreaElement>();
  let popup = $state<ComposerPopup>();

  function onKey(e: KeyboardEvent) {
    if (popup?.handleKey(e)) return;
    // F-060: Esc closes the side panel before it does anything else.
    if (e.key === "Escape" && !e.shiftKey && review.open) {
      e.preventDefault();
      e.stopPropagation();
      closeReview();
      return;
    }
    // F-056: Shift+Tab steps through the agent's modes, when it has them.
    if (e.key === "Tab" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && live) {
      const mode = byCategory(config, "mode");
      const next = mode && nextValue(mode);
      if (mode && next !== null) {
        e.preventDefault();
        onconfig(mode.id, next);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  }
</script>

<svelte:document onselectionchange={onSelection} />

<div class="frame">
<section class="term">
  {#if !session}
    <div class="scroll" bind:this={scroller}>
      <div class="col empty">
        <span class="brand"><AppMark size={72} /></span>
        <h1>Terminal</h1>
        <p class="hint">Start a local {agentLabel} session. If you are not signed in, {signInHint(agentId)}.</p>
        <div class="split">
          <button class="primary main" onclick={() => onnew()}>New session</button>
          <button
            type="button"
            class="primary arrow"
            bind:this={pickButton}
            aria-label="Choose agent for new session"
            aria-haspopup="menu"
            aria-expanded={picker !== null}
            onmousedown={(event) => event.stopPropagation()}
            onclick={togglePicker}
          ><Icon name="chevron" size={14} /></button>
        </div>
        {#if picker}
          <AgentMenu
            x={picker.x}
            y={picker.y}
            onpick={(agent) => {
              picker = null;
              onnew(agent);
            }}
            onsettings={() => {
              picker = null;
              onagentsettings();
            }}
            onclose={(refocus) => {
              picker = null;
              if (refocus) pickButton?.focus();
            }}
          />
        {/if}
      </div>
    </div>
  {:else}
    <!-- F-065: half the width in a split, so the folder moves to the title's tooltip. -->
    <header class="bar" class:compact={!!onclosepane}>
      <h1 title={onclosepane ? `${name}\n${session.cwd}` : name}>{name}</h1>
      <AgentSwitcher
        {agentId}
        running={!!session.procId}
        {busy}
        canHandoff={session.blocks.some((block) => block.kind === "user" || block.kind === "agent")}
        onnew={(agent) => onnew(agent, session.cwd)}
        {onhandoff}
        onsettings={onagentsettings}
        {oninstall}
      />
      <SessionStatus id={session.id} />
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
      <SessionMenu id={session.id} />
      {#if progress}
        <button type="button" class="pill" onclick={() => scrollToPlan(scroller)} title="Show the plan">Plan {progress.done}/{progress.total}</button>
      {/if}
      <button class="ghost" onclick={onend} disabled={session.phase === "ended"}>End</button>
      {#if onclosepane}
        <button type="button" class="ghost close" onclick={onclosepane} aria-label="Close pane" title="Close pane"><Icon name="close" size={14} /></button>
      {/if}
    </header>
    <div class="scroll" bind:this={scroller} onscroll={onScroll} id={focused ? "gd-terminal-transcript" : undefined} tabindex="-1">
      <div class="col" class:empty>
        {#if empty}
          <span class="brand"><AppMark size={72} /></span>
          <h1 class="greet">Terminal</h1>
          <p class="hint">Plain transcript from the local {agentId === GROK ? "grok CLI" : agentLabel}. If you are not signed in, {signInHint(agentId)}.</p>
        {/if}
        {#if session.handoffFrom}<HandoffChip id={session.handoffFrom} dir="from" />{/if}
        <!-- Block keys repeat across sessions; the id keeps an opened Thinking block from carrying over. -->
        {#each session.blocks as block (`${session.id}:${block.key}`)}
          {#if block.kind === "user"}
            <!-- F-081: the person's own messages are right-aligned blue bubbles. -->
            <div class="msg mine">
              {#if block.from === "chat"}
                <span class="chip"><Icon name="chat" size={12} />{CHAT_LABEL}</span>
              {/if}
              <p class="user bubble">{block.text}</p>
              {@render toChat(block.text)}
            </div>
          {:else if block.kind === "agent"}
            <div class="msg">
              <div class="agent"><Markdown text={block.text} /></div>
              {@render toChat(hideAgentTags(block.text))}
            </div>
          {:else if block.kind === "thought"}
            {#if hideAgentTags(block.text).trim()}
              <details class="thought">
                <summary>Thinking</summary>
                <div class="thought-body"><Markdown text={block.text} /></div>
              </details>
            {/if}
          {:else if block.kind === "plan"}
            <PlanCard entries={block.entries} text={block.text} />
          {:else if block.kind === "peer"}
            <HandoffCard
              dir={block.dir}
              other={{ name: block.name, agent: block.agent }}
              self={{ name: name || session.title, agent: agentId }}
              hop={block.hop}
              limit={block.limit}
              text={block.text}
            />
          {:else if block.kind === "tool"}
            <ToolCallCard tool={block.tool} />
          {:else}
            <p class="status">{block.text}</p>
          {/if}
          {@const summary = summaries.get(block.key)}
          {#if summary}
            <ChangesSummary
              {summary}
              running={session.phase === "busy" && block.key === lastKey}
              onreview={() => openReview(summary.paths[0])}
            />
          {/if}
        {/each}
        {#if session.handoffTo}<HandoffChip id={session.handoffTo} dir="to" />{/if}
        <!-- grok's sign-in note is just the hint the empty state already shows above. -->
        {#if session.note && !(empty && agentId === GROK && session.note === signInHint(GROK))}
          <p class="status">{session.note}</p>
        {:else if drafting && missing}
          <p class="status">
            {agentLabel} not found. {info?.problem || (info?.install ? `Install: ${info.install}.` : "Install it.")}
            Or set its path in Settings &gt; Terminal &amp; Agents.
          </p>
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
        {#each asks as ask (ask.id)}
          <article class="tool ask"><AskPrompt {ask} /></article>
        {/each}
        {#if held}
          <p class="status">Your prompt is next, ahead of {queued} queued {queued === 1 ? "message" : "messages"}.</p>
        {:else if queued > 0}
          <p class="status">{queued} {queued === 1 ? "message" : "messages"} from other sessions waiting.</p>
        {/if}
        {#if permission}
          {#key `${session.id}:${permission.rpcId}`}
            <ApprovalCard {permission} cwd={session.cwd} keys={focused} {onanswer} />
          {/key}
        {/if}
      </div>
    </div>
    <div class="above">
      {#if picked && onsendchat}
        <!-- Pressing it must not drop the selection it is about to send. -->
        <button type="button" class="ghost selection" onmousedown={(e) => e.preventDefault()} onclick={() => onsendchat(picked)}>
          <Icon name="chat" size={14} />Send selection to Chat
        </button>
      {/if}
      {#if draft.fromChat}
        <span class="chip"><Icon name="chat" size={12} />{CHAT_LABEL}</span>
      {/if}
    </div>
    <form class="dock" class:island={empty} class:chips={config.length > 0 || !!meter} onsubmit={(e) => { e.preventDefault(); void submit(); }}>
      <textarea
        id={focused ? "gd-terminal-composer" : undefined}
        bind:this={box}
        {rows}
        placeholder={session.phase === "readonly" ? "Read-only" : session.phase === "ended" ? "Session ended" : jumping ? "Your prompt goes ahead of the queued messages" : "Send a prompt"}
        bind:value={() => draft.text, (value) => setDraft(session.id, value)}
        disabled={locked}
        onkeydown={onKey}
      ></textarea>
      <ComposerPopup
        bind:this={popup}
        textarea={box}
        sessionId={session.id}
        cwd={session.cwd}
        commands={session.commands}
        text={draft.text}
        disabled={locked}
        onreplace={(text) => setDraft(session.id, text)}
      />
      {#if live || config.length > 0 || meter}
        <SessionControls options={config} disabled={!live} onset={onconfig} {acceptAll} onaccept={onacceptall}>
          {#snippet extra()}
            {#if meter && session.usage}
              <ContextRing
                {meter}
                usage={session.usage}
                canCompact={!!session.commands?.some((command) => command.name === "compact")}
                disabled={locked || session.phase === "busy"}
                {focused}
                oncompact={() => void onsend("/compact")}
              />
            {/if}
          {/snippet}
        </SessionControls>
      {/if}
      {#if session.phase === "busy"}
        <button type="button" class="send" onclick={onstop} aria-label="Stop" title="Stop">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1.5" fill="currentColor" /></svg>
        </button>
      {:else}
        <button type="submit" class="send" disabled={locked || !draft.text.trim()} aria-label="Send" title="Send">
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14V4M4.5 8.5 9 4l4.5 4.5" /></svg>
        </button>
      {/if}
    </form>
  {/if}
</section>
{#if session && review.open}
  <SidePanel tabs={[{ id: "changes", label: "Changes", count: changed.length }]} active="changes" onclose={closeReview}>
    {#key session.id}
      <ReviewPane
        session={session.id}
        files={changed}
        busy={session.phase === "busy" || session.phase === "starting"}
        canSend={!locked}
        onsend={(text) => onsend(text)}
      />
    {/key}
  </SidePanel>
{/if}
</div>

{#snippet toChat(text: string)}
  {#if onsendchat && text.trim()}
    <button type="button" class="tochat" onclick={() => onsendchat(text)}><Icon name="chat" size={12} />Send to Chat</button>
  {/if}
{/snippet}

<style>
  .frame { flex: 1; min-height: 0; display: flex; }
  .term { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--canvas); color: var(--ink); }
  .bar {
    flex: none; display: flex; align-items: center; gap: 12px;
    padding: 10px 16px; border-bottom: 1px solid var(--border);
  }
  .compact { flex-wrap: wrap; gap: 8px; padding-inline: 12px; }
  .compact h1 { flex: 1 1 0; min-width: 48px; }
  .compact p.cwd { display: none; }
  .compact input.cwd { flex-basis: 40px; }
  /* The mark alone; the sidebar and the card carry the words. */
  .compact :global(.session-status) { font-size: 0; gap: 0; }
  .pill {
    flex: none; padding: 3px 10px; cursor: pointer; white-space: nowrap;
    background: transparent; color: var(--ink-secondary); border: 1px solid var(--border); border-radius: 13px;
    font: inherit; font-size: 12px; line-height: 16px;
  }
  .pill:hover { color: var(--ink); border-color: var(--border-strong); }
  .pill:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  .close { display: grid; place-items: center; padding: 8px; }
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
  .split { display: flex; gap: 1px; width: fit-content; }
  .split .main { border-radius: var(--radius-control) 0 0 var(--radius-control); }
  .split .arrow { display: grid; place-items: center; padding: 6px 8px; border-radius: 0 var(--radius-control) var(--radius-control) 0; }
  .scroll { flex: 1; min-height: 0; overflow: auto; }
  .scroll:focus { outline: none; }
  .col { width: min(800px, 100%); margin: 0 auto; padding: 28px 20px 16px; }
  .col.empty { display: flex; flex-direction: column; justify-content: center; min-height: 100%; }
  .brand { margin: 0 0 12px; }
  .greet, .empty h1 { margin: 0 0 8px; font-size: 28px; font-weight: 525; line-height: normal; }
  .hint { margin: 0 0 16px; font-size: 14px; line-height: 20px; color: var(--ink-secondary); max-width: 46ch; }
  .msg { position: relative; margin: 0 0 20px; }
  .msg > .user, .msg > .agent { margin: 0; }
  .msg > .chip { margin-bottom: 6px; }
  /* F-081: the person's own messages, an exception to the no-bubbles rule (DESIGN.md). */
  .mine { display: flex; flex-direction: column; align-items: flex-end; }
  .msg > .user.bubble {
    max-width: 75%; padding: 8px 14px;
    background: var(--accent); color: var(--on-accent);
    border-radius: 18px 18px 4px 18px;
  }
  /* In the gap under the message, shown on hover and for the keyboard. */
  .tochat {
    position: absolute; top: 100%; right: 0; z-index: 1; margin-top: -2px; opacity: 0;
    display: inline-flex; align-items: center; gap: 6px; padding: 1px 8px; cursor: pointer;
    background: var(--canvas); color: var(--ink-secondary); border: 1px solid var(--border); border-radius: var(--radius-control);
    font: inherit; font-size: 12px; line-height: 16px;
  }
  .msg:hover .tochat, .tochat:focus-visible { opacity: 1; }
  .tochat:hover { color: var(--ink); }
  .tochat:focus-visible, .selection:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
  /* Floats over the transcript's end, so selecting text does not move it. */
  .above {
    position: relative; z-index: 2; flex: none; width: min(800px, calc(100% - 32px)); margin: 0 auto;
    display: flex; align-items: center; gap: 8px;
  }
  .above .chip { margin-bottom: 6px; }
  .above .selection {
    position: absolute; right: 0; bottom: 6px; display: inline-flex; align-items: center; gap: 6px;
    background: var(--elevated); border-color: var(--border-strong);
  }
  .user, .agent { margin: 0 0 16px; font-size: 15px; font-weight: 425; line-height: 24px; }
  .user { white-space: pre-wrap; }
  .thought { margin: 0 0 12px; font-size: 13px; line-height: 20px; color: var(--ink-tertiary); }
  .thought summary { width: fit-content; margin-left: -4px; padding: 0 4px; cursor: pointer; border-radius: 4px; }
  .thought summary:hover { color: var(--ink-secondary); }
  .thought summary:focus-visible { outline: 1px solid var(--border-strong); outline-offset: 2px; }
  .thought-body { margin: 6px 0 0 4px; padding-left: 12px; border-left: 1px solid var(--border); }
  .chip {
    display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px;
    border: 1px solid var(--border-strong); border-radius: 10px;
    font-size: 12px; line-height: 16px; font-weight: 525; color: var(--ink-secondary);
  }
  .resume { display: flex; align-items: center; gap: 12px; margin: 0 0 12px; }
  .resume .status { margin: 0; }
  .status { margin: 0 0 12px; font-size: 12px; line-height: 16px; color: var(--ink-secondary); }
  .tool {
    margin: 0 0 12px; padding: 10px 12px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .ask { border-color: var(--border-strong); }
  .primary, .ghost, .send {
    font-size: 14px; font-weight: 525; line-height: 20px; cursor: pointer;
    border-radius: var(--radius-control);
  }
  .primary { background: var(--ink); color: var(--canvas); border: 1px solid var(--ink); padding: 6px 12px; }
  .ghost { background: transparent; color: var(--ink-secondary); border: 1px solid var(--border); padding: 6px 12px; }
  .ghost:hover { color: var(--ink); }
  .ghost:disabled { color: var(--ink-tertiary); cursor: default; }
  .dock {
    position: relative; flex: none; width: min(800px, calc(100% - 32px)); margin: 0 auto 16px;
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
  /* F-056: with chips, the text takes its own line above them and the send button. */
  .dock.chips { flex-wrap: wrap; }
  .dock.chips textarea { flex-basis: 100%; }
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
