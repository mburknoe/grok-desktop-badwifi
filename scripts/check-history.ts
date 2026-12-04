// Pure checks for history parsing and sidebar composition.
// Run: node --experimental-strip-types scripts/check-history.ts
import assert from "node:assert/strict";
import { composeSidebar, historyPhase, listRequestWord, parseHistoryPayload, parseInventory, parseProbe } from "../src/lib/history/model.ts";
import { emptyStore, type OrgStore } from "../src/lib/org/model.ts";
import { buildRows, defaultFlags, targetOf } from "../src/lib/sidebarNav.ts";

const hostile = JSON.stringify({
  status: "ok",
  source: "api",
  cookie: "secret",
  authorization: "nope",
  conversations: [
    {
      id: "abcd1234",
      title: "Hello <b>there</b>",
      starred: true,
      createTime: "2026-12-03T00:00:00Z",
      modifyTime: "2026-12-03T01:00:00Z",
      workspaceIds: ["ws1", "nope id", "ws1"],
      cookie: "secret",
    },
    { id: "short", title: "Drop me" },
    { id: "efgh5678", title: "Second", starred: false, workspaceIds: ["proj_1"] },
  ],
  groups: [
    { id: "today", label: "Today", ids: ["abcd1234", "short"] },
    { id: "yesterday", label: "Yesterday", ids: ["efgh5678"] },
  ],
  nextPageToken: "tok_1",
});
const parsed = parseHistoryPayload(hostile);
assert.equal(parsed.status, "ok");
assert.equal(parsed.items.length, 2);
assert.equal(parsed.items[0]?.title, "Hello <b>there</b>");
assert.equal(JSON.stringify(parsed).includes("secret"), false);
assert.equal(JSON.stringify(parsed).includes("nope"), false);
assert.deepEqual(parsed.items[0]?.workspaceIds, ["ws1"]);
assert.deepEqual(parsed.items[1]?.workspaceIds, ["proj_1"]);
assert.equal(parsed.groups[0]?.ids.length, 1);
assert.equal(parsed.nextPageToken, "tok_1");
assert.equal(parsed.reason, "");
assert.equal(parsed.httpStatus, 0);
assert.equal(parseHistoryPayload("not json").status, "unavailable");
const httpFail = parseHistoryPayload(JSON.stringify({ status: "unavailable", source: "none", reason: "http", httpStatus: 401, conversations: [], groups: [] }));
assert.equal(httpFail.reason, "http");
assert.equal(httpFail.httpStatus, 401);
assert.equal(historyPhase(httpFail), "http 401");
assert.equal(listRequestWord(httpFail), "http");
const junk = parseHistoryPayload(JSON.stringify({ status: "unavailable", reason: "cookie=secret", httpStatus: 401, title: "Secret chat" }));
assert.equal(junk.reason, "");
assert.equal(junk.httpStatus, 0);
assert.equal(JSON.stringify(junk).includes("Secret"), false);
const probed = parseProbe(JSON.stringify({ status: "ok", paths: ["/rest/app-chat/conversations", "/rest/../secret", "https://grok.com/rest/x"], conversations: false, cookie: "nope" }));
assert.equal(probed.conversations, true);
assert.deepEqual(probed.paths, ["/rest/app-chat/conversations"]);
assert.equal(JSON.stringify(probed).includes("nope"), false);

const inventory = parseInventory(
  JSON.stringify({
    entries: [
      { index: 0, label: "New chat", href: "https://grok.com/" },
      { index: 1, label: "Search" },
      { index: 2, label: "Projects", href: "https://grok.com/project" },
      { index: 3, label: "Workspaces", href: "https://grok.com/project" },
      { index: 4, label: "Library", href: "https://grok.com/library" },
      { index: 5, label: "Imagine", href: "" },
      { index: 6, label: "Old chat", href: "https://grok.com/c/abcd1234" },
      { index: 99, label: "Too far" },
    ],
  }),
);
assert.equal(inventory.length, 7);

const store: OrgStore = {
  ...emptyStore(),
  hiddenChats: ["efgh5678"],
  items: [
    {
      id: "abcd1234",
      kind: "chat",
      title: "Hello <b>there</b>",
      customTitle: "Pinned hello",
      url: "https://grok.com/c/abcd1234",
      pinned: true,
      lastOpened: "2026-12-03T01:00:00.000Z",
    },
  ],
};
const view = {
  ...parsed,
  entries: inventory,
};
const local = composeSidebar(store, view, "");
assert.equal(local.pinned.length, 1);
assert.equal(local.pinned[0]?.title, "Pinned hello");
assert.equal(local.pinned[0]?.starred, true);
assert.equal(local.history.find((group) => group.id === "today")?.items.length, 0);
assert.equal(local.history.find((group) => group.id === "yesterday")?.items.length, 0);
assert.equal(local.recent.length, 0);
assert.equal(local.others.some((link) => link.label === "New chat"), false);
assert.equal(local.others.some((link) => link.label === "Workspaces"), false);
assert.equal(local.others.some((link) => link.label === "Old chat"), false);
assert.equal(local.others.some((link) => link.label === "Imagine"), true);
assert.equal(local.nav.find((link) => link.id === "library")?.url, "https://grok.com/library");
assert.equal(local.nav.find((link) => link.id === "files")?.url, undefined);
assert.equal(local.top.find((link) => link.id === "new-chat")?.url, "https://grok.com/");

const bodyHit = composeSidebar(
  emptyStore(),
  {
    status: "ok",
    source: "api",
    items: [{ id: "zzzz9999", title: "Unrelated", starred: false, createTime: "", modifyTime: "", workspaceIds: [] }],
    groups: [{ id: "today", label: "Today", ids: ["zzzz9999"] }],
    nextPageToken: "",
    entries: [],
  },
  "needle",
);
assert.equal(bodyHit.history[0]?.items.length, 1);
assert.equal(bodyHit.history[0]?.items[0]?.title, "Unrelated");

const domFiltered = composeSidebar(
  emptyStore(),
  {
    status: "ok",
    source: "dom",
    items: [
      { id: "zzzz9999", title: "Unrelated", starred: false, createTime: "", modifyTime: "", workspaceIds: [] },
      { id: "needle99", title: "Needle", starred: false, createTime: "", modifyTime: "", workspaceIds: [] },
    ],
    groups: [{ id: "today", label: "Today", ids: ["zzzz9999", "needle99"] }],
    nextPageToken: "",
    entries: [],
  },
  "needle",
);
assert.equal(domFiltered.history[0]?.items.length, 1);
assert.equal(domFiltered.history[0]?.items[0]?.id, "needle99");

const rows = buildRows(local, defaultFlags());
assert.equal(targetOf(rows.find((row) => row.key === "link:files")!).type, "show-grok");
assert.equal(targetOf(rows.find((row) => row.key === "entry:i5")!).type, "grok-click");
assert.equal(rows.find((row) => row.key === "i:abcd1234")?.label, "Pinned hello");

console.log("check-history: ok");
