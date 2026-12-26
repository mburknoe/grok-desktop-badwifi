// Action registry and chord rules. No Tauri imports: node can test this file directly.
// Canonical chord: modifiers in order Ctrl, Alt, Shift, Meta, then the key.
// Letters are uppercase (Ctrl+Shift+B). Punctuation keys are their unshifted
// US character: "," "/" "=" "-" ";" (Ctrl+Shift+; not Ctrl+:).

export type Scope = "global" | "sidebar";

export interface Action {
  id: string;
  label: string;
  group: string;
  scope: Scope;
  /** "" is unbound until the user sets a key. */
  def: string;
  /** A default added later gives way to a key the user had already saved elsewhere. */
  yields?: boolean;
}

export const GROUPS = ["Navigation", "Chat", "Sidebar", "Terminal", "View"] as const;

export const ACTIONS: readonly Action[] = [
  { id: "view.chat", label: "Open Chat", group: "Navigation", scope: "global", def: "Ctrl+1" },
  { id: "view.terminal", label: "Open Terminal", group: "Navigation", scope: "global", def: "Ctrl+2" },
  { id: "view.settings", label: "Open Settings", group: "Navigation", scope: "global", def: "Ctrl+," },
  { id: "sidebar.toggle", label: "Toggle sidebar", group: "Navigation", scope: "global", def: "Ctrl+B" },
  { id: "sidebar.grok", label: "Toggle grok.com sidebar", group: "Navigation", scope: "global", def: "Ctrl+Shift+B" },
  { id: "help.shortcuts", label: "Show keyboard shortcuts", group: "Navigation", scope: "global", def: "Ctrl+/" },
  { id: "palette.open", label: "Open command palette", group: "Navigation", scope: "global", def: "Ctrl+K", yields: true },
  { id: "chat.new", label: "New chat", group: "Chat", scope: "global", def: "Ctrl+N" },
  // F-079: opens grok.com's own search in the chat pane. The id is the old "search on grok.com" one,
  // so a key the user saved for it carries over. Local search is the command palette (Ctrl+K).
  { id: "chat.searchGrok", label: "Search with grok.com", group: "Chat", scope: "global", def: "Ctrl+Shift+K" },
  { id: "chat.prev", label: "Previous chat", group: "Chat", scope: "global", def: "Alt+ArrowUp" },
  { id: "chat.next", label: "Next chat", group: "Chat", scope: "global", def: "Alt+ArrowDown" },
  { id: "chat.focusInput", label: "Focus message box", group: "Chat", scope: "global", def: "Shift+Escape" },
  { id: "chat.find", label: "Find in page", group: "Chat", scope: "global", def: "Ctrl+F" },
  { id: "chat.reload", label: "Reload chat", group: "Chat", scope: "global", def: "Ctrl+R" },
  { id: "chat.reloadKey", label: "Reload chat (second key)", group: "Chat", scope: "global", def: "F5" },
  { id: "chat.copyAnswer", label: "Copy last answer", group: "Chat", scope: "global", def: "Ctrl+Shift+C" },
  { id: "chat.copyCode", label: "Copy last code block", group: "Chat", scope: "global", def: "Ctrl+Shift+;" },
  { id: "chat.sendToSession", label: "Send last chat answer to session…", group: "Chat", scope: "global", def: "Ctrl+Shift+E" },
  { id: "sidebar.focus", label: "Focus sidebar", group: "Sidebar", scope: "sidebar", def: "Escape" },
  { id: "sidebar.up", label: "Move up", group: "Sidebar", scope: "sidebar", def: "ArrowUp" },
  { id: "sidebar.down", label: "Move down", group: "Sidebar", scope: "sidebar", def: "ArrowDown" },
  { id: "sidebar.left", label: "Collapse section", group: "Sidebar", scope: "sidebar", def: "ArrowLeft" },
  { id: "sidebar.right", label: "Expand section", group: "Sidebar", scope: "sidebar", def: "ArrowRight" },
  { id: "sidebar.open", label: "Open item", group: "Sidebar", scope: "sidebar", def: "Enter" },
  { id: "sidebar.focusInput", label: "Open and focus input", group: "Sidebar", scope: "sidebar", def: "Tab" },
  { id: "terminal.new", label: "New Terminal session", group: "Terminal", scope: "global", def: "Ctrl+Shift+N" },
  { id: "terminal.next", label: "Next Terminal session", group: "Terminal", scope: "global", def: "Ctrl+PageDown" },
  { id: "terminal.prev", label: "Previous Terminal session", group: "Terminal", scope: "global", def: "Ctrl+PageUp" },
  { id: "terminal.focus", label: "Focus Terminal composer", group: "Terminal", scope: "global", def: "Ctrl+Shift+L" },
  { id: "hub.stopAll", label: "Stop all agent chains", group: "Terminal", scope: "global", def: "Ctrl+Shift+." },
  { id: "schedule.pause", label: "Pause all scheduled tasks", group: "Terminal", scope: "global", def: "Ctrl+Shift+S" },
  { id: "theme.cycle", label: "Cycle theme", group: "View", scope: "global", def: "Ctrl+Shift+Y" },
  { id: "usage.toggle", label: "Hide or show usage", group: "View", scope: "global", def: "Ctrl+Shift+U" },
  { id: "view.zoomIn", label: "Zoom in", group: "View", scope: "global", def: "Ctrl+=" },
  { id: "view.zoomOut", label: "Zoom out", group: "View", scope: "global", def: "Ctrl+-" },
  { id: "view.zoomReset", label: "Reset zoom", group: "View", scope: "global", def: "Ctrl+0" },
];

/** Actions that no longer exist. A key saved for one is dropped, not kept on disk (F-079). */
export const REMOVED_ACTIONS: readonly string[] = ["chat.search"];

/** Saved bindings without the removed actions, and whether anything was dropped. */
export function migrateOverrides(overrides: Record<string, string>): { overrides: Record<string, string>; changed: boolean } {
  const kept = Object.fromEntries(Object.entries(overrides).filter(([id]) => !REMOVED_ACTIONS.includes(id)));
  return { overrides: kept, changed: Object.keys(kept).length !== Object.keys(overrides).length };
}

let pluginActions: Action[] = [];

/** Enabled plugin commands. Ids that collide with a built-in, or that are not dotted, are dropped. */
export function setPluginActions(actions: readonly Action[]): void {
  const ids = new Set(ACTIONS.map((action) => action.id));
  const seen = new Set<string>();
  const next: Action[] = [];
  for (const action of actions) {
    if (!action.id || ids.has(action.id) || seen.has(action.id)) continue;
    if (action.id.length > 64 || !/^[a-z][a-z0-9]{0,31}(?:\.[a-z0-9]{1,32})+$/.test(action.id)) continue;
    seen.add(action.id);
    next.push({ id: action.id, label: action.label, group: "Plugins", scope: "global", def: "" });
  }
  pluginActions = next;
}

export function allActions(): readonly Action[] {
  return pluginActions.length === 0 ? ACTIONS : [...ACTIONS, ...pluginActions];
}

const NAV_KEYS = new Set(["Escape", "Tab", "Enter", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
const TYPING_EXTRA = new Set([",", ".", "/", "=", "-", ";", "Space", "Backspace", "Delete"]);
const PUNCT = new Set([",", ".", "/", "=", "-", ";"]);
/** Shifted US punctuation back to its key, so Ctrl+Shift+; is not Ctrl+Shift+:. */
const UNSHIFT: Record<string, string> = { "?": "/", "+": "=", _: "-", ":": ";", "<": ",", ">": "." };
const CLIP: Record<string, string> = {
  Escape: "Esc",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Meta: "Super",
};

const KEY_ALIAS: Record<string, string> = {
  esc: "Escape",
  escape: "Escape",
  up: "ArrowUp",
  arrowup: "ArrowUp",
  down: "ArrowDown",
  arrowdown: "ArrowDown",
  left: "ArrowLeft",
  arrowleft: "ArrowLeft",
  right: "ArrowRight",
  arrowright: "ArrowRight",
  pgup: "PageUp",
  pageup: "PageUp",
  pgdn: "PageDown",
  pagedown: "PageDown",
  space: "Space",
  spacebar: "Space",
  return: "Enter",
  enter: "Enter",
  tab: "Tab",
  comma: ",",
  ",": ",",
  slash: "/",
  period: ".",
  equal: "=",
  equals: "=",
  minus: "-",
  semicolon: ";",
  home: "Home",
  end: "End",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
};

const MODS = ["Ctrl", "Alt", "Shift", "Meta"] as const;

export interface Parts {
  mods: string[];
  key: string;
}

export function actionById(id: string): Action | undefined {
  return allActions().find((action) => action.id === id);
}

function knownKey(token: string): string | null {
  if (/^[a-z]$/.test(token)) return token.toUpperCase();
  if (/^[A-Z]$/.test(token)) return token;
  if (/^[0-9]$/.test(token)) return token;
  if (PUNCT.has(token)) return token;
  if (/^f([1-9]|1[0-2])$/i.test(token)) return token[0].toUpperCase() + token.slice(1).toLowerCase();
  const alias = KEY_ALIAS[token.toLowerCase()];
  if (alias) return alias;
  return null;
}

/** Canonical chord, or null when the text is not a binding we can store. */
export function parseChord(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text || text.length > 64) return null;
  const bits = text.split("+").map((part) => part.trim()).filter(Boolean);
  if (bits.length === 0 || bits.length > 5) return null;
  const key = knownKey(bits[bits.length - 1]);
  if (!key) return null;
  const mods: string[] = [];
  for (const bit of bits.slice(0, -1)) {
    const found = MODS.find((mod) => mod.toLowerCase() === bit.toLowerCase());
    if (!found || mods.includes(found)) return null;
    mods.push(found);
  }
  mods.sort((a, b) => MODS.indexOf(a as (typeof MODS)[number]) - MODS.indexOf(b as (typeof MODS)[number]));
  return mods.length === 0 ? key : `${mods.join("+")}+${key}`;
}

export function splitChord(chord: string): Parts {
  const parsed = parseChord(chord) ?? chord;
  const bits = parsed.split("+");
  const key = bits[bits.length - 1] ?? "";
  const mods = bits.slice(0, -1).filter((bit) => (MODS as readonly string[]).includes(bit));
  return { mods, key };
}

function isTypingKey(key: string): boolean {
  return /^[A-Z0-9]$/.test(key) || TYPING_EXTRA.has(key);
}

/** Combinations the composer and grok.com need while typing. */
export function isReservedTyping(chord: string): boolean {
  const parsed = parseChord(chord);
  if (!parsed) return false;
  const { mods, key } = splitChord(parsed);
  const has = (name: string) => mods.includes(name);
  if (!has("Ctrl") && !has("Alt") && !has("Meta")) {
    if (mods.length === 0 && isTypingKey(key)) return true;
    if (has("Shift") && mods.length === 1 && (isTypingKey(key) || key === "Enter")) return true;
    return false;
  }
  // Ctrl+C/V/X/A/Z edit text, with or without Shift. Ctrl+Shift+C has no editing
  // meaning in a webview, so it stays bindable (Copy last answer).
  if (has("Ctrl") && !has("Alt") && !has("Meta") && ["C", "V", "X", "A", "Z"].includes(key)) {
    return !(key === "C" && has("Shift"));
  }
  return false;
}

/**
 * What to do with a chord while a text field is focused.
 * Plain typing and the sidebar keys stay in the field.
 * Esc and Ctrl, Alt, or Super chords run, except the text-editing chords
 * and except Esc while a sidebar rename is in progress.
 */
export function textFieldDispatch(chord: string, renaming: boolean): "run" | "skip" {
  const parsed = parseChord(chord);
  if (!parsed) return "skip";
  const { mods, key } = splitChord(parsed);
  if (renaming && key === "Escape" && mods.length === 0) return "skip";
  if (mods.includes("Ctrl") || mods.includes("Alt") || mods.includes("Meta")) {
    return isReservedTyping(parsed) ? "skip" : "run";
  }
  if (key === "Escape" || /^F([1-9]|1[0-2])$/.test(key)) return "run";
  return "skip";
}

export function hasCommandMod(chord: string): boolean {
  const { mods } = splitChord(chord);
  return mods.includes("Ctrl") || mods.includes("Alt") || mods.includes("Meta");
}

export function isAllowedFor(action: Action, chord: string): boolean {
  const parsed = parseChord(chord);
  if (!parsed || isReservedTyping(parsed)) return false;
  if (hasCommandMod(parsed)) return true;
  const { mods, key } = splitChord(parsed);
  // F keys, and Esc with Shift, are not typing and reach the app from any pane.
  if (/^F([1-9]|1[0-2])$/.test(key) || (key === "Escape" && mods.length > 0)) return true;
  if (action.scope !== "sidebar") return false;
  return NAV_KEYS.has(splitChord(parsed).key);
}

export function rejectReason(action: Action, chord: string): string | null {
  const parsed = parseChord(chord);
  if (!parsed) return "That key combination is not supported.";
  if (isReservedTyping(parsed)) return "That combination is reserved for typing.";
  if (!isAllowedFor(action, parsed)) {
    return action.scope === "global"
      ? "Use Ctrl, Alt, the Super key, or an F key."
      : "Use a modifier, or Esc, an arrow, Enter, or Tab.";
  }
  return null;
}

export interface Resolved {
  effective: Record<string, string>;
  saved: Record<string, string>;
}

/**
 * Defaults, then accepted overrides. An override is dropped when it is invalid,
 * reserved, unknown, or already owned by another action (including that action's default).
 */
export function resolve(overrides: Record<string, string> | null | undefined): Resolved {
  const actions = allActions();
  const claimed = new Map<string, string>();
  for (const action of actions) {
    if (action.def && !action.yields) claimed.set(action.def, action.id);
  }
  const saved: Record<string, string> = {};
  const ids = actions.map((action) => action.id).sort();
  for (const id of ids) {
    const action = actionById(id);
    if (!action) continue;
    const raw = overrides?.[id];
    if (typeof raw !== "string") continue;
    const parsed = parseChord(raw);
    if (!parsed || parsed === action.def || !isAllowedFor(action, parsed)) continue;
    const owner = claimed.get(parsed);
    if (owner && owner !== id) continue;
    if (action.def && claimed.get(action.def) === id) claimed.delete(action.def);
    claimed.set(parsed, id);
    saved[id] = parsed;
  }
  const effective: Record<string, string> = {};
  const taken = new Set(Object.values(saved));
  for (const action of actions) {
    effective[action.id] = saved[action.id] ?? (action.yields && taken.has(action.def) ? "" : action.def);
  }
  return { effective, saved };
}

export function conflictLabel(id: string, chord: string, overrides: Record<string, string>): string | null {
  const action = actionById(id);
  if (!action) return "Unknown action.";
  const parsed = parseChord(chord);
  if (!parsed) return "That key combination is not supported.";
  const reason = rejectReason(action, parsed);
  if (reason) return reason;
  // Rebinding never takes a yielding default silently; only keys saved earlier win over it.
  const current = resolve(overrides).effective;
  const holder = allActions().find((other) => other.yields && other.id !== id && current[other.id] === parsed);
  if (holder) return `Already used by ${holder.label}.`;
  // A chord saved for another action is always refused, whatever the id sort order.
  const { saved } = resolve(overrides);
  const custom = allActions().find((other) => other.id !== id && saved[other.id] === parsed);
  if (custom) return `Already used by ${custom.label}.`;
  const next = { ...overrides };
  if (parsed === action.def) delete next[id];
  else next[id] = parsed;
  const { effective } = resolve(next);
  if (effective[id] === parsed) return null;
  for (const other of allActions()) {
    if (other.id !== id && effective[other.id] === parsed) return `Already used by ${other.label}.`;
  }
  return "Already used.";
}

export function chips(chord: string): string[] {
  const parsed = parseChord(chord);
  if (!parsed) return [];
  return parsed.split("+").map((part) => CLIP[part] ?? part);
}

export function chordFromKeyboard(event: {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}): string | null {
  const raw = event.key;
  if (!raw || raw === "Dead" || raw === "Unidentified" || raw === "Process") return null;
  if (["Control", "Shift", "Alt", "Meta", "OS", "Hyper"].includes(raw)) return null;
  let token = raw;
  if (raw === " " || raw === "Spacebar") token = "Space";
  else if (raw.length === 1) token = UNSHIFT[raw] ?? raw.toLowerCase();
  const key = knownKey(token) ?? knownKey(raw);
  if (!key) return null;
  return parseChord(
    [...(event.ctrlKey ? ["Ctrl"] : []), ...(event.altKey ? ["Alt"] : []), ...(event.shiftKey ? ["Shift"] : []), ...(event.metaKey ? ["Meta"] : []), key].join("+"),
  );
}

/**
 * #189: Ctrl++ is typed as Ctrl+Shift+= on a US keyboard, and the numpad + can
 * arrive the same way. While Zoom in is still Ctrl+=, that shifted chord zooms
 * in too, unless another action holds Ctrl+Shift+=. Bindings and conflict
 * checks are unchanged; this only widens what a key press matches.
 */
export function zoomInAlias(chord: string, effective: Record<string, string>): string {
  if (chord !== "Ctrl+Shift+=") return chord;
  if (effective["view.zoomIn"] !== "Ctrl+=") return chord;
  if (Object.values(effective).includes(chord)) return chord;
  return "Ctrl+=";
}

/** Chords the chat-webview hook may consume. Plain Enter is never included. */
export function nativeCapture(effective: Record<string, string>): string[] {
  const out: string[] = [];
  for (const action of allActions()) {
    const chord = effective[action.id];
    if (!chord || isReservedTyping(chord)) continue;
    const { mods, key } = splitChord(chord);
    if (action.id === "sidebar.focus") {
      if (!(key === "Enter" && mods.length === 0)) out.push(chord);
      continue;
    }
    if (mods.some((mod) => mod === "Ctrl" || mod === "Alt" || mod === "Meta")) out.push(chord);
    else if (key === "Escape" || /^F([1-9]|1[0-2])$/.test(key)) out.push(chord);
  }
  if (zoomInAlias("Ctrl+Shift+=", effective) === "Ctrl+=") out.push("Ctrl+Shift+=");
  return out;
}

export function defaultsConflictFree(): boolean {
  const seen = new Set<string>();
  for (const action of ACTIONS) {
    if (!action.def) continue;
    if (seen.has(action.def)) return false;
    seen.add(action.def);
    if (!parseChord(action.def) || !isAllowedFor(action, action.def) || isReservedTyping(action.def)) return false;
  }
  return true;
}
