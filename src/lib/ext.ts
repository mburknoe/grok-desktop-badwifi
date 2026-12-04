// Loads theme files and plugin manifests from the app config dir.
// The webview never reads those files itself. Rust returns validated data.

import { invoke } from "@tauri-apps/api/core";
import { acceptPlugins, pluginActions, type PluginCommand, type PluginRecord } from "./plugins";
import { syncPluginActions } from "./shortcutStore";
import { customThemes, setCustomThemes, validateTheme, type UserTheme } from "./theme";

export interface Note {
  file: string;
  reason: string;
}

export interface ThemeFolder {
  dir: string;
  notes: Note[];
  themes: readonly UserTheme[];
}

export interface PluginFolder {
  dir: string;
  notes: Note[];
  plugins: readonly PluginRecord[];
}

const REASONS: Record<string, string> = {
  "too large": "That file is too large",
  "not json": "That file is not valid",
  "bad id": "The id is not valid",
  "built-in id": "That id is reserved",
  "duplicate id": "That id is already used",
  "bad name": "The name is not valid",
  "bad base": "The base must be dark or light",
  "unknown token": "It uses an unknown token",
  "bad color": "A color is not valid",
  "bad font": "A font is not valid",
  "rejected value": "A value was rejected",
  "path escape": "A path leaves the plugin folder",
  "unknown action": "A command uses an unknown action",
  "bad command": "A command is not valid",
  "too many": "Too many files",
  unreadable: "That file could not be read",
  "bad version": "The version is not valid",
  "open failed": "The folder could not be opened",
};

let userThemes: UserTheme[] = [];
let themeDir = "";
let themeNotes: Note[] = [];
let plugins: PluginRecord[] = [];
let pluginDir = "";
let pluginNotes: Note[] = [];
let booted = false;
const listeners = new Set<() => void>();
let runner: (id: string) => void = () => {};
const commands = new Map<string, PluginCommand>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function onExt(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function themeFolder(): ThemeFolder {
  return { dir: themeDir, notes: themeNotes, themes: customThemes() };
}

export function pluginFolder(): PluginFolder {
  return { dir: pluginDir, notes: pluginNotes, plugins };
}

export function noteLine(note: Note): string {
  const text = REASONS[note.reason] ?? "It was skipped";
  const file = /^[A-Za-z0-9._-]{1,80}$/.test(note.file) ? note.file : "a file";
  return `Skipped ${file}. ${text}.`;
}

export function setCommandRunner(fn: (id: string) => void): void {
  runner = fn;
}

export function requestCommand(id: string): void {
  runner(id);
}

export function pluginCommand(id: string): PluginCommand | null {
  return commands.get(id) ?? null;
}

function asNotes(value: unknown): Note[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const notes = (value as { notes?: unknown }).notes;
  if (!Array.isArray(notes)) return [];
  const out: Note[] = [];
  for (const note of notes) {
    if (!note || typeof note !== "object") continue;
    const raw = note as { file?: unknown; reason?: unknown };
    if (typeof raw.file !== "string" || typeof raw.reason !== "string") continue;
    if (!REASONS[raw.reason]) continue;
    out.push({ file: raw.file, reason: raw.reason });
  }
  return out;
}

function asDir(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const dir = (value as { dir?: unknown }).dir;
  return typeof dir === "string" ? dir : "";
}

function acceptThemeList(value: unknown): { themes: UserTheme[]; notes: Note[] } {
  const notes: Note[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return { themes: [], notes };
  const list = (value as { themes?: unknown }).themes;
  if (!Array.isArray(list)) return { themes: [], notes };
  const themes: UserTheme[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const checked = validateTheme(item);
    const file =
      item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string"
        ? (item as { id: string }).id
        : "theme";
    if (!checked.ok) {
      notes.push({ file, reason: checked.reason });
      continue;
    }
    if (seen.has(checked.theme.id)) {
      notes.push({ file: checked.theme.id, reason: "duplicate id" });
      continue;
    }
    seen.add(checked.theme.id);
    themes.push(checked.theme);
  }
  return { themes, notes };
}

function publish(ready: boolean): void {
  const reserved = new Set(userThemes.map((theme) => theme.id));
  const merged = userThemes.slice();
  commands.clear();
  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    for (const theme of plugin.themes) {
      if (reserved.has(theme.id)) continue;
      reserved.add(theme.id);
      merged.push(theme);
    }
    for (const command of plugin.commands) commands.set(command.id, command);
  }
  setCustomThemes(merged, ready);
  syncPluginActions(pluginActions(plugins));
  emit();
}

async function loadThemes(): Promise<void> {
  try {
    const payload = await invoke<unknown>("themes_load");
    const accepted = acceptThemeList(payload);
    userThemes = accepted.themes;
    themeNotes = [...asNotes(payload), ...accepted.notes];
    themeDir = asDir(payload);
  } catch {
    themeNotes = [{ file: "themes", reason: "unreadable" }];
  }
}

async function loadPlugins(): Promise<void> {
  try {
    const payload = await invoke<unknown>("plugins_load");
    const reserved = new Set(userThemes.map((theme) => theme.id));
    const accepted = acceptPlugins(payload, reserved);
    plugins = accepted.plugins;
    pluginNotes = [...asNotes(payload), ...accepted.notes];
    pluginDir = asDir(payload);
  } catch {
    pluginNotes = [{ file: "plugins", reason: "unreadable" }];
  }
}

export async function initExtensions(): Promise<void> {
  await loadThemes();
  await loadPlugins();
  booted = true;
  publish(true);
}

export async function reloadThemes(): Promise<void> {
  await loadThemes();
  publish(booted);
}

export async function reloadPlugins(): Promise<void> {
  await loadPlugins();
  publish(booted);
}

async function openFolder(command: "themes_open_folder" | "plugins_open_folder", which: "themes" | "plugins"): Promise<void> {
  try {
    await invoke(command);
  } catch {
    const note = { file: which, reason: "open failed" };
    if (which === "themes") themeNotes = [...themeNotes, note];
    else pluginNotes = [...pluginNotes, note];
    emit();
  }
}

export function openThemesFolder(): Promise<void> {
  return openFolder("themes_open_folder", "themes");
}

export function openPluginsFolder(): Promise<void> {
  return openFolder("plugins_open_folder", "plugins");
}

export async function setPluginEnabled(id: string, enabled: boolean): Promise<void> {
  const ids = plugins.filter((plugin) => plugin.enabled && plugin.id !== id).map((plugin) => plugin.id);
  if (enabled) ids.push(id);
  try {
    const payload = await invoke<unknown>("plugins_set_enabled", { enabled: ids });
    const reserved = new Set(userThemes.map((theme) => theme.id));
    const accepted = acceptPlugins(payload, reserved);
    plugins = accepted.plugins;
    pluginNotes = [...asNotes(payload), ...accepted.notes];
    pluginDir = asDir(payload) || pluginDir;
  } catch {
    pluginNotes = [...pluginNotes, { file: "plugins", reason: "unreadable" }];
  }
  publish(true);
}
