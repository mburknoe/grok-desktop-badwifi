// Live bindings. This is the only shortcut module that talks to Tauri.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ACTIONS,
  actionById,
  chips,
  chordFromKeyboard,
  conflictLabel,
  hasCommandMod,
  nativeCapture,
  parseChord,
  resolve,
  type Action,
} from "./shortcuts";

type Listener = () => void;

let saved: Record<string, string> = {};
let effective: Record<string, string> = resolve(null).effective;
const listeners = new Set<Listener>();
let handler: (id: string) => void = () => {};
let recording: ((chord: string | null) => void) | null = null;
let sidebarActive = false;
let started = false;
let lastNative = { chord: "", at: 0 };

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getEffective(): Record<string, string> {
  return effective;
}

export function bindingChips(id: string): string[] {
  return chips(effective[id] ?? actionById(id)?.def ?? "");
}

export function bindingText(id: string): string {
  return bindingChips(id).join("+");
}

export function setShortcutHandler(fn: (id: string) => void): void {
  handler = fn;
}

export function setSidebarActive(active: boolean): void {
  sidebarActive = active;
}

export function isRecording(): boolean {
  return recording !== null;
}

function applyRaw(raw: string): void {
  let overrides: Record<string, string> = {};
  try {
    const parsed = JSON.parse(raw) as { overrides?: Record<string, string> };
    if (parsed && typeof parsed.overrides === "object" && parsed.overrides) overrides = parsed.overrides;
  } catch {
    overrides = {};
  }
  const next = resolve(overrides);
  saved = next.saved;
  effective = next.effective;
}

async function publish(): Promise<void> {
  try {
    await invoke("shortcuts_set_capture", { chords: nativeCapture(effective) });
  } catch {
    // The UI dispatcher still runs when this webview has focus.
  }
}

async function persist(): Promise<void> {
  try {
    const raw = await invoke<string>("shortcuts_save", {
      body: JSON.stringify({ version: 1, overrides: saved }),
    });
    applyRaw(raw);
  } catch {
    // Keep the in-memory binding. The next successful save writes it.
  }
  await publish();
  emit();
}

export async function initShortcuts(): Promise<void> {
  if (started) return;
  started = true;
  try {
    applyRaw(await invoke<string>("shortcuts_load"));
  } catch {
    applyRaw('{"version":1,"overrides":{}}');
  }
  emit();
  await publish();
  try {
    await listen<string>("gd-shortcut", (event) => {
      const chord = typeof event.payload === "string" ? event.payload : "";
      if (!chord) return;
      lastNative = { chord, at: Date.now() };
      acceptChord(chord);
    });
  } catch {
    // Outside the shell, keyboard handling stays on the DOM path.
  }
}

function actionFor(chord: string): Action | undefined {
  return ACTIONS.find((action) => effective[action.id] === chord);
}

function sidebarChordRuns(action: Action, chord: string): boolean {
  if (action.scope !== "sidebar" || action.id === "sidebar.focus") return true;
  if (hasCommandMod(chord)) return true;
  return sidebarActive;
}

function acceptChord(chord: string): void {
  if (recording) return;
  const parsed = parseChord(chord);
  if (!parsed) return;
  const action = actionFor(parsed);
  if (!action || !sidebarChordRuns(action, parsed)) return;
  handler(action.id);
}

function isTextField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

/** Window keydown from the UI webview. The chat webview delivers chords through gd-shortcut. */
export function onDomKey(event: KeyboardEvent): void {
  if (recording) {
    if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      const done = recording;
      recording = null;
      done(null);
      return;
    }
    const chord = chordFromKeyboard(event);
    if (!chord) return;
    event.preventDefault();
    event.stopPropagation();
    const done = recording;
    recording = null;
    done(chord);
    return;
  }
  // Rename fields live in the sidebar. Arrows and Enter belong to the field there.
  if (isTextField(event.target)) return;
  const chord = chordFromKeyboard(event);
  if (!chord) return;
  if (lastNative.chord === chord && Date.now() - lastNative.at < 50) {
    event.preventDefault();
    return;
  }
  const action = actionFor(chord);
  if (!action || !sidebarChordRuns(action, chord)) return;
  event.preventDefault();
  handler(action.id);
}

export function armRecorder(done: (chord: string | null) => void): void {
  recording = done;
}

export function cancelRecorder(): void {
  recording = null;
}

export async function tryRebind(id: string, chord: string): Promise<string | null> {
  const message = conflictLabel(id, chord, saved);
  if (message) return message;
  const parsed = parseChord(chord);
  const action = actionById(id);
  if (!parsed || !action) return "That key combination is not supported.";
  const next = { ...saved };
  if (parsed === action.def) delete next[id];
  else next[id] = parsed;
  const resolved = resolve(next);
  saved = resolved.saved;
  effective = resolved.effective;
  await persist();
  return null;
}

export async function resetAction(id: string): Promise<void> {
  if (!saved[id]) return;
  const next = { ...saved };
  delete next[id];
  const resolved = resolve(next);
  saved = resolved.saved;
  effective = resolved.effective;
  await persist();
}

export async function resetAll(): Promise<void> {
  if (Object.keys(saved).length === 0) return;
  saved = {};
  effective = resolve(null).effective;
  await persist();
}
