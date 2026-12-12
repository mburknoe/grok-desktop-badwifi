// F-065: which sessions the two Terminal panes show. Pure, apart from the saved copy.
//
// The focused pane always shows the runtime's active session, so the sidebar,
// shortcuts and status line act on it without knowing about the split.

export interface Split {
  /** Left and right. */
  ids: [string, string];
  focus: 0 | 1;
}

/** A session that became active either has a pane already, or takes the focused one. */
export function follow(split: Split, activeId: string | null): Split {
  if (!activeId) return split;
  const at = split.ids.indexOf(activeId);
  if (at >= 0) return at === split.focus ? split : { ids: split.ids, focus: at as 0 | 1 };
  const ids: Split["ids"] = [...split.ids];
  ids[split.focus] = activeId;
  return { ids, focus: split.focus };
}

/** After any change to the sessions. `open` is the session to make active, if one must be. */
export function reconcile(
  split: Split | null,
  existing: ReadonlySet<string>,
  activeId: string | null,
): { split: Split | null; open: string | null } {
  if (!split) return { split: null, open: null };
  const left = split.ids.filter((id) => existing.has(id));
  if (left.length === 2) return { split: follow(split, activeId), open: null };
  // A deleted session closes its pane; the other one stays on screen.
  const active = activeId !== null && existing.has(activeId);
  return { split: null, open: active ? null : (left[0] ?? null) };
}

/** "Open beside". Null when there is nothing to put it beside. */
export function beside(split: Split | null, activeId: string | null, id: string): Split | null {
  if (!split) return activeId && activeId !== id ? { ids: [activeId, id], focus: 1 } : null;
  const at = split.ids.indexOf(id);
  if (at >= 0) return { ids: split.ids, focus: at as 0 | 1 };
  const other = split.focus === 0 ? 1 : 0;
  const ids: Split["ids"] = [...split.ids];
  ids[other] = id;
  return { ids, focus: other };
}

export const MIN_RATIO = 0.25;
export const MAX_RATIO = 0.75;

/** The left pane's share of the width. */
export function clampRatio(value: number): number {
  return Number.isFinite(value) ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, value)) : 0.5;
}

const SPLIT_KEY = "grok-desktop.terminal-split";
const RATIO_KEY = "grok-desktop.terminal-split-ratio";

export function loadSplit(): Split | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SPLIT_KEY) ?? "null") as Partial<Split> | null;
    const ids = raw?.ids;
    if (!Array.isArray(ids) || ids.length !== 2 || !ids.every((id) => typeof id === "string") || ids[0] === ids[1]) return null;
    return { ids: [ids[0], ids[1]], focus: raw?.focus === 1 ? 1 : 0 };
  } catch {
    return null;
  }
}

export function loadRatio(): number {
  try {
    return clampRatio(Number(localStorage.getItem(RATIO_KEY) ?? "0.5"));
  } catch {
    return 0.5;
  }
}

function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // The split still works; it is just not remembered.
  }
}

export const saveSplit = (split: Split | null) => store(SPLIT_KEY, split && JSON.stringify(split));
export const saveRatio = (ratio: number) => store(RATIO_KEY, String(ratio));

// The sidebar asks; App, which owns the view and the split, answers.
let handler: ((id: string) => void) | null = null;

export function onBeside(next: (id: string) => void): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

export function requestBeside(id: string): void {
  handler?.(id);
}
