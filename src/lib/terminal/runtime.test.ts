// The runtime against a fake shell and ACP agent, including an app restart.
import { beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  store: '{"version":1,"sessions":[]}',
  storeBroken: false,
  org: '{"version":1,"items":[],"folders":[],"dismissed":[]}',
  orgBroken: false,
  orgSaves: 0,
  saves: 0,
  loadSupported: true,
  loadFails: false,
  opened: [] as string[],
  agents: [] as string[],
  defaultAgent: "grok",
  openError: "",
  authFails: false,
  closed: [] as string[],
  sent: [] as string[],
  emit: (_payload: unknown) => {},
}));

vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "1.0.0" }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    if (name === "terminal-output") shell.emit = (payload) => handler({ payload });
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
    if (command === "org_store_load") {
      if (shell.orgBroken) throw new Error("file is locked");
      return shell.org;
    }
    if (command === "org_store_save") {
      shell.orgSaves += 1;
      shell.org = args.body;
      return;
    }
    if (command === "terminal_default_cwd") return "/home/x";
    if (command === "agents_list") return { default: shell.defaultAgent, agents: [], notes: [] };
    if (command === "terminal_open") {
      shell.agents.push(args.agentId);
      if (shell.openError) throw shell.openError;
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
  else if (message.method === "session/new" && shell.authFails) {
    send({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: "Authentication required" } });
  } else if (message.method === "session/new") reply({ sessionId: `acp-${id}` });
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
    org: '{"version":1,"items":[],"folders":[],"dismissed":[]}',
    orgBroken: false,
    orgSaves: 0,
    saves: 0,
    loadSupported: true,
    loadFails: false,
    agents: [],
    defaultAgent: "grok",
    openError: "",
    authFails: false,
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

/** The app with the sidebar mounted: sessions are synced into organization.json as OrgList does it. */
async function launchWithSidebar() {
  vi.resetModules();
  const rt = await import("./runtime");
  const org = await import("../org/runtime");
  const { terminalRefs } = await import("./session");
  const pull = () => {
    const snap = rt.snapshot();
    org.applyTerminal(terminalRefs(snap.sessions), snap.loaded);
  };
  rt.watch(pull);
  void org.initOrg().then(pull);
  await rt.initTerminal();
  await org.initOrg();
  pull();
  return { rt, org };
}

/** Longer than both save delays. */
const written = () => new Promise((resolve) => setTimeout(resolve, 650));

describe("empty sessions across a restart", () => {
  it.each([
    ["renamed", (org: typeof import("../org/runtime"), id: string) => org.renameOrgItem(id, "My box"), { customTitle: "My box" }],
    ["pinned", (org: typeof import("../org/runtime"), id: string) => org.pinItem(id, true), { pinned: true }],
  ])("%s empty session survives reload, and the next save keeps it", async (_name, mark, expected) => {
    const first = await launchWithSidebar();
    await first.rt.newSession({ placeholder: true });
    const id = active(first.rt).id;
    mark(first.org, id);
    await written();
    for (let run = 0; run < 2; run += 1) {
      const next = await launchWithSidebar();
      await written();
      await next.rt.flushStore();
      expect(next.rt.snapshot().sessions.map((s) => s.id)).toEqual([id]);
      expect(next.rt.snapshot().activeId).toBe(id);
      expect(shell.store).toContain(id);
      expect(next.org.orgSnapshot().items).toMatchObject([{ id, ...expected }]);
      expect(JSON.parse(shell.org).items).toMatchObject([{ id, ...expected }]);
    }
  });

  it("keeps an untouched session the user created, with its row, across two restarts", async () => {
    const first = await launchWithSidebar();
    await first.rt.newSession();
    const id = active(first.rt).id;
    await written();
    for (let run = 0; run < 2; run += 1) {
      const next = await launchWithSidebar();
      await written();
      expect(next.rt.snapshot().sessions).toMatchObject([{ id, userCreated: true }]);
      expect(JSON.parse(shell.store).sessions).toMatchObject([{ id, userCreated: true }]);
      expect(JSON.parse(shell.org).items).toMatchObject([{ id, kind: "terminal" }]);
    }
  });

  it("still drops an untouched placeholder, with its row", async () => {
    const first = await launchWithSidebar();
    await first.rt.newSession({ placeholder: true });
    await written();
    const next = await launchWithSidebar();
    await written();
    expect(next.rt.snapshot().sessions).toHaveLength(0);
    expect(next.org.orgSnapshot().items).toHaveLength(0);
  });

  it("drops nothing and leaves organization.json alone when it cannot be read", async () => {
    const first = await launchWithSidebar();
    await first.rt.newSession({ placeholder: true });
    const id = active(first.rt).id;
    first.org.renameOrgItem(id, "My box");
    await written();
    const saved = shell.org;
    shell.orgBroken = true;
    shell.orgSaves = 0;
    const next = await launchWithSidebar();
    await written();
    expect(next.rt.snapshot().sessions.map((s) => s.id)).toEqual([id]);
    expect(shell.orgSaves).toBe(0);
    expect(shell.org).toBe(saved);
  });
});

describe("agents (F-040)", () => {
  it("starts the default or the picked agent, and keeps it across a restart", async () => {
    const first = await launch();
    shell.defaultAgent = "claude";
    await first.newSession();
    expect(active(first).agentId).toBe("claude");
    await first.sendPrompt(active(first).id, "hello");
    await first.newSession({ agent: "codex" });
    await first.sendPrompt(active(first).id, "hello");
    expect(shell.agents).toEqual(["claude", "codex"]);
    await first.flushStore();

    const next = await launch();
    const claude = next.snapshot().sessions.find((s) => s.agentId === "claude")!;
    next.openSession(claude.id);
    await vi.waitFor(() => expect(shell.sent).toContain("session/load"));
    expect(shell.agents.at(-1)).toBe("claude");
  });

  it("starts schedules with grok whatever the default is", async () => {
    const rt = await launch();
    shell.defaultAgent = "claude";
    expect(await rt.beginScheduled({ name: "nightly", prompt: "go", cwd: "/home/x" })).toBe("ran");
    expect(shell.agents).toEqual(["grok"]);
    expect(rt.snapshot().sessions[0].agentId).toBe("grok");
  });

  it("leaves a saved session read-only when its agent cannot load", async () => {
    const first = await launch();
    await first.newSession({ agent: "goose" });
    const id = active(first).id;
    await first.sendPrompt(id, "hello");
    await first.flushStore();
    shell.loadSupported = false;
    const next = await launch();
    next.openSession(id);
    await vi.waitFor(() => expect(active(next).phase).toBe("readonly"));
  });

  it("shows the agent's own sign-in hint, and the shell's reason when it cannot start", async () => {
    const rt = await launch();
    shell.authFails = true;
    await rt.newSession({ agent: "codex" });
    await rt.sendPrompt(active(rt).id, "hello");
    expect(active(rt).note).toBe("Codex CLI needs a sign-in: run `codex login` in a terminal");
    shell.openError = "Kimi Code is not installed (kimi is not on PATH).";
    await rt.newSession({ agent: "kimi" });
    await rt.sendPrompt(active(rt).id, "hello");
    expect(active(rt).phase).toBe("error");
    expect(active(rt).note).toBe(shell.openError);
  });
});
