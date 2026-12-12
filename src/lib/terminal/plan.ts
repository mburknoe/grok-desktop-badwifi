// F-065: what the header pill and the plan card count. Pure.
import type { Block, PlanEntry } from "./protocol";

export function doneCount(entries: readonly PlanEntry[]): number {
  return entries.filter((entry) => entry.status === "completed").length;
}

/** The newest plan's progress. Null when the agent sent no plan to count. */
export function planProgress(blocks: readonly Block[]): { done: number; total: number } | null {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.kind !== "plan") continue;
    return block.entries?.length ? { done: doneCount(block.entries), total: block.entries.length } : null;
  }
  return null;
}

/** The newest plan card under `root`, brought into view. */
export function scrollToPlan(root: ParentNode | null | undefined): void {
  const cards = root?.querySelectorAll("[data-plan]");
  cards?.[cards.length - 1]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/** The text split at `backticks`, so code names can be set in mono. */
export function codeParts(text: string): { text: string; code: boolean }[] {
  return text
    .split(/(`[^`]+`)/)
    .filter(Boolean)
    .map((part) =>
      part.length > 2 && part.startsWith("`") && part.endsWith("`")
        ? { text: part.slice(1, -1), code: true }
        : { text: part, code: false },
    );
}
