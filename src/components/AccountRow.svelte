<script lang="ts">
  // Public display fields only. F-032: the name and email come from the grok
  // CLI login (Rust reads just those two fields), and the face shows the
  // initials, as grok.com's own account button does. Without a name the row
  // says what history has shown about the session.
  // F-024: the row opens a menu with Files and grok.com's account entries.
  import { tick, type Snippet } from "svelte";
  import type { SideLink } from "../lib/sidebarNav";
  import { initialsOf } from "../lib/usage/identity";

  let {
    session = "unknown",
    name = "",
    email = "",
    links = [],
    onopen = () => {},
    trailing,
  }: {
    session?: "signed-in" | "signed-out" | "unknown";
    name?: string;
    email?: string;
    links?: SideLink[];
    onopen?: (link: SideLink) => void;
    /** Drawn at the right end of the row, outside the menu button (the Settings cog). */
    trailing?: Snippet;
  } = $props();

  let open = $state(false);
  let root = $state<HTMLElement | null>(null);
  let menu = $state<HTMLElement | null>(null);

  async function toggle() {
    open = !open;
    if (open) {
      await tick();
      menu?.querySelector<HTMLButtonElement>("button")?.focus();
    }
  }

  function pick(link: SideLink) {
    open = false;
    onopen(link);
  }

  function onMenuKey(event: KeyboardEvent) {
    const items = [...(menu?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      open = false;
      root?.querySelector<HTMLButtonElement>(".acct")?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    }
  }

  function onWindowClick(event: MouseEvent) {
    if (open && root && !root.contains(event.target as Node)) open = false;
  }

  // The CLI login lives outside the app's profile, so its name shows only once
  // grok.com itself has confirmed a session (a good list, live or cached).
  // Offline or signed out, the row never borrows the CLI's name.
  const shownName = $derived(session === "signed-in" ? name : "");
  const title = $derived(shownName || (session === "signed-out" ? "Not signed in" : "grok.com account"));
  const detail = $derived(
    shownName ? "" : session === "signed-out" ? "Sign in on grok.com" : session === "signed-in" ? "Signed in" : "",
  );
  const initials = $derived(initialsOf(shownName));
</script>

<svelte:window onclick={onWindowClick} />

<div class="wrap" bind:this={root}>
{#if open && links.length > 0}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div class="menu" role="menu" aria-label="grok.com account" tabindex="-1" bind:this={menu} onkeydown={onMenuKey}>
    {#if shownName}
      <div class="ident">
        <div class="name">{shownName}</div>
        {#if email}<div class="plan">{email}</div>{/if}
      </div>
    {/if}
    {#each links as link (link.id)}
      <button type="button" role="menuitem" onclick={() => pick(link)}>{link.label}</button>
    {/each}
  </div>
{/if}
<div class="line">
<button
  type="button"
  class="acct"
  aria-haspopup="menu"
  aria-expanded={open}
  disabled={links.length === 0}
  onclick={() => void toggle()}
>
  <span class="face" aria-hidden="true">
    {#if initials}
      {initials}
    {:else}
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5">
        <circle cx="7" cy="4.75" r="2.25" /><path d="M2.75 12a4.25 4.25 0 0 1 8.5 0" />
      </svg>
    {/if}
  </span>
  <div class="who">
    <div class="name">{title}</div>
    {#if detail}<div class="plan">{detail}</div>{/if}
  </div>
</button>
{@render trailing?.()}
</div>
</div>

<style>
  .wrap { position: relative; margin-top: 4px; border-top: 1px solid var(--border); padding-top: 4px; }
  .line { display: flex; align-items: center; gap: 4px; }
  .ident { padding: 6px 10px 8px; margin-bottom: 4px; border-bottom: 1px solid var(--border); }
  .ident .name { font-size: 14px; line-height: 20px; }
  .acct {
    display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; height: 40px; padding: 0 10px;
    font: inherit; color: var(--ink); text-align: left; background: none; border: 0;
    border-radius: var(--radius-control); cursor: pointer;
  }
  .acct:hover:not(:disabled), .acct[aria-expanded="true"] { background: var(--pane); }
  .acct:focus-visible { outline: 2px solid var(--border-strong); outline-offset: -2px; }
  .acct:disabled { cursor: default; }
  .menu {
    position: absolute; left: 0; right: 0; bottom: calc(100% + 4px); z-index: 5;
    display: grid; padding: 4px;
    background: var(--elevated); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .menu button {
    font: inherit; font-size: 14px; line-height: 20px; text-align: left; color: var(--ink);
    background: none; border: 0; border-radius: var(--radius-control); padding: 6px 10px; cursor: pointer;
  }
  /* #135: same as the agent menu; script focus is not :focus-visible in WebKitGTK. */
  .menu button:hover, .menu button:focus, .menu button:focus-visible { background: var(--pane); outline: none; }
  /* While the pointer is on another item, only the hovered item is lit. */
  .menu:hover button:focus:not(:hover) { background: none; }
  .face {
    width: 26px; height: 26px; flex: none; display: grid; place-items: center; border-radius: 50%;
    background: var(--pane); border: 1px solid var(--border-strong); font-size: 11px; font-weight: 650;
  }
  .who { min-width: 0; }
  .name, .plan { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { font-size: 13px; line-height: 16px; font-weight: 525; }
  .plan { font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
</style>
