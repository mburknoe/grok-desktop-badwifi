// The runtime against a fake session hub, including an app restart. The hub's own
// behavior (ACP, process limit, log) is tested in src-tauri/src/hub/tests.rs.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HubEvent } from "./events";

interface Row {
  agent: string;
  cwd: string;
  state: string;
  procId: string | null;
  acp: string | null;
  permission: { requestId: unknown; params: unknown } | null;
}

const shell = vi.hoisted(() => ({
  store: '{"version":1,"sessions":[]}',
  storeBroken: false,
  org: '{"version":1,"items":[],"folders":[],"dismissed":[]}',
  orgBroken: false,
  orgSaves: 0,
  saves: 0,
  defaultAgent: "grok",
  /** The hub's side: survives a restart of the window. */
  log: [] as unknown[],
  rows: new Map<string, unknown>(),
  seq: 0,
  ids: 0,
  calls: [] as [string, Record<string, unknown>][],
  /** What `session_prompt` answers, and what `session_create` throws. */
  prompt: "sent",
  createError: "",
  /** Run inside `hub_subscribe`, after the log was read. */
  duringSubscribe: () => {},
  emit: (_event: unknown) => {},
}));

function publish(session: string, kind: string, data: Record<string, unknown>): void {
  const event = { v: 1, seq: ++shell.seq, ts: 0, session, kind, data: structuredClone(data) };
  shell.log.push(event);
  shell.emit(event);
}

const row = (id: string) => shell.rows.get(id) as Row;

function state(id: string, next: string, extra: Record<string, unknown> = {}): void {
  const entry = row(id);
  entry.state = next;
  publish(id, next === "ended" ? "session.ended" : "session.state", { state: next, procId: entry.procId, acpSessionId: entry.acp, ...extra });
}

const update = (id: string, value: Record<string, unknown>, replay = false) =>
  publish(id, "session.update", { type: "update", update: value, replay });
const text = (kind: string, body: string) => ({ sessionUpdate: kind, content: { type: "text", text: body } });

function start(id: string): void {
  const entry = row(id);
  state(id, "starting");
  entry.procId = `proc-${id}`;
  entry.acp ??= `acp-${id}`;
  publish(id, "session.update", { type: "continued" });
  state(id, "ready");
}

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    if (name === "hub-event") shell.emit = (payload) => handler({ payload });
    return () => {};
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: Record<string, any> = {}) => {
    shell.calls.push([command, args]);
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
    if (command === "hub_subscribe") {
      const sessions = [...shell.rows].map(([session, entry]) => {
        const r = entry as Row;
        return { session, agent: r.agent, cwd: r.cwd, title: "", scheduled: false, state: r.state, procId: r.procId, acpSessionId: r.acp, permission: r.permission };
      });
      const result = { seq: shell.seq, events: structuredClone(shell.log), sessions };
      shell.duringSubscribe();
      return result;
    }
    if (command === "session_create") {
      if (shell.createError) throw shell.createError;
      const id = `ses_${++shell.ids}`;
      shell.rows.set(id, { agent: args.agent, cwd: args.cwd, state: "draft", procId: null, acp: null, permission: null });
      publish(id, "session.created", {});
      return id;
    }
    if (command === "session_prompt") {
      const id = args.session;
      if (shell.prompt !== "sent") return shell.prompt;
      if (!row(id).procId) start(id);
      publish(id, "session.update", { type: "prompt", text: args.content });
      state(id, "busy");
      update(id, text("agent_message_chunk", "**Windows 11 Pro**"));
      update(id, { sessionUpdate: "session_info_update", title: "Identify current Windows version" });
      publish(id, "session.update", { type: "result", result: { stopReason: "end_turn", usage: { inputTokens: 7 } } });
      state(id, "ready", { stopReason: "end_turn" });
      return "sent";
    }
    if (command === "session_open") {
      const entry = row(args.session);
      if (args.fresh) entry.acp = null;
      if (args.fresh) return start(args.session);
      state(args.session, "starting");
      entry.procId = `proc-${args.session}`;
      update(args.session, text("user_message_chunk", "which windows?"), true);
      update(args.session, text("agent_message_chunk", "replayed answer"), true);
      publish(args.session, "session.update", { type: "loaded" });
      state(args.session, "ready");
      return;
    }
    if (command === "session_delete") {
      shell.rows.delete(args.session);
      shell.log = shell.log.filter((event) => (event as HubEvent).session !== args.session);
    }
  },
}));

type Runtime = typeof import("./runtime");

/** A fresh module is a restarted window: only the shell's side survives. */
async function launch(): Promise<Runtime> {
  vi.resetModules();
  const runtime = await import("./runtime");
  await runtime.initTerminal();
  return runtime;
}

/** The app quit: the processes are gone, the files stay. */
function quit(): void {
  for (const entry of shell.rows.values() as Iterable<Row>) {
    entry.procId = null;
    entry.permission = null;
    entry.state = entry.state === "readonly" ? "readonly" : entry.acp ? "saved" : "draft";
  }
}

async function relaunch(): Promise<Runtime> {
  quit();
  return launch();
}

const active = (rt: Runtime) => rt.snapshot().sessions.find((s) => s.id === rt.snapshot().activeId)!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const texts = (rt: Runtime) => active(rt).blocks.map((b) => (b.kind === "tool" ? "" : b.text));
const called = (name: string) => shell.calls.filter(([command]) => command === name).map(([, args]) => args);

async function onePrompt(): Promise<Runtime> {
  const rt = await launch();
  await rt.newSession();
  await rt.sendPrompt(active(rt).id, "which windows?");
  await settle();
  return rt;
}

// A "restarted" window leaves the old module's save timer armed. Cancel it, or it
// writes its stale list over a later test's store.
const armed: number[] = [];
if (typeof window !== "undefined") {
  const arm = window.setTimeout.bind(window);
  window.setTimeout = ((handler: TimerHandler, ms?: number) => {
    const timer = arm(handler, ms);
    if (ms === 500) armed.push(timer);
    return timer;
  }) as typeof window.setTimeout;
}

beforeEach(() => {
  for (const timer of armed.splice(0)) window.clearTimeout(timer);
  Object.assign(shell, {
    store: '{"version":1,"sessions":[]}',
    storeBroken: false,
    org: '{"version":1,"items":[],"folders":[],"dismissed":[]}',
    orgBroken: false,
    orgSaves: 0,
    saves: 0,
    defaultAgent: "grok",
    log: [],
    seq: 0,
    ids: 0,
    prompt: "sent",
    createError: "",
    duringSubscribe: () => {},
  });
  shell.rows.clear();
  shell.calls.length = 0;
});

describe("handoff (F-064)", () => {
  it("links a new session in the same folder, pre-fills it, sends nothing, and survives a restart", async () => {
    const rt = await onePrompt();
    const { draftOf } = await import("./drafts.svelte");
    const from = active(rt);
    rt.setCwd(from.id, "/ignored"); // not a draft any more
    const prompts = called("session_prompt").length;
    const id = (await rt.handoffTo(from.id, "codex"))!;
    expect(active(rt)).toMatchObject({ id, agentId: "codex", cwd: from.cwd, phase: "draft", handoffFrom: from.id });
    expect(called("session_create").at(-1)).toEqual({ agent: "codex", cwd: "/home/x" });
    expect(draftOf(id).text).toContain("Goal:\nwhich windows?");
    expect(draftOf(id).text).toContain("**Windows 11 Pro**");
    expect(draftOf(id).fromChat).toBe(false);
    expect(called("session_prompt")).toHaveLength(prompts);
    const old = () => rt.snapshot().sessions.find((s) => s.id === from.id)!;
    expect(old()).toMatchObject({ handoffTo: id, updatedAt: from.updatedAt, phase: from.phase, blocks: from.blocks });

    const again = await relaunch();
    const byId = new Map(again.snapshot().sessions.map((s) => [s.id, s]));
    expect(byId.get(id)!.handoffFrom).toBe(from.id);
    expect(byId.get(from.id)!.handoffTo).toBe(id);
  });

  it("waits for a running turn, and links nothing when the session cannot be made", async () => {
    const rt = await onePrompt();
    const id = active(rt).id;
    state(id, "busy");
    expect(await rt.handoffTo(id, "codex")).toBeNull();
    state(id, "ready");
    shell.createError = "nope";
    expect(await rt.handoffTo(id, "codex")).toBeNull();
    expect(rt.snapshot().sessions).toHaveLength(1);
    expect(active(rt).handoffTo).toBeUndefined();
  });
});

describe("terminal runtime", () => {
  it("renders a turn from hub events and keeps the transcript out of the session file", async () => {
    const rt = await onePrompt();
    expect(active(rt).blocks.map((b) => b.kind)).toEqual(["user", "agent"]);
    expect(active(rt)).toMatchObject({ phase: "ready", note: "", title: "Identify current Windows version", usage: { inputTokens: 7 } });
    // No debounce to wait out: the finished turn is already on disk.
    expect(shell.store).toContain("Identify current Windows version");
    expect(shell.store).not.toContain("Windows 11 Pro");
  });

  it("replays the log after a restart, then resumes with session/load", async () => {
    const first = await onePrompt();
    const id = active(first).id;
    const before = active(first).blocks;
    const rt = await relaunch();
    expect(rt.snapshot().activeId).toBe(id);
    expect(active(rt)).toMatchObject({ phase: "saved", title: "Identify current Windows version" });
    expect(active(rt).blocks).toEqual(before);
    rt.openSession(id);
    await settle();
    expect(called("session_open")).toEqual([{ session: id, fresh: false }]);
    expect(active(rt).phase).toBe("ready");
    expect(texts(rt)).toEqual(["which windows?", "replayed answer"]);
    // The replay is itself in the log, and reads back the same.
    expect(texts(await relaunch())).toEqual(["which windows?", "replayed answer"]);
  });

  it("has no gaps or duplicates when events arrive while the log is being read", async () => {
    const first = await onePrompt();
    const id = active(first).id;
    shell.duringSubscribe = () => {
      shell.duringSubscribe = () => {};
      // One event the reply already covers, delivered late, and one after it.
      shell.emit(shell.log.at(-4));
      update(id, text("agent_message_chunk", " and more"));
    };
    // The window reloads while the agent keeps running.
    const rt = await launch();
    expect(texts(rt)).toEqual(["which windows?", "**Windows 11 Pro** and more"]);
    expect(active(rt)).toMatchObject({ id, phase: "ready", procId: `proc-${id}` });
  });

  it("shows a running session and its permission request again after the window reloads", async () => {
    const first = await onePrompt();
    const id = active(first).id;
    row(id).state = "busy";
    row(id).permission = { requestId: 9, params: { toolCall: { title: "Write file" }, options: [{ optionId: "ok", name: "Allow" }] } };
    const rt = await launch();
    expect(active(rt).phase).toBe("busy");
    expect(rt.snapshot().permissions[id]).toMatchObject({ rpcId: 9, title: "Write file" });
    rt.answerPermission(id, "nope");
    rt.answerPermission(id, "ok");
    expect(called("permission_answer")).toEqual([{ session: id, requestId: 9, optionId: "ok" }]);
    expect(rt.snapshot().permissions[id]).toBeNull();
  });

  describe("Accept all (F-069)", () => {
    const mode = (current: string) => [
      { type: "select", id: "mode", name: "Mode", category: "mode", currentValue: current, options: [{ value: "ask", name: "Ask" }, { value: "bypass", name: "Bypass permissions" }] },
    ];
    const ask = (id: string, requestId: unknown, options: Record<string, unknown>[]) =>
      publish(id, "permission.ask", { requestId, params: { options } });
    const allowOnce = { optionId: "once", name: "Allow once", kind: "allow_once" };
    const allowAlways = { optionId: "always", name: "Always", kind: "allow_always" };
    const reject = { optionId: "no", name: "Reject", kind: "reject_once" };
    const configs = () => called("session_set_config");

    it("approves new requests, preferring always, else once, and never reject", async () => {
      const rt = await onePrompt();
      const id = active(rt).id;
      rt.setAcceptAll(id, true);
      expect(rt.snapshot().acceptAll[id]).toBe(true);
      ask(id, 1, [reject, allowOnce, allowAlways]);
      ask(id, 2, [reject, allowOnce]);
      ask(id, 3, [reject]);
      expect(called("permission_answer")).toEqual([
        { session: id, requestId: 1, optionId: "always" },
        { session: id, requestId: 2, optionId: "once" },
      ]);
      expect(rt.snapshot().permissions[id]?.rpcId).toBe(3);
    });

    it("answers a request that is already waiting, and not when off", async () => {
      const rt = await onePrompt();
      const id = active(rt).id;
      ask(id, 1, [allowOnce]);
      expect(called("permission_answer")).toEqual([]);
      rt.setAcceptAll(id, true);
      expect(called("permission_answer")).toEqual([{ session: id, requestId: 1, optionId: "once" }]);
      rt.setAcceptAll(id, false);
      ask(id, 2, [allowOnce]);
      expect(called("permission_answer")).toHaveLength(1);
    });

    it("switches to a bypass mode and restores the previous one, only if still set", async () => {
      const rt = await onePrompt();
      const id = active(rt).id;
      publish(id, "session.update", { type: "config", options: mode("ask") });
      rt.setAcceptAll(id, true);
      expect(configs()).toEqual([{ session: id, configId: "mode", value: "bypass" }]);
      publish(id, "session.update", { type: "config", options: mode("bypass") });
      rt.setAcceptAll(id, false);
      expect(configs().at(-1)).toEqual({ session: id, configId: "mode", value: "ask" });

      rt.setAcceptAll(id, true);
      publish(id, "session.update", { type: "config", options: mode("ask") }); // changed by hand meanwhile
      const before = configs().length;
      rt.setAcceptAll(id, false);
      expect(configs()).toHaveLength(before);
    });

    it("is per session, off for new sessions, and cleared by a restart or the end", async () => {
      const rt = await onePrompt();
      const first = active(rt).id;
      rt.setAcceptAll(first, true);
      await rt.newSession();
      const second = active(rt).id;
      await rt.sendPrompt(second, "hello");
      await settle();
      expect(rt.snapshot().acceptAll[second]).toBeUndefined();
      ask(second, 1, [allowOnce]);
      expect(called("permission_answer")).toEqual([]);

      row(first).procId = "proc-new";
      state(first, "starting");
      state(first, "ready");
      expect(rt.snapshot().acceptAll[first]).toBeUndefined();
      rt.setAcceptAll(first, true);
      row(first).procId = null;
      state(first, "ended", { reason: "exit" });
      expect(rt.snapshot().acceptAll[first]).toBeUndefined();
      rt.setAcceptAll(first, true); // no live agent: stays off
      expect(rt.snapshot().acceptAll[first]).toBeUndefined();
    });
  });

  it("shows and clears permission requests, and drops one with its process", async () => {
    const rt = await onePrompt();
    const id = active(rt).id;
    const ask = { requestId: "p1", params: { options: [{ optionId: "ok", name: "Allow" }] } };
    publish(id, "permission.ask", ask);
    expect(rt.snapshot().permissions[id]?.rpcId).toBe("p1");
    publish(id, "permission.answered", { requestId: "p1", optionId: null });
    expect(rt.snapshot().permissions[id]).toBeNull();
    publish(id, "permission.ask", ask);
    row(id).procId = null;
    state(id, "ended", { reason: "exit" });
    expect(rt.snapshot().permissions[id]).toBeNull();
    expect(active(rt)).toMatchObject({ phase: "ended", note: "Session ended." });
  });

  it("words each reason the hub gives", async () => {
    const rt = await launch();
    await rt.newSession({ agent: "codex" });
    const id = active(rt).id;
    const note = (next: string, extra: Record<string, unknown>) => {
      state(id, next, extra);
      return active(rt).note;
    };
    expect(note("starting", {})).toBe("Starting Codex CLI…");
    expect(note("error", { reason: "auth" })).toBe("Codex CLI needs a sign-in: run `codex login` in a terminal");
    expect(note("error", { reason: "failed", detail: "Codex CLI is not installed." })).toBe("Codex CLI is not installed.");
    expect(note("error", { reason: "exited" })).toContain("The Codex CLI stopped.");
    expect(note("error", { reason: "failed", detail: "session ended" })).toContain("terminal-debug.log");
    expect(note("saved", { reason: "full" })).toBe("Session not running: all live slots are in use. Close a running session first.");
    expect(note("readonly", { reason: "unsupported" })).toContain("does not support session load");
    expect(note("readonly", { reason: "loadFailed" })).toContain("could not resume");
    expect(note("readonly", { reason: "exit" })).toContain("could not resume");
    expect(note("ready", { stopReason: "cancelled" })).toBe("Stopped: cancelled");
    expect(note("ready", { stopReason: "end_turn" })).toBe("");
  });

  it("continues a read-only transcript below the saved one", async () => {
    const first = await onePrompt();
    const id = active(first).id;
    const rt = await relaunch();
    row(id).state = "readonly";
    state(id, "readonly", { reason: "loadFailed" });
    await rt.continueSession(id);
    expect(active(rt).phase).toBe("ready");
    expect(active(rt).blocks).toHaveLength(3);
    expect(active(rt).blocks[2].key).toMatch(/^cont/);
    await rt.sendPrompt(id, "and the build?");
    expect(active(rt).blocks[0]).toMatchObject({ kind: "user", text: "which windows?" });
    expect(active(rt).title).toBe("Identify current Windows version");
    expect(new Set(active(rt).blocks.map((b) => b.key)).size).toBe(active(rt).blocks.length);
  });

  it("reads a transcript that was moved out of the old session file", async () => {
    shell.store = JSON.stringify({ activeId: "old", sessions: [{ id: "old", cwd: "/w", title: "Kept", acpSessionId: "a" }] });
    publish("old", "session.update", {
      type: "history",
      keys: 3,
      blocks: [{ key: "u2", kind: "user", text: "hi" }, { key: "b3", kind: "agent", text: "hello" }],
    });
    const rt = await launch();
    expect(active(rt)).toMatchObject({ id: "old", title: "Kept", phase: "saved", keys: 3 });
    expect(texts(rt)).toEqual(["hi", "hello"]);
  });

  it("keeps the composer's text when the prompt is not sent", async () => {
    const rt = await launch();
    await rt.newSession();
    shell.prompt = "full";
    expect(await rt.sendPrompt(active(rt).id, "hello")).toBe(false);
    expect(await rt.sendPrompt(active(rt).id, "   ")).toBe(false);
  });

  it("sends a fixed prompt to a new session, never to the one already open", async () => {
    const rt = await onePrompt();
    shell.createError = "no";
    await rt.runFixedPrompt("/usage");
    expect(called("session_prompt")).toHaveLength(1);
    shell.createError = "";
    await rt.runFixedPrompt("/usage");
    expect(called("session_prompt").map((a) => a.session)).toEqual(["ses_1", "ses_2"]);
  });

  it("delete removes the session and its transcript", async () => {
    const rt = await onePrompt();
    const id = active(rt).id;
    await rt.deleteSession(id);
    expect(rt.snapshot().sessions).toHaveLength(0);
    expect(called("session_delete")).toEqual([{ session: id }]);
    expect(shell.store).not.toContain(id);
    expect((await relaunch()).snapshot().sessions).toHaveLength(0);
  });

  it("does not overwrite a file it could not read, and merges once it can", async () => {
    await onePrompt();
    const saved = shell.store;
    shell.storeBroken = true;
    const rt = await relaunch();
    await rt.newSession();
    await rt.flushStore();
    expect(shell.store).toBe(saved);
    shell.storeBroken = false;
    await rt.flushStore();
    expect(rt.snapshot().sessions).toHaveLength(2);
    expect(rt.snapshot().sessions[1].blocks).toHaveLength(2);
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

describe("agents and schedules", () => {
  it("creates the default or the picked agent, and keeps it across a restart", async () => {
    const first = await launch();
    shell.defaultAgent = "claude";
    await first.newSession();
    await first.sendPrompt(active(first).id, "hello");
    await first.newSession({ agent: "codex" });
    await first.sendPrompt(active(first).id, "hello");
    expect(called("session_create").map((a) => a.agent)).toEqual(["claude", "codex"]);
    await first.flushStore();
    const next = await relaunch();
    expect(next.snapshot().sessions.map((s) => s.agentId)).toEqual(["codex", "claude"]);
  });

  it("starts schedules with grok, one create and one prompt, and answers nothing", async () => {
    const rt = await launch();
    shell.defaultAgent = "claude";
    expect(await rt.beginScheduled({ name: "nightly", prompt: "go", cwd: "/home/x" })).toBe("ran");
    expect(called("session_create")).toEqual([{ agent: "grok", cwd: "/home/x", title: "Scheduled: nightly", scheduled: true }]);
    expect(called("session_prompt").map((a) => a.content)).toEqual(["go"]);
    expect(called("permission_answer")).toEqual([]);
    expect(rt.snapshot().activeId).toBeNull();
    expect(rt.snapshot().sessions[0]).toMatchObject({ agentId: "grok", scheduled: true, title: "Scheduled: nightly" });
  });

  it("skips a schedule when there is no free slot, leaving no session behind", async () => {
    const rt = await launch();
    shell.createError = "too many active";
    expect(await rt.beginScheduled({ name: "n", prompt: "go", cwd: "/home/x" })).toBe("too many");
    shell.createError = "";
    shell.prompt = "full";
    expect(await rt.beginScheduled({ name: "n", prompt: "go", cwd: "/home/x" })).toBe("too many");
    expect(rt.snapshot().sessions).toHaveLength(0);
    shell.prompt = "no";
    expect(await rt.beginScheduled({ name: "n", prompt: "go", cwd: "/home/x" })).toBe("failed");
    expect(rt.snapshot().sessions).toHaveLength(1);
  });
});

// F-057: the derived status, driven by what the hub reports.
describe("session status", () => {
  const busy = (id: string) => state(id, "busy");
  const ready = (id: string) => state(id, "ready", { stopReason: "end_turn" });

  async function watched() {
    const rt = await onePrompt();
    const store = await import("./statusStore");
    const id = active(rt).id;
    const seen: string[] = [];
    const stop = store.watchStatuses((statuses) => seen.push(statuses[id] ?? "gone"));
    return { rt, store, id, seen, stop };
  }

  it("follows busy, permission and a turn watched to its end", async () => {
    const { rt, store, id, seen, stop } = await watched();
    rt.setTerminalInView(true);
    seen.length = 0;
    busy(id);
    publish(id, "permission.ask", { requestId: 1, params: { options: [{ optionId: "ok", name: "Allow" }] } });
    publish(id, "permission.answered", { requestId: 1, optionId: "ok" });
    update(id, text("agent_message_chunk", "more"));
    ready(id);
    expect(seen).toEqual(["working", "needs", "working", "idle"]);
    expect(store.sessionStatus(id)).toBe("idle");
    stop();
  });

  it("keeps done until the session is opened, across a restart", async () => {
    const { rt, id, stop } = await watched();
    rt.setTerminalInView(true);
    await rt.newSession();
    busy(id);
    ready(id);
    stop();
    await rt.flushStore();
    const again = await relaunch();
    const store = await import("./statusStore");
    expect(store.sessionStatus(id)).toBe("done");
    again.setTerminalInView(true);
    expect(store.sessionStatus(id)).toBe("done");
    again.openSession(id);
    await settle();
    expect(store.sessionStatus(id)).toBe("idle");
    await again.flushStore();
    expect(shell.store).not.toContain('"unseen":true');
  });

  it("marks a turn that ends behind another view, until Terminal is shown again", async () => {
    const { rt, store, id, stop } = await watched();
    rt.setTerminalInView(false);
    busy(id);
    ready(id);
    expect(store.sessionStatus(id)).toBe("done");
    rt.setTerminalInView(true);
    expect(store.sessionStatus(id)).toBe("idle");
    stop();
  });

  it("calls an exit nobody asked for an error, but not a close", async () => {
    const { rt, store, id, stop } = await watched();
    rt.setTerminalInView(true);
    busy(id);
    state(id, "ended", { reason: "exit", code: 1 });
    expect(store.sessionStatus(id)).toBe("error");
    await rt.flushStore();
    expect(shell.store).not.toContain("crashed");
    state(id, "starting");
    expect(store.sessionStatus(id)).toBe("working");
    state(id, "ended", { reason: "closed" });
    expect(store.sessionStatus(id)).toBe("idle");
    stop();
  });
});

// F-065: the pane without focus is on screen too.
describe("split panes", () => {
  it("does not mark a turn done in the other pane, and clears a mark when it is shown there", async () => {
    const rt = await onePrompt();
    const id = active(rt).id;
    const unseen = () => rt.snapshot().sessions.find((session) => session.id === id)!.unseen ?? false;
    await rt.newSession();
    const turn = () => {
      state(id, "busy");
      state(id, "ready", { stopReason: "end_turn" });
    };
    rt.setTerminalInView(true);
    turn();
    expect(unseen()).toBe(true);
    rt.setSessionBeside(id);
    expect(unseen()).toBe(false);
    turn();
    expect(unseen()).toBe(false);
    rt.setSessionBeside(null);
    turn();
    expect(unseen()).toBe(true);
  });
});

// #195: a long reply arrives as hundreds of chunks, and each telling is a render.
describe("streamed text", () => {
  it("tells the views once for a burst of chunks, and at once for anything else", async () => {
    const rt = await onePrompt();
    const id = active(rt).id;
    state(id, "busy");
    const listener = vi.fn();
    const stop = rt.watch(listener);
    const lines = Array.from({ length: 300 }, (_, i) => `line ${i + 1}.\n\n`);
    for (const line of lines) update(id, text("agent_message_chunk", line));
    expect(listener).not.toHaveBeenCalled();
    // The state itself does not wait.
    expect(texts(rt).at(-1)).toContain("line 300.");
    await new Promise((resolve) => setTimeout(resolve, rt.STREAM_MS + 20));
    expect(listener).toHaveBeenCalledTimes(1);

    update(id, text("agent_message_chunk", "the end"));
    state(id, "ready", { stopReason: "end_turn" });
    expect(listener).toHaveBeenCalledTimes(2);
    // Nothing is left waiting to tell them again.
    await new Promise((resolve) => setTimeout(resolve, rt.STREAM_MS + 20));
    expect(listener).toHaveBeenCalledTimes(2);
    stop();

    const reply = "**Windows 11 Pro**" + lines.join("") + "the end";
    expect(texts(rt).at(-1)).toBe(reply);
    await rt.flushStore();
    const again = await relaunch();
    expect(texts(again).at(-1)).toBe(reply);
  });
});
