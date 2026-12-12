// The one markdown parser for agent text. It only produces tokens; Markdown.svelte
// renders them as elements and text, so nothing from the agent is parsed as HTML.
import { Marked, type Token } from "marked";

export type { Token };

const parser = new Marked({ gfm: true, breaks: true });

/** Deeper nesting than this is shown as its source text. */
export const MAX_DEPTH = 12;

/** Code fences, backtick runs, and the opening or closing agent tag. */
const MARKS =
  /^ {0,3}(`{3,}(?=[^`\n]*$)|~{3,})|(`+)|<next_action(?![\w-])[^<>\n]*(?:>|$(?![\s\S]))|<\/next_action\s*(?:>|$(?![\s\S]))/gim;

/**
 * Remove the agent's `<next_action>…</next_action>` notes, which are not part of
 * the reply. Works on the text so far, so a half-streamed tag is hidden too.
 * Code is left alone, and so is a tag merely mentioned mid-sentence.
 */
export function hideAgentTags(text: string): string {
  const marks = new RegExp(MARKS);
  let out = "";
  let from = 0;
  for (let match = marks.exec(text); match; match = marks.exec(text)) {
    const [mark, fence, ticks] = match;
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \t]*$`, "gm");
      close.lastIndex = text.indexOf("\n", match.index) + 1 || text.length;
      if (!close.exec(text)) return out + text.slice(from);
      marks.lastIndex = close.lastIndex;
    } else if (ticks) {
      const paragraph = text.slice(marks.lastIndex).split(/\n[ \t]*\n/)[0];
      const close = new RegExp(`(?<!\`)${ticks}(?!\`)`).exec(paragraph);
      if (close) marks.lastIndex += close.index + ticks.length;
    } else if (mark.startsWith("</") || mark.endsWith("/>")) {
      out += text.slice(from, match.index);
      from = marks.lastIndex;
    } else {
      const close = /<\/next_action\s*>/gi;
      close.lastIndex = marks.lastIndex;
      const closed = close.exec(text);
      const ownLine = /(^|\n)[ \t]*$/.test(text.slice(0, match.index)) || /^[ \t]*(\r?\n|$)/.test(text.slice(marks.lastIndex));
      if (!closed && !ownLine) continue;
      out += text.slice(from, match.index);
      if (!closed) return out;
      from = marks.lastIndex = close.lastIndex;
    }
  }
  // The first characters of a tag whose rest has not arrived yet.
  return (out + text.slice(from)).replace(/<\/?n(e(x(t(_(a(c(t(i(on?)?)?)?)?)?)?)?)?)?$/i, "");
}

export function parseMarkdown(source: string): Token[] {
  const text = hideAgentTags(source);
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
