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
} from "../src/lib/shortcuts.ts";
import { buildRows, move } from "../src/lib/sidebarNav.ts";

assert.equal(defaultsConflictFree(), true);
assert.equal(parseChord("ctrl+shift+b"), "Ctrl+Shift+B");
assert.equal(parseChord("Ctrl+,"), "Ctrl+,");
assert.equal(parseChord("esc"), "Escape");
assert.equal(parseChord("Ctrl+C"), "Ctrl+C");
assert.equal(isReservedTyping("Ctrl+C"), true);
assert.equal(isReservedTyping("Ctrl+Shift+C"), true);
assert.equal(isReservedTyping("Shift+Enter"), true);
assert.equal(isReservedTyping("b"), true);
assert.equal(isReservedTyping("Escape"), false);
assert.equal(isReservedTyping("Ctrl+Shift+B"), false);
assert.equal(isReservedTyping("Ctrl+Enter"), false);

assert.deepEqual(chips("Escape"), ["Esc"]);
assert.deepEqual(chips("Ctrl+Shift+B"), ["Ctrl", "Shift", "B"]);
assert.deepEqual(chips("Meta+K"), ["Super", "K"]);

const typed = chordFromKeyboard({ key: "b", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false });
assert.equal(typed, "Ctrl+Shift+B");
assert.equal(chordFromKeyboard({ key: "Shift", ctrlKey: false, altKey: false, shiftKey: true, metaKey: false }), null);

const clash = conflictLabel("view.chat", "Ctrl+B", {});
assert.equal(clash, "Already used by Toggle sidebar.");
assert.equal(conflictLabel("view.chat", "Ctrl+C", {}), "That combination is reserved for typing.");
assert.equal(conflictLabel("sidebar.toggle", "Ctrl+Shift+K", {}), null);

const moved = resolve({ "sidebar.toggle": "Ctrl+Shift+K", "nope.nope": "Ctrl+1", "view.chat": "not a chord" });
assert.equal(moved.effective["sidebar.toggle"], "Ctrl+Shift+K");
assert.equal(moved.effective["view.chat"], "Ctrl+1");
assert.equal(moved.saved["nope.nope"], undefined);
assert.ok(nativeCapture(moved.effective).includes("Escape"));
assert.ok(!nativeCapture(moved.effective).includes("Enter"));
assert.ok(!nativeCapture(moved.effective).includes("ArrowDown"));

const sessions = [{ id: "a", title: "One" }];
const open = { chatsOpen: true, terminalOpen: true };
let place = { flags: open, index: 0 };
place = move(sessions, place, "down");
assert.equal(buildRows(sessions, place.flags)[place.index].key, "chat");
place = move(sessions, place, "down");
assert.equal(buildRows(sessions, place.flags)[place.index].key, "terminal");
place = move(sessions, place, "down");
assert.equal(buildRows(sessions, place.flags)[place.index].key, "new");
place = move(sessions, place, "down");
assert.equal(buildRows(sessions, place.flags)[place.index].key, "s:a");
const top = buildRows(sessions, place.flags).length - 1;
place = move(sessions, place, "down");
assert.equal(place.index, top);

place = move(sessions, place, "left");
assert.equal(place.flags.terminalOpen, false);
assert.equal(buildRows(sessions, place.flags)[place.index].key, "terminal");

place = { flags: { chatsOpen: false, terminalOpen: true }, index: 0 };
place = move(sessions, place, "right");
assert.equal(place.flags.chatsOpen, true);
assert.equal(buildRows(sessions, place.flags)[place.index].key, "chat");

place = { flags: open, index: 0 };
place = move(sessions, place, "up");
assert.equal(place.index, 0);

console.log("check-shortcuts: ok");
