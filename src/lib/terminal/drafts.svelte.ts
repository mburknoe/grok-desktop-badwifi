// What is typed, or brought over from the grok.com chat (F-043), and not yet
// sent: one draft per session, so it can never be sent to another one. Kept for
// this run only.
export interface Draft {
  text: string;
  /** It holds text from the grok.com chat, and is labeled so when sent. */
  fromChat: boolean;
}

const drafts = $state<Record<string, Draft>>({});

export function draftOf(id: string): Draft {
  return drafts[id] ?? { text: "", fromChat: false };
}

export function setDraft(id: string, text: string, fromChat = draftOf(id).fromChat): void {
  // Cleared by hand, it is no longer the chat's text.
  if (text) drafts[id] = { text, fromChat };
  else delete drafts[id];
}

/** After anything already there, with a blank line between. */
export function addFromChat(id: string, text: string): void {
  const before = draftOf(id).text;
  setDraft(id, before.trim() ? `${before.replace(/\n+$/, "")}\n\n${text}` : text, true);
}
