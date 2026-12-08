import { describe, expect, it } from "vitest";
import {
  mergeReplay,
  parseSessions,
  serializeSessions,
  sessionName,
  UNTITLED_SESSION,
  type Session,
} from "./session";
import type { Block } from "./protocol";

const now = "2026-12-07T12:00:00.000Z";

function make(id: string, patch: Partial<Session> = {}): Session {
  return {
    id,
    agentId: "grok",
    procId: "t1",
    acpSessionId: `acp-${id}`,
    title: "New session",
    cwd: "C:\\Users\\x",
    createdAt: now,
    updatedAt: now,
    phase: "ready",
    note: "",
    blocks: [{ key: "u2", kind: "user", text: "what windows is this?\nmore" }],
    usage: null,
    keys: 2,
    scheduled: false,
    userCreated: false,
    ...patch,
  };
}

describe("session names", () => {
  it("uses the agent title, then the first prompt, then Untitled session", () => {
    expect(sessionName(make("a", { title: "Identify current Windows version" }))).toBe("Identify current Windows version");
    expect(sessionName(make("a"))).toBe("what windows is this?");
    expect(sessionName(make("a", { blocks: [] }))).toBe(UNTITLED_SESSION);
  });
});

describe("save and load", () => {
  it("round-trips history, names and the open session, with nothing running", () => {
    const body = serializeSessions([make("a", { title: "Kept", phase: "busy" })], "a");
    const out = parseSessions(body, now);
    expect(out.activeId).toBe("a");
    expect(out.sessions[0]).toMatchObject({ id: "a", title: "Kept", acpSessionId: "acp-a", phase: "saved", procId: null });
    expect(out.sessions[0].blocks).toEqual(make("a").blocks);
  });

  it("drops unused drafts and old stderr blocks, and keeps read-only", () => {
    const stale: Block = { key: "stderr", kind: "status", text: "ERROR Skipping MCP tool" };
    const body = serializeSessions(
      [
        make("draft", { blocks: [], acpSessionId: null, phase: "draft" }),
        make("ro", { phase: "readonly", note: "Saved transcript is read-only.", blocks: [...make("ro").blocks, stale] }),
      ],
      "draft",
    );
    const out = parseSessions(body, now);
    expect(out.sessions.map((s) => s.id)).toEqual(["ro"]);
    expect(out.activeId).toBeNull();
    expect(out.sessions[0].phase).toBe("readonly");
    expect(out.sessions[0].blocks).toHaveLength(1);
  });

  it("stays under the size cap by shortening the oldest transcripts, keeping every session", () => {
    const big = (id: string, updatedAt: string) =>
      make(id, {
        updatedAt,
        blocks: Array.from({ length: 100 }, (_, i): Block => ({ key: `b${i}`, kind: "agent", text: "é".repeat(2_000) })),
      });
    const body = serializeSessions([big("new", "2026-12-07"), big("old", "2026-01-01")], null, 600_000);
    expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(600_000);
    const [fresh, old] = parseSessions(body, now).sessions;
    expect(fresh.blocks).toHaveLength(100);
    expect(old.blocks.length).toBeLessThan(100);
  });

  it("keeps an empty session the user created", () => {
    const body = serializeSessions([make("mine", { blocks: [], acpSessionId: null, userCreated: true })], "mine");
    expect(body).toContain('"userCreated":true');
    expect(parseSessions(body, now).sessions).toMatchObject([{ id: "mine", userCreated: true, phase: "draft" }]);
  });

  it("refuses to read garbage rather than returning an empty list", () => {
    expect(() => parseSessions("{half", now)).toThrow();
  });

  it("keeps the part before a Continued line when the agent replays", () => {
    const saved: Block[] = [
      { key: "u2", kind: "user", text: "old" },
      { key: "cont3", kind: "status", text: "Continued" },
      { key: "u4", kind: "user", text: "new" },
    ];
    const replay: Block[] = [{ key: "b9", kind: "user", text: "new" }];
    expect(mergeReplay(saved, replay).map((b) => b.key)).toEqual(["u2", "cont3", "b9"]);
    expect(mergeReplay(saved, [])).toBe(saved);
  });
});

describe("session agent (F-040)", () => {
  it("makes old and damaged entries grok sessions and keeps a saved agent", () => {
    const { agentId: _, ...old } = make("old");
    const body = JSON.stringify({ sessions: [old, make("c", { agentId: "claude" }), make("bad", { agentId: "../x" })] });
    expect(parseSessions(body, now).sessions.map((s) => s.agentId)).toEqual(["grok", "claude", "grok"]);
    const saved = serializeSessions([make("c", { agentId: "claude" })], "c");
    expect(parseSessions(saved, now).sessions[0].agentId).toBe("claude");
  });
});
