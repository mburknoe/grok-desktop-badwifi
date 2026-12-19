import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));

import { maxDraftState } from "../lib/chatLayout";
import ChatSettings from "./ChatSettings.svelte";

const KEY = "grok-desktop.chat-layout";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const saved = () => JSON.parse(localStorage.getItem(KEY) ?? "{}").maxWidth ?? null;

function field(start: number | null) {
  localStorage.setItem(KEY, JSON.stringify({ fullWidth: true, hideSidebar: true, maxWidth: start, themePage: true }));
  render(ChatSettings);
  return screen.getByPlaceholderText("Fill pane") as HTMLInputElement;
}

async function type(input: HTMLInputElement, text: string) {
  await fireEvent.input(input, { target: { value: "" } });
  let sofar = "";
  for (const ch of text) {
    sofar += ch;
    await fireEvent.input(input, { target: { value: sofar } });
  }
}

describe("maxDraftState", () => {
  it("classifies empty, in-range and out-of-range text", () => {
    expect(maxDraftState("")).toBe("empty");
    expect(maxDraftState("  ")).toBe("empty");
    expect(maxDraftState("480")).toBe("valid");
    expect(maxDraftState("4000")).toBe("valid");
    expect(maxDraftState("479")).toBe("invalid");
    expect(maxDraftState("4001")).toBe("invalid");
    expect(maxDraftState("abc")).toBe("invalid");
  });
});

describe("#162 Max width field", () => {
  it("does not save intermediate digits while typing 5000, and keeps 900 on blur", async () => {
    const input = field(900);
    await type(input, "5000");
    expect(saved()).toBe(900);
    expect(input.value).toBe("5000");
    expect(screen.getByText(/Use 480/)).toBeTruthy();
    await fireEvent.blur(input);
    expect(saved()).toBe(900);
    expect(input.value).toBe("900");
  });

  it("saves a valid value on Enter", async () => {
    const input = field(900);
    await type(input, "1200");
    expect(saved()).toBe(900);
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(saved()).toBe(1200);
    expect(input.value).toBe("1200");
  });

  it("saves a valid value on blur", async () => {
    const input = field(null);
    await type(input, "1500");
    await fireEvent.blur(input);
    expect(saved()).toBe(1500);
  });

  it("clears the cap when the field is emptied and committed", async () => {
    const input = field(900);
    await fireEvent.input(input, { target: { value: "" } });
    expect(saved()).toBe(900);
    await fireEvent.blur(input);
    expect(saved()).toBe(null);
  });

  it("puts back the saved value on Escape", async () => {
    const input = field(900);
    await type(input, "13");
    await fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("900");
    expect(saved()).toBe(900);
  });

  it("saves a valid draft when Settings closes with the field focused", async () => {
    const input = field(900);
    await type(input, "1100");
    cleanup();
    expect(saved()).toBe(1100);
  });
});
