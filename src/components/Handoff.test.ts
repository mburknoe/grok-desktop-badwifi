// F-043: the actions on a Terminal transcript and the "Send to session…" panel.
import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import panelSource from "./SendToSession.svelte?raw";
import terminalSource from "../routes/TerminalView.svelte?raw";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { CHAT_LABEL, type Target } from "../lib/handoff";
import { addFromChat, setDraft } from "../lib/terminal/drafts.svelte";
import type { Block } from "../lib/terminal/protocol";
import type { Session } from "../lib/terminal/runtime";
import TerminalView from "../routes/TerminalView.svelte";
import SendToSession from "./SendToSession.svelte";

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
  setDraft("t", "");
  vi.mocked(invoke).mockReset();
});

const noop = () => {};
const blocks: Block[] = [
  { key: "1", kind: "user", text: "my question" },
  { key: "2", kind: "agent", text: "the **answer**" },
  { key: "3", kind: "thought", text: "hmm" },
  { key: "4", kind: "status", text: "a note" },
  { key: "5", kind: "user", text: "pasted", from: "chat" },
];
const terminal = (extra: object = {}) => ({
  session: { id: "t", phase: "ready", cwd: "/tmp", blocks, note: "", acpSessionId: "a", agentId: "grok" } as unknown as Session,
  onsend: vi.fn(() => true),
  onstop: noop,
  onend: noop,
  onanswer: noop,
  oncwd: noop,
  onnew: noop,
  onsendchat: vi.fn(),
  ...extra,
});
const buttons = (root: ParentNode, label: string) => [...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);

describe("Send to Chat", () => {
  it("is on user and agent messages only, and sends that message's text", async () => {
    const props = terminal();
    const { container } = render(TerminalView, props);
    const actions = buttons(container, "Send to Chat");
    expect(actions).toHaveLength(3);
    await fireEvent.click(actions[1]);
    expect(props.onsendchat).toHaveBeenCalledWith("the **answer**");
    expect(props.onsend).not.toHaveBeenCalled();
  });

  it("appears for a selection in the transcript, not for one elsewhere", async () => {
    const props = terminal();
    const { container } = render(TerminalView, props);
    const select = async (node: Node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      await fireEvent(document, new Event("selectionchange"));
    };
    expect(buttons(container, "Send selection to Chat")).toHaveLength(0);
    await select(container.querySelector("strong")!);
    await fireEvent.click(buttons(container, "Send selection to Chat")[0]);
    expect(props.onsendchat).toHaveBeenCalledWith("answer");
    await select(container.querySelector("header h1")!);
    expect(buttons(container, "Send selection to Chat")).toHaveLength(0);
  });

  it("labels what came from the chat, in the transcript and on the draft", async () => {
    const props = terminal();
    const { container } = render(TerminalView, props);
    const chips = () => [...container.querySelectorAll(".chip")].map((el) => el.textContent?.trim());
    expect(chips()).toEqual([CHAT_LABEL]);
    addFromChat("t", "line one\nline two");
    await tick();
    const box = container.querySelector("textarea")!;
    expect(box.value).toBe("line one\nline two");
    expect(box.rows).toBe(2);
    expect(chips()).toEqual([CHAT_LABEL, CHAT_LABEL]);
    // A draft waits: nothing is sent until the person sends it.
    expect(props.onsend).not.toHaveBeenCalled();
    await fireEvent.keyDown(box, { key: "Enter" });
    expect(props.onsend).toHaveBeenCalledWith("line one\nline two", true);
    expect(box.value).toBe("");
    expect(chips()).toEqual([CHAT_LABEL]);
  });
});

const sessions: Target[] = [
  { id: "a", name: "Alpha", agentId: "grok", state: "ready", open: true },
  { id: "b", name: "Beta", agentId: "claude", state: "saved", open: true },
  { id: "c", name: "Closed", agentId: "grok", state: "ended", open: false },
];
const settle = () => new Promise((done) => setTimeout(done)).then(tick);
const page = (answers: Record<string, string>) =>
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    const source = (args as { source: string }).source;
    if (source in answers) return { text: answers[source], truncated: false };
    throw "none";
  });
const panel = (extra: object = {}) => ({ sessions, activeId: "b", ondraft: vi.fn(), onsend: vi.fn(async () => ""), onclose: vi.fn(), ...extra });

describe("Send to session…", () => {
  it("takes the selection, else the last answer, and shows it as text", async () => {
    page({ answer: "<img src=x onerror=alert(1)>" });
    const { container } = render(SendToSession, panel());
    await settle();
    expect(vi.mocked(invoke).mock.calls.map((c) => (c[1] as { source: string }).source)).toEqual(["selection", "answer"]);
    expect(container.querySelector("pre")?.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(container.querySelector("img")).toBeNull();
  });

  it("puts it in the chosen session's input by default, without sending", async () => {
    page({ selection: "picked" });
    const props = panel();
    const { container } = render(SendToSession, props);
    await settle();
    const radios = [...container.querySelectorAll<HTMLInputElement>("input[type=radio]")];
    expect(radios.map((r) => [r.checked, r.disabled])).toEqual([[false, false], [true, false], [false, true]]);
    await fireEvent.click(radios[0]);
    const put = buttons(container, "Put in input")[0];
    // The form's own button: Enter does this, never "Send now".
    expect(put.type).toBe("submit");
    expect(buttons(container, "Send now")[0].type).toBe("button");
    await fireEvent.click(put);
    expect(props.ondraft).toHaveBeenCalledWith("a", "picked");
    expect(props.onsend).not.toHaveBeenCalled();
  });

  it("sends now only from its own button, and says why it could not", async () => {
    page({ answer: "reply" });
    const props = panel({ start: "answer", onsend: vi.fn(async () => "That session is busy.") });
    const { container } = render(SendToSession, props);
    await settle();
    await fireEvent.click(buttons(container, "Send now")[0]);
    await settle();
    expect(props.onsend).toHaveBeenCalledWith("b", "reply");
    expect(props.ondraft).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("That session is busy.");
  });

  it("with nothing to read it says so and offers nothing to send; Esc closes", async () => {
    page({});
    const props = panel();
    const { container } = render(SendToSession, props);
    await settle();
    expect(container.textContent).toContain("No answer on this page yet.");
    expect(buttons(container, "Put in input")[0].disabled).toBe(true);
    expect(buttons(container, "Send now")[0].disabled).toBe(true);
    await fireEvent.click(buttons(container, "Selection")[0]);
    await settle();
    expect(container.textContent).toContain("Select some text in the chat first.");
    await fireEvent.keyDown(container.querySelector("form")!, { key: "Escape" });
    expect(props.onclose).toHaveBeenCalled();
  });

  it("colors come from the theme tokens only", () => {
    for (const source of [panelSource, terminalSource]) {
      const css = source.slice(source.indexOf("<style>"));
      expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb|hsl|gradient|box-shadow: 0/i);
    }
  });
});
