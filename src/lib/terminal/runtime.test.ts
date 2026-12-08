// The runtime against a fake shell and ACP agent, including an app restart.
import { beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  store: '{"version":1,"sessions":[]}',
  storeBroken: false,
  saves: 0,
  loadSupported: true,
  loadFails: false,
  opened: [] as string[],
  closed: [] as string[],
  sent: [] as string[],
  emit: (_payload: unknown) => {},
}));

vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "1.0.0" }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_name: string, handler: (event: { payload: unknown }) => void) => {
    shell.emit = (payload) => handler({ payload });
    return () => {};
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: Record<string, string> = {}) => {
    if (command === "terminal_store_load") {
      if (shell.storeBroken) throw new Error("file is locked");
      return shell.store;
    }
    if (command === "terminal_store_save") {
      shell.saves += 1;
      shell.store = args.body;
      return;
    }
    if (command === "terminal_default_cwd") return "/home/x";
    if (command === "terminal_open") {
      const id = `proc${shell.opened.length + 1}`;
      shell.opened.push(id);
      return id;
    }
    if (command === "terminal_close") {
      shell.closed.push(args.id);
      return;
    }
    if (command === "terminal_write") agent(args.id, JSON.parse(args.line));
  },
}));

function agent(id: string, message: { id?: number; method?: string }) {
  const send = (value: unknown) => queueMicrotask(() => shell.emit({ id, kind: "stdout", line: JSON.stringify(value) }));
  const update = (value: unknown) => send({ jsonrpc: "2.0", method: "session/update", params: { update: value } });
  const reply = (result: unknown) => send({ jsonrpc: "2.0", id: message.id, result });
  shell.sent.push(message.method ?? "");
  if (message.method === "initialize") reply({ agentCapabilities: { loadSession: shell.loadSupported } });
  else if (message.method === "session/new") reply({ sessionId: `acp-${id}` });
  else if (message.method === "session/load") {
    if (shell.loadFails) return send({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: "gone" } });
    update({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "which windows?" } });
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "replayed answer" } });
    reply({});
  } else if (message.method === "session/prompt") {
    queueMicrotask(() => shell.emit({ id, kind: "stderr", line: "ERROR Skipping MCP tool server=x" }));
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "**Windows 11 Pro**" } });
    update({ sessionUpdate: "session_info_update", title: "Identify current Windows version" });
    reply({ stopReason: "end_turn" });
  }
}

type Runtime = typeof import("./runtime");

/** A fresh module is a restarted app: only `shell.store` survives. */
async function launch(): Promise<Runtime> {
  vi.resetModules();
  const runtime = await import("./runtime");
  await runtime.initTerminal();
  return runtime;
}

const active = (rt: Runtime) => rt.snapshot().sessions.find((s) => s.id === rt.snapshot().activeId)!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function onePrompt(): Promise<Runtime> {
  const rt = await launch();
  await rt.newSession();
  await rt.sendPrompt(active(rt).id, "which windows?");
  await settle();
  return rt;
}

beforeEach(() => {
  Object.assign(shell, {
    store: '{"version":1,"sessions":[]}',
    storeBroken: false,
    saves: 0,
    loadSupported: true,
    loadFails: false,
  });
  shell.opened.length = 0;
  shell.closed.length = 0;
  shell.sent.length = 0;
});

describe("terminal runtime", () => {
  it("never turns agent stderr into a transcript block", async () => {
    const rt = await onePrompt();
    expect(active(rt).blocks.map((b) => b.kind)).toEqual(["user", "agent"]);
    expect(JSON.stringify(rt.snapshot())).not.toContain("Skipping MCP tool");
  });

  it("saves at once and reopens after a restart with session/load", async () => {
    const first = await onePrompt();
    const id = active(first).id;
    // No debounce to wait out: the finished turn is already on disk.
    expect(shell.store).toContain("Identify current Windows version");
    const rt = await launch();
    expect(rt.snapshot().activeId).toBe(id);
    expect(active(rt)).toMatchObject({ phase: "saved", title: "Identify current Windows version" });
    expect(active(rt).blocks).toHaveLength(2);
    expect(shell.opened).toHaveLength(1);
    rt.openSession(id);
    await settle();
    expect(shell.sent).toContain("session/load");
    expect(active(rt).phase).toBe("ready");
    expect(active(rt).blocks.map((b) => (b.kind === "tool" ? "" : b.text))).toEqual(["which windows?", "replayed answer"]);
  });

  it.each([
    ["the CLI cannot load sessions", { loadSupported: false }],
    ["the load fails", { loadFails: true }],
  ])("shows the saved transcript read-only when %s, and Continue keeps it", async (_name, patch) => {
    const first = await onePrompt();
    const id = active(first).id;
    Object.assign(shell, patch);
    const rt = await launch();
    rt.openSession(id);
    await settle();
    expect(active(rt).phase).toBe("readonly");
    expect(active(rt).blocks).toHaveLength(2);
    await rt.continueSession(id);
    expect(active(rt).phase).toBe("ready");
    expect(active(rt).blocks).toHaveLength(3);
    expect(active(rt).blocks[2].key).toMatch(/^cont/);
    await rt.sendPrompt(id, "and the build?");
    await settle();
    expect(active(rt).blocks[0]).toMatchObject({ kind: "user", text: "which windows?" });
    expect(active(rt).title).toBe("Identify current Windows version");
    expect(new Set(active(rt).blocks.map((b) => b.key)).size).toBe(active(rt).blocks.length);
  });

  it("delete closes the process and removes the saved transcript", async () => {
    const rt = await onePrompt();
    const id = active(rt).id;
    await rt.deleteSession(id);
    expect(rt.snapshot().sessions).toHaveLength(0);
    expect(shell.closed).toEqual(["proc1"]);
    expect(shell.store).not.toContain("which windows?");
    expect((await launch()).snapshot().sessions).toHaveLength(0);
  });

  it("does not overwrite a file it could not read, and merges once it can", async () => {
    await onePrompt();
    const saved = shell.store;
    shell.storeBroken = true;
    const rt = await launch();
    await rt.newSession();
    await rt.flushStore();
    expect(shell.store).toBe(saved);
    shell.storeBroken = false;
    await rt.flushStore();
    expect(rt.snapshot().sessions).toHaveLength(2);
    expect(shell.store).toContain("which windows?");
  });

  it("starts one process when a saved session is clicked twice", async () => {
    const id = active(await onePrompt()).id;
    const rt = await launch();
    rt.openSession(id);
    rt.openSession(id);
    await settle();
    expect(shell.opened).toHaveLength(2);
    expect(active(rt).phase).toBe("ready");
  });

  it("closes the longest-idle process to open a fourth session", async () => {
    const rt = await launch();
    for (let i = 0; i < 4; i += 1) {
      await rt.newSession();
      await rt.sendPrompt(active(rt).id, `prompt ${i}`);
      await settle();
    }
    expect(active(rt).phase).toBe("ready");
    expect(shell.closed).toEqual(["proc1"]);
    expect(rt.snapshot().sessions.filter((s) => s.procId)).toHaveLength(3);
  });
});
