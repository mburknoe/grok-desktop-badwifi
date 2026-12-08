// F-043: the two page scripts Rust runs, against stub grok.com pages, and the
// words around them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FILL from "../../src-tauri/src/handoff_fill.js?raw";
import READ from "../../src-tauri/src/handoff_read.js?raw";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { FILLED_NOTE, fillChat, fillFailure, readChat, readFailure, sendFailure, targets } from "./handoff";
import { applyTranscript, type HubEvent } from "./terminal/events";
import { mergeReplay, type Session } from "./terminal/session";
import { addFromChat, draftOf, setDraft } from "./terminal/drafts.svelte";

const GROK = { protocol: "https:", hostname: "grok.com" };

function run(script: string, args: unknown[], location = GROK): { status: string; text?: string } {
  const make = new Function("window", "document", "location", `return (\n${script}\n);`);
  return JSON.parse(make(window, document, location)(...args));
}
const fill = (text: string, location = GROK) => run(FILL, [text], location);

/** Anything that would send: Enter, a click, a submit. */
let sent: string[] = [];
const record = (event: Event) => {
  event.preventDefault();
  sent.push(event.type);
};
const SENDING = ["submit", "click", "keydown", "keypress", "keyup", "mousedown", "mouseup", "pointerdown"];

beforeEach(() => {
  sent = [];
  for (const type of SENDING) document.addEventListener(type, record, true);
  // jsdom has no layout.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 400, height: 40 } as DOMRect);
});
afterEach(() => {
  for (const type of SENDING) document.removeEventListener(type, record, true);
  document.body.innerHTML = "";
  window.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
});

const form = (box: string) => `<main><form>${box}<button type="submit">Send</button></form></main>`;
const area = () => document.querySelector("textarea") as HTMLTextAreaElement;

describe("filling the message box", () => {
  it("sets an empty box, tells the page, and presses nothing", () => {
    document.body.innerHTML = form("<textarea></textarea>");
    let inputs = 0;
    area().addEventListener("input", () => (inputs += 1));
    const text = 'a "quote" \\ </script>\nsecond line é 😀';
    expect(fill(text).status).toBe("ok");
    expect(area().value).toBe(text);
    expect(inputs).toBe(1);
    expect(sent).toEqual([]);
  });

  it("appends after a blank line and never replaces what was typed", () => {
    document.body.innerHTML = form("<textarea></textarea>");
    for (const [typed, expected] of [
      ["mine", "mine\n\nnew"],
      ["mine\n", "mine\n\nnew"],
      ["mine  \n\n", "mine  \n\nnew"],
      ["   ", "new"],
    ]) {
      area().value = typed;
      expect(fill("new").status).toBe("ok");
      expect(area().value).toBe(expected);
    }
  });

  it("uses the last visible box, not one in a dialog, a sidebar or a hidden one", () => {
    document.body.innerHTML = `<main><textarea id="edit"></textarea><textarea id="composer"></textarea>
      <textarea id="ro" readonly></textarea><textarea style="visibility:hidden"></textarea></main>
      <aside><textarea id="side"></textarea></aside><div role="dialog"><textarea id="modal"></textarea></div>`;
    expect(fill("x").status).toBe("ok");
    const values = Object.fromEntries([...document.querySelectorAll("textarea[id]")].map((el) => [el.id, (el as HTMLTextAreaElement).value]));
    expect(values).toEqual({ edit: "", composer: "x", ro: "", side: "", modal: "" });
  });

  it("changes nothing without a box or off grok.com", () => {
    document.body.innerHTML = form("<input />");
    expect(fill("x").status).toBe("nocomposer");
    document.body.innerHTML = form("<textarea>kept</textarea>");
    for (const location of [
      { protocol: "https:", hostname: "accounts.x.ai" },
      { protocol: "http:", hostname: "grok.com" },
      { protocol: "https:", hostname: "grok.com.evil.io" },
    ]) {
      expect(fill("x", location).status).toBe("offhost");
    }
    expect(area().value).toBe("kept");
    expect(sent).toEqual([]);
  });

  it("adds plain-text paragraphs through a TipTap editor", () => {
    document.body.innerHTML = form('<div contenteditable="true" class="ProseMirror"></div>');
    const box = document.querySelector("[contenteditable]") as HTMLElement & { editor?: unknown };
    const calls: unknown[][] = [];
    const editor = { isEmpty: false, state: { doc: { content: { size: 9 } } }, commands: { insertContentAt: (...args: unknown[]) => (calls.push(args), true) } };
    box.editor = editor;
    expect(fill("<b>one</b>\n\ntwo").status).toBe("ok");
    const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const blank = { type: "paragraph" };
    expect(calls[0]).toEqual([9, [blank, para("<b>one</b>"), blank, para("two")]]);
    editor.isEmpty = true;
    fill("only");
    expect(calls[1]).toEqual([{ from: 0, to: 9 }, [para("only")]]);
    expect(sent).toEqual([]);
  });

  it("keeps a plain editable div's text, and writes ours as text", () => {
    document.body.innerHTML = form('<div contenteditable="true">typed</div>');
    expect(fill("<img src=x>\nnext").status).toBe("ok");
    const box = document.querySelector("[contenteditable]") as HTMLElement;
    expect(box.querySelector("img")).toBeNull();
    expect(box.innerHTML).toBe("typed<br><br>&lt;img src=x&gt;<br>next");
    expect(sent).toEqual([]);
  });

  it("leaves a model-backed editor it cannot drive alone", () => {
    document.body.innerHTML = form('<div contenteditable="true" class="ProseMirror"><p>typed</p></div>');
    expect(fill("x").status).toBe("nocomposer");
    expect(document.querySelector(".ProseMirror")?.innerHTML).toBe("<p>typed</p>");
  });
});

describe("reading from the page", () => {
  const select = (el: Node) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  };
  const page = `<main><div class="message-bubble"><p>First part.</p><p>Second <em>part</em>.</p></div><p id="loose">loose</p></main>`;

  it("returns the selection, or the whole message around it", () => {
    document.body.innerHTML = page;
    select(document.querySelector("em")!);
    expect(run(READ, ["selection", 100])).toEqual({ status: "ok", text: "part" });
    expect(run(READ, ["message", 100]).text).toBe("First part.Second part.");
    expect(run(READ, ["selection", 2]).text).toBe("pa");
    expect(document.body.innerHTML).toBe(page);
    expect(sent).toEqual([]);
  });

  it("says when there is nothing, and reads nothing off grok.com", () => {
    document.body.innerHTML = page;
    expect(run(READ, ["selection", 100]).status).toBe("none");
    select(document.getElementById("loose")!);
    expect(run(READ, ["message", 100]).status).toBe("none");
    expect(run(READ, ["selection", 100], { protocol: "https:", hostname: "x.com" })).toEqual({ status: "offhost", text: "" });
  });
});

describe("notes and errors", () => {
  it("fills through one command and answers with the review note", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    expect(await fillChat("ses_1", "hi")).toEqual({ ok: true, note: FILLED_NOTE });
    expect(invoke).toHaveBeenLastCalledWith("chat_fill", { session: "ses_1", text: "hi" });
    vi.mocked(invoke).mockRejectedValueOnce("nocomposer");
    expect(await fillChat("ses_1", "hi")).toEqual({ ok: false, note: fillFailure("nocomposer") });
    vi.mocked(invoke).mockRejectedValueOnce("offhost");
    expect(await readChat("answer")).toEqual({ reason: "offhost" });
  });

  it("explains each failure", () => {
    expect(fillFailure("nocomposer")).toMatch(/Nothing was changed/);
    expect(fillFailure("offhost")).toMatch(/isn't on grok\.com/);
    expect(readFailure("selection", "none")).toBe("Select some text in the chat first.");
    expect(readFailure("answer", "none")).toBe("No answer on this page yet.");
    expect(sendFailure("full", "saved")).toMatch(/Session not running/);
    expect(sendFailure("no", "busy")).toMatch(/busy/);
    expect(sendFailure("no", "readonly")).toMatch(/Session not running/);
  });

  it("lists every session, closed ones as not choosable", () => {
    const sessions = (["ready", "saved", "ended", "readonly"] as const).map((phase) => ({ id: phase, phase, agentId: "grok" }) as Session);
    expect(targets(sessions, (s) => s.id).map((t) => [t.id, t.state, t.open])).toEqual([
      ["ready", "ready", true],
      ["saved", "saved", true],
      ["ended", "ended", false],
      ["readonly", "read-only", false],
    ]);
  });
});

describe("the label and the draft", () => {
  const session = { id: "s", title: "t", keys: 1, blocks: [], scheduled: false } as unknown as Session;
  const prompt = (data: object) => ({ v: 1, seq: 1, ts: 0, session: "s", kind: "session.update", data: { type: "prompt", ...data } }) as HubEvent;

  it("marks a prompt that came from the chat, and only that one", () => {
    const from = applyTranscript(session, prompt({ text: "hi", source: "chat" }), new Map()).session.blocks[0];
    expect(from).toMatchObject({ kind: "user", text: "hi", from: "chat" });
    expect(applyTranscript(session, prompt({ text: "hi" }), new Map()).session.blocks[0]).not.toHaveProperty("from");
    const note = { ...prompt({}), kind: "handoff", data: { to: "session", mode: "draft" } } as HubEvent;
    expect(applyTranscript(session, note, new Map()).session).toBe(session);
  });

  it("keeps the label on the same turn after the agent replays it", () => {
    const user = (key: string, text: string, from?: "chat") => ({ key, kind: "user" as const, text, ...(from ? { from } : {}) });
    const merged = mergeReplay([user("a", "same"), user("b", "same", "chat")], [user("c", "same"), user("d", "same")]);
    expect(merged.map((block) => (block.kind === "user" ? block.from : "?"))).toEqual([undefined, "chat"]);
  });

  it("is one per session, appended after a blank line, and unlabeled once cleared", () => {
    setDraft("one", "typed");
    addFromChat("one", "from page");
    expect(draftOf("one")).toEqual({ text: "typed\n\nfrom page", fromChat: true });
    expect(draftOf("two")).toEqual({ text: "", fromChat: false });
    setDraft("one", "");
    setDraft("one", "again");
    expect(draftOf("one").fromChat).toBe(false);
  });
});
