/** F-059: how an approval card labels and keys the agent's options. */
import type { PermissionOption } from "./protocol";

export interface ApprovalButton {
  optionId: string;
  label: string;
  /** primary = solid, secondary = bordered, ghost = quiet. */
  look: "primary" | "secondary" | "ghost";
  /** "Y", "A", "N" or "" when the option has no key. */
  key: string;
  hint: string;
}

/**
 * "Allow for this session" replaces a name that says nothing about scope. A name that
 * promises "always" is kept unless the agent also says the rule ends with the session.
 */
function label(option: PermissionOption): string {
  if (option.kind !== "allow_always" || option.lifetime === "longer") return option.name;
  const name = option.name.trim().toLowerCase();
  if (/^(allow|approve|accept|yes|ok)?$/.test(name)) return "Allow for this session";
  const always = /^((always (allow|approve|accept))|((allow|approve|accept) always)|always)$/.test(name);
  return always && option.lifetime === "session" ? "Allow for this session" : option.name;
}

/** Buttons in the agent's order. */
export function approvalButtons(options: PermissionOption[]): ApprovalButton[] {
  const keys = new Map<string, string>();
  const known = options.some((option) => /^(allow|reject)_(once|always)$/.test(option.kind));
  if (known) {
    const of = (kind: string) => options.filter((option) => option.kind === kind);
    const [once] = of("allow_once");
    const always = of("allow_always");
    const [reject] = of("reject_once");
    if (once) keys.set(once.optionId, "Y");
    // Several "always" choices differ in what they grant; one key must not pick for you.
    if (always.length === 1) keys.set(always[0].optionId, "A");
    if (reject) keys.set(reject.optionId, "N");
  } else {
    // No kinds at all: go by position. With two options the second is the way out.
    const order = options.length === 2 ? ["Y", "N"] : ["Y", "A", "N"];
    order.forEach((key, index) => {
      if (options[index]) keys.set(options[index].optionId, key);
    });
  }
  return options.map((option) => ({
    optionId: option.optionId,
    label: label(option),
    look: option.kind === "allow_once" ? "primary" : option.kind === "allow_always" ? "secondary" : "ghost",
    key: keys.get(option.optionId) ?? "",
    hint: option.hint ?? "",
  }));
}

const KIND_LABELS: Record<string, string> = {
  read: "Read",
  edit: "Edit file",
  delete: "Delete file",
  move: "Move file",
  search: "Search",
  execute: "Run command",
  fetch: "Fetch",
  switch_mode: "Switch mode",
};

export function kindLabel(kind: string | undefined): string {
  return (kind && KIND_LABELS[kind]) || "";
}

/** Shorter form of a path inside the session folder. Anything else stays whole. */
export function shortPath(path: string, cwd: string): string {
  const root = cwd.replace(/[/\\]+$/, "");
  if (!root || !path.startsWith(root)) return path;
  const rest = path.slice(root.length);
  return /^[/\\]./.test(rest) ? rest.slice(1) : path;
}
