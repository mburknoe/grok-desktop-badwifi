<script lang="ts">
  // First contact between two sessions (F-042). Shown in the app bar and in the target's transcript.
  import { answerAsk, askText, type Ask } from "../lib/terminal/messaging";

  let { ask }: { ask: Ask } = $props();
</script>

<div class="ask" role="group" aria-label={askText(ask)}>
  <span class="what">
    {askText(ask)}
    {#if ask.preview}<span class="preview" title={ask.preview}>{ask.preview}</span>{/if}
  </span>
  <span class="choices">
    <button type="button" class="primary" onclick={() => void answerAsk(ask.id, "once")}>Allow once</button>
    <button type="button" class="ghost" onclick={() => void answerAsk(ask.id, "always")}>Always for this pair</button>
    <button type="button" class="ghost" onclick={() => void answerAsk(ask.id, "deny")}>Deny</button>
  </span>
</div>

<style>
  .ask { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
  .what { font-size: 13px; line-height: 20px; color: var(--ink); min-width: 0; overflow-wrap: anywhere; }
  .preview {
    display: block; margin-top: 2px; font-size: 12px; line-height: 16px; color: var(--ink-secondary);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .choices { display: flex; flex-wrap: wrap; gap: 8px; }
  button {
    font-size: 13px; font-weight: 525; line-height: 18px; padding: 4px 10px; cursor: pointer;
    border-radius: var(--radius-control);
  }
  .primary { background: var(--ink); color: var(--canvas); border: 1px solid var(--ink); }
  .ghost { background: transparent; color: var(--ink-secondary); border: 1px solid var(--border-strong); }
  .ghost:hover { color: var(--ink); }
</style>
