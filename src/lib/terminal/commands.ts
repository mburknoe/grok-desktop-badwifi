// F-062: the composer's "/" commands and "@" files. Pure (no Tauri, no DOM).
import { matchWord } from "../palette";

export interface SlashCommand {
  name: string;
  description: string;
  /** What to type after it; empty when the command takes nothing. */
  hint: string;
}

const line = (value: unknown, cap: number) =>
  typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, cap) : "";

/** The list of an ACP `available_commands_update`, or null for any other update. */
export function parseCommands(update: unknown): SlashCommand[] | null {
  const raw = update as { sessionUpdate?: unknown; availableCommands?: unknown } | null | undefined;
  if (raw?.sessionUpdate !== "available_commands_update" || !Array.isArray(raw.availableCommands)) return null;
  const out: SlashCommand[] = [];
  for (const item of raw.availableCommands as { name?: unknown; description?: unknown; input?: { hint?: unknown } }[]) {
    const name = line(item?.name, 80).replace(/^\//, "");
    if (!name || /\s/.test(name) || out.some((command) => command.name === name)) continue;
    out.push({ name, description: line(item.description, 300), hint: line(item.input?.hint, 120) });
    if (out.length === 300) break;
  }
  return out;
}

/** What is being completed at the caret. `from` is where the "/" or "@" is. */
export interface Trigger {
  kind: "command" | "file";
  from: number;
  query: string;
}

export function triggerAt(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const command = /^\/(\S*)$/.exec(before);
  if (command) return { kind: "command", from: 0, query: command[1] };
  const file = /(^|[\s(])@([^\s@"]*)$/.exec(before);
  if (file) return { kind: "file", from: file.index + file[1].length, query: file[2] };
  return null;
}

/** Best first; the agent's order for ties and for an empty query. */
export function rankCommands(commands: readonly SlashCommand[], query: string): SlashCommand[] {
  if (!query) return [...commands];
  return commands
    .map((command) => ({ command, score: matchWord(query, command.name)?.score ?? 0 }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((hit) => hit.command);
}

function lettersIn(needle: string, hay: string): boolean {
  let at = 0;
  for (const char of needle) {
    at = hay.indexOf(char, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

/** `files` come shallowest first, which stays the order for ties. A file's name counts for more than its folders. */
export function rankFiles(all: readonly string[], query: string, limit = 50): string[] {
  // A name with both a space and a quote cannot be written as a mention.
  const files = all.filter((file) => !(file.includes('"') && /\s/.test(file)));
  if (!query) return files.slice(0, limit);
  const needle = query.toLowerCase();
  const hits: { file: string; score: number }[] = [];
  for (const file of files) {
    if (!lettersIn(needle, file.toLowerCase())) continue;
    const name = matchWord(query, file.slice(file.lastIndexOf("/") + 1));
    const score = name ? name.score + 40 : (matchWord(query, file)?.score ?? 0);
    if (score > 0) hits.push({ file, score });
  }
  hits.sort((a, b) => b.score - a.score || a.file.length - b.file.length);
  return hits.slice(0, limit).map((hit) => hit.file);
}

/** The text with the trigger (up to the caret) replaced, and where the caret goes. */
export function complete(text: string, caret: number, trigger: Trigger, value: string): { text: string; caret: number } {
  const word = trigger.kind === "command" ? `/${value}` : /\s/.test(value) ? `@"${value}"` : `@${value}`;
  // Choosing a command in the middle of its old name replaces the rest of it too.
  const rest = text.slice(caret).replace(trigger.kind === "command" ? /^\S*/ : /^/, "");
  const head = text.slice(0, trigger.from) + word;
  const gap = /^\s/.test(rest) ? "" : " ";
  return { text: head + gap + rest, caret: head.length + 1 };
}

/**
 * An agent replaying a prompt may add each linked file to it as a Markdown
 * link. Those go again, so the transcript shows what was typed.
 */
export function stripLinkEcho(text: string): string {
  const stripped = text.replace(/(?:\s*\[@[^\]\n]*\]\(file:\/\/\S*?\))+\s*$/, "");
  return stripped !== text && /(^|[\s(])@/.test(stripped) ? stripped : text;
}
