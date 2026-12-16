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
import { ACTIONS, defaultsConflictFree, migrateOverrides, nativeCapture, resolve } from "./shortcuts";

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

describe("bots above chats (F-079)", () => {
  const list = [
    cmd("chat:a", "Chats", "Spock review"),
    cmd("chat:b", "Chats", "Archi"),
    cmd("bot:a", "Bots", "Archi Assistant"),
    cmd("bot:b", "Bots", "Spock"),
    cmd("session:1", "Sessions", "Switch to “Spock”"),
  ];

  it("lists the Bots section before Chats, with and without a query", () => {
    expect(rankCommands(list, "").map((s) => s.group)).toEqual(["Sessions", "Bots", "Chats"]);
    expect(rankCommands(list, "spock").map((s) => s.group)).toEqual(["Sessions", "Bots", "Chats"]);
  });

  it("keeps a weak bot match above a strong chat match", () => {
    const weak = [cmd("chat:x", "Chats", "Nova launch plan"), cmd("bot:x", "Bots", "Casino Nova")];
    expect(rankCommands(weak, "nova").map((s) => s.group)).toEqual(["Bots", "Chats"]);
  });

  it("puts an exact chat title first only when no bot has that exact name", () => {
    expect(rankCommands(list, "archi").map((s) => s.group)).toEqual(["Chats", "Bots"]);
    const both = [cmd("chat:s", "Chats", "Spock"), cmd("bot:s", "Bots", "Spock")];
    expect(rankCommands(both, "Spock").map((s) => s.group)).toEqual(["Bots", "Chats"]);
  });

  it("still orders hits inside each section by score", () => {
    const hits = rankCommands([cmd("bot:1", "Bots", "The Spock"), cmd("bot:2", "Bots", "Spock Prime")], "spock");
    expect(hits[0].hits.map((h) => h.command.id)).toEqual(["bot:2", "bot:1"]);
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
  it("gives Ctrl+K to the palette and Ctrl+Shift+K to grok.com's own search", () => {
    const { effective } = resolve(null);
    expect(effective["palette.open"]).toBe("Ctrl+K");
    expect(effective["chat.searchGrok"]).toBe("Ctrl+Shift+K");
    expect(nativeCapture(effective)).toEqual(expect.arrayContaining(["Ctrl+K", "Ctrl+Shift+K"]));
    expect(ACTIONS.some((a) => a.id === "chat.search")).toBe(false);
    expect(defaultsConflictFree()).toBe(true);
    const defaults = ACTIONS.map((a) => a.def).filter(Boolean);
    expect(new Set(defaults).size).toBe(defaults.length);
  });

  it("keeps bindings the user saved earlier", () => {
    expect(resolve({ "chat.searchGrok": "Ctrl+Shift+F" }).effective["chat.searchGrok"]).toBe("Ctrl+Shift+F");
    const taken = resolve({ "theme.cycle": "Ctrl+K", "chat.searchGrok": "Ctrl+Shift+F" }).effective;
    expect(taken["theme.cycle"]).toBe("Ctrl+K");
    expect(taken["palette.open"]).toBe("");
  });
});

describe("shortcut migration (F-079)", () => {
  const old = (saved: Record<string, string>) => migrateOverrides(saved);

  it("drops a key saved for the removed local search, and nothing else", () => {
    const { overrides, changed } = old({ "chat.search": "Ctrl+Shift+F", "theme.cycle": "Ctrl+Shift+Y", "chat.searchGrok": "Ctrl+Alt+K" });
    expect(changed).toBe(true);
    expect(overrides).toEqual({ "theme.cycle": "Ctrl+Shift+Y", "chat.searchGrok": "Ctrl+Alt+K" });
    expect(old({ "theme.cycle": "Ctrl+Shift+Y" }).changed).toBe(false);
    expect(old({}).changed).toBe(false);
  });

  it("leaves no conflict when the removed action held the key native search wants", () => {
    const { overrides } = old({ "chat.search": "Ctrl+Shift+K" });
    const { effective, saved } = resolve(overrides);
    expect(saved).toEqual({});
    expect(effective["chat.searchGrok"]).toBe("Ctrl+Shift+K");
    expect("chat.search" in effective).toBe(false);
  });

  it("keeps a custom key for the native search, which still has the old id", () => {
    const { overrides } = old({ "chat.searchGrok": "Ctrl+Alt+J" });
    const { effective } = resolve(overrides);
    expect(effective["chat.searchGrok"]).toBe("Ctrl+Alt+J");
    expect(Object.values(effective).filter((chord) => chord === "Ctrl+Shift+K")).toEqual([]);
  });

  it("keeps the choice of a user who moved Ctrl+Shift+K to another action", () => {
    const { overrides } = old({ "chat.searchGrok": "Ctrl+Alt+J", "theme.cycle": "Ctrl+Shift+K" });
    const { effective } = resolve(overrides);
    expect(effective["theme.cycle"]).toBe("Ctrl+Shift+K");
    expect(effective["chat.searchGrok"]).toBe("Ctrl+Alt+J");
  });
});
