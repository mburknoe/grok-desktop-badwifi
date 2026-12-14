// @vitest-environment jsdom
// F-074: the in-page scripts (the exact files history.rs splices in) against
// markup built here from observations of grok.com's sidebar, and the app side.
import { beforeEach, describe, expect, it } from "vitest";
import { applyBotStatus, composeSidebar, parseInventory, type InventoryEntry } from "./model";
import { emptyStore } from "../org/model";
import signals from "../../../src-tauri/src/bot/signals.js?raw";
import markup from "../../../src-tauri/src/bot/markup.js?raw";
import watch from "../../../src-tauri/src/bot/watch.js?raw";

const lib = new Function(`${signals}${markup}; return { botStatus, botRows, sanitizeRow, scrubText };`)() as {
  botStatus: (row: Element) => string;
  botRows: () => { key: string; row: Element }[];
  sanitizeRow: (row: Element) => string;
  scrubText: (text: string) => string;
};
/** One sample of the watcher script, as Rust runs it. */
const sample = () => new Function(`${signals}${watch}`)() as string;

const avatar = (state?: string) => `<span${state === undefined ? "" : ` data-grok-state="${state}"`}><svg><path d="M0 0"/></svg></span>`;
const mark = (label: string) => `<span role="img" aria-label="${label}"></span>`;
const bot = (name: string, inner = "") =>
  `<li><a href="/bot/${name.toLowerCase()}"><span data-sidebar-item-label="${name}">${name}</span></a>${inner}</li>`;
const sidebar = (rows: string) => `<nav data-sidebar="sidebar"><button aria-expanded="true">Bots</button><ul>${rows}</ul></nav>`;

const statuses = () => lib.botRows().map((r) => lib.botStatus(r.row));
const one = (inner: string) => {
  document.body.innerHTML = sidebar(bot("James", inner) + bot("Archi", avatar("idle")));
  return statuses()[0];
};

beforeEach(() => {
  document.body.innerHTML = "";
  delete (document.documentElement as unknown as { gdBotWatchV1?: unknown }).gdBotWatchV1;
});

describe("status from sample markup", () => {
  it.each(["thinking", "searching", "loading", "orbit", "sending", "working", "something-new"])(
    "data-grok-state=%s is working",
    (state) => expect(one(avatar(state))).toBe("working"),
  );
  it.each(["idle", "", "neutral", "empty", "sleepy"])("data-grok-state=%j is idle", (state) =>
    expect(one(avatar(state))).toBe("idle"),
  );
  it("reads the corner indicators, whatever their case", () => {
    expect(one(mark("Working"))).toBe("working");
    expect(one(mark("NEEDS YOU"))).toBe("attention");
    expect(one(mark("Needs attention"))).toBe("attention");
    expect(one(mark("2 unread messages"))).toBe("unread");
  });
  it("is unknown with no signal, and ignores the primary-bot star", () => {
    expect(one(avatar())).toBe("unknown");
    expect(one(mark("Primary Bot"))).toBe("unknown");
  });
  it("orders attention, then working, then unread, then idle", () => {
    expect(one(avatar("thinking") + mark("Needs you") + mark("Unread"))).toBe("attention");
    expect(one(avatar("thinking") + mark("Unread"))).toBe("working");
    expect(one(avatar("idle") + mark("Unread"))).toBe("unread");
  });
  it("keeps one row's signals off its neighbours", () => {
    document.body.innerHTML = sidebar(bot("James", avatar("thinking")) + bot("Archi") + bot("CeeBee", mark("Unread")));
    expect(statuses()).toEqual(["working", "unknown", "unread"]);
  });
  it("finds a button-only bot under Bots, and no chat or project", () => {
    document.body.innerHTML =
      sidebar(`<li><button><span data-sidebar-item-label="Solo">Solo</span></button>${avatar("loading")}</li>`) +
      `<nav><button aria-expanded="true">Chats</button><ul><li><a href="/c/abcd1234"><span data-sidebar-item-label="Talk">Talk</span></a></li></ul></nav>`;
    expect(lib.botRows().map((r) => r.key)).toEqual(["Solo"]);
    expect(statuses()).toEqual(["working"]);
  });
});

describe("the watch sample", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const state = () => document.querySelector("[data-grok-state]")!;

  it("reports a change once, and only when a status differs", async () => {
    document.body.innerHTML = sidebar(bot("James", avatar("idle")));
    expect(sample()).toBe("complete|bots");
    expect(sample()).toBe("complete|watch");
    state().setAttribute("data-grok-state", "thinking");
    await settle();
    expect(sample()).toBe("complete|bots");
    // Another mascot state is the same status: nothing to read again.
    state().setAttribute("data-grok-state", "searching");
    await settle();
    expect(sample()).toBe("complete|watch");
  });
  it("installs nothing without bots, and drops the flag when the sidebar goes", () => {
    document.body.innerHTML = "<nav></nav>";
    expect(sample()).toBe("complete");
    document.body.innerHTML = sidebar(bot("James"));
    expect(sample()).toBe("complete|bots");
    document.body.innerHTML = "";
    expect(sample()).toBe("complete");
    expect((document.documentElement as unknown as { gdBotWatchV1?: unknown }).gdBotWatchV1).toBeUndefined();
  });
});

describe("Copy bot row markup", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";
  const opaque = "Ab3".repeat(15);
  const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";

  it("keeps text, hrefs and ids, and strips secrets", () => {
    document.body.innerHTML = sidebar(
      `<li id="row-7" data-x="${"y ".repeat(200)}" data-csrf-token="abc"><a href="/bot/${uuid}?token=hunter2#frag">James</a>
        <!-- ${jwt} --><script>var s=1</script><style>a{}</style>
        <img src="https://assets.grok.com/users/a.png" srcset="x 2x" alt="me@example.com">
        <span style="background:url('data:image/png;base64,AAAA')" data-k="${opaque}">mail me@example.com ${jwt} Bearer abcdefgh12345 sk-abcdefghijklmnop data:text/plain;base64,QUJD</span></li>`,
    );
    const out = lib.sanitizeRow(document.querySelector("li")!);
    for (const gone of ["hunter2", "frag", "eyJ", "me@example.com", "assets.grok.com", "base64", "QUJD", "AAAA", opaque, "<script", "<style", "abcdefgh12345", "sk-abc", '"abc"'])
      expect(out, gone).not.toContain(gone);
    for (const kept of ["James", `/bot/${uuid}`, 'id="row-7"', "[email]", "[token]", "data:[removed]"]) expect(out).toContain(kept);
    expect(out).toContain(`data-x="${"y ".repeat(60)}…"`);
    // The page itself is not touched.
    expect(document.querySelector("img")!.getAttribute("src")).toContain("assets.grok.com");
  });
  it("caps a huge row", () => {
    document.body.innerHTML = sidebar(`<li>${"<p>hello there</p>".repeat(1000)}</li>`);
    expect(lib.sanitizeRow(document.querySelector("li")!).length).toBeLessThanOrEqual(4097);
  });
});

describe("the app side", () => {
  const raw = (entries: unknown[]) => parseInventory(JSON.stringify({ entries }));
  const row = (label: string, status?: string) => ({ index: 0, label, href: "", section: "bots", status });

  it("keeps only known words, on bots", () => {
    expect(raw([row("A", "working"), row("B", "<x>"), { ...row("C", "unread"), section: "chats" }]).map((e) => e.status)).toEqual([
      "working",
      "unknown",
      undefined,
    ]);
  });
  it("takes status from the latest read only, and leaves the roster alone", () => {
    const before = raw([row("A", "working"), row("B", "unread")]);
    expect(applyBotStatus(before, raw([row("A", "working"), row("B", "unread")]))).toBe(before);
    const after = applyBotStatus(before, raw([row("B", "attention"), row("New", "idle")]));
    expect(after.map((e) => [e.label, e.status])).toEqual([["A", undefined], ["B", "attention"]]);
    expect(applyBotStatus(before, []).some((e: InventoryEntry) => "status" in e)).toBe(false);
  });
  it("shows nothing for idle or unknown", () => {
    const view = {
      status: "ok" as const, source: "api" as const, reason: "", httpStatus: 0, items: [], groups: [], nextPageToken: "",
      pinned: [], projects: [],
      entries: raw([row("A", "working"), row("B", "attention"), row("C", "unread"), row("D", "idle"), row("E")]),
    };
    expect(composeSidebar(emptyStore(), view, "").bots!.map((b) => b.status)).toEqual(["working", "attention", "unread", undefined, undefined]);
  });
});
