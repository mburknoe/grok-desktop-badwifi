// F-064: the note that moves a task from one agent's session to another's. Built
// by the app from the transcript, scrubbed, and only ever put in a composer for
// the person to read and send. Pure data. (The grok.com chat handoff is
// `../handoff.ts`.)
import { hideAgentTags } from "../markdown";
import { scrub, type Block } from "./protocol";
import { toolStatus } from "./toolCard";
import { addChanges, type FileChange } from "./toolChanges";

export const NOTE_CAP = 4_000;
const GOAL_CAP = 1_100;
const ANSWER_CAP = 1_800;
const CLOSING = "Continue from here.";
const HEADING = "Handoff from ";

/** Head and tail: an answer usually states its result first or last. */
function trimTo(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor((max - 3) * 0.65);
  return `${text.slice(0, head).trimEnd()}\n…\n${text.slice(text.length - (max - 3 - head)).trimStart()}`;
}

/** Line by line, so one line that names a secret does not blank the rest. */
function clean(text: string): string {
  return text.split("\n").map(scrub).join("\n").trim();
}

/** The first thing the session was asked. A note handed on keeps its first goal. */
export function goalOf(blocks: readonly Block[]): string {
  const first = blocks.find((block) => block.kind === "user" || (block.kind === "peer" && block.dir === "in"));
  if (!first || first.kind === "tool") return "";
  const text = first.text.trim();
  if (!text.startsWith(HEADING)) return text;
  const inner = /\nGoal:\n([\s\S]*?)(?=\n\n(?:Last answer from |Files edited:|Folder: )|$)/.exec(text);
  return inner ? inner[1].trim() : text;
}

export function lastAnswerOf(blocks: readonly Block[]): string {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (block.kind !== "agent") continue;
    const text = hideAgentTags(block.text).trim();
    if (text) return text;
  }
  return "";
}

/** Files that finished edit calls changed. Counts only when the agent sent diffs. */
export function editedFiles(blocks: readonly Block[]): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const block of blocks) {
    if (block.kind !== "tool" || toolStatus(block.tool.status) !== "done") continue;
    const { changes, kind, detail } = block.tool;
    if (changes?.length) addChanges(files, changes);
    // Without a diff, an edit's input is still its path (see `summarizeInput`).
    else if (["edit", "delete", "move"].includes(kind) && /^[^\n{["]+$/.test(detail) && detail !== "[redacted]") {
      if (!files.has(detail)) files.set(detail, { path: detail, added: null, removed: null });
    }
  }
  return [...files.values()];
}

function fileLine(file: FileChange, cwd: string): string {
  const root = cwd.replace(/[\\/]+$/, "");
  const inside = root && (file.path.startsWith(`${root}/`) || file.path.startsWith(`${root}\\`));
  const path = scrub(inside ? file.path.slice(root.length + 1) : file.path);
  const counts = file.added === null || file.removed === null ? "" : ` (+${file.added} −${file.removed})`;
  return `- ${path}${counts}`;
}

export function handoffNote(session: { blocks: readonly Block[]; cwd: string }, agent: string, branch = ""): string {
  const goal = trimTo(clean(goalOf(session.blocks)), GOAL_CAP);
  const answer = trimTo(clean(lastAnswerOf(session.blocks)), ANSWER_CAP);
  const subject = goal.split("\n")[0];
  const head = [`${HEADING}${agent}${subject ? `: ${subject.length > 80 ? subject.slice(0, 80) + "…" : subject}` : ""}`];
  if (goal) head.push(`Goal:\n${goal}`);
  if (answer) head.push(`Last answer from ${agent}:\n${answer}`);
  const where = `Folder: ${scrub(session.cwd)}${branch ? `\nGit branch: ${scrub(branch)}` : ""}`;
  const tail = `${where}\n\n${CLOSING}`;

  // The file list gets whatever room is left.
  const files = editedFiles(session.blocks);
  const fixed = [...head, tail].join("\n\n").length;
  const listed: string[] = [];
  let room = NOTE_CAP - fixed - "Files edited:\n\n\n- and 9999 more".length;
  for (const file of files) {
    const line = fileLine(file, session.cwd);
    if (line.length + 1 > room) break;
    room -= line.length + 1;
    listed.push(line);
  }
  if (listed.length < files.length) listed.push(`- and ${files.length - listed.length} more`);
  if (files.length) head.push(`Files edited:\n${listed.join("\n")}`);

  const note = scrub([...head, tail].join("\n\n"));
  return note.length > NOTE_CAP ? `${note.slice(0, NOTE_CAP - CLOSING.length - 3)}…\n\n${CLOSING}` : note;
}
