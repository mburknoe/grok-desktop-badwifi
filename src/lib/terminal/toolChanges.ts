// F-064: what an edit tool changed, read from the ACP `diff` content of a tool
// call. Only paths and line counts are kept, never the text. Pure data.
export interface FileChange {
  path: string;
  /** Null when the two sides are too large to compare. */
  added: number | null;
  removed: number | null;
}

/** Largest changed region, in line pairs, that is still compared line by line. */
const COMPARE_CAP = 4_000_000;

function lines(text: string): string[] {
  if (!text) return [];
  const out = text.split("\n");
  if (out[out.length - 1] === "") out.pop();
  return out;
}

export function countLines(oldText: string, newText: string): { added: number | null; removed: number | null } {
  let a = lines(oldText);
  let b = lines(newText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  a = a.slice(start, a.length - end);
  b = b.slice(start, b.length - end);
  if (a.length * b.length > COMPARE_CAP) return { added: null, removed: null };
  // Longest common subsequence, one row at a time.
  const row = new Array<number>(b.length + 1).fill(0);
  for (const line of a) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = line === b[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1]);
      diagonal = above;
    }
  }
  const same = row[b.length];
  return { added: b.length - same, removed: a.length - same };
}

function sum(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a + b;
}

/** Add `more` into `into`, one entry per path. */
export function addChanges(into: Map<string, FileChange>, more: readonly FileChange[]): void {
  for (const change of more) {
    const have = into.get(change.path);
    into.set(
      change.path,
      have ? { path: change.path, added: sum(have.added, change.added), removed: sum(have.removed, change.removed) } : change,
    );
  }
}

/** The diffs in a tool call's `content`. */
export function changesFrom(content: unknown): FileChange[] {
  if (!Array.isArray(content)) return [];
  const found = new Map<string, FileChange>();
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const { type, path, oldText, newText } = part as Record<string, unknown>;
    if (type !== "diff" || typeof path !== "string" || !path || typeof newText !== "string") continue;
    addChanges(found, [{ path, ...countLines(typeof oldText === "string" ? oldText : "", newText) }]);
  }
  return [...found.values()];
}
