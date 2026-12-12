import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hub = vi.hoisted(() => ({
  focused: true,
  sessions: [] as Record<string, unknown>[],
  permissions: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
  clicked: null as null | ((event: { payload: string }) => void),
  answered: [] as string[][],
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: hub.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: string }) => void) => {
    if (name === "notify-open") hub.clicked = handler;
    return () => {};
  },
}));
vi.mock("../lib/terminal/runtime", () => ({
  snapshot: () => ({ sessions: hub.sessions, permissions: hub.permissions, loaded: true }),
  watch: (listener: () => void) => {
    hub.listeners.add(listener);
    return () => hub.listeners.delete(listener);
  },
  answerPermission: (id: string, option: string) => hub.answered.push([id, option]),
}));

import { setMuted, setNotifyOn } from "../lib/terminal/notify";
import Toast from "./Toast.svelte";

const session = (id: string, phase = "busy") => ({ id, agentId: "grok", phase, note: "", blocks: [] });

async function change(next: () => void) {
  next();
  for (const listener of hub.listeners) listener();
  await vi.advanceTimersByTimeAsync(0);
  await tick();
}

const finish = (id: string) =>
  change(() => (hub.sessions = hub.sessions.map((item) => (item.id === id ? { ...item, phase: "ready" } : item))));

const ask = (id: string) =>
  change(() => {
    hub.permissions = {
      [id]: {
        rpcId: 7,
        title: "Run `npm test`",
        options: [
          { optionId: "always", name: "Always", kind: "allow_always" },
          { optionId: "once", name: "Allow", kind: "allow_once" },
        ],
      },
    };
  });

const onopen = vi.fn();
const show = (view: "terminal" | "chat" = "terminal", activeId = "other") =>
  render(Toast, { view, activeId, nameOf: (id: string) => `Session ${id}`, onopen });
const toasts = () => [...document.querySelectorAll(".toast")];
const button = (name: string) => [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === name);
const osSent = () => hub.invoke.mock.calls.filter(([name]) => name === "notify_os");

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  hub.focused = true;
  hub.sessions = [session("a"), session("b"), session("c")];
  hub.permissions = {};
  hub.answered = [];
  hub.listeners.clear();
  onopen.mockClear();
  hub.invoke.mockReset();
  hub.invoke.mockImplementation(async (name: string) => (name === "notify_window_active" ? hub.focused : undefined));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("notification toasts", () => {
  it("shows a permission with Allow once, answering with the allow_once option", async () => {
    show();
    await ask("a");
    expect(toasts()[0].textContent).toContain("Run npm test");
    expect(toasts()[0].textContent).toContain("Needs input");
    await fireEvent.click(button("Allow once")!);
    expect(hub.answered).toEqual([["a", "once"]]);
    expect(toasts()).toHaveLength(0);
    expect(osSent()).toHaveLength(0);
  });

  it("goes away when the question is answered elsewhere", async () => {
    show();
    await ask("a");
    await change(() => (hub.permissions = {}));
    expect(toasts()).toHaveLength(0);
  });

  it("sends one OS notification per event while the window is away, even for the session in view", async () => {
    hub.focused = false;
    show("terminal", "a");
    await finish("a");
    await change(() => {});
    expect(toasts()).toHaveLength(1);
    expect(osSent()).toEqual([["notify_os", { session: "a", title: "Session a", body: "Grok Build · Done: Finished" }]]);
  });

  it("says nothing for the session in view", async () => {
    show("terminal", "a");
    await finish("a");
    expect(toasts()).toHaveLength(0);
  });

  it("keeps two, hides after six seconds, and waits while hovered", async () => {
    show();
    await finish("a");
    await finish("b");
    await finish("c");
    expect(toasts().map((toast) => toast.querySelector(".name")?.textContent)).toEqual(["Session b", "Session c"]);
    await fireEvent.pointerEnter(toasts()[0]);
    await vi.advanceTimersByTimeAsync(6100);
    expect(toasts()).toHaveLength(1);
    await fireEvent.pointerLeave(toasts()[0]);
    await vi.advanceTimersByTimeAsync(6100);
    expect(toasts()).toHaveLength(0);
  });

  it("mutes from the toast, and stays quiet when switched off", async () => {
    show();
    await finish("a");
    await fireEvent.click(button("Mute")!);
    expect(toasts()).toHaveLength(0);
    await change(() => (hub.sessions = [session("a"), session("b")]));
    await finish("a");
    expect(toasts()).toHaveLength(0);
    setNotifyOn(false);
    await finish("b");
    expect(toasts()).toHaveLength(0);
    setMuted("a", false);
  });

  it("opens the session from the toast and from a clicked OS notification", async () => {
    show("chat");
    await finish("a");
    await fireEvent.click(button("Open session")!);
    expect(onopen).toHaveBeenLastCalledWith("a");
    hub.clicked!({ payload: "b" });
    expect(onopen).toHaveBeenLastCalledWith("b");
    hub.clicked!({ payload: "gone" });
    expect(onopen).toHaveBeenCalledTimes(2);
  });
});
