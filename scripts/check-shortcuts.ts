// Pure checks for shortcut parsing and sidebar movement. Run: node --experimental-strip-types scripts/check-shortcuts.ts
import assert from "node:assert/strict";
import {
  conflictLabel,
  defaultsConflictFree,
  isReservedTyping,
  nativeCapture,
  parseChord,
  resolve,
  chordFromKeyboard,
  chips,
  textFieldDispatch,
} from "../src/lib/shortcuts.ts";
import { buildRows, defaultFlags, move, stepChat, targetOf } from "../src/lib/sidebarNav.ts";

assert.equal(defaultsConflictFree(), true);
// F-061: Ctrl+K is the command palette, where local search lives. F-079: Ctrl+Shift+K opens grok.com's own search.
const stock = resolve(null).effective;
assert.equal(stock["palette.open"], "Ctrl+K");
assert.equal(stock["chat.searchGrok"], "Ctrl+Shift+K");
assert.equal("chat.search" in stock, false);
assert.equal(new Set(Object.values(stock).filter(Boolean)).size, Object.values(stock).filter(Boolean).length);
// Keys saved before the palette existed survive, including one that had taken Ctrl+K.
const kept = resolve({ "chat.searchGrok": "Ctrl+Shift+F", "theme.cycle": "Ctrl+K" });
assert.equal(kept.effective["chat.searchGrok"], "Ctrl+Shift+F");
assert.equal(kept.effective["theme.cycle"], "Ctrl+K");
assert.equal(kept.effective["palette.open"], "");
assert.equal(resolve({ "chat.searchGrok": "Ctrl+Shift+F" }).effective["palette.open"], "Ctrl+K");
assert.equal(conflictLabel("theme.cycle", "Ctrl+K", {}), "Already used by Open command palette.");
assert.equal(parseChord("ctrl+shift+b"), "Ctrl+Shift+B");
assert.equal(parseChord("Ctrl+,"), "Ctrl+,");
assert.equal(parseChord("esc"), "Escape");
assert.equal(parseChord("Ctrl+C"), "Ctrl+C");
assert.equal(isReservedTyping("Ctrl+C"), true);
assert.equal(isReservedTyping("Ctrl+Shift+C"), false);
assert.equal(isReservedTyping("Ctrl+Shift+V"), true);
assert.equal(isReservedTyping("/"), true);
assert.equal(isReservedTyping("Shift+;"), true);
assert.equal(parseChord("ctrl+shift+;"), "Ctrl+Shift+;");
assert.equal(parseChord("Ctrl+-"), "Ctrl+-");
assert.equal(parseChord("ctrl+slash"), "Ctrl+/");
assert.equal(chordFromKeyboard({ key: ":", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false }), "Ctrl+Shift+;");
assert.equal(chordFromKeyboard({ key: "?", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false }), "Ctrl+Shift+/");
assert.equal(chordFromKeyboard({ key: "/", ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }), "Ctrl+/");
assert.equal(chordFromKeyboard({ key: "=", ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }), "Ctrl+=");
assert.equal(chordFromKeyboard({ key: "-", ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }), "Ctrl+-");
assert.equal(chordFromKeyboard({ key: "F5", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }), "F5");
assert.equal(textFieldDispatch("F5", false), "run");
assert.equal(textFieldDispatch("Shift+Escape", false), "run");
assert.equal(isReservedTyping("Shift+Enter"), true);
assert.equal(isReservedTyping("b"), true);
assert.equal(isReservedTyping("Escape"), false);
assert.equal(isReservedTyping("Ctrl+Shift+B"), false);
assert.equal(isReservedTyping("Ctrl+Enter"), false);

assert.equal(textFieldDispatch("Escape", false), "run");
assert.equal(textFieldDispatch("Escape", true), "skip");
assert.equal(textFieldDispatch("Ctrl+1", false), "run");
assert.equal(textFieldDispatch("Ctrl+B", false), "run");
assert.equal(textFieldDispatch("Ctrl+,", false), "run");
assert.equal(textFieldDispatch("Alt+1", false), "run");
assert.equal(textFieldDispatch("Ctrl+A", false), "skip");
assert.equal(textFieldDispatch("Ctrl+C", false), "skip");
assert.equal(textFieldDispatch("Ctrl+V", false), "skip");
assert.equal(textFieldDispatch("Ctrl+X", false), "skip");
assert.equal(textFieldDispatch("Ctrl+Z", false), "skip");
assert.equal(textFieldDispatch("Ctrl+Shift+Z", false), "skip");
assert.equal(textFieldDispatch("ArrowDown", false), "skip");
assert.equal(textFieldDispatch("Enter", false), "skip");
assert.equal(textFieldDispatch("Tab", false), "skip");
assert.equal(textFieldDispatch("b", false), "skip");

assert.deepEqual(chips("Escape"), ["Esc"]);
assert.deepEqual(chips("Ctrl+Shift+B"), ["Ctrl", "Shift", "B"]);
assert.deepEqual(chips("Meta+K"), ["Super", "K"]);

const typed = chordFromKeyboard({ key: "b", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false });
assert.equal(typed, "Ctrl+Shift+B");
assert.equal(chordFromKeyboard({ key: "Shift", ctrlKey: false, altKey: false, shiftKey: true, metaKey: false }), null);

const clash = conflictLabel("view.chat", "Ctrl+B", {});
assert.equal(clash, "Already used by Toggle sidebar.");
assert.equal(conflictLabel("view.chat", "Ctrl+C", {}), "That combination is reserved for typing.");
assert.equal(conflictLabel("sidebar.toggle", "Ctrl+Shift+J", {}), null);

const moved = resolve({ "sidebar.toggle": "Ctrl+Shift+J", "nope.nope": "Ctrl+1", "view.chat": "not a chord" });
assert.equal(moved.effective["sidebar.toggle"], "Ctrl+Shift+J");
assert.equal(moved.effective["view.chat"], "Ctrl+1");
assert.equal(moved.saved["nope.nope"], undefined);
assert.ok(nativeCapture(moved.effective).includes("Escape"));
// Ctrl+N starts a new chat. It is captured from the grok.com pane (so the page never opens a window) and runs from text fields.
assert.equal(moved.effective["chat.new"], "Ctrl+N");
for (const chord of ["Ctrl+K", "Ctrl+Shift+K", "Ctrl+/", "Alt+ArrowUp", "Alt+ArrowDown", "Shift+Escape", "Ctrl+F", "Ctrl+R", "F5", "Ctrl+Shift+C", "Ctrl+Shift+;", "Ctrl+=", "Ctrl+-", "Ctrl+0"]) {
  assert.ok(nativeCapture(moved.effective).includes(chord), chord);
}
assert.ok(nativeCapture(moved.effective).includes("Ctrl+N"));
assert.equal(textFieldDispatch("Ctrl+N", false), "run");
assert.equal(isReservedTyping("Ctrl+N"), false);
assert.ok(!nativeCapture(moved.effective).includes("Enter"));
assert.ok(!nativeCapture(moved.effective).includes("ArrowDown"));

const empty = { pinned: [], folders: [], recent: [] };
const open = defaultFlags();
let place = { flags: open, index: 0 };
place = move(empty, place, "down");
assert.equal(buildRows(empty, place.flags)[place.index].key, "terminal");
place = move(empty, place, "down");
assert.equal(buildRows(empty, place.flags)[place.index].key, "new");
const top = buildRows(empty, place.flags).length - 1;
place = move(empty, place, "down");
assert.equal(place.index, top);

place = move(empty, place, "left");
assert.equal(place.flags.terminalOpen, false);
assert.equal(buildRows(empty, place.flags)[place.index].key, "terminal");

place = { flags: { ...open, chatsOpen: false }, index: 0 };
place = move(empty, place, "right");
assert.equal(place.flags.chatsOpen, true);
assert.equal(buildRows(empty, place.flags)[place.index].key, "chats");

place = { flags: open, index: 0 };
place = move(empty, place, "up");
assert.equal(place.index, 0);

const model = {
  pinned: [{ id: "p1", title: "Pin", kind: "chat" as const, url: "https://grok.com/c/abc" }],
  folders: [{ id: "f1", name: "Work", collapsed: false, items: [{ id: "t1", title: "Term", kind: "terminal" as const }] }],
  recent: [{ id: "r1", title: "Recent", kind: "chat" as const, url: "https://grok.com/c/def" }],
};
const keys = buildRows(model, open).map((row) => row.key);
assert.deepEqual(keys, ["chats", "i:p1", "f:f1", "i:t1", "recent", "i:r1", "terminal", "new"]);
assert.equal(buildRows(model, open).some((row) => row.kind === "chat"), false);
assert.equal(targetOf(buildRows(model, open)[keys.indexOf("i:p1")]).type, "chat-item");
assert.equal(targetOf(buildRows(model, open)[keys.indexOf("i:t1")]).type, "session");
assert.equal(targetOf(buildRows(model, open)[keys.indexOf("new")]).type, "new");

place = { flags: open, index: keys.indexOf("i:t1") };
place = move(model, place, "left");
assert.equal(place.folderToggle?.id, "f1");
assert.equal(place.folderToggle?.collapsed, true);
const collapsed = { ...model, folders: [{ ...model.folders[0], collapsed: true }] };
assert.equal(buildRows(collapsed, place.flags)[place.index].key, "f:f1");
assert.equal(buildRows(collapsed, place.flags).some((row) => row.key === "i:t1"), false);

place = move(collapsed, place, "right");
assert.equal(place.folderToggle?.collapsed, false);
assert.equal(buildRows(model, place.flags)[place.index].key, "i:t1");

place = { flags: open, index: keys.indexOf("i:p1") };
place = move(model, place, "left");
assert.equal(place.flags.chatsOpen, false);
assert.equal(buildRows(model, place.flags)[place.index].key, "chats");

const extended = {
  pinned: [],
  folders: [],
  recent: [],
  top: [{ id: "new-chat", label: "New chat", url: "https://grok.com/" }],
  history: [
    {
      id: "today",
      label: "Today",
      items: [{ id: "abcd1234", title: "Hello", kind: "chat" as const, url: "https://grok.com/c/abcd1234", starred: true }],
    },
  ],
  nav: [{ id: "projects", label: "Projects", url: "https://grok.com/project" }],
  others: [{ id: "i0", label: "Imagine" }],
  account: [{ id: "settings", label: "Settings", clickIndex: 3 }],
};
const extRows = buildRows(extended, open);
const extKeys = extRows.map((row) => row.key);
assert.ok(extKeys.includes("link:new-chat"));
assert.ok(!extKeys.includes("search"));
// F-055: date group labels are no longer rows in Chats.
assert.ok(!extKeys.includes("h:today"));
assert.ok(extKeys.includes("i:abcd1234"));
assert.ok(extKeys.includes("link:projects"));
assert.ok(extKeys.includes("other"));
assert.ok(extKeys.includes("entry:i0"));
assert.ok(extKeys.includes("account"));
assert.ok(extKeys.includes("link:settings"));
const today = extRows.find((row) => row.key === "i:abcd1234");
assert.equal(today?.starred, true);
assert.equal(targetOf(today!).type, "chat-item");
assert.equal(targetOf(extRows.find((row) => row.key === "link:settings")!).type, "grok-click");
assert.equal(targetOf(extRows.find((row) => row.key === "entry:i0")!).type, "show-grok");
assert.equal(targetOf(extRows.find((row) => row.key === "link:projects")!).type, "grok-url");
place = { flags: open, index: extKeys.indexOf("i:abcd1234") };
place = move(extended, place, "left");
// F-055: no date group labels, so Left from a history chat moves to the Chats header; the chat stays listed.
assert.equal(buildRows(extended, place.flags)[place.index].key, "chats");
assert.equal(buildRows(extended, place.flags).some((row) => row.key === "i:abcd1234"), true);



// Alt+Up / Alt+Down walk the sidebar's grok.com chats in order.
{
  const row = (key: string, url: string) => ({ key, kind: "item" as const, section: "chats" as const, depth: 1 as const, label: key, itemKind: "chat" as const, itemId: key, url });
  const rows = [
    { key: "link:new-chat", kind: "link" as const, section: "chats" as const, depth: 0 as const, label: "New chat", url: "https://grok.com/" },
    row("a", "https://grok.com/c/aaaaaaaa"),
    row("b", "https://grok.com/c/bbbbbbbb"),
    row("a2", "https://grok.com/c/aaaaaaaa"),
    row("c", "https://grok.com/c/cccccccc"),
  ];
  const urlOf = (target: ReturnType<typeof stepChat>) => (target && "url" in target ? target.url : null);
  assert.equal(urlOf(stepChat(rows, "https://grok.com/c/bbbbbbbb", 1)), "https://grok.com/c/cccccccc");
  assert.equal(urlOf(stepChat(rows, "https://grok.com/c/bbbbbbbb", -1)), "https://grok.com/c/aaaaaaaa");
  assert.equal(stepChat(rows, "https://grok.com/c/cccccccc", 1), null);
  assert.equal(stepChat(rows, "https://grok.com/c/aaaaaaaa", -1), null);
  assert.equal(urlOf(stepChat(rows, "", 1)), "https://grok.com/c/aaaaaaaa");
  assert.equal(stepChat([], "", 1), null);
}

console.log("check-shortcuts: ok");
