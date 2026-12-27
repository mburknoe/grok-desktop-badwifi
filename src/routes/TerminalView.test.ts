import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => true) }));

import { reduceUpdate, type Block } from "../lib/terminal/protocol";
import type { Session } from "../lib/terminal/runtime";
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

// #200: jsdom has no layout, so the test sets the sizes and reports the resizes.
describe("terminal transcript on resize", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function mount() {
    let resize = () => {};
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    });
    const { container } = render(TerminalView, props("a", blocks));
    const el = container.querySelector(".scroll") as HTMLDivElement;
    const box = { width: 900, height: 600, content: 2000, top: 0 };
    Object.defineProperties(el, {
      clientWidth: { get: () => box.width },
      clientHeight: { get: () => box.height },
      scrollHeight: { get: () => box.content },
      scrollTop: {
        get: () => box.top,
        set: (top: number) => { box.top = Math.max(0, Math.min(top, box.content - box.height)); },
      },
    });
    await new Promise((done) => setTimeout(done));
    resize();
    return { el, box, resize: () => resize() };
  }

  it("stays at the end when the height or width shrinks", async () => {
    const { el, box, resize } = await mount();
    el.scrollTop = box.content;
    await fireEvent.scroll(el);
    box.height = 450;
    resize();
    expect(box.top).toBe(1550);
    // Narrower wraps the text; the browser may move the view itself and say so first.
    box.width = 600;
    box.content = 2600;
    box.top = 1700;
    await fireEvent.scroll(el);
    resize();
    expect(box.top).toBe(2150);
  });

  it("leaves someone who scrolled up where they are", async () => {
    const { el, box, resize } = await mount();
    el.scrollTop = 300;
    await fireEvent.scroll(el);
    box.height = 450;
    resize();
    box.width = 600;
    box.content = 2600;
    resize();
    expect(box.top).toBe(300);
  });

  it("does not jump after the content grew below the view", async () => {
    const { el, box, resize } = await mount();
    el.scrollTop = box.content;
    await fireEvent.scroll(el);
    box.content = 2400; // a Thinking block opened
    resize();
    box.height = 450;
    resize();
    expect(box.top).toBe(1400);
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
