<script lang="ts">
  import { onMount, tick } from "svelte";
  import { describeWhen, formatResult, formatStamp, newScheduleId, type When } from "../lib/schedule";
  import {
    runScheduleNow,
    saveSchedules,
    scheduleSnapshot,
    toggleScheduledPause,
    watchSchedules,
    type DraftInput,
    type ScheduleView,
  } from "../lib/scheduleRuntime";

  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

  let rev = $state(0);
  let editing = $state<string | null>(null);
  let confirmId = $state<string | null>(null);
  let busy = $state(false);
  let error = $state("");
  let name = $state("");
  let prompt = $state("");
  let cwd = $state("");
  let kind = $state<"every" | "daily" | "weekly">("every");
  let minutes = $state("15");
  let hour = $state("09");
  let minute = $state("00");
  let days = $state<number[]>([1]);
  let nameEl = $state<HTMLInputElement>();

  /** #165: a form that opens puts the keyboard in its first box. */
  async function focusName() {
    await tick();
    nameEl?.focus();
  }

  const view = $derived.by(() => {
    rev;
    return scheduleSnapshot();
  });

  onMount(() => watchSchedules(() => rev++));

  function drafts(): DraftInput[] {
    return view.schedules.map((item) => ({
      id: item.id,
      name: item.name,
      prompt: item.prompt,
      cwd: item.cwd,
      enabled: item.enabled,
      when: item.when,
    }));
  }

  function resetForm() {
    name = "";
    prompt = "";
    cwd = "";
    kind = "every";
    minutes = "15";
    hour = "09";
    minute = "00";
    days = [1];
    error = "";
  }

  function openNew() {
    confirmId = null;
    editing = "new";
    resetForm();
    void focusName();
  }

  function openEdit(item: ScheduleView) {
    confirmId = null;
    editing = item.id;
    void focusName();
    name = item.name;
    prompt = item.prompt;
    cwd = item.cwd;
    error = "";
    if (item.when.kind === "every") {
      kind = "every";
      minutes = String(item.when.minutes);
      return;
    }
    hour = String(item.when.hour).padStart(2, "0");
    minute = String(item.when.minute).padStart(2, "0");
    if (item.when.kind === "daily") {
      kind = "daily";
      return;
    }
    kind = "weekly";
    days = [...item.when.weekdays];
  }

  function parseClock(raw: string, max: number): number | null {
    const trimmed = raw.trim();
    if (!/^\d{1,2}$/.test(trimmed)) return null;
    const n = Number(trimmed);
    if (n < 0 || n > max) return null;
    return n;
  }

  function buildWhen(): When | null {
    if (kind === "every") {
      const trimmed = minutes.trim();
      if (!/^\d+$/.test(trimmed)) return null;
      const n = Number(trimmed);
      if (n < 15 || n > 1440) return null;
      return { kind: "every", minutes: n };
    }
    const h = parseClock(hour, 23);
    const m = parseClock(minute, 59);
    if (h === null || m === null) return null;
    if (kind === "daily") return { kind: "daily", hour: h, minute: m };
    const weekdays = [...days].sort((a, b) => a - b);
    if (weekdays.length === 0) return null;
    return { kind: "weekly", weekdays, hour: h, minute: m };
  }

  async function persist(items: DraftInput[]): Promise<boolean> {
    busy = true;
    error = "";
    const message = await saveSchedules(items);
    busy = false;
    if (message) {
      error = message;
      return false;
    }
    return true;
  }

  async function onSave() {
    const when = buildWhen();
    const trimmedName = name.trim();
    const trimmedPrompt = prompt.trim();
    if (!trimmedName || trimmedName.length > 60) {
      error = "Name must be 1 to 60 characters.";
      return;
    }
    if (!trimmedPrompt || trimmedPrompt.length > 2000) {
      error = "Prompt must be 1 to 2000 characters.";
      return;
    }
    if (!when) {
      error = "That time is not valid.";
      return;
    }
    const id = editing && editing !== "new" ? editing : newScheduleId();
    const existing = view.schedules.find((item) => item.id === id);
    const draft: DraftInput = {
      id,
      name: trimmedName,
      prompt: trimmedPrompt,
      cwd: cwd.trim(),
      enabled: existing ? existing.enabled : true,
      when,
    };
    const items = editing === "new" ? [...drafts(), draft] : drafts().map((item) => (item.id === id ? draft : item));
    if (await persist(items)) editing = null;
  }

  async function toggle(item: ScheduleView) {
    const items = drafts().map((entry) => (entry.id === item.id ? { ...entry, enabled: !item.enabled } : entry));
    await persist(items);
  }

  async function remove(id: string) {
    if (await persist(drafts().filter((entry) => entry.id !== id))) {
      confirmId = null;
      if (editing === id) editing = null;
    }
  }

  function nextLabel(item: ScheduleView): string {
    if (view.paused) return "Paused";
    if (!item.enabled || item.nextRun == null) return "Off";
    return formatStamp(item.nextRun);
  }

  function toggleDay(day: number) {
    if (days.includes(day)) days = days.filter((item) => item !== day);
    else days = [...days, day].sort((a, b) => a - b);
  }
</script>

<div class="scheduled">
  <p class="hint">A schedule starts a normal Terminal session with this prompt. It runs while the app is open. Nothing is approved for you.</p>
  {#if view.note}
    <p class="hint">{view.note}</p>
  {/if}
  <div class="actions">
    <button type="button" class="act" data-setting="scheduled.pause" disabled={busy} onclick={() => void toggleScheduledPause()}>
      {view.paused ? "Resume scheduled tasks" : "Pause all scheduled tasks"}
    </button>
    <button type="button" class="act" data-setting="scheduled.new" disabled={busy || view.schedules.length >= 20 || editing === "new"} onclick={openNew}>
      New schedule
    </button>
  </div>

  {#if editing}
    <form
      class="form"
      onsubmit={(event) => {
        event.preventDefault();
        void onSave();
      }}
    >
      <label>
        <span>Name</span>
        <input type="text" maxlength="60" autocomplete="off" spellcheck="false" bind:this={nameEl} bind:value={name} />
      </label>
      <label>
        <span>Prompt</span>
        <textarea maxlength="2000" rows="4" spellcheck="false" bind:value={prompt}></textarea>
      </label>
      <label>
        <span>Folder</span>
        <input type="text" autocomplete="off" spellcheck="false" placeholder="Default session folder" bind:value={cwd} />
      </label>
      <p class="hint">Empty uses the default session folder. A folder must already exist under your home.</p>
      <div class="kinds" role="group" aria-label="Schedule">
        <button type="button" class="chip" class:on={kind === "every"} aria-pressed={kind === "every"} onclick={() => (kind = "every")}>Every</button>
        <button type="button" class="chip" class:on={kind === "daily"} aria-pressed={kind === "daily"} onclick={() => (kind = "daily")}>Daily</button>
        <button type="button" class="chip" class:on={kind === "weekly"} aria-pressed={kind === "weekly"} onclick={() => (kind = "weekly")}>Weekly</button>
      </div>
      {#if kind === "every"}
        <label>
          <span>Minutes</span>
          <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false" bind:value={minutes} />
        </label>
        <p class="hint">From 15 to 1440. 15 lines up with the quarter hour.</p>
      {:else}
        <div class="clock">
          <label>
            <span>Hour</span>
            <input type="text" inputmode="numeric" maxlength="2" autocomplete="off" spellcheck="false" bind:value={hour} />
          </label>
          <label>
            <span>Minute</span>
            <input type="text" inputmode="numeric" maxlength="2" autocomplete="off" spellcheck="false" bind:value={minute} />
          </label>
        </div>
      {/if}
      {#if kind === "weekly"}
        <div class="days" role="group" aria-label="Weekdays">
          {#each DAYS as label, day (label)}
            <button type="button" class="chip" class:on={days.includes(day)} aria-pressed={days.includes(day)} onclick={() => toggleDay(day)}>
              {label}
            </button>
          {/each}
        </div>
      {/if}
      {#if error}
        <p class="hint bad">{error}</p>
      {/if}
      <div class="actions">
        <button type="submit" class="save" disabled={busy}>Save</button>
        <button type="button" class="act" disabled={busy} onclick={() => (editing = null)}>Cancel</button>
      </div>
    </form>
  {/if}

  {#if view.schedules.length === 0}
    <p class="hint">No schedules yet.</p>
  {/if}

  {#each view.schedules as item (item.id)}
    <div class="opt" data-setting={`schedule.${item.id}`}>
      <div class="copy">
        <div class="name" data-title={`schedule.${item.id}`} id={`gd-schedule-${item.id}`}>{item.name}</div>
        <p class="hint">{describeWhen(item.when)}</p>
        <p class="hint">Next {nextLabel(item)} · {formatResult(item.lastResult)}</p>
        <p class="prompt">{item.prompt}</p>
        <div class="rowacts">
          {#if confirmId === item.id}
            <span class="ask">Delete this schedule?</span>
            <button type="button" class="text danger" disabled={busy} onclick={() => void remove(item.id)}>Delete</button>
            <button type="button" class="text" disabled={busy} onclick={() => (confirmId = null)}>Cancel</button>
          {:else}
            <button type="button" class="text" disabled={busy} onclick={() => void runScheduleNow(item.id)}>Run now</button>
            <button type="button" class="text" disabled={busy} onclick={() => openEdit(item)}>Edit</button>
            <button type="button" class="text" disabled={busy} onclick={() => (confirmId = item.id)}>Delete</button>
          {/if}
        </div>
      </div>
      <button
        type="button"
        class="switch"
        class:on={item.enabled}
        role="switch"
        aria-checked={item.enabled}
        aria-labelledby={`gd-schedule-${item.id}`}
        disabled={busy}
        onclick={() => void toggle(item)}
      >
        <span class="track"><span class="knob"></span></span>
      </button>
    </div>
  {/each}
</div>

<style>
  .scheduled { margin-bottom: 28px; }
  .hint { margin: 0 0 8px; font-size: 12px; line-height: 16px; color: var(--ink-tertiary); }
  .hint.bad { color: var(--warn); }
  .actions, .rowacts, .kinds, .days, .clock { display: flex; flex-wrap: wrap; gap: 8px; }
  .actions { margin-bottom: 8px; }
  .act, .text, .chip, .save {
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    color: var(--ink); cursor: pointer; padding: 6px 10px;
    font-size: 13px; line-height: 16px; font-weight: 525;
  }
  .act:hover, .text:hover, .chip:hover { border-color: var(--border-strong); }
  .act:disabled, .text:disabled, .save:disabled, .chip:disabled { color: var(--ink-tertiary); cursor: default; }
  .save { background: var(--ink); color: var(--canvas); border-color: var(--ink); }
  .chip.on { background: var(--ink); color: var(--canvas); border-color: var(--ink); }
  .text.danger { color: var(--danger); }
  .form {
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 10px 12px; margin: 8px 0;
  }
  label { display: block; margin-bottom: 8px; }
  label span, .ask { display: block; margin-bottom: 4px; font-size: 13px; line-height: 16px; font-weight: 525; color: var(--ink-secondary); }
  input, textarea {
    width: 100%; box-sizing: border-box;
    background: var(--canvas); color: var(--ink);
    border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 6px 8px; font-size: 14px; line-height: 20px; font-weight: 425;
    font-family: var(--font-ui);
  }
  textarea { resize: vertical; min-height: 72px; }
  .clock label { width: 5.5rem; }
  .opt {
    display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
    padding: 12px 14px; margin-top: 8px;
  }
  .copy { min-width: 0; }
  .name { font-size: 14px; line-height: 20px; font-weight: 525; color: var(--ink); }
  .opt .hint { margin: 4px 0 0; }
  .prompt {
    margin: 6px 0 0; font-size: 13px; line-height: 18px; color: var(--ink-secondary);
    white-space: pre-wrap; overflow: hidden; display: -webkit-box;
    line-clamp: 3; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
  }
  .rowacts { margin-top: 8px; align-items: center; }
  .ask { margin: 0; }
  .switch { flex: none; background: none; border: 0; padding: 2px; cursor: pointer; }
  .switch:disabled { cursor: default; }
  .track {
    display: block; width: 36px; height: 20px; border-radius: 999px;
    border: 1px solid var(--border-strong); background: var(--canvas); position: relative;
  }
  .knob {
    position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%;
    background: var(--ink);
  }
  .switch.on .track { background: var(--ink); border-color: var(--ink); }
  .switch.on .knob { background: var(--canvas); transform: translateX(16px); }
</style>
