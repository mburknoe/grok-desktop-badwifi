<script lang="ts">
  // F-057: a ring while working, a dot when the session needs a look. Idle shows nothing.
  import { STATUS_LABEL, type Status } from "../lib/terminal/status";

  /** `decorative`: the words are already next to it. */
  let { status, decorative = false }: { status: Status; decorative?: boolean } = $props();
</script>

{#if status !== "idle"}
  <span
    class="status-mark"
    data-status={status}
    role={decorative ? undefined : "img"}
    aria-label={decorative ? undefined : STATUS_LABEL[status]}
    aria-hidden={decorative ? "true" : undefined}
    title={decorative ? undefined : STATUS_LABEL[status]}
  ></span>
{/if}

<style>
  .status-mark { flex: none; box-sizing: border-box; width: 8px; height: 8px; border-radius: 50%; }
  [data-status="needs"] { background: var(--warn); }
  [data-status="done"] { background: var(--success); }
  [data-status="error"] { background: var(--danger); }
  [data-status="working"] {
    width: 11px; height: 11px;
    border: 1.5px solid var(--border-strong); border-top-color: var(--ink);
    animation: spin 900ms linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    [data-status="working"] { animation: none; }
  }
</style>
