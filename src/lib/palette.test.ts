import { describe, expect, it } from "vitest";
import {
  cleanQuery,
  collectCommands,
  matchCommand,
  matchWord,
  rankCommands,
  registerCommands,
  titleParts,
  RECENT,
  type Command,
} from "./palette";
import { ACTIONS, defaultsConflictFree, nativeCapture, resolve } from "./shortcuts";

const cmd = (id: string, group: string, title: string, extra: Partial<Command> = {}): Command => ({ id, group, title, ...extra });
const ids = (sections: ReturnType<typeof rankCommands>) => sections.map((s) => [s.group, s.hits.map((h) => h.command.id)]);

describe("matcher", () => {
  it("prefers a prefix, then a word start, then mid-word", () => {
    const prefix = matchWord("set", "Settings")!;
    const word = matchWord("set", "Open Settings")!;
    const middle = matchWord("set", "Reset zoom")!;
    expect(prefix.score).toBeGreaterThan(word.score);
    expect(word.score).toBeGreaterThan(middle.score);
    expect(word.marks).toEqual([5, 6, 7]);
  });

  it("matches initials but not letters scattered mid-word", () => {
    expect(matchWord("tsi", "Toggle sidebar")?.marks).toEqual([0, 7, 8]);
    expect(matchWord("oe", "Toggle sidebar")).toBeNull();
    expect(matchWord("xyz", "Toggle sidebar")).toBeNull();
  });

  it("needs every word, in the name or the extra text", () => {
    const command = cmd("a", "Sessions", "Switch to “Fix retry”", { subtitle: "Codex CLI · working" });
    expect(matchCommand(command, "fix codex")).not.toBeNull();
    expect(matchCommand(command, "fix gemini")).toBeNull();
  });

  it("marks the matched letters and ignores a leading >", () => {
    expect(cleanQuery("> sw")).toBe("sw");
    expect(titleParts("Switch", matchWord("sw", "Switch")!.marks)).toEqual([
      { text: "Sw", hit: true },
      { text: "itch", hit: false },
    ]);
  });
});

describe("ranking", () => {
  const list = [
    cmd("action:zoom", "Actions", "Zoom in"),
    cmd("new:codex", "Agent", "New session with Codex CLI"),
    cmd("chat:1", "Chats", "Zebra notes"),
    cmd("session:1", "Sessions", "Switch to “Zip files”", { textMatch: (q) => q === "needle" }),
    cmd("settings:x", "Settings", "Zero thing", { searchOnly: true }),
  ];

  it("keeps groups in a fixed order", () => {
    expect(rankCommands(list, "").map((s) => s.group)).toEqual(["Sessions", "Chats", "Agent", "Actions"]);
    expect(rankCommands(list, "z").map((s) => s.group)).toEqual(["Sessions", "Chats", "Settings", "Actions"]);
  });

  it("puts recently used commands first", () => {
    const idle = rankCommands(list, "", ["action:zoom", "gone"]);
    expect(ids(idle)[0]).toEqual([RECENT, ["action:zoom"]]);
    expect(idle.some((s) => s.group === "Actions")).toBe(false);
    const two = [cmd("a", "Actions", "Zoom in"), cmd("b", "Actions", "Zoom out")];
    expect(ids(rankCommands(two, "zoom", ["b"]))).toEqual([["Actions", ["b", "a"]]]);
  });

  it("finds a session by its transcript", () => {
    expect(ids(rankCommands(list, "needle"))).toEqual([["Sessions", ["session:1"]]]);
  });
});

describe("registry", () => {
  it("merges sync and async providers and survives a failing one", async () => {
    const stops = [
      registerCommands("one", async () => [cmd("a", "Actions", "A")]),
      registerCommands("two", () => [cmd("b", "Actions", "B"), cmd("a", "Actions", "again")]),
      registerCommands("bad", () => {
        throw new Error("no");
      }),
    ];
    const found = await collectCommands();
    expect(found.map((c) => c.id)).toEqual(["a", "b"]);
    stops.forEach((stop) => stop());
    expect(await collectCommands()).toEqual([]);
  });
});

describe("shortcut defaults", () => {
  it("gives Ctrl+K to the palette, not to chat search", () => {
    const { effective } = resolve(null);
    expect(effective["palette.open"]).toBe("Ctrl+K");
    expect(effective["chat.search"]).toBe("");
    expect(nativeCapture(effective)).toContain("Ctrl+K");
    expect(ACTIONS.some((a) => a.id === "chat.search")).toBe(true);
    expect(defaultsConflictFree()).toBe(true);
    const defaults = ACTIONS.map((a) => a.def).filter(Boolean);
    expect(new Set(defaults).size).toBe(defaults.length);
  });

  it("keeps bindings the user saved earlier", () => {
    expect(resolve({ "chat.search": "Ctrl+Shift+F" }).effective["chat.search"]).toBe("Ctrl+Shift+F");
    const taken = resolve({ "theme.cycle": "Ctrl+K", "chat.search": "Ctrl+Shift+F" }).effective;
    expect(taken["theme.cycle"]).toBe("Ctrl+K");
    expect(taken["palette.open"]).toBe("");
  });
});
