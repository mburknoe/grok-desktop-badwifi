// UI side of the scheduler. Rust owns the file and the timer.
// This module never reads a credential file and never approves a permission.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { When } from "./schedule";
import { beginScheduled } from "./terminal/runtime";
import { accountFigureForGate } from "./usage/account";
import { limitUsedUp } from "./usage/format";

export interface LastResult {
  status: string;
  detail: string;
  at: number;
}

export interface ScheduleView {
  id: string;
  name: string;
  prompt: string;
  cwd: string;
  enabled: boolean;
  when: When;
  nextRun: number | null;
  lastResult: LastResult | null;
}

export interface ScheduleState {
  paused: boolean;
  note: string;
  schedules: ScheduleView[];
}

export interface DraftInput {
  id: string;
  name: string;
  prompt: string;
  cwd: string;
  enabled: boolean;
  when: When;
}

interface Fire {
  id: string;
  slot: number;
  manual: boolean;
  name: string;
  prompt: string;
  cwd: string;
}

let state: ScheduleState = { paused: false, note: "", schedules: [] };
const listeners = new Set<() => void>();
let started = false;
let chain: Promise<void> = Promise.resolve();

function emit(): void {
  for (const listener of listeners) listener();
}

export function watchSchedules(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function scheduleSnapshot(): ScheduleState {
  return { paused: state.paused, note: state.note, schedules: state.schedules.slice() };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseWhen(value: unknown): When | null {
  const record = asRecord(value);
  if (!record) return null;
  if (record.kind === "every" && typeof record.minutes === "number" && Number.isInteger(record.minutes)) {
    if (record.minutes < 15 || record.minutes > 1440) return null;
    return { kind: "every", minutes: record.minutes };
  }
  if (record.kind !== "daily" && record.kind !== "weekly") return null;
  if (typeof record.hour !== "number" || typeof record.minute !== "number") return null;
  if (!Number.isInteger(record.hour) || !Number.isInteger(record.minute)) return null;
  if (record.hour < 0 || record.hour > 23 || record.minute < 0 || record.minute > 59) return null;
  if (record.kind === "daily") return { kind: "daily", hour: record.hour, minute: record.minute };
  if (!Array.isArray(record.weekdays) || record.weekdays.length === 0) return null;
  const weekdays: number[] = [];
  for (const day of record.weekdays) {
    if (typeof day !== "number" || !Number.isInteger(day) || day < 0 || day > 6 || weekdays.includes(day)) return null;
    weekdays.push(day);
  }
  return { kind: "weekly", weekdays, hour: record.hour, minute: record.minute };
}

function parseResult(value: unknown): LastResult | null {
  const record = asRecord(value);
  if (!record) return null;
  if (record.status !== "ran" && record.status !== "skipped" && record.status !== "failed") return null;
  if (typeof record.detail !== "string" || typeof record.at !== "number") return null;
  return { status: record.status, detail: record.detail, at: record.at };
}

function parseSchedule(value: unknown): ScheduleView | null {
  const record = asRecord(value);
  if (!record) return null;
  if (typeof record.id !== "string" || typeof record.name !== "string" || typeof record.prompt !== "string") return null;
  if (typeof record.cwd !== "string" || typeof record.enabled !== "boolean") return null;
  const when = parseWhen(record.when);
  if (!when) return null;
  const nextRun = typeof record.nextRun === "number" ? record.nextRun : null;
  const lastResult = record.lastResult == null ? null : parseResult(record.lastResult);
  return { id: record.id, name: record.name, prompt: record.prompt, cwd: record.cwd, enabled: record.enabled, when, nextRun, lastResult };
}

function parseState(value: unknown): ScheduleState | null {
  const record = asRecord(value);
  if (!record || typeof record.paused !== "boolean" || typeof record.note !== "string" || !Array.isArray(record.schedules)) return null;
  const schedules: ScheduleView[] = [];
  for (const item of record.schedules) {
    const schedule = parseSchedule(item);
    if (schedule) schedules.push(schedule);
  }
  return { paused: record.paused, note: record.note, schedules };
}

function parseFire(value: unknown): Fire | null {
  const record = asRecord(value);
  if (!record) return null;
  if (typeof record.id !== "string" || typeof record.name !== "string" || typeof record.prompt !== "string") return null;
  if (typeof record.cwd !== "string" || typeof record.slot !== "number" || typeof record.manual !== "boolean") return null;
  if (!record.prompt.trim() || record.prompt.length > 2000 || record.name.length > 60 || record.cwd.length > 4096) return null;
  return { id: record.id, slot: record.slot, manual: record.manual, name: record.name, prompt: record.prompt, cwd: record.cwd };
}

function errorText(error: unknown): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  return "Couldn't save.";
}

async function refresh(): Promise<void> {
  try {
    const next = parseState(await invoke("schedules_load"));
    if (!next) return;
    state = next;
    emit();
  } catch {
    // Keep the list already on screen.
  }
}

async function onFire(fire: Fire): Promise<void> {
  let status = "failed";
  let detail = "couldn't start";
  try {
    const figure = await accountFigureForGate();
    if (figure && limitUsedUp(figure)) {
      status = "skipped";
      detail = "usage limit";
    } else {
      const outcome = await beginScheduled({ name: fire.name, prompt: fire.prompt, cwd: fire.cwd });
      if (outcome === "ran") {
        status = "ran";
        detail = "";
      } else if (outcome === "too many") {
        status = "skipped";
        detail = "too many active";
      }
    }
  } catch {
    status = "failed";
    detail = "couldn't start";
  }
  try {
    const next = parseState(await invoke("schedules_result", { id: fire.id, slot: fire.slot, status, detail }));
    if (next) {
      state = next;
      emit();
    }
  } catch {
    // The timer records a failure if this ack does not land.
  }
}

export async function initSchedules(): Promise<void> {
  if (started) return;
  started = true;
  try {
    await listen("schedule-due", (event) => {
      const fire = parseFire(event.payload);
      if (!fire) return;
      chain = chain.then(() => onFire(fire)).catch(() => {});
    });
    await listen("schedules-updated", () => {
      void refresh();
    });
  } catch {
    started = false;
    return;
  }
  await refresh();
  try {
    const next = parseState(await invoke("schedules_arm"));
    if (next) {
      state = next;
      emit();
    }
  } catch {
    // The list from load still shows.
  }
}

export async function saveSchedules(items: DraftInput[]): Promise<string | null> {
  try {
    const next = parseState(await invoke("schedules_save", { body: JSON.stringify({ schedules: items }) }));
    if (next) {
      state = next;
      emit();
    }
    return null;
  } catch (error) {
    return errorText(error);
  }
}

export async function toggleScheduledPause(): Promise<void> {
  try {
    const next = parseState(await invoke("schedules_set_paused", { paused: !state.paused }));
    if (next) {
      state = next;
      emit();
    }
  } catch {
    // The switch stays where it was.
  }
}

export async function runScheduleNow(id: string): Promise<void> {
  try {
    const next = parseState(await invoke("schedules_run_now", { id }));
    if (next) {
      state = next;
      emit();
    }
  } catch {
    // The row stays as it was.
  }
}
