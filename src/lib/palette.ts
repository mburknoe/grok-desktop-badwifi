// Command palette registry, matching and ranking (F-061). No Tauri imports: node can test this file.
//
// A feature adds its own commands with `registerCommands(source, provider)`. The palette asks every
// provider when it opens, so a provider reads current state and returns only what can run now.

export interface PaletteInput {
  /** Shown above the box, such as "Rename session". */
  label: string;
  value: string;
  submit: (text: string) => void | Promise<void>;
}

export interface Command {
  /** Stable across openings: it is what "recently used" remembers. */
  id: string;
  title: string;
  /** The name of the thing it opens. Typing all of it puts the command first in its group. */
  name?: string;
  subtitle?: string;
  group: string;
  /** Key chips of the current binding. */
  keys?: string[];
  run?: () => void | Promise<void>;
  /** Running it asks for one line of text first. */
  input?: PaletteInput;
  icon?: string;
  /** Extra words that find it. Whole fragments only, never marked. */
  keywords?: string;
  /** Find it by its content, such as a transcript. Ranked below name matches. */
  textMatch?: (query: string) => boolean;
  /** Left out until something is typed. */
  searchOnly?: boolean;
  /** Shown before anything is typed even when its group is full (F-067). */
  listed?: boolean;
}

export type Provider = () => Command[] | Promise<Command[]>;

export interface Hit {
  command: Command;
  /** Matched character positions in the title. */
  marks: number[];
}

export interface Section {
  group: string;
  hits: Hit[];
}

export const RECENT = "Recent";
/**
 * Groups always appear in this order, with one exception (see `rankCommands`). Others follow in the
 * order they turn up. Bots come before Chats: a bot is a destination you named, a chat is history.
 */
export const PALETTE_GROUPS = ["Sessions", "Bots", "Chats", "Projects", "Agent", "This session", "Go to", "Settings", "Actions"] as const;

const IDLE_PER_GROUP = 5;
const QUERY_PER_GROUP = 20;
const RECENT_SHOWN = 5;
const RECENT_KEPT = 40;
const RECENT_KEY = "grok-desktop.palette-recent";

const providers = new Map<string, Provider>();

/** Registering a source again replaces it. */
export function registerCommands(source: string, provider: Provider): () => void {
  providers.set(source, provider);
  return () => {
    if (providers.get(source) === provider) providers.delete(source);
  };
}

/**
 * Ask every provider. `update` is called as each one answers, always in registration order,
 * so a slow provider does not hold back the rest. A provider that fails contributes nothing.
 */
export async function collectCommands(update: (commands: Command[]) => void = () => {}): Promise<Command[]> {
  const lists: Command[][] = [...providers].map(() => []);
  const merged = () => {
    const seen = new Set<string>();
    return lists.flat().filter((command) => !seen.has(command.id) && !!seen.add(command.id));
  };
  await Promise.all(
    [...providers.values()].map(async (provider, index) => {
      try {
        const found = provider();
        lists[index] = Array.isArray(found) ? found : await found;
        update(merged());
      } catch (error) {
        console.warn("palette provider failed:", error);
      }
    }),
  );
  return merged();
}

/** Same length as the input, so positions carry over to the original. */
function fold(text: string): string {
  return text.split("").map((char) => char.toLowerCase().charAt(0)).join("");
}

const isWordChar = (char: string) => /[\p{L}\p{N}]/u.test(char);

function startsWord(text: string, at: number): boolean {
  if (at === 0) return true;
  const before = text[at - 1];
  if (!isWordChar(before)) return true;
  return before !== before.toUpperCase() ? text[at] !== text[at].toLowerCase() : false;
}

/**
 * One query word against a name: a fragment, or letters that each continue the last match or
 * start a word ("tsi" finds "Toggle sidebar"). Letters scattered mid-word do not match.
 */
export function matchWord(word: string, text: string): { score: number; marks: number[] } | null {
  const needle = fold(word);
  const hay = fold(text);
  if (!needle) return null;
  let best: { score: number; at: number } | null = null;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    const score = at === 0 ? 100 : startsWord(text, at) ? 90 : 60;
    if (!best || score > best.score) best = { score, at };
  }
  if (best) return { score: best.score, marks: Array.from(needle, (_, i) => best.at + i) };

  const dead = new Set<string>();
  function walk(i: number, last: number): number[] | null {
    if (i === needle.length) return [];
    const key = `${i}:${last}`;
    if (dead.has(key)) return null;
    for (let j = last + 1; j < hay.length; j++) {
      if (hay[j] !== needle[i] || !((last >= 0 && j === last + 1) || startsWord(text, j))) continue;
      const rest = walk(i + 1, j);
      if (rest) return [j, ...rest];
    }
    dead.add(key);
    return null;
  }
  const marks = walk(0, -1);
  if (!marks) return null;
  const jumps = marks.filter((at, i) => i > 0 && at !== marks[i - 1] + 1).length;
  return { score: Math.max(30, 50 - jumps * 4), marks };
}

/** Every word must be found in the name or the extra text; otherwise the content may still match. */
export function matchCommand(command: Command, query: string): { score: number; marks: number[] } | null {
  const words = query.split(/\s+/).filter(Boolean);
  const extra = fold(`${command.subtitle ?? ""} ${command.keywords ?? ""} ${command.group}`);
  const marks = new Set<number>();
  let total = 0;
  let found = words.length > 0;
  for (const word of words) {
    const hit = matchWord(word, command.title);
    if (hit) {
      total += hit.score;
      for (const at of hit.marks) marks.add(at);
    } else if (extra.includes(fold(word))) {
      total += 20;
    } else {
      found = false;
      break;
    }
  }
  if (found) return { score: total / words.length, marks: [...marks].sort((a, b) => a - b) };
  return command.textMatch?.(query.trim()) ? { score: 1, marks: [] } : null;
}

/** A leading ">" is habit from other editors, not part of the search. */
export function cleanQuery(query: string): string {
  return query.replace(/^\s*>/, "").trim();
}

function groupOrder(commands: readonly Command[]): string[] {
  const order: string[] = [...PALETTE_GROUPS];
  for (const command of commands) if (!order.includes(command.group)) order.push(command.group);
  return order;
}

/** `recent` is newest first. */
export function rankCommands(commands: readonly Command[], query: string, recent: readonly string[] = []): Section[] {
  const wanted = cleanQuery(query);
  const age = new Map(recent.map((id, i) => [id, i]));
  const sections: Section[] = [];
  if (!wanted) {
    const byId = new Map(commands.map((command) => [command.id, command]));
    const lately = recent
      .map((id) => byId.get(id))
      .filter((command): command is Command => !!command)
      .slice(0, RECENT_SHOWN);
    if (lately.length) sections.push({ group: RECENT, hits: lately.map((command) => ({ command, marks: [] })) });
    const taken = new Set(lately.map((command) => command.id));
    for (const group of groupOrder(commands)) {
      let shown = 0;
      const hits = commands
        .filter((command) => command.group === group && !command.searchOnly && !taken.has(command.id))
        .filter((command) => shown++ < IDLE_PER_GROUP || command.listed)
        .map((command) => ({ command, marks: [] }));
      if (hits.length) sections.push({ group, hits });
    }
    return sections;
  }
  const scored = commands.flatMap((command, order) => {
    const hit = matchCommand(command, wanted);
    if (!hit) return [];
    const at = age.get(command.id);
    const bonus = at === undefined ? 0 : Math.max(1, 15 - at);
    const exact = Number(sameName(command.name, wanted));
    return [{ command, marks: hit.marks, exact, score: hit.score + bonus, order }];
  });
  for (const group of groupOrder(commands)) {
    const hits = scored
      .filter((item) => item.command.group === group)
      .sort((a, b) => b.exact - a.exact || b.score - a.score || a.order - b.order)
      .slice(0, QUERY_PER_GROUP)
      .map(({ command, marks }) => ({ command, marks }));
    if (hits.length) sections.push({ group, hits });
  }
  return chatFirstWhenExact(sections, wanted);
}

const sameName = (name: string | undefined, wanted: string) => name !== undefined && fold(name.trim()) === fold(wanted);
const sameTitle = (hit: Hit | undefined, wanted: string) => sameName(hit?.command.title, wanted);

/**
 * Bots rank above Chats, predictably, except in one case: the query is exactly a chat's title and
 * no bot is named exactly that. Then the Chats section moves up above Bots.
 */
function chatFirstWhenExact(sections: Section[], wanted: string): Section[] {
  const bots = sections.findIndex((section) => section.group === "Bots");
  const chats = sections.findIndex((section) => section.group === "Chats");
  if (bots < 0 || chats < 0 || chats < bots) return sections;
  if (sections[bots].hits.some((hit) => sameTitle(hit, wanted)) || !sections[chats].hits.some((hit) => sameTitle(hit, wanted))) {
    return sections;
  }
  const next = [...sections];
  [next[bots], next[chats]] = [next[chats], next[bots]];
  return next;
}

export function titleParts(title: string, marks: readonly number[]): { text: string; hit: boolean }[] {
  const marked = new Set(marks);
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < title.length; i++) {
    const hit = marked.has(i);
    const last = parts[parts.length - 1];
    if (last && last.hit === hit) last.text += title[i];
    else parts.push({ text: title[i], hit });
  }
  return parts;
}

/** Command ids only, so no titles or chat text are stored. */
export function loadRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(0, RECENT_KEPT) : [];
  } catch {
    return [];
  }
}

export function noteRecent(id: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...loadRecent().filter((other) => other !== id)].slice(0, RECENT_KEPT)));
  } catch {
    // The command still runs; it is just not remembered.
  }
}
