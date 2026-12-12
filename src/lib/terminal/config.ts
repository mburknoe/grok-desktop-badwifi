// F-056: the agent's session settings (ACP `configOptions`), as the hub
// publishes them. Pure. The agent's order and words are kept; nothing is invented.
import { scrub } from "./protocol";

export interface ConfigChoice {
  value: string;
  name: string;
  description: string;
}

/** An ungrouped list is one group with no name. */
export interface ConfigGroup {
  name: string;
  choices: ConfigChoice[];
}

interface Common {
  id: string;
  name: string;
  description: string;
  /** `mode`, `model`, `thought_level`, `speed`, `model_config`, another, or "". */
  category: string;
}

export type ConfigOption =
  | (Common & { type: "select"; current: string; groups: ConfigGroup[] })
  | (Common & { type: "boolean"; current: boolean });

export type ConfigValue = string | boolean;

type Raw = Record<string, unknown>;

const record = (value: unknown): Raw | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown, cap = 300): string => (typeof value === "string" ? scrub(value).trim().slice(0, cap) : "");

function choice(value: unknown): ConfigChoice | null {
  const raw = record(value);
  if (!raw || typeof raw.value !== "string") return null;
  return { value: raw.value, name: text(raw.name, 80) || raw.value, description: text(raw.description) };
}

function groups(value: unknown): ConfigGroup[] {
  const out: ConfigGroup[] = [];
  let loose: ConfigGroup | null = null;
  for (const item of list(value)) {
    const raw = record(item);
    if (raw && Array.isArray(raw.options)) {
      const choices = raw.options.map(choice).filter((c): c is ConfigChoice => c !== null);
      if (choices.length) out.push({ name: text(raw.name, 80), choices });
      loose = null;
      continue;
    }
    const one = choice(item);
    if (!one) continue;
    if (!loose) out.push((loose = { name: "", choices: [] }));
    loose.choices.push(one);
  }
  return out;
}

/** Unknown types and options with nothing to choose are left out. */
export function parseConfig(value: unknown): ConfigOption[] {
  const out: ConfigOption[] = [];
  for (const item of list(value)) {
    const raw = record(item);
    if (!raw || typeof raw.id !== "string" || !raw.id || out.some((o) => o.id === raw.id)) continue;
    const common = {
      id: raw.id,
      name: text(raw.name, 40) || raw.id,
      description: text(raw.description),
      category: typeof raw.category === "string" ? raw.category : "",
    };
    if (raw.type === "boolean" && typeof raw.currentValue === "boolean") {
      out.push({ ...common, type: "boolean", current: raw.currentValue });
    } else if (raw.type === "select" && typeof raw.currentValue === "string") {
      const found = groups(raw.options);
      if (found.length) out.push({ ...common, type: "select", current: raw.currentValue, groups: found });
    }
  }
  return out;
}

export function byCategory(options: readonly ConfigOption[], category: string): ConfigOption | null {
  return options.find((option) => option.category === category) ?? null;
}

const choices = (option: ConfigOption): ConfigChoice[] =>
  option.type === "select" ? option.groups.flatMap((group) => group.choices) : [];

/** The current value in the agent's words. */
export function currentName(option: ConfigOption): string {
  if (option.type === "boolean") return option.current ? "On" : "Off";
  return choices(option).find((c) => c.value === option.current)?.name ?? option.current;
}

/** The choice after the current one, wrapping. Null when there is no other. */
export function nextValue(option: ConfigOption): string | null {
  const all = choices(option);
  const next = all[(all.findIndex((c) => c.value === option.current) + 1) % all.length];
  return next && next.value !== (option.current as string) ? next.value : null;
}

/** A mode that lets the agent act without asking, by its id or its name. */
export function isDanger(choice: Pick<ConfigChoice, "value" | "name">): boolean {
  return /bypass|yolo|full[\s_-]*access/i.test(`${choice.value}\n${choice.name}`);
}

export function inDanger(option: ConfigOption): boolean {
  if (option.category !== "mode" || option.type !== "select") return false;
  return isDanger({ value: option.current, name: currentName(option) });
}
