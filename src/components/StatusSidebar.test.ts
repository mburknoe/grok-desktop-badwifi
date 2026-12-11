// F-057: marks and order in the real sidebar, and the header label.
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Session } from "../lib/terminal/session";

const shell = vi.hoisted(() => ({
  sessions: [] as Session[],
  permissions: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => "") }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../lib/terminal/runtime", () => ({
  snapshot: () => ({ sessions: shell.sessions, activeId: null, permissions: shell.permissions, loaded: true }),
  watch: (listener: () => void) => {
    shell.listeners.add(listener);
    return () => shell.listeners.delete(listener);
  },
  deleteSession: vi.fn(),
}));

import Sidebar from "./Sidebar.svelte";
import SessionStatus from "./SessionStatus.svelte";

const session = (id: string, title: string, more: Partial<Session> = {}): Session => ({
  id, title, agentId: "grok", procId: null, acpSessionId: id, cwd: "/tmp", createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z", phase: "saved", note: "", blocks: [], usage: null, keys: 1, scheduled: false,
  userCreated: true, ...more,
});

function change(sessions: Session[], permissions: Record<string, unknown> = {}): void {
  shell.sessions = sessions;
  shell.permissions = permissions;
  for (const listener of shell.listeners) listener();
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const titles = () =>
  [...document.querySelectorAll(".row .title, .group-label")].map((node) => node.textContent?.trim());
const markIn = (title: string) => screen.getByText(title).closest(".row")!.querySelector(".status-mark")?.getAttribute("data-status");

describe("session status in the sidebar", () => {
  it("marks rows, moves the ones that need you to the top, and clears when they settle", async () => {
    const idle = session("s1", "Idle one");
    const done = session("s2", "Done one", { unseen: true });
    const busy = session("s3", "Busy one", { phase: "busy" });
    const asking = session("s4", "Asking one", { phase: "busy" });
    const broken = session("s5", "Broken one", { phase: "error" });
    change([idle, done, busy, asking, broken], { s4: { rpcId: 1 } });
    render(Sidebar, { collapsed: false, view: "terminal" });
    await screen.findByText("Asking one");
    expect(titles()).toEqual(["Needs you", "Asking one", "Running", "Busy one", "Recent", "Broken one", "Done one", "Idle one"]);
    expect(markIn("Idle one")).toBeUndefined();
    expect(markIn("Done one")).toBe("done");
    expect(markIn("Busy one")).toBe("working");
    expect(markIn("Asking one")).toBe("needs");
    expect(markIn("Broken one")).toBe("error");

    change([idle, done, { ...busy, phase: "ready" }, { ...asking, phase: "ready" }, broken]);
    await waitFor(() => expect(titles()).toEqual(["Broken one", "Asking one", "Busy one", "Done one", "Idle one"]));
    expect(markIn("Busy one")).toBeUndefined();
  });

  it("labels the session in the header, and stays quiet when idle", async () => {
    change([session("s1", "One", { phase: "busy" })], { s1: { rpcId: 1 } });
    render(SessionStatus, { id: "s1" });
    expect(screen.getByRole("status").textContent).toContain("Waiting for you");
    change([session("s1", "One", { phase: "ready" })]);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});
