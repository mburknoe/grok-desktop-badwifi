// F-061: keys, groups and running from the command palette.
import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerCommands } from "../lib/palette";
import CommandPalette from "./CommandPalette.svelte";

const ran = vi.fn();
const renamed = vi.fn();
let stop = () => {};

beforeEach(() => {
  localStorage.clear();
  stop = registerCommands("test", () => [
    { id: "s1", group: "Sessions", title: "Switch to “Alpha”", run: () => ran("s1") },
    { id: "a1", group: "Actions", title: "Zoom in", keys: ["Ctrl", "="], run: () => ran("a1") },
    { id: "a2", group: "Actions", title: "Zoom out", run: () => ran("a2") },
    { id: "r1", group: "This session", title: "Rename session…", input: { label: "Rename session", value: "Old", submit: renamed } },
  ]);
});

afterEach(() => {
  cleanup();
  stop();
  ran.mockReset();
  renamed.mockReset();
});

async function open() {
  const onclose = vi.fn();
  const onrun = vi.fn((run: () => void) => run());
  const view = render(CommandPalette, { onclose, onrun });
  await tick();
  await tick();
  const box = view.container.querySelector("input")!;
  const key = (name: string) => fireEvent.keyDown(box, { key: name });
  const selected = () => view.container.querySelector('[aria-selected="true"] .title')?.textContent;
  const groups = () => [...view.container.querySelectorAll(".group")].map((g) => g.textContent);
  return { ...view, box, key, selected, groups, onclose, onrun };
}

describe("CommandPalette", () => {
  it("focuses the box and lists groups in order with keys", async () => {
    const p = await open();
    expect(document.activeElement).toBe(p.box);
    expect(p.groups()).toEqual(["Sessions", "This session", "Actions"]);
    expect([...p.container.querySelectorAll(".item kbd")].map((k) => k.textContent)).toEqual(["Ctrl", "="]);
  });

  it("moves with the arrows, wrapping, and runs with Enter", async () => {
    const p = await open();
    expect(p.selected()).toBe("Switch to “Alpha”");
    await p.key("ArrowUp");
    expect(p.selected()).toBe("Zoom out");
    await p.key("ArrowDown");
    expect(p.selected()).toBe("Switch to “Alpha”");
    await p.key("ArrowUp");
    await p.key("ArrowUp");
    expect(p.selected()).toBe("Zoom in");
    await p.key("Enter");
    expect(ran).toHaveBeenCalledWith("a1");
  });

  it("ignores a resting pointer, and follows a moving one", async () => {
    const p = await open();
    const last = [...p.container.querySelectorAll(".item")].at(-1)!;
    await fireEvent.mouseMove(last, { screenX: 5, screenY: 5 });
    await fireEvent.mouseMove(last, { screenX: 5, screenY: 5 });
    expect(p.selected()).toBe("Switch to “Alpha”");
    await fireEvent.mouseMove(last, { screenX: 6, screenY: 5 });
    expect(p.selected()).toBe("Zoom out");
  });

  it("filters, marks the match, runs it and remembers it", async () => {
    const p = await open();
    await fireEvent.input(p.box, { target: { value: "zoom o" } });
    expect(p.groups()).toEqual(["Actions"]);
    expect(p.container.querySelector("mark")?.textContent).toBe("Zoom");
    await p.key("Enter");
    expect(ran).toHaveBeenCalledWith("a2");
    expect(JSON.parse(localStorage.getItem("grok-desktop.palette-recent")!)).toEqual(["a2"]);
  });

  it("closes on Esc and on a click outside, and keeps plain keys to itself", async () => {
    const p = await open();
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    await p.key("Escape");
    expect(p.onclose).toHaveBeenCalledTimes(1);
    expect(seen).not.toHaveBeenCalled();
    await fireEvent.keyDown(p.box, { key: "k", ctrlKey: true });
    expect(seen).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", seen);
    await fireEvent.mouseDown(p.container.querySelector(".scrim")!);
    expect(p.onclose).toHaveBeenCalledTimes(2);
  });

  it("asks for a name before renaming", async () => {
    const p = await open();
    await fireEvent.input(p.box, { target: { value: "rename" } });
    await p.key("Enter");
    await tick();
    const input = p.container.querySelector("input")!;
    expect(input.value).toBe("Old");
    await fireEvent.input(input, { target: { value: "New name" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(renamed).toHaveBeenCalledWith("New name");
  });
});
