/**
 * F-059: a small line diff (Myers) for approval cards and the review pane (F-060).
 * Pure: no scrubbing here; see `redactDiff` in protocol.ts.
 */

export interface DiffLine {
  type: "same" | "add" | "del";
  text: string;
  /** 1-based line numbers. Null on the side the line is not on. */
  old: number | null;
  new: number | null;
}

export interface Diff {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** An input was over the size cap, so only its start was compared. */
  truncated: boolean;
  /** The two texts differ only in the final newline. */
  eofOnly: boolean;
}

export type Segment =
  /** A collapsed run of unchanged lines. */
  | { kind: "gap"; lines: DiffLine[] }
  | { kind: "hunk"; header: string; lines: DiffLine[] };

export const MAX_DIFF_CHARS = 400_000;
export const MAX_DIFF_LINES = 10_000;
/** Beyond this many edits the changed middle is shown as one delete and one add. */
const MAX_EDITS = 2_000;

function splitLines(text: string): { lines: string[]; truncated: boolean } {
  let truncated = text.length > MAX_DIFF_CHARS;
  const lines = (truncated ? text.slice(0, MAX_DIFF_CHARS) : text).split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines.length > MAX_DIFF_LINES) {
    lines.length = MAX_DIFF_LINES;
    truncated = true;
  }
  return { lines, truncated };
}

type Op = DiffLine["type"];

/** The edit script from `a` to `b`, or null when it needs more than MAX_EDITS edits. */
function myers(a: string[], b: string[]): Op[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  /** trace[d] holds v for diagonals -d..d as it was after step d. */
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) return backtrack(trace, n, m);
    }
    trace.push(v.slice(off - d, off + d + 1));
  }
  return null;
}

function backtrack(trace: Int32Array[], n: number, m: number): Op[] {
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length; d > 0; d--) {
    const prev = trace[d - 1];
    const at = (k: number) => prev[k + d - 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    const startX = down ? prevX : prevX + 1;
    while (x > startX) {
      ops.push("same");
      x--;
      y--;
    }
    ops.push(down ? "add" : "del");
    x = prevX;
    y = prevY;
  }
  while (x > 0) {
    ops.push("same");
    x--;
  }
  return ops.reverse();
}

/** `oldText` null or empty means a new file. */
export function diffTexts(oldText: string | null, newText: string): Diff {
  const a = splitLines(oldText ?? "");
  const b = splitLines(newText);
  let head = 0;
  while (head < a.lines.length && head < b.lines.length && a.lines[head] === b.lines[head]) head++;
  let tail = 0;
  while (
    tail < a.lines.length - head &&
    tail < b.lines.length - head &&
    a.lines[a.lines.length - 1 - tail] === b.lines[b.lines.length - 1 - tail]
  )
    tail++;
  const midA = a.lines.slice(head, a.lines.length - tail);
  const midB = b.lines.slice(head, b.lines.length - tail);
  const ops: Op[] = [
    ...Array<Op>(head).fill("same"),
    ...(myers(midA, midB) ?? [...midA.map((): Op => "del"), ...midB.map((): Op => "add")]),
    ...Array<Op>(tail).fill("same"),
  ];

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  // Within one change, list every removed line before the added ones.
  let adds: DiffLine[] = [];
  const flush = () => {
    for (const line of adds) lines.push(line);
    adds = [];
  };
  for (const op of ops) {
    if (op === "same") {
      flush();
      lines.push({ type: op, text: a.lines[i], old: ++i, new: ++j });
    } else if (op === "del") {
      removed++;
      lines.push({ type: op, text: a.lines[i], old: ++i, new: null });
    } else {
      added++;
      adds.push({ type: op, text: b.lines[j], old: null, new: ++j });
    }
  }
  flush();
  const truncated = a.truncated || b.truncated;
  const eofOnly = !truncated && !added && !removed && (oldText ?? "") !== newText;
  return { lines, added, removed, truncated, eofOnly };
}

/** Git-style hunks with `context` unchanged lines around each change; the rest collapses. */
export function segments(lines: DiffLine[], context = 3, start = 1): Segment[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, index) => {
    if (line.type === "same") return;
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) keep[k] = true;
  });
  const out: Segment[] = [];
  let oldBefore = start - 1;
  let newBefore = start - 1;
  for (let start = 0; start < lines.length; ) {
    let end = start;
    while (end < lines.length && keep[end] === keep[start]) end++;
    const part = lines.slice(start, end);
    const oldCount = part.filter((line) => line.old !== null).length;
    const newCount = part.filter((line) => line.new !== null).length;
    if (keep[start]) {
      const from = oldCount ? oldBefore + 1 : oldBefore;
      const to = newCount ? newBefore + 1 : newBefore;
      out.push({ kind: "hunk", header: `@@ -${from},${oldCount} +${to},${newCount} @@`, lines: part });
    } else {
      out.push({ kind: "gap", lines: part });
    }
    oldBefore += oldCount;
    newBefore += newCount;
    start = end;
  }
  return out;
}

/** Move line numbers so the first line of both sides is `start`. */
export function offsetDiff(diff: Diff, start: number): Diff {
  if (start === 1) return diff;
  const by = start - 1;
  return {
    ...diff,
    lines: diff.lines.map((line) => ({
      ...line,
      old: line.old === null ? null : line.old + by,
      new: line.new === null ? null : line.new + by,
    })),
  };
}
