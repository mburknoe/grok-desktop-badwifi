import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => true) }));

import { parseConfig } from "../lib/terminal/config";
import type { Session } from "../lib/terminal/runtime";
import TerminalView from "../routes/TerminalView.svelte";
import SessionControls from "./SessionControls.svelte";

afterEach(cleanup);

const options = parseConfig([
  {
    id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "ask",
    options: [{ value: "ask", name: "Ask", description: "Asks first" }, { value: "yolo", name: "YOLO" }],
  },
  { id: "model", name: "Model", category: "model", type: "select", currentValue: "m", options: [{ value: "m", name: "Sonnet" }] },
  { id: "web", name: "Web", type: "boolean", currentValue: false },
]);

const chips = (container: HTMLElement) => [...container.querySelectorAll<HTMLButtonElement>(".chip")];
const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];

describe("session control chips", () => {
  it("renders in order, and the menu sends only a changed value", async () => {
    const onset = vi.fn();
    const { container } = render(SessionControls, { options, onset });
    expect(chips(container).map((c) => c.textContent?.replace(/\s+/g, " ").trim())).toEqual(["Mode Ask", "Model Sonnet", "Web Off"]);

    await fireEvent.click(chips(container)[0]);
    await tick();
    expect(menuItems().map((i) => i.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(menuItems()[0].textContent).toContain("Asks first");
    expect(menuItems()[1].classList.contains("danger")).toBe(true);
    expect(document.activeElement).toBe(menuItems()[0]);

    await fireEvent.click(menuItems()[0]);
    expect(onset).not.toHaveBeenCalled();
    await fireEvent.click(chips(container)[0]);
    await fireEvent.click(menuItems()[1]);
    expect(onset).toHaveBeenLastCalledWith("mode", "yolo");
    expect(menuItems()).toHaveLength(0);

    await fireEvent.click(chips(container)[2]);
    expect(onset).toHaveBeenLastCalledWith("web", true);
  });

  it("closes on Escape, and cannot be changed with no process", async () => {
    const { container, rerender } = render(SessionControls, { options, onset: vi.fn() });
    await fireEvent.click(chips(container)[0]);
    await tick();
    await fireEvent.keyDown(menuItems()[0], { key: "Escape" });
    expect(menuItems()).toHaveLength(0);
    await rerender({ options, disabled: true, onset: vi.fn() });
    expect(chips(container).every((c) => c.disabled)).toBe(true);
  });
});

describe("composer", () => {
  const noop = () => {};
  const view = (extra: Partial<Session>, onconfig = vi.fn()) =>
    render(TerminalView, {
      session: { id: "s", phase: "ready", cwd: "/tmp", blocks: [], note: "", ...extra } as unknown as Session,
      onsend: () => true, onstop: noop, onend: noop, onanswer: noop, oncwd: noop, onnew: noop, onconfig,
    });
  const shiftTab = (container: HTMLElement) =>
    fireEvent.keyDown(container.querySelector("textarea")!, { key: "Tab", shiftKey: true });

  it("cycles the mode with Shift+Tab", async () => {
    const onconfig = vi.fn();
    const { container } = view({ config: options }, onconfig);
    expect(await shiftTab(container)).toBe(false);
    expect(onconfig).toHaveBeenCalledWith("mode", "yolo");
  });

  it("has no chip row, and leaves Shift+Tab alone, when the agent offers nothing", async () => {
    const { container } = view({ phase: "draft" });
    expect(container.querySelector(".controls")).toBeNull();
    expect(await shiftTab(container)).toBe(true);
  });
});
