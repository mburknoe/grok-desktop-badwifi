<script lang="ts">
  // F-082: the details popover. Providers from ai-usagebar, the Grok weekly figure, live ACP sessions.
  import AgentBadge from "./AgentBadge.svelte";
  import AgentUsageInstall from "./AgentUsageInstall.svelte";
  import AgentUsageMark from "./AgentUsageMark.svelte";
  import { countdown, levelOf, markId, updatedText, type SessionUsage } from "../lib/agentUsage/model";
  import { refreshAgentUsage, type AgentUsageState } from "../lib/agentUsage/store";
  import { contextMeter } from "../lib/terminal/usage";
  import { fmt, formatAccount, usageMissText } from "../lib/usage/format";

  let { usage, sessions, now }: { usage: AgentUsageState; sessions: SessionUsage[]; now: number } = $props();

  const report = $derived(usage.report);
  const entries = $derived(report?.entries ?? []);
  // Providers the user never set up are left out. Real errors stay.
  const shown = $derived(entries.filter((entry) => !(entry.status === "error" && entry.error === "Not configured")));
  const installed = $derived(report !== null && report.state !== "missing");
  // The Grok weekly figure stays, unless ai-usagebar already reported SuperGrok.
  const hasSuperGrok = $derived(entries.some((entry) => entry.status === "ready" && entry.id.toLowerCase() === "supergrok"));
  const account = $derived(usage.account);
  const grokPercent = $derived(
    account?.state === "ok" && account.used !== null && account.limit && account.limit > 0
      ? Math.min(100, (account.used / account.limit) * 100)
      : null,
  );
</script>

<div class="pop" role="dialog" aria-label="Global Agent Usage">
  <header>
    <strong>Global Agent Usage</strong>
    <span class="when">{report ? updatedText(report.fetched_at_ms, now) : "Live"}</span>
    <button type="button" class="small" disabled={usage.loading} onclick={() => void refreshAgentUsage(true)}>Refresh</button>
  </header>

  {#if installed}
    {#each shown as entry (entry.id)}
      <section>
        <div class="head">
          <AgentUsageMark mark={markId(entry.id)} />
          <span class="nm">{entry.display_name}</span>
          {#if entry.plan}<span class="dim">{entry.plan}</span>{/if}
          {#if entry.stale}<span class="stale">stale</span>{/if}
        </div>
        {#if entry.status === "error"}
          <p class="quiet">{entry.error ?? "Unavailable"}</p>
        {:else}
          {#each entry.metrics as metric}
            {@const level = levelOf(metric.percent, metric.severity)}
            {@const left = countdown(metric.reset_at, now)}
            <div class="row {level}">
              <span class="lb">{metric.label}</span>
              {#if metric.percent !== null}
                <span class="bar" aria-hidden="true"><i style:width="{metric.percent}%"></i></span>
              {:else}<span class="bar none"></span>{/if}
              <span class="val">{metric.percent !== null ? `${Math.round(metric.percent)}%` : (metric.value ?? "")}</span>
              <span class="rs">{left ?? ""}</span>
            </div>
          {/each}
        {/if}
      </section>
    {/each}
  {/if}

  {#if !hasSuperGrok}
    <section>
      <div class="head"><AgentUsageMark mark="grok" /><span class="nm">Grok weekly</span></div>
      {#if account?.state === "ok"}
        {#if grokPercent !== null}
          <div class="row {levelOf(grokPercent, null)}">
            <span class="lb">Weekly</span>
            <span class="bar" aria-hidden="true"><i style:width="{grokPercent}%"></i></span>
            <span class="val">{Math.round(grokPercent)}%</span>
            <span class="rs">{countdown(account.resetAt, now) ?? ""}</span>
          </div>
        {:else}<p class="quiet">{formatAccount(account)}</p>{/if}
      {:else}
        <p class="quiet">{account ? usageMissText(account).long : "Checking…"}</p>
      {/if}
    </section>
  {/if}

  <section>
    <div class="head"><span class="nm">Live sessions</span></div>
    {#each sessions as session (session.id)}
      {@const meter = contextMeter(session.usage)}
      <div class="sess">
        <AgentBadge id={session.agentId} size={14} />
        <span class="nm trunc">{session.name}</span>
        <span class="dim">
          {#if meter}{meter.percent}% of {fmt(meter.size)} context{/if}
          {#if session.usage.cost}{meter ? " · " : ""}{session.usage.cost.currency === "USD" ? "$" : ""}{session.usage.cost.amount.toFixed(2)}{session.usage.cost.currency === "USD" ? "" : ` ${session.usage.cost.currency}`}{/if}
        </span>
      </div>
    {:else}
      <p class="quiet">No open session has reported usage yet.</p>
    {/each}
  </section>

  <footer>
    {#if installed}
      <span class="dim">Source: ai-usagebar{report?.version ? ` ${report.version}` : ""}</span>
      {#if report?.error}<span class="quiet">{report.error}</span>{/if}
    {:else}
      <p class="quiet">ai-usagebar not found — showing live session context</p>
      <AgentUsageInstall {usage} />
    {/if}
  </footer>
</div>

<style>
  .pop {
    width: 340px; max-width: calc(100vw - 24px); max-height: min(70vh, 520px); overflow: auto; box-sizing: border-box;
    padding: 12px; background: var(--elevated); color: var(--ink); text-align: left;
    border: 1px solid var(--border-strong); border-radius: var(--radius-control);
    font-size: 12px; line-height: 16px; white-space: normal;
  }
  header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  header strong { font-size: 13px; font-weight: 525; flex: 1; }
  .when, .dim { color: var(--ink-tertiary); }
  section { padding: 8px 0; border-top: 1px solid var(--border); }
  .head { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; color: var(--ink-secondary); }
  .nm { color: var(--ink); font-weight: 525; }
  .trunc { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .stale { color: var(--warn); border: 1px solid var(--warn); border-radius: 4px; padding: 0 4px; font-size: 11px; }
  .row { display: grid; grid-template-columns: 56px 1fr 40px 56px; align-items: center; gap: 8px; padding: 2px 0; }
  .lb { color: var(--ink-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bar { height: 4px; background: var(--border); border-radius: 0; position: relative; }
  .bar i { position: absolute; inset: 0 auto 0 0; background: var(--ink-secondary); }
  .row.high .bar i { background: var(--warn); }
  .row.high .val { color: var(--warn); }
  .row.critical .bar i { background: var(--danger); }
  .row.critical .val { color: var(--danger); }
  .val { text-align: right; font-variant-numeric: tabular-nums; }
  .rs { text-align: right; color: var(--ink-tertiary); font-variant-numeric: tabular-nums; }
  .sess { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
  .quiet { margin: 2px 0; color: var(--ink-tertiary); }
  footer { padding-top: 8px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 4px; }
  .small {
    font: inherit; padding: 1px 8px; cursor: pointer; background: none; color: var(--ink-secondary);
    border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  .small:hover:not(:disabled) { color: var(--ink); border-color: var(--border-strong); }
  .small:disabled { color: var(--ink-tertiary); cursor: default; }
  .small:focus-visible { outline: 2px solid var(--border-strong); outline-offset: 1px; }
</style>
