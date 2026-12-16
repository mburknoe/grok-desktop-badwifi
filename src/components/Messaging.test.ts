// F-042 in the UI: chips, the approval prompt, the app bar and the Settings controls.
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  calls: [] as [string, Record<string, unknown> | undefined][],
  /** What the hub has saved: the UI reads it again after a restart. */
  state: {} as Record<string, unknown>,
  emit: (_value: unknown) => {},
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (name: string, args?: Record<string, unknown>) => {
    shell.calls.push([name, args]);
    if (name === "messaging_set") Object.assign(shell.state, args);
    return name === "messaging_state" ? shell.state : null;
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    if (name === "hub-messaging") shell.emit = (payload) => handler({ payload });
    return () => {};
  }),
}));

import { applyTranscript, type HubEvent, type Replay } from "../lib/terminal/events";
import { mergeReplay, type Session } from "../lib/terminal/session";
import type { Block } from "../lib/terminal/protocol";
import TerminalView from "../routes/TerminalView.svelte";
import HubBar from "./HubBar.svelte";
import MessagingSettings from "./MessagingSettings.svelte";

const flush = async () => {
  for (let i = 0; i < 8; i++) await tick();
};
const push = async (state: Record<string, unknown>) => {
  shell.emit(state);
  await flush();
};
const sent = (name: string) => shell.calls.filter(([command]) => command === name).map(([, args]) => args);
const a = { id: "ses_a", name: "Grok · api-repo" };
const b = { id: "ses_b", name: "Claude · web-repo" };
const quiet = { enabled: true, hopLimit: 8, chains: [], queued: {}, asks: [], revocable: [], next: [] };
const chain = { id: "chn_1", hops: 3, limit: 8, paused: false, sessions: [a.id, b.id] };

beforeEach(() => {
  shell.calls = [];
  shell.state = { ...quiet };
});
afterEach(cleanup);

const noop = () => {};
function view(blocks: Block[], extra: Record<string, unknown> = {}) {
  const session = { id: b.id, agentId: "claude", phase: "ready", cwd: "/w", blocks, note: "", acpSessionId: "x" };
  return render(TerminalView, {
    session: session as unknown as Session,
    onsend: () => true,
    onstop: noop,
    onend: noop,
    onanswer: noop,
    oncwd: noop,
    onnew: noop,
    ...extra,
  });
}

function replayEvents(id: string, events: [string, Record<string, unknown>][]): Block[] {
  const replays = new Map<string, Replay>();
  let session = { id, title: "t", blocks: [], keys: 1, scheduled: false, usage: null } as unknown as Session;
  events.forEach(([kind, data], seq) => {
    const event: HubEvent = { v: 1, seq, ts: 0, session: id, kind, data };
    session = applyTranscript(session, event, replays).session;
  });
  return session.blocks;
}

const delivered = { from: a, to: b, text: "which port?" };
const chunk = (sessionUpdate: string, text: string, replay = false) =>
  ["session.update", { type: "update", replay, update: { sessionUpdate, content: { type: "text", text } } }] as [string, Record<string, unknown>];

describe("transcript chips", () => {
  it("shows a delivered message as a chip, not as the person's words", () => {
    const blocks = replayEvents(b.id, [
      ["session.update", { type: "prompt", text: "which port?", from: a }],
      ["message.delivered", delivered],
      chunk("user_message_chunk", "[echo]"),
      chunk("agent_message_chunk", "8765"),
    ]);
    expect(blocks.map((block) => block.kind)).toEqual(["peer", "agent"]);
    const { container } = view(blocks);
    // F-081: a handoff card with "Received", sender → receiver.
    const head = container.querySelector(".peer .hh")?.textContent?.replace(/\s+/g, " ").trim();
    expect(head).toBe("Received Grok · api-repo → Claude Code");
    expect(container.querySelector(".peer .hb")?.textContent).toBe("which port?");
    expect(container.querySelector(".peer.outgoing")).toBeNull();
  });

  it("shows the sender what it sent and what came back", () => {
    const blocks = replayEvents(a.id, [
      ["message.delivered", delivered],
      ["message.replied", { from: b, to: a, reply: "Port **8765**." }],
      ["message.denied", { from: a, to: b, reason: "the user denied it" }],
    ]);
    const { container } = view(blocks);
    const heads = [...container.querySelectorAll(".peer .hh")].map((chip) => chip.textContent?.replace(/\s+/g, " ").trim());
    expect(heads).toEqual([
      "Sent Claude Code → Claude · web-repo",
      "Reply Claude · web-repo → Claude Code",
      "Not delivered Claude Code → Claude · web-repo",
    ]);
    expect(container.querySelectorAll(".peer.outgoing")).toHaveLength(2);
    expect(container.querySelector(".peer strong")?.textContent).toBe("8765");
  });

  it("F-081: carries hop, limit and the other agent's mark from the hub events", () => {
    const from = { ...a, agent: "grok" };
    const blocks = replayEvents(b.id, [
      ["session.update", { type: "prompt", text: "which port?", from, hop: 2, limit: 8 }],
    ]);
    expect(blocks[0]).toMatchObject({ kind: "peer", dir: "in", agent: "grok", hop: 2, limit: 8 });
    const sent = replayEvents(a.id, [["message.delivered", { from: a, to: { ...b, agent: "claude" }, text: "which port?", hop: 3, limit: 8 }]]);
    expect(sent[0]).toMatchObject({ kind: "peer", dir: "out", agent: "claude", hop: 3, limit: 8 });
    const { container } = view(blocks);
    expect(container.querySelector(".peer .hop")?.textContent).toBe("hop 2/8");
    // Old events without hop show no hop count.
    const old = view(replayEvents(b.id, [["session.update", { type: "prompt", text: "x", from: a }]]));
    expect(old.container.querySelector(".peer .hop")).toBeNull();
  });

  it("F-081: the person's own prompts are bubbles, not cards", () => {
    const { container } = view(replayEvents(b.id, [["session.update", { type: "prompt", text: "hello" }]]));
    expect(container.querySelector(".mine .user.bubble")?.textContent).toBe("hello");
    expect(container.querySelector(".peer")).toBeNull();
  });

  it("F-081: keeps hop and agent on an incoming message when the agent replays the session", () => {
    const header = `[Message from "Grok · api-repo" (ses_a) via Grok Desktop · chain chn_1 · hop 2/8. Your final answer this turn goes back to the sender.]`;
    const saved: Block[] = [{ key: "1", kind: "peer", dir: "in", name: "Grok · api-repo", text: "which port?", agent: "grok", hop: 2, limit: 8 }];
    const replayed: Block[] = [{ key: "r1", kind: "user", text: `${header}which port?` }];
    expect(mergeReplay(saved, replayed)[0]).toMatchObject({ kind: "peer", dir: "in", agent: "grok", hop: 2, limit: 8 });
    // Nothing saved: the hop count comes from the header as a fallback.
    expect(mergeReplay([{ key: "0", kind: "agent", text: "hi" }], replayed).at(-1)).toMatchObject({ kind: "peer", hop: 2, limit: 8 });
  });

  it("keeps both kinds of chip when the agent replays the session", () => {
    const header = `[Message from "Grok · api-repo" (ses_a) via Grok Desktop · chain chn_1 · hop 1/8. Your final answer this turn goes back to the sender.]`;
    const saved: Block[] = [
      { key: "1", kind: "user", text: "ask claude" },
      { key: "2", kind: "peer", dir: "reply", name: b.name, text: "8765" },
      { key: "3", kind: "user", text: "thanks" },
    ];
    const replayed: Block[] = [
      { key: "r1", kind: "user", text: "ask claude" },
      { key: "r2", kind: "agent", text: "asking" },
      { key: "r3", kind: "user", text: `${header}which port?` },
      { key: "r4", kind: "user", text: "thanks" },
    ];
    const merged = mergeReplay(saved, replayed);
    expect(merged.map((block) => block.key)).toEqual(["r1", "r2", "2", "r3", "r4"]);
    expect(merged[3]).toMatchObject({ kind: "peer", dir: "in", name: "Grok · api-repo", text: "which port?" });
  });
});

describe("approval, app bar and banner", () => {
  const ask = { id: 7, action: "message", from: a, to: b };

  it("asks in the app bar and answers with the chosen option", async () => {
    render(HubBar);
    await flush();
    expect(document.querySelector(".hubbar")).toBeNull();
    await push({ ...quiet, asks: [ask] });
    expect(screen.getByText("Grok · api-repo wants to message Claude · web-repo")).toBeTruthy();
    for (const label of ["Allow once", "Always for this pair", "Deny"]) await fireEvent.click(screen.getByText(label));
    expect(sent("messaging_answer")).toEqual([
      { ask: 7, choice: "once" },
      { ask: 7, choice: "always" },
      { ask: 7, choice: "deny" },
    ]);
  });

  it("asks in the target's transcript too", () => {
    view([], { asks: [{ ...ask, action: "read" }] });
    expect(screen.getByText("Grok · api-repo wants to read Claude · web-repo")).toBeTruthy();
    expect(screen.getByText("Always for this pair")).toBeTruthy();
  });

  it("shows who is talking, with Stop", async () => {
    render(HubBar);
    await flush();
    await push({ ...quiet, chains: [chain] });
    expect(screen.getByText("2 agents talking · hop 3/8")).toBeTruthy();
    expect(screen.queryByText("Continue (+8)")).toBeNull();
    await fireEvent.click(screen.getByText("Stop"));
    expect(sent("chain_stop")).toEqual([{ chain: "chn_1" }]);
  });

  it("shows the banner at the limit, with Continue and Stop", async () => {
    render(HubBar);
    await flush();
    await push({ ...quiet, chains: [{ ...chain, hops: 8, paused: true }] });
    expect(screen.getByText("Agents exchanged 8 messages")).toBeTruthy();
    expect(screen.getByText("Stop")).toBeTruthy();
    await fireEvent.click(screen.getByText("Continue (+8)"));
    expect(sent("chain_continue")).toEqual([{ chain: "chn_1" }]);
  });

  it("lets a person type ahead of queued messages", () => {
    const busy = { id: b.id, agentId: "claude", phase: "busy", cwd: "/w", blocks: [], note: "", acpSessionId: "x" };
    const box = () => document.querySelector("textarea") as HTMLTextAreaElement;
    view([], { session: busy });
    expect(box().disabled).toBe(true);
    cleanup();
    view([], { session: busy, queued: 2 });
    expect(box().disabled).toBe(false);
    expect(screen.getByText("2 messages from other sessions waiting.")).toBeTruthy();
    cleanup();
    view([], { session: busy, queued: 2, held: true });
    expect(box().disabled).toBe(true);
    expect(screen.getByText("Your prompt is next, ahead of 2 queued messages.")).toBeTruthy();
  });
});

describe("Settings", () => {
  const toggle = () => screen.getByRole("switch", { name: "Let sessions message each other" });
  const limit = () => document.querySelector(".step b")?.textContent;

  it("saves the switch and the hop limit through the hub, within 1 to 32", async () => {
    render(MessagingSettings);
    await flush();
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(limit()).toBe("8");
    await fireEvent.click(screen.getByRole("button", { name: "Raise hop limit" }));
    await fireEvent.click(toggle());
    expect(sent("messaging_set")).toEqual([
      { enabled: true, hopLimit: 9 },
      { enabled: false, hopLimit: 9 },
    ]);
    expect(limit()).toBe("9");
    await push({ ...quiet, hopLimit: 32 });
    expect((screen.getByRole("button", { name: "Raise hop limit" }) as HTMLButtonElement).disabled).toBe(true);
    await push({ ...quiet, hopLimit: 1 });
    expect((screen.getByRole("button", { name: "Lower hop limit" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows what the hub saved when it is opened again", async () => {
    await push({ ...quiet, enabled: false, hopLimit: 5 });
    render(MessagingSettings);
    await flush();
    expect(limit()).toBe("5");
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });
});
