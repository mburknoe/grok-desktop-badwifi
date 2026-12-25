// Live bindings. This is the only shortcut module that talks to Tauri.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  actionById,
  allActions,
  chips,
  chordFromKeyboard,
  conflictLabel,
  hasCommandMod,
  nativeCapture,
  migrateOverrides,
  parseChord,
  resolve,
  setPluginActions,
  textFieldDispatch,
  type Action,
} from "./shortcuts";
import { sidebarHasFocus } from "./sidebarBridge";

type Listener = () => void;

let rawOverrides: Record<string, string> = {};
let saved: Record<string, string> = {};
let effective: Record<string, string> = resolve(null).effective;
const listeners = new Set<Listener>();
let handler: (id: string) => void = () => {};
let recording: ((chord: string | null) => void) | null = null;
let started = false;
let lastNative = { chord: "", at: 0 };
let nativeDispatch = false;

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

/** True while the handler runs for a chord pressed in the grok.com pane. */
export function fromChatPane(): boolean {
  return nativeDispatch;
}

export function isRecording(): boolean {
  return recording !== null;
}

function recompute(): void {
  const next = resolve(rawOverrides);
  saved = next.saved;
  effective = next.effective;
}

/** Bindings for actions that are not loaded right now stay on disk. Disabling a plugin does not forget its key. */
function storedOverrides(): Record<string, string> {
  const active = new Set(allActions().map((action) => action.id));
  const clean = resolve(rawOverrides).saved;
  const out: Record<string, string> = {};
  for (const [id, chord] of Object.entries(rawOverrides)) {
    if (active.has(id)) continue;
    const parsed = parseChord(chord);
    if (parsed) out[id] = parsed;
  }
  for (const [id, chord] of Object.entries(clean)) out[id] = chord;
  return out;
}

function applyRaw(raw: string): void {
  let overrides: Record<string, string> = {};
  try {
    const parsed = JSON.parse(raw) as { overrides?: Record<string, string> };
    if (parsed && typeof parsed.overrides === "object" && parsed.overrides) overrides = parsed.overrides;
  } catch {
    overrides = {};
  }
  const migrated = migrateOverrides(overrides);
  rawOverrides = migrated.overrides;
  recompute();
  // Write the file again without the dropped keys, so they do not stay on disk.
  if (migrated.changed) void persist();
}

export function syncPluginActions(actions: readonly Action[]): void {
  setPluginActions(actions);
  recompute();
  void publish();
  emit();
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
      body: JSON.stringify({ version: 1, overrides: storedOverrides() }),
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
      nativeDispatch = true;
      try {
        acceptChord(chord);
      } finally {
        nativeDispatch = false;
      }
    });
  } catch {
    // Outside the shell, keyboard handling stays on the DOM path.
  }
}

function actionFor(chord: string): Action | undefined {
  if (!chord) return undefined;
  return allActions().find((action) => effective[action.id] === chord);
}

function sidebarChordRuns(action: Action, chord: string): boolean {
  if (action.scope !== "sidebar" || action.id === "sidebar.focus") return true;
  if (hasCommandMod(chord)) return true;
  return sidebarHasFocus();
}

/**
 * True when plain Tab should keep moving focus instead of running the sidebar's
 * "Open and focus input". That only happens when the focused element is a
 * sidebar row other than New session.
 */
function tabMovesFocus(): boolean {
  const el = typeof document === "undefined" ? null : document.activeElement;
  if (!(el instanceof Element)) return true;
  if (el.getAttribute("role") !== "treeitem" || !el.closest(".sidebar [role='tree']")) return true;
  return el.hasAttribute("data-new-session");
}

function acceptChord(chord: string): void {
  if (recording) return;
  const parsed = parseChord(chord);
  if (!parsed) return;
  const action = actionFor(parsed);
  if (!action || !sidebarChordRuns(action, parsed)) return;
  // Same as onDomKey: the app shell delivers plain keys itself, so Tab must be
  // left alone here too unless a sidebar row itself has focus.
  if (action.id === "sidebar.focusInput" && parsed === "Tab" && tabMovesFocus()) return;
  handler(action.id);
}

function isTextField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

function isRenameField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-sidebar-rename]") !== null;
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
  const chord = chordFromKeyboard(event);
  if (!chord) return;
  // Skip plain typing and the sidebar keys inside a text field.
  // Esc and chords with Ctrl, Alt, or Super still run, except while renaming.
  if (isTextField(event.target) && textFieldDispatch(chord, isRenameField(event.target)) === "skip") return;
  if (lastNative.chord === chord && Date.now() - lastNative.at < 50) {
    event.preventDefault();
    return;
  }
  const action = actionFor(chord);
  if (!action || !sidebarChordRuns(action, chord)) return;
  // Tab moves focus on, as it does everywhere else, unless a sidebar row itself
  // has focus. Tab on the New session row would start a session and leave
  // Settings, and so would Tab on a control inside the tree such as the
  // "Sign in" button under Chats: it sits in the tree, and Tab there opens the
  // selected row, which is New session after that row was used.
  if (action.id === "sidebar.focusInput" && chord === "Tab" && tabMovesFocus()) return;
  event.preventDefault();
  // A held Esc must not bounce between the sidebar and the page.
  if (action.id === "sidebar.focus" && event.repeat) return;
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
  const next = { ...rawOverrides };
  if (parsed === action.def) delete next[id];
  else next[id] = parsed;
  rawOverrides = next;
  recompute();
  await persist();
  return null;
}

/**
 * Back to the default. Refused, with the message to show, when another action's
 * saved shortcut holds that default: resolve() would silently drop it.
 */
export async function resetAction(id: string): Promise<string | null> {
  const def = actionById(id)?.def;
  const holder = def ? allActions().find((other) => other.id !== id && saved[other.id] === def) : undefined;
  if (holder) return `Already used by ${holder.label}.`;
  if (!rawOverrides[id]) return null;
  const next = { ...rawOverrides };
  delete next[id];
  rawOverrides = next;
  recompute();
  await persist();
  return null;
}

export async function resetAll(): Promise<void> {
  if (Object.keys(rawOverrides).length === 0) return;
  rawOverrides = {};
  recompute();
  await persist();
}
