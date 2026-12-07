import assert from "node:assert/strict";
import {
  canonicalConversationUrl,
  createFolder,
  deleteFolder,
  displayTitle,
  forgetItem,
  groupItems,
  moveToFolder,
  noteChatVisit,
  parseStoreJson,
  renameItem,
  serializeStore,
  setItemColor,
  setPinned,
  syncTerminal,
  chatTitle,
  isPlaceholderTitle,
} from "../src/lib/org/model.ts";

const chatUrl = "https://grok.com/c/59d01701-c1f2-4abc-8def-0123456789ab";
const leaked = canonicalConversationUrl(`${chatUrl}?sso=secret&token=abc#frag`);
assert.ok(leaked);
assert.equal(leaked.url, chatUrl);
// F-032: no stand-in "Chat <id>" title. A chat without a title reads "New chat".
assert.equal(leaked.fallbackTitle, "");
assert.equal(isPlaceholderTitle("Chat 59d01701"), true);
assert.equal(isPlaceholderTitle("Chat about cats"), false);
const stale = { id: "59d01701-c1f2-4abc-8def-0123456789ab", kind: "chat" as const, title: "Chat 59d01701", url: chatUrl, pinned: false };
assert.equal(displayTitle(stale), "New chat");
assert.equal(chatTitle(stale, "Dodge Ram antifreeze"), "Dodge Ram antifreeze");
assert.equal(chatTitle({ ...stale, customTitle: "Mine" }, "Dodge Ram antifreeze"), "Mine");
assert.equal(chatTitle(undefined, ""), "New chat");
assert.equal(JSON.stringify(leaked).includes("secret"), false);

assert.equal(canonicalConversationUrl("https://grok.com/"), null);
assert.equal(canonicalConversationUrl("https://grok.com/chat"), null);
assert.equal(canonicalConversationUrl("https://grok.com/share/abcdefgh"), null);
assert.equal(canonicalConversationUrl("https://accounts.x.ai/sign-in"), null);
assert.equal(canonicalConversationUrl("https://auth.grok.com/c/abcdefgh"), null);
assert.equal(canonicalConversationUrl("https://evilgrok.com/c/abcdefgh"), null);
assert.equal(canonicalConversationUrl("http://grok.com/c/abcdefgh"), null);
assert.equal(canonicalConversationUrl("https://grok.com/chat/abcdefgh")?.url, "https://grok.com/chat/abcdefgh");

const now = "2026-12-02T00:00:00.000Z";
let store = noteChatVisit({ version: 1, items: [], folders: [], dismissed: [] }, `${chatUrl}?sso=secret`, "Plans | Grok", now);
assert.equal(store.items.length, 1);
assert.equal(store.items[0]?.url, chatUrl);
assert.equal(store.items[0]?.title, "Plans");
assert.equal(serializeStore(store).includes("secret"), false);

store = noteChatVisit(store, chatUrl, null, "2026-12-02T01:00:00.000Z");
assert.equal(store.items.length, 1);
assert.equal(store.items[0]?.title, "Plans");
assert.equal(store.items[0]?.lastOpened, "2026-12-02T01:00:00.000Z");

store = noteChatVisit(store, "https://example.com/c/abcdefgh", "Nope", now);
assert.equal(store.items.length, 1);

store = createFolder(store, "Work", "fld-1");
store = moveToFolder(store, store.items[0]!.id, "fld-1");
store = setPinned(store, store.items[0]!.id, true);
store = setItemColor(store, store.items[0]!.id, "blue");
store = renameItem(store, store.items[0]!.id, "Roadmap");
assert.equal(displayTitle(store.items[0]!), "Roadmap");
store = renameItem(store, store.items[0]!.id, "   ");
assert.equal(store.items[0]?.customTitle, undefined);
assert.equal(displayTitle(store.items[0]!), "Plans");

store = renameItem(store, store.items[0]!.id, "Roadmap");
const groupedPinned = groupItems(store);
assert.equal(groupedPinned.pinned.length, 1);
assert.equal(groupedPinned.folders[0]?.items.length, 0);
assert.equal(groupedPinned.recent.length, 0);

store = setPinned(store, store.items[0]!.id, false);
assert.equal(groupItems(store).folders[0]?.items.length, 1);

const beforeDelete = store.items.length;
store = deleteFolder(store, "fld-1");
assert.equal(store.folders.length, 0);
assert.equal(store.items.length, beforeDelete);
assert.equal(store.items[0]?.folderId, undefined);
assert.equal(store.items[0]?.customTitle, "Roadmap");
assert.equal(groupItems(store).recent.length, 1);

store = syncTerminal(store, [{ id: "term-1", title: "New session" }], now);
store = setPinned(store, "term-1", true);
store = setItemColor(store, "term-1", "green");
store = renameItem(store, "term-1", "Deploy");
store = syncTerminal(store, [{ id: "term-1", title: "Deploy logs" }], now);
const term = store.items.find((item) => item.id === "term-1");
assert.equal(term?.title, "Deploy logs");
assert.equal(term?.customTitle, "Deploy");
assert.equal(term?.pinned, true);
assert.equal(term?.color, "green");
assert.equal(displayTitle(term!), "Deploy");

store = forgetItem(store, "term-1");
assert.equal(store.items.some((item) => item.id === "term-1"), false);
store = syncTerminal(store, [{ id: "term-1", title: "Deploy logs" }], now);
assert.equal(store.items.some((item) => item.id === "term-1"), false);
assert.equal(store.items.some((item) => item.kind === "chat"), true);

const chatId = store.items.find((item) => item.kind === "chat")?.id;
assert.ok(chatId);
const hidden = forgetItem(store, chatId);
assert.equal(hidden.items.some((item) => item.kind === "chat"), false);
assert.deepEqual(hidden.hiddenChats, ["59d01701-c1f2-4abc-8def-0123456789ab"]);
const restored = noteChatVisit(hidden, chatUrl, "Plans", now);
assert.deepEqual(restored.hiddenChats, []);
assert.equal(restored.items.some((item) => item.id === "59d01701-c1f2-4abc-8def-0123456789ab"), true);

const corrupt = parseStoreJson("{");
assert.deepEqual(corrupt, { version: 1, items: [], folders: [], dismissed: [], hiddenChats: [] });

const messy = parseStoreJson(
  JSON.stringify({
    version: 9,
    extra: true,
    items: [
      { id: "ok", kind: "terminal", title: "Keep", pinned: false, lastOpened: now, unexpected: 1 },
      { id: "bad", kind: "chat", title: "Drop", url: "https://evil.example/c/abcdefgh" },
      { kind: "terminal" },
      "nope",
    ],
    folders: [{ id: "f", name: "Kept", collapsed: false, color: "nope" }, { id: "", name: "x" }],
    dismissed: ["term-x", "bad id", 4],
  }),
);
assert.equal(messy.items.length, 1);
assert.equal(messy.items[0]?.id, "ok");
assert.equal(messy.folders.length, 1);
assert.equal(messy.folders[0]?.color, undefined);
assert.deepEqual(messy.dismissed, ["term-x"]);

const round = parseStoreJson(serializeStore(messy));
assert.equal(round.items[0]?.title, "Keep");

console.log("check-org: ok");
