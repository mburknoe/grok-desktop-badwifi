// Handing text between Terminal sessions and the grok.com chat (F-043). Rust runs
// the page scripts; this is the words around them. Every call here comes from a
// click or a key the person pressed. Nothing presses Send in the grok.com chat.
import { invoke } from "@tauri-apps/api/core";
import type { Session } from "./terminal/session";

export const CHAT_LABEL = "from grok.com chat (sent by you)";
export const FILLED_NOTE = "Added to the grok.com message box. Review and press Send.";

export type Source = "selection" | "message" | "answer";

export interface ChatText {
  text: string;
  truncated: boolean;
}

export const SOURCES: { id: Source; label: string }[] = [
  { id: "selection", label: "Selection" },
  { id: "message", label: "Whole message" },
  { id: "answer", label: "Last answer" },
];

function code(error: unknown): string {
  return typeof error === "string" ? error : "failed";
}

export function fillFailure(reason: string): string {
  if (reason === "offhost") return "Chat isn't on grok.com. Nothing was changed.";
  if (reason === "nocomposer") return "Couldn't find the grok.com message box. Nothing was changed.";
  if (reason === "toolong") return "That is more than 32 KB. Select a smaller part. Nothing was changed.";
  if (reason === "empty") return "There is no text to send.";
  return "Couldn't add the text to the grok.com message box.";
}

export function readFailure(source: Source, reason: string): string {
  if (reason === "offhost") return "Chat isn't on grok.com. Open a chat first.";
  if (reason === "none") {
    if (source === "selection") return "Select some text in the chat first.";
    if (source === "message") return "Select some text inside a message first.";
    return "No answer on this page yet.";
  }
  return "Couldn't read from the chat.";
}

/** Add a session's text to the grok.com message box. The person presses Send. */
export async function fillChat(session: string, text: string): Promise<{ ok: boolean; note: string }> {
  try {
    await invoke("chat_fill", { session, text });
    return { ok: true, note: FILLED_NOTE };
  } catch (error) {
    return { ok: false, note: fillFailure(code(error)) };
  }
}

export async function readChat(source: Source): Promise<ChatText | { reason: string }> {
  try {
    return await invoke<ChatText>("chat_read", { source });
  } catch (error) {
    return { reason: code(error) };
  }
}

export function logDraft(session: string, text: string): void {
  void invoke("handoff_draft", { session, chars: [...text].length }).catch(() => {});
}

export interface Target {
  id: string;
  name: string;
  agentId: string;
  state: string;
  /** Ended and read-only sessions take no input. */
  open: boolean;
}

const STATES: Record<Session["phase"], string> = {
  draft: "new",
  saved: "saved",
  starting: "starting",
  ready: "ready",
  busy: "busy",
  ended: "ended",
  readonly: "read-only",
  error: "not running",
};

export function targets(sessions: readonly Session[], nameOf: (session: Session) => string): Target[] {
  return sessions.map((session) => ({
    id: session.id,
    name: nameOf(session),
    agentId: session.agentId,
    state: STATES[session.phase],
    open: session.phase !== "ended" && session.phase !== "readonly",
  }));
}

/** Why "Send now" did not send. `result` is the hub's "full" or "no". */
export function sendFailure(result: string, phase: Session["phase"] | undefined): string {
  if (result === "full") return "Session not running: all live slots are in use. Close a running session first.";
  if (phase === "busy" || phase === "starting") return "That session is busy. Use Put in input and send it when the turn ends.";
  return "Session not running. Open it in Terminal to see why.";
}
