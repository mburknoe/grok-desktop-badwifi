// Pure checks for history parsing and sidebar composition.
// Run: node --experimental-strip-types scripts/check-history.ts
import assert from "node:assert/strict";
import { accountLinks, avatarSlot, composeSidebar, emptyHistory, mergeHistory, mergeInventory, historyPhase, listRequestWord, parseHistoryPayload, parseInventory, parsePinned, parseProbe, parseProjects, projectSlot } from "../src/lib/history/model.ts";
import { emptyStore, type OrgStore } from "../src/lib/org/model.ts";
import { parseSections } from "../src/lib/sidebarSections.ts";
import { buildRows, defaultFlags, move, RECENT_LIMIT, SECTION_LIMIT, targetOf } from "../src/lib/sidebarNav.ts";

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
      { index: 5, label: "Imagine", href: "", section: "nope" },
      { index: 6, label: "Old chat", href: "https://grok.com/c/abcd1234" },
      { index: 7, label: "Automations" },
      { index: 8, label: "James", section: "bots" },
      { index: 9, label: "Show more", section: "chats" },
      { index: 99, label: "Too far" },
    ],
  }),
);
assert.equal(inventory.length, 10);
assert.equal(inventory.find((entry) => entry.label === "James")?.section, "bots");
assert.equal(inventory.find((entry) => entry.label === "Imagine")?.section, "");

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
assert.equal(local.others.some((link) => link.label === "Imagine"), false);
assert.equal(local.others.some((link) => link.label === "James"), false);
assert.equal(local.others.some((link) => link.label === "Show more"), false);
assert.equal(local.others.some((link) => link.label === "Automations"), true);
assert.equal(local.library?.url, "https://grok.com/library");
assert.equal(local.imagine?.url, "https://grok.com/imagine");
assert.equal(local.nav, undefined);
assert.equal(local.account, undefined);
const menuOut = accountLinks([], false);
assert.equal(menuOut.find((link) => link.id === "files")?.url, undefined);
assert.equal(menuOut.find((link) => link.id === "settings")?.label, "grok.com settings");
assert.equal(menuOut.some((link) => link.id === "sign-out"), false);
assert.equal(accountLinks([], true).some((link) => link.id === "sign-out"), true);
// F-027: Sign in leads the menu while not proven signed in, and is gone once signed in.
assert.equal(menuOut[0].id, "sign-in");
assert.equal(menuOut[0].url, "https://accounts.x.ai/sign-in?redirect=grok-com");
assert.equal(accountLinks([], true).some((link) => link.id === "sign-in"), false);
const pageSignIn = accountLinks(parseInventory(JSON.stringify({ entries: [{ index: 3, label: "Sign in", href: "https://evil.example/", section: "" }] })), false);
assert.equal(pageSignIn[0].url, "https://accounts.x.ai/sign-in?redirect=grok-com");
assert.equal(local.top.find((link) => link.id === "new-chat")?.url, "https://grok.com/");
assert.equal(local.bots?.some((link) => link.label === "James"), true);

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
assert.equal(rows.some((row) => row.key === "link:files"), false);
const filesLink = accountLinks([], false).find((link) => link.id === "files")!;
assert.equal(targetOf({ key: "files", kind: "link", section: "chats", depth: 0, label: filesLink.label }).type, "show-grok");
assert.equal(targetOf(rows.find((row) => row.key === "entry:i7")!).type, "grok-click");
assert.equal(targetOf(rows.find((row) => row.key === "link:imagine")!).type, "grok-url");
assert.equal(targetOf(rows.find((row) => row.key === "bots:i8")!).type, "grok-click");
assert.equal(rows.find((row) => row.key === "i:abcd1234")?.label, "Pinned hello");

const grouped = composeSidebar(
  {
    ...emptyStore(),
    items: [
      {
        id: "pinlocal1",
        kind: "chat",
        title: "Local only",
        url: "https://grok.com/c/pinlocal1",
        pinned: true,
        lastOpened: "2026-12-03T01:00:00.000Z",
      },
      {
        id: "star11111",
        kind: "chat",
        title: "Starred chat",
        customTitle: "Kept title",
        url: "https://grok.com/c/star11111",
        pinned: true,
        lastOpened: "2026-12-03T01:00:00.000Z",
      },
    ],
  },
  {
    status: "ok",
    source: "api",
    reason: "",
    httpStatus: 0,
    items: [
      { id: "star11111", title: "Starred chat", starred: true, createTime: "", modifyTime: "", workspaceIds: [] },
      { id: "bot123456", title: "James", starred: true, createTime: "", modifyTime: "", workspaceIds: [], kind: "bot" },
      { id: "recent111", title: "Recent chat", starred: false, createTime: "", modifyTime: "", workspaceIds: [] },
    ],
    groups: [
      { id: "today", label: "Today", ids: ["star11111", "bot123456", "recent111"] },
    ],
    nextPageToken: "",
    entries: [
      { index: 2, label: "Archi", href: "", section: "bots" },
      { index: 3, label: "CeeBee", href: "", section: "bots" },
    ],
    pinned: [
      { id: "star11111", title: "Starred chat", starred: true, createTime: "", modifyTime: "", workspaceIds: [] },
      { id: "latepin11", title: "Later pin", starred: true, createTime: "", modifyTime: "", workspaceIds: [] },
    ],
    projects: [
      { id: "ws_orange1", name: "Coding", kind: "", lastUseTime: "", icon: "scale", color: "orange" },
      { id: "ws_plain01", name: "Untitled Project", kind: "", lastUseTime: "", icon: "", color: "" },
    ],
  },
  "",
);
assert.deepEqual(
  grouped.pinned.map((item) => item.id),
  ["star11111", "latepin11", "pinlocal1"],
);
assert.equal(grouped.pinned.find((item) => item.id === "star11111")?.title, "Kept title");
assert.equal(grouped.history[0]?.items.map((item) => item.id).join(","), "recent111");
assert.deepEqual(
  grouped.bots?.map((link) => link.label),
  ["James", "Archi", "CeeBee"],
);
assert.equal(grouped.bots?.find((link) => link.label === "James")?.url, "https://grok.com/bot/bot123456");
assert.equal(grouped.bots?.find((link) => link.label === "James")?.avatar, 1);
assert.equal(grouped.bots?.find((link) => link.label === "Archi")?.avatar, 2);
assert.equal(grouped.bots?.find((link) => link.label === "CeeBee")?.avatar, 3);
assert.equal(grouped.projects?.[0]?.url, "https://grok.com/project/ws_orange1");
assert.equal(grouped.projects?.[0]?.avatar, 3);
assert.equal(avatarSlot("James"), avatarSlot("James"));
assert.equal(projectSlot("orange", "Coding"), 3);
assert.equal(JSON.stringify(parsePinned(JSON.stringify({ status: "ok", conversations: [{ id: "latepin11", title: "Later pin", cookie: "secret" }], token: "nope" }))).includes("secret"), false);
assert.equal(parsePinned(JSON.stringify({ status: "ok", conversations: [{ id: "latepin11", title: "Later pin", kind: "bot" }] }))[0]?.kind, "bot");
assert.equal(parsePinned(JSON.stringify({ status: "ok", conversations: [{ id: "latepin11", title: "Later pin", kind: "bot" }] }))[0]?.starred, true);
assert.equal(parseProjects(JSON.stringify({ status: "ok", projects: [{ id: "ws_orange1", name: "Coding", color: "orange", icon: "scale", cookie: "secret", kind: "nope" }] }))[0]?.kind, "");
assert.equal(JSON.stringify(parseProjects(JSON.stringify({ status: "unavailable", projects: [{ id: "ws_orange1", name: "Secret" }] }))).includes("Secret"), false);

const manyRecents = Array.from({ length: 10 }, (_, index) => ({
  id: `recent${index}x`,
  title: `Recent ${index}`,
  kind: "chat" as const,
  url: `https://grok.com/c/recent${index}x`,
}));
const manyBots = Array.from({ length: 6 }, (_, index) => ({ id: `b${index}`, label: `Bot ${index}`, avatar: 1 }));
const manyProjects = Array.from({ length: 6 }, (_, index) => ({ id: `p${index}`, label: `Project ${index}`, url: `https://grok.com/project/p${index}xxxx`, avatar: 3 }));
const longModel = {
  pinned: [0, 1, 2, 3].map((index) => ({
    id: `pin${index}xxxx`,
    title: `Pin ${index}`,
    kind: "chat" as const,
    url: `https://grok.com/c/pin${index}xxxx`,
    starred: true,
  })),
  folders: [],
  recent: [],
  history: [{ id: "today", label: "Today", items: manyRecents }],
  bots: manyBots,
  projects: manyProjects,
};
const shortRows = buildRows(longModel, defaultFlags());
assert.equal(shortRows.filter((row) => row.group === "pinned").length, 4);
assert.equal(shortRows.filter((row) => row.group === "history" && row.kind === "item").length, RECENT_LIMIT);
assert.equal(shortRows.filter((row) => row.kind === "bot").length, SECTION_LIMIT);
assert.equal(shortRows.filter((row) => row.kind === "project").length, SECTION_LIMIT);
assert.equal(shortRows.filter((row) => row.kind === "more").length, 3);
const opened = buildRows(longModel, { ...defaultFlags(), chatsMore: true, botsMore: true, projectsMore: true });
assert.equal(opened.filter((row) => row.group === "history" && row.kind === "item").length, 10);
assert.equal(opened.filter((row) => row.kind === "bot").length, 6);
assert.equal(opened.filter((row) => row.kind === "project").length, 6);
assert.equal(opened.find((row) => row.key === "chats:more")?.label, "Show less");
const moreIndex = shortRows.findIndex((row) => row.key === "chats:more");
const moved = move(longModel, { flags: defaultFlags(), index: moreIndex }, "right");
assert.equal(moved.flags.chatsMore, true);

// Bots, Projects and Chats collapse on their own.
{
  const start = buildRows(longModel, defaultFlags());
  for (const key of ["bots", "projects", "chats"] as const) {
    const index = start.findIndex((row) => row.key === key);
    assert.equal(start[index]?.collapsible, true, key);
    assert.equal(start[index]?.expanded, true, key);
    const closed = move(longModel, { flags: defaultFlags(), index }, "left");
    const rows = buildRows(longModel, closed.flags);
    assert.equal(rows[closed.index]?.key, key);
    assert.equal(rows[closed.index]?.expanded, false, key);
    assert.equal(rows.some((row) => row.parentKey === key), false, key);
    const reopened = move(longModel, closed, "right");
    assert.equal(buildRows(longModel, reopened.flags).some((row) => row.parentKey === key), true, key);
    // Persisted state round-trips.
    assert.equal(parseSections(JSON.stringify(closed.flags))[`${key}Open`], false, key);
  }
  const bot = start.findIndex((row) => row.kind === "bot");
  const fromChild = move(longModel, { flags: defaultFlags(), index: bot }, "left");
  assert.equal(fromChild.flags.botsOpen, false);
  assert.equal(buildRows(longModel, fromChild.flags)[fromChild.index]?.key, "bots");
  const allOpen = { botsOpen: true, projectsOpen: true, chatsOpen: true };
  assert.deepEqual(parseSections(null), allOpen);
  assert.deepEqual(parseSections("not json"), allOpen);
  assert.deepEqual(parseSections("null"), allOpen);
}
// F-033: the sidebar keeps its last good list through page loads and network blips.
{
  const good = { ...emptyHistory(), status: "ok" as const, source: "api" as const, items: [{ id: "abcd1234", title: "Kept", starred: false, createTime: "", modifyTime: "", workspaceIds: [] }] };
  const blip = { status: "unavailable" as const, source: "none" as const, reason: "error", httpStatus: 0, items: [], groups: [], nextPageToken: "" };
  assert.equal(mergeHistory(good, blip, "").items.length, 1);
  assert.equal(mergeHistory(good, blip, "").status, "ok");
  const out = mergeHistory(good, { ...blip, reason: "http", httpStatus: 401 }, "");
  assert.equal(out.items.length, 0);
  assert.equal(out.httpStatus, 401);
  assert.equal(mergeHistory(emptyHistory(), blip, "").status, "unavailable");
  const bot = { index: 1, label: "Archi", href: "https://grok.com/bot/a1", section: "bots" as const };
  const other = { index: 0, label: "Imagine", href: "https://grok.com/imagine", section: "" as const };
  assert.deepEqual(mergeInventory([bot], [other]), [other, bot]);
  assert.deepEqual(mergeInventory([bot, other], []), [bot, other]);
  const bot2 = { ...bot, label: "CeeBee", href: "https://grok.com/bot/b2" };
  assert.deepEqual(mergeInventory([bot], [other, bot2]), [other, bot2]);
}
console.log("check-history: ok");
