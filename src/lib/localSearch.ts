// Ctrl+K local search: Terminal transcripts are the only stored text beyond titles.
import type { Block } from "./terminal/protocol";

const MAX_TEXT = 200_000;

/** Lowercased user and agent text of one transcript, capped. */
export function transcriptText(blocks: readonly Block[]): string {
  let out = "";
  for (const block of blocks) {
    if (block.kind !== "user" && block.kind !== "agent" && block.kind !== "peer") continue;
    out += `${block.text}\n`;
    if (out.length >= MAX_TEXT) break;
  }
  return out.slice(0, MAX_TEXT).toLowerCase();
}

/** A textHit for composeSidebar: does session `id`'s transcript contain the query? */
export function transcriptMatcher(
  sessions: readonly { id: string; blocks: readonly Block[] }[],
  query: string,
): (id: string) => boolean {
  const text = query.trim().toLowerCase();
  if (!text) return () => false;
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const seen = new Map<string, boolean>();
  return (id) => {
    const cached = seen.get(id);
    if (cached !== undefined) return cached;
    const session = byId.get(id);
    const hit = !!session && transcriptText(session.blocks).includes(text);
    seen.set(id, hit);
    return hit;
  };
}
