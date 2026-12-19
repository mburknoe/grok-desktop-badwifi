<script lang="ts">
  // Settings > Chat: layout of the grok.com pane (F-030).
  import { onDestroy, onMount } from "svelte";
  import { radioGroupKeydown } from "../lib/radioKeys";
  import {
    MAX_WIDTH_MAX,
    MAX_WIDTH_MIN,
    READING_WIDTH,
    chatWidthMode,
    commitChatLayout,
    withChatWidthMode,
    type ChatWidthMode,
    loadChatLayout,
    maxDraftState,
    onChatLayout,
    type ChatLayoutPrefs,
  } from "../lib/chatLayout";

  // F-030: Mike wants the width as a choice, full width by default.
  const WIDTHS: { id: ChatWidthMode; label: string }[] = [
    { id: "full", label: "Full width" },
    { id: "reading", label: "Reading column" },
    { id: "stock", label: "grok.com default" },
  ];
  const WIDTH_HINT: Record<ChatWidthMode, string> = {
    full: "Wide tables and code use the whole pane.",
    reading: `Text in a ${READING_WIDTH}px column, as in the mockups.`,
    stock: "grok.com's own layout, unchanged.",
  };

  const initialLayout = loadChatLayout();
  let layout = $state<ChatLayoutPrefs>(initialLayout);
  let maxDraft = $state(initialLayout.maxWidth === null ? "" : String(initialLayout.maxWidth));
  let maxInvalid = $state(false);

  onMount(() =>
    onChatLayout((prefs) => {
      layout = prefs;
      maxDraft = prefs.maxWidth === null ? "" : String(prefs.maxWidth);
      maxInvalid = false;
    }),
  );

  const widthMode = $derived(chatWidthMode(layout));

  function setWidth(mode: ChatWidthMode) {
    setLayout(withChatWidthMode(layout, mode));
    maxDraft = layout.maxWidth === null ? "" : String(layout.maxWidth);
    maxInvalid = false;
  }

  function setLayout(next: ChatLayoutPrefs) {
    layout = commitChatLayout(next);
  }

  // #162: typing saves nothing. Each keystroke only updates the draft and the
  // range warning, so "5000" never saves the "500" typed on the way. The draft
  // is saved on Enter or when the field loses focus. An invalid draft is not
  // saved, and the field goes back to the value in effect.
  function onMax(raw: string) {
    maxDraft = raw;
    maxInvalid = maxDraftState(raw) === "invalid";
  }

  function commitMax() {
    const state = maxDraftState(maxDraft);
    if (state === "invalid") {
      maxDraft = savedMax();
      maxInvalid = false;
      return;
    }
    maxInvalid = false;
    const next = state === "empty" ? null : Number(maxDraft.trim());
    if (next !== layout.maxWidth) setLayout({ ...layout, maxWidth: next });
    maxDraft = savedMax();
  }

  function savedMax(): string {
    return layout.maxWidth === null ? "" : String(layout.maxWidth);
  }

  function onMaxKey(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      commitMax();
    } else if (e.key === "Escape" && maxDraft !== savedMax()) {
      // Cancel the edit instead of closing Settings.
      e.preventDefault();
      e.stopPropagation();
      maxDraft = savedMax();
      maxInvalid = false;
    }
  }

  // Leaving Settings with the field still focused saves a valid draft.
  onDestroy(commitMax);

</script>

<div class="blk">
  <h2>Layout</h2>
  <div class="opt block" data-setting="chat.width">
    <div class="name" id="gd-chat-width" data-title="chat.width">Chat width</div>
    <p class="hint">{WIDTH_HINT[widthMode]}</p>
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div class="seg" role="radiogroup" aria-labelledby="gd-chat-width" tabindex="-1"
      onkeydown={(e) => radioGroupKeydown(e, WIDTHS.length, (i) => setWidth(WIDTHS[i].id))}>
      {#each WIDTHS as option (option.id)}
        <button
          type="button"
          role="radio"
          aria-checked={widthMode === option.id}
          tabindex={widthMode === option.id ? 0 : -1}
          class:on={widthMode === option.id}
          onclick={() => setWidth(option.id)}
        >{option.label}</button>
      {/each}
    </div>
    {#if widthMode === "full"}
      <div class="maxrow" data-setting="chat.maxWidth" data-frame="outside">
        <label class="max">
          <span data-title="chat.maxWidth">Max width</span>
          <input
            type="text"
            inputmode="numeric"
            autocomplete="off"
            spellcheck="false"
            placeholder="Fill pane"
            aria-describedby="gd-max-hint"
            value={maxDraft}
            oninput={(e) => onMax(e.currentTarget.value)}
            onblur={commitMax}
            onkeydown={onMaxKey}
          />
        </label>
        <p class="hint" id="gd-max-hint" class:bad={maxInvalid}>
          {maxInvalid
            ? `Use ${MAX_WIDTH_MIN}–${MAX_WIDTH_MAX}, or leave empty to fill the pane.`
            : `Optional. Empty fills the pane. A number caps the column, in pixels (${MAX_WIDTH_MIN}–${MAX_WIDTH_MAX}).`}
        </p>
      </div>
    {/if}
  </div>
</div>

<div class="blk">
  <h2>grok.com page</h2>
  <div class="opt" data-setting="chat.hideSidebar">
    <div class="copy">
      <div class="name" id="gd-hide-sidebar" data-title="chat.hideSidebar">Hide grok.com sidebar</div>
      <p class="hint">
        Our sidebar already has its chats, projects and account entries. Turn this off to see grok.com's own sidebar too. A shortcut for it is under Shortcuts.
      </p>
    </div>
    <button
      type="button"
      class="switch"
      class:on={layout.hideSidebar}
      role="switch"
      aria-checked={layout.hideSidebar}
      aria-labelledby="gd-hide-sidebar"
      onclick={() => setLayout({ ...layout, hideSidebar: !layout.hideSidebar })}
    >
      <span class="track"><span class="knob"></span></span>
    </button>
  </div>

  <div class="opt" data-setting="chat.themePage">
    <div class="copy">
      <div class="name" id="gd-theme-page" data-title="chat.themePage">Theme the grok.com page</div>
      <p class="hint">The chat page follows the app theme. Turn off if grok.com looks wrong after one of its updates.</p>
    </div>
    <button
      type="button"
      class="switch"
      class:on={layout.themePage}
      role="switch"
      aria-checked={layout.themePage}
      aria-labelledby="gd-theme-page"
      onclick={() => setLayout({ ...layout, themePage: !layout.themePage })}
    >
      <span class="track"><span class="knob"></span></span>
    </button>
  </div>
</div>
