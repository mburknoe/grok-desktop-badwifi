<script lang="ts">
  // Public display fields only. The app has no source for a name or plan yet,
  // so without them the row says what history has shown about the session.
  let {
    session = "unknown",
    name = "",
    plan = "",
  }: { session?: "signed-in" | "signed-out" | "unknown"; name?: string; plan?: string } = $props();

  const title = $derived(name || (session === "signed-out" ? "Not signed in" : "grok.com account"));
  const detail = $derived(
    plan || (session === "signed-out" ? "Sign in on grok.com" : session === "signed-in" ? "Signed in" : ""),
  );
  const initials = $derived(
    name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join(""),
  );
</script>

<div class="acct">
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
</div>

<style>
  .acct { display: flex; align-items: center; gap: 10px; height: 44px; margin-top: 4px; padding: 0 10px; border-top: 1px solid var(--border); }
  .face {
    width: 26px; height: 26px; flex: none; display: grid; place-items: center; border-radius: 50%;
    background: var(--pane); border: 1px solid var(--border-strong); font-size: 11px; font-weight: 650;
  }
  .who { min-width: 0; }
  .name, .plan { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { font-size: 13px; line-height: 16px; font-weight: 525; }
  .plan { font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
</style>
