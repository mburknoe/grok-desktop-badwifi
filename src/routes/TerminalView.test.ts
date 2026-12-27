import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => true) }));

import { reduceUpdate, type Block } from "../lib/terminal/protocol";
import type { Session } from "../lib/terminal/runtime";
import { addFromChat, draftOf, setDraft } from "../lib/terminal/drafts.svelte";
import TerminalView from "./TerminalView.svelte";

afterEach(cleanup);

function transcript(...chunks: [string, string][]): Block[] {
  const keys = { n: 0 };
  return chunks.reduce<Block[]>(
    (blocks, [sessionUpdate, text]) => reduceUpdate(blocks, { sessionUpdate, content: { type: "text", text } }, keys).blocks,
    [],
  );
}

const noop = () => {};
const props = (id: string, blocks: Block[]) => ({
  session: { id, phase: "saved", cwd: "/tmp", blocks, note: "", acpSessionId: null } as unknown as Session,
  onsend: () => true,
  onstop: noop,
  onend: noop,
  onanswer: noop,
  oncwd: noop,
  onnew: noop,
});

const blocks = transcript(
  ["agent_thought_chunk", "Check the **version** first."],
  ["agent_thought_chunk", "\n<next_action>secret step</next_action>"],
  ["agent_message_chunk", "You are on **26H2**."],
);

describe("terminal thinking", () => {
  it("is a collapsed Thinking disclosure, apart from the reply", () => {
    const { container } = render(TerminalView, props("a", blocks));
    const thought = container.querySelector("details.thought") as HTMLDetailsElement;
    expect(thought.open).toBe(false);
    // A native summary is what gives Tab, Enter and Space.
    expect(thought.firstElementChild?.tagName).toBe("SUMMARY");
    expect(thought.querySelector("summary")?.textContent).toBe("Thinking");
    expect(thought.querySelector("strong")?.textContent).toBe("version");
    expect(thought.textContent).not.toMatch(/next_action|secret step/);

    const reply = container.querySelector(".agent") as HTMLElement;
    expect(reply.textContent?.trim()).toBe("You are on 26H2.");
    expect(reply.closest("details")).toBeNull();
  });

  it("stays open while streaming, and starts closed in another session", async () => {
    const { container, rerender } = render(TerminalView, props("a", blocks.slice(0, 1)));
    const thought = () => container.querySelector("details.thought") as HTMLDetailsElement;
    thought().querySelector("summary")?.click();
    expect(thought().open).toBe(true);
    await rerender(props("a", blocks));
    expect(thought().open).toBe(true);
    await rerender(props("b", blocks));
    expect(thought().open).toBe(false);
  });

  it("shows no block for a thought that is only hidden notes", () => {
    const only = transcript(["agent_thought_chunk", "<next_action>go</next_action>"]);
    const { container } = render(TerminalView, props("a", only));
    expect(container.querySelector("details.thought")).toBeNull();
  });
});

describe("changed files", () => {
  const keys = { n: 0 };
  const edited = reduceUpdate(
    [],
    {
      sessionUpdate: "tool_call",
      toolCallId: "t",
      kind: "edit",
      status: "completed",
      content: [{ type: "diff", path: "/tmp/a.ts", oldText: "a\n", newText: "b\n" }],
    },
    keys,
  ).blocks;

  it("summarises the turn, opens the panel, and Esc closes it", async () => {
    const { container } = render(TerminalView, props("c", edited));
    expect(container.querySelector(".summary")?.textContent).toMatch(/1 file changed\s+\+1\s+−1/);
    expect(container.querySelector("aside.panel")).toBeNull();
    await fireEvent.click(container.querySelector(".summary button") as HTMLElement);
    const panel = container.querySelector("aside.panel") as HTMLElement;
    expect(panel.querySelector('[role="tab"]')?.textContent).toContain("Changes");
    await fireEvent.keyDown(panel, { key: "Escape" });
    expect(container.querySelector("aside.panel")).toBeNull();
  });
});

describe("a send that is still pending", () => {
  afterEach(() => {
    setDraft("s", "");
    setDraft("other", "");
  });

  /** Sends what is in session "s"'s composer and holds the answer back. */
  async function pendingSend(text: string, fromChat = false) {
    setDraft("s", text, fromChat);
    let finish!: (ok: boolean) => void;
    const onsend = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const { container } = render(TerminalView, { ...props("s", []), onsend });
    const box = container.querySelector("textarea") as HTMLTextAreaElement;
    await fireEvent.keyDown(box, { key: "Enter" });
    expect(onsend).toHaveBeenCalledTimes(1);
    expect(draftOf("s").text).toBe("");
    const settle = async (ok: boolean) => {
      finish(ok);
      await new Promise((resolve) => setTimeout(resolve));
    };
    return { box, settle };
  }

  it("keeps text added from Chat after the unsent prompt, labeled", async () => {
    setDraft("other", "elsewhere");
    const { box, settle } = await pendingSend("original\n");
    addFromChat("s", "from page");
    await settle(false);
    expect(draftOf("s")).toEqual({ text: "original\n\nfrom page", fromChat: true });
    expect(box.value).toBe("original\n\nfrom page");
    expect(draftOf("other")).toEqual({ text: "elsewhere", fromChat: false });
  });

  it("keeps newly typed text after the unsent prompt", async () => {
    const { box, settle } = await pendingSend("original");
    await fireEvent.input(box, { target: { value: "typed since" } });
    await settle(false);
    expect(draftOf("s")).toEqual({ text: "original\n\ntyped since", fromChat: false });
  });

  it("stays labeled when only the unsent prompt came from Chat", async () => {
    const { box, settle } = await pendingSend("from page", true);
    await fireEvent.input(box, { target: { value: "typed since" } });
    await settle(false);
    expect(draftOf("s")).toEqual({ text: "from page\n\ntyped since", fromChat: true });
  });

  it("restores the prompt exactly when nothing was added", async () => {
    const { settle } = await pendingSend("  original\n\n", true);
    await settle(false);
    expect(draftOf("s")).toEqual({ text: "  original\n\n", fromChat: true });
  });

  it("leaves a newer draft alone when the send succeeds", async () => {
    const { settle } = await pendingSend("original");
    addFromChat("s", "from page");
    await settle(true);
    expect(draftOf("s")).toEqual({ text: "from page", fromChat: true });
  });
});
