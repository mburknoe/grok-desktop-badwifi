import { cleanup, fireEvent, render, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

const disk: Record<string, string | null> = {};
const calls: [string, Record<string, unknown>][] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (name: string, args: { path: string; content: string | null }) => {
    calls.push([name, args]);
    if (name === "review_read") return { content: disk[args.path] ?? null, git: null, tracked: false };
    if (name === "review_write") disk[args.path] = args.content;
    return undefined;
  }),
}));

import type { FileEntry } from "../lib/terminal/changes";
import ReviewPane from "./ReviewPane.svelte";

afterEach(() => {
  cleanup();
  calls.length = 0;
});

const entry = (path: string, oldText: string, newText: string): FileEntry => ({
  path,
  outside: false,
  edits: [{ path, oldText, newText }],
  added: 1,
  removed: 1,
  writing: false,
  version: 2,
});

const button = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name) as HTMLButtonElement;

describe("review pane", () => {
  it("shows the diff and reverts only after a confirm", async () => {
    disk["a.ts"] = "one\nTWO\n";
    const { container } = render(ReviewPane, {
      session: "revert",
      files: [entry("a.ts", "one\ntwo\n", "one\nTWO\n")],
      canSend: true,
      onsend: () => true,
    });
    await waitFor(() => expect(container.querySelector('[data-t="add"] .text')?.textContent).toBe("TWO"));
    expect(container.querySelector('[data-t="del"] .text')?.textContent).toBe("two");

    await fireEvent.click(button(container, "Revert file"));
    expect(calls.some(([name]) => name === "review_write")).toBe(false);
    await fireEvent.click(button(container, "Revert"));
    await waitFor(() => expect(disk["a.ts"]).toBe("one\ntwo\n"));
    expect(calls.find(([name]) => name === "review_write")?.[1]).toMatchObject({ expected: "one\nTWO\n" });
    await waitFor(() => expect(container.textContent).toContain("Same as before"));
  });

  it("sends line comments as one prompt, then clears them", async () => {
    disk["b.ts"] = "x\ny\n";
    const onsend = vi.fn(() => true);
    const { container } = render(ReviewPane, {
      session: "comments",
      files: [entry("b.ts", "x\n", "x\ny\n")],
      canSend: true,
      onsend,
    });
    await waitFor(() => expect(container.querySelector('[data-t="add"]')).not.toBeNull());
    for (const [line, text] of [["2", "rename y"], ["1", "why x"]]) {
      await fireEvent.click(container.querySelector(`[aria-label="Comment on line ${line}"]`) as HTMLElement);
      await fireEvent.input(container.querySelector("textarea") as HTMLTextAreaElement, { target: { value: text } });
      await fireEvent.click(button(container, "Save comment"));
    }
    expect(container.textContent).toContain("2 comments · not sent yet");
    await fireEvent.click(button(container, "Send comments to agent"));
    expect(onsend).toHaveBeenCalledTimes(1);
    expect(onsend).toHaveBeenCalledWith("Review comments on your changes:\n\nb.ts:1: why x\nb.ts:2: rename y");
    await waitFor(() => expect(container.textContent).toContain("Click a line to comment"));
  });
});
