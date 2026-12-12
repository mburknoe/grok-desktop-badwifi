// Second check of plugin payloads before a command can be bound or run.
// Rust already rejected bad files. This never reads a user file itself.
// Keep the action list in sync with ACTIONS in shortcuts.ts and ext.rs.

import { ACTIONS, type Action } from "./shortcuts.ts";
import { isBuiltin, isCustomId, validateTheme, validName, type UserTheme } from "./theme.ts";

export interface PluginCommand {
  id: string;
  label: string;
  kind: "registry" | "terminal.prompt";
  actionId: string;
  prompt: string;
}

export interface PluginRecord {
  id: string;
  name: string;
  version: string;
  enabled: boolean;
  commands: PluginCommand[];
  themes: UserTheme[];
}

export interface PluginNote {
  file: string;
  reason: string;
}

const KNOWN = new Set(ACTIONS.map((action) => action.id));
const PROMPT_MAX = 400;

function commandId(id: string): boolean {
  return id.length <= 64 && /^[a-z][a-z0-9]{0,31}(?:\.[a-z0-9]{1,32})+$/.test(id);
}

function versionOk(value: string): boolean {
  return /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/.test(value);
}

function promptOk(value: string): boolean {
  if (!value || value.length > PROMPT_MAX) return false;
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

function acceptCommand(value: unknown, seen: Set<string>): PluginCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !commandId(raw.id) || KNOWN.has(raw.id) || seen.has(raw.id)) return null;
  if (typeof raw.label !== "string" || !validName(raw.label)) return null;
  if (raw.kind !== "registry" && raw.kind !== "terminal.prompt") return null;
  if (typeof raw.actionId !== "string" || typeof raw.prompt !== "string") return null;
  if (raw.kind === "registry") {
    if (!KNOWN.has(raw.actionId) || raw.prompt !== "") return null;
    seen.add(raw.id);
    return { id: raw.id, label: raw.label, kind: "registry", actionId: raw.actionId, prompt: "" };
  }
  if (!promptOk(raw.prompt) || raw.actionId !== "") return null;
  seen.add(raw.id);
  return { id: raw.id, label: raw.label, kind: "terminal.prompt", actionId: "", prompt: raw.prompt };
}

/** Drop a plugin whose commands are not safe. Skip only the themes that fail. */
export function acceptPlugins(
  value: unknown,
  reserved: ReadonlySet<string>,
): { plugins: PluginRecord[]; notes: PluginNote[] } {
  const notes: PluginNote[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return { plugins: [], notes };
  const list = (value as { plugins?: unknown }).plugins;
  if (!Array.isArray(list)) return { plugins: [], notes };
  const plugins: PluginRecord[] = [];
  const ids = new Set<string>();
  const taken = new Set(reserved);
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const file = typeof raw.id === "string" && isCustomId(raw.id) ? raw.id : "plugin";
    if (typeof raw.id !== "string" || !isCustomId(raw.id) || isBuiltin(raw.id) || ids.has(raw.id)) {
      notes.push({ file, reason: "bad id" });
      continue;
    }
    if (typeof raw.name !== "string" || !validName(raw.name)) {
      notes.push({ file, reason: "bad name" });
      continue;
    }
    if (typeof raw.version !== "string" || !versionOk(raw.version)) {
      notes.push({ file, reason: "bad version" });
      continue;
    }
    if (!Array.isArray(raw.commands)) {
      notes.push({ file, reason: "bad command" });
      continue;
    }
    const seen = new Set<string>();
    const commands: PluginCommand[] = [];
    let commandsOk = true;
    for (const command of raw.commands) {
      const accepted = acceptCommand(command, seen);
      if (!accepted) {
        commandsOk = false;
        break;
      }
      commands.push(accepted);
    }
    if (!commandsOk) {
      notes.push({ file, reason: "unknown action" });
      continue;
    }
    const themes: UserTheme[] = [];
    if (Array.isArray(raw.themes)) {
      for (const theme of raw.themes) {
        const checked = validateTheme(theme);
        if (!checked.ok) {
          notes.push({ file, reason: checked.reason });
          continue;
        }
        if (taken.has(checked.theme.id)) {
          notes.push({ file: checked.theme.id, reason: "duplicate id" });
          continue;
        }
        taken.add(checked.theme.id);
        themes.push(checked.theme);
      }
    }
    ids.add(raw.id);
    plugins.push({
      id: raw.id,
      name: raw.name,
      version: raw.version,
      enabled: raw.enabled === true,
      commands,
      themes,
    });
  }
  return { plugins, notes };
}

export function pluginActions(plugins: readonly PluginRecord[]): Action[] {
  const actions: Action[] = [];
  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    for (const command of plugin.commands) {
      actions.push({
        id: command.id,
        label: command.label,
        group: "Plugins",
        scope: "global",
        def: "",
      });
    }
  }
  return actions;
}
