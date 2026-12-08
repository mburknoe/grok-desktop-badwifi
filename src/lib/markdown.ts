// The one markdown parser for agent text. It only produces tokens; Markdown.svelte
// renders them as elements and text, so nothing from the agent is parsed as HTML.
import { Marked, type Token } from "marked";

export type { Token };

const parser = new Marked({ gfm: true, breaks: true });

/** Deeper nesting than this is shown as its source text. */
export const MAX_DEPTH = 12;

export function parseMarkdown(text: string): Token[] {
  try {
    return parser.lexer(text);
  } catch {
    return [{ type: "text", raw: text, text }];
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Common character references, for prose only. Code stays exactly as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** A link target worth printing beside its text, or "" when the text already says it. */
export function linkNote(href: string, label: string): string {
  const bare = (value: string) => value.replace(/^(https?:\/\/|mailto:)/i, "").replace(/\/$/, "");
  return bare(href) === bare(label) ? "" : href;
}
