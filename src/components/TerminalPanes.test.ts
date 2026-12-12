// F-065: which pane has focus, and where keys and clicks go.
import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => true) }));

import TerminalView from "../routes/TerminalView.svelte";
import type { Session } from "../lib/terminal/session";
import TerminalPanes from "./TerminalPanes.svelte";

afterEach(cleanup);

const session = (id: string) =>
  ({ id, agentId: "grok", phase: "busy", cwd: "/tmp", blocks: [], note: "", procId: "p", acpSessionId: id }) as unknown as Session;

const pane = createRawSnippet<[Session | null, boolean, (() => void) | undefined]>((shown, focused, close) => ({
  render: () => `<div><button type="button" class="x">close</button><textarea></textarea></div>`,
  setup: (node) => {
    node.querySelector(".x")?.addEventListener("click", () => close()?.());
  },
}));

function mount(sessions = [session("a"), session("b")]) {
  const calls = { onfocuspane: vi.fn(), onclosepane: vi.fn(), onratio: vi.fn() };
  const view = render(TerminalPanes, { sessions, focus: 0, pane, ...calls });
  const panes = () => [...view.container.querySelectorAll<HTMLElement>(".pane")];
  return { ...view, ...calls, panes };
}

describe("panes", () => {
  it("marks one pane as focused, and a click or Tab into the other asks for focus", async () => {
    const { panes, onfocuspane } = mount();
    expect(panes().map((el) => el.classList.contains("focused"))).toEqual([true, false]);
    await fireEvent.pointerDown(panes()[0]);
    expect(onfocuspane).not.toHaveBeenCalled();
    await fireEvent.pointerDown(panes()[1]);
    await fireEvent.focusIn(panes()[1].querySelector("textarea")!);
    expect(onfocuspane.mock.calls).toEqual([[1], [1]]);
  });

  it("closes the pane whose button was pressed, and resizes from the keyboard", async () => {
    const { panes, onclosepane, onratio, getByRole } = mount();
    await fireEvent.click(panes()[1].querySelector(".x")!);
    expect(onclosepane).toHaveBeenCalledWith(1);
    await fireEvent.keyDown(getByRole("separator"), { key: "ArrowRight" });
    expect(onratio).toHaveBeenCalledWith(0.52);
  });

  it("has no divider and nothing dimmed with one session", () => {
    const { panes, queryByRole } = mount([session("a")]);
    expect(panes()).toHaveLength(1);
    expect(panes()[0].classList.contains("focused")).toBe(true);
    expect(queryByRole("separator")).toBeNull();
  });
});

describe("permission keys", () => {
  const permission = { rpcId: 1, title: "Run", detail: "", options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }] };
  const props = (id: string, focused: boolean, onanswer: (optionId: string) => void) => ({
    session: session(id), permission, focused, onanswer,
    onsend: () => true, onstop: () => {}, onend: () => {}, oncwd: () => {}, onnew: () => {},
  });

  it("answer only the focused pane's card, and only it owns the composer id", async () => {
    const left = vi.fn();
    const right = vi.fn();
    const a = render(TerminalView, props("a", true, left));
    const b = render(TerminalView, props("b", false, right));
    await fireEvent.keyDown(window, { key: "y" });
    expect(left.mock.calls).toEqual([["ok"]]);
    expect(right).not.toHaveBeenCalled();
    expect(document.querySelectorAll("#gd-terminal-composer")).toHaveLength(1);
    // The other card still answers a click.
    const button = [...b.baseElement.querySelectorAll<HTMLButtonElement>(".opts button")][1];
    await fireEvent.click(button);
    expect(right.mock.calls).toEqual([["ok"]]);
    a.unmount();
  });
});

describe("plan pill", () => {
  it("shows the newest plan's count, and only when there is a plan", () => {
    const base = { onsend: () => true, onstop: () => {}, onend: () => {}, onanswer: () => {}, oncwd: () => {}, onnew: () => {} };
    const plan = { key: "b1", kind: "plan" as const, text: "x", entries: [{ content: "x", status: "completed" as const, priority: "" }] };
    const with_ = render(TerminalView, { ...base, session: { ...session("a"), blocks: [plan] } });
    expect(with_.container.querySelector(".pill")?.textContent).toBe("Plan 1/1");
    cleanup();
    const without = render(TerminalView, { ...base, session: session("b") });
    expect(without.container.querySelector(".pill")).toBeNull();
  });
});
