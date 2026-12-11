import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async (_name: string, _args?: unknown) => ({ files: ["README.md", "src/api/errors.ts"], truncated: false }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (name: string, args?: unknown) => invoke(name, args) }));

import TerminalView from "../routes/TerminalView.svelte";
import { setDraft } from "../lib/terminal/drafts.svelte";
import type { SlashCommand } from "../lib/terminal/commands";
import type { Session } from "../lib/terminal/runtime";

const commands: SlashCommand[] = [
  { name: "compact", description: "Free up context", hint: "what to keep" },
  { name: "review", description: "Review the diff", hint: "" },
];

let sent: string[] = [];
afterEach(() => {
  cleanup();
  setDraft("p", "");
  sent = [];
});

const noop = () => {};
function view(list: SlashCommand[] | undefined) {
  const { container } = render(TerminalView, {
    session: { id: "p", phase: "ready", cwd: "/repo", blocks: [], note: "", commands: list } as unknown as Session,
    onsend: (text: string) => (sent.push(text), true),
    onstop: noop,
    onend: noop,
    onanswer: noop,
    oncwd: noop,
    onnew: noop,
  });
  return container.querySelector("textarea") as HTMLTextAreaElement;
}

async function type(box: HTMLTextAreaElement, value: string) {
  box.value = value;
  box.setSelectionRange(value.length, value.length);
  await fireEvent.input(box);
}

const options = () => screen.queryAllByRole("option").map((o) => o.querySelector(".label")?.textContent);
const press = (box: HTMLElement, key: string) => fireEvent.keyDown(box, { key });

describe("composer popup", () => {
  it("lists the agent's commands, moves with the arrows and inserts with Enter without sending", async () => {
    const box = view(commands);
    await type(box, "/");
    expect(options()).toEqual(["/compact", "/review"]);
    await press(box, "ArrowDown");
    expect(screen.getAllByRole("option")[1].getAttribute("aria-selected")).toBe("true");
    await press(box, "ArrowUp");
    await press(box, "Enter");
    expect(box.value).toBe("/compact ");
    expect(sent).toEqual([]);
    expect(options()).toEqual([]);
    expect(document.querySelector(".what")?.textContent).toBe("what to keep");
  });

  it("filters, inserts with Tab, and Esc closes it without reaching the app", async () => {
    const box = view(commands);
    const reached = vi.fn();
    window.addEventListener("keydown", reached);
    await type(box, "/rev");
    expect(options()).toEqual(["/review"]);
    await press(box, "Escape");
    expect(options()).toEqual([]);
    expect(reached).not.toHaveBeenCalled();
    await type(box, "/revi");
    expect(options()).toEqual([]);
    await type(box, "");
    await type(box, "/re");
    await press(box, "Tab");
    expect(box.value).toBe("/review ");
    window.removeEventListener("keydown", reached);
  });

  it("shows nothing for / when the agent sent no commands, and Enter sends", async () => {
    const box = view(undefined);
    await type(box, "/compact");
    expect(options()).toEqual([]);
    await press(box, "Enter");
    expect(sent).toEqual(["/compact"]);
  });

  it("picks a file from the session folder for @", async () => {
    const box = view(undefined);
    await type(box, "see @err");
    await vi.waitFor(() => expect(options()).toEqual(["errors.ts"]));
    expect(invoke).toHaveBeenCalledWith("file_index", { cwd: "/repo" });
    await press(box, "Enter");
    expect(box.value).toBe("see @src/api/errors.ts ");
    await press(box, "Enter");
    expect(sent).toEqual(["see @src/api/errors.ts"]);
  });
});
