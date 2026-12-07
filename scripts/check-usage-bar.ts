import assert from "node:assert/strict";
import { formatAccount, formatSession, limitUsedUp, normalizeAccount, type AccountUsage } from "../src/lib/usage/format.ts";
import { usageModeFrom, usageVariant } from "../src/lib/usage/prefs.ts";
import { presentTool } from "../src/lib/terminal/toolCard.ts";
import { toSegmented } from "../src/lib/usage/segments.ts";
import { initialsOf, normalizeIdentity } from "../src/lib/usage/identity.ts";

const week: AccountUsage = {
  state: "ok",
  used: 37.5,
  limit: 100,
  remaining: 62.5,
  resetAt: "2026-12-08T00:00:00Z",
};
assert.match(formatAccount(week), /^37\.5 \/ 100 · resets \d+ Dec$/);
assert.equal(formatAccount({ state: "ok", used: 0, limit: 100, remaining: 100, resetAt: null }), "0 / 100");
assert.equal(formatAccount({ state: "unavailable", used: null, limit: null, remaining: null, resetAt: null }), "unavailable");
assert.equal(formatAccount({ state: "not signed in", used: null, limit: null, remaining: null, resetAt: null }), "not signed in");
assert.equal(formatAccount({ state: "ok", used: null, limit: null, remaining: null, resetAt: null }), "unavailable");
assert.equal(limitUsedUp(week), false);
assert.equal(limitUsedUp({ state: "ok", used: 100, limit: 100, remaining: 0, resetAt: null }), true);
assert.equal(limitUsedUp({ state: "ok", used: 101, limit: 100, remaining: null, resetAt: null }), true);
assert.equal(limitUsedUp({ state: "unavailable", used: null, limit: null, remaining: null, resetAt: null }), false);

assert.equal(formatSession(null), null);
assert.equal(
  formatSession({
    inputTokens: 10,
    outputTokens: 2,
    totalTokens: 12,
    cachedReadTokens: null,
    reasoningTokens: null,
    costUsdTicks: null,
    used: null,
    size: null,
    updatedAt: "t",
    sessionId: "s",
  }),
  "session 10 in · 2 out",
);
assert.equal(
  formatSession({
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    cachedReadTokens: null,
    reasoningTokens: null,
    costUsdTicks: null,
    used: null,
    size: null,
    updatedAt: "t",
    sessionId: "s",
  }),
  null,
);

assert.equal(usageModeFrom(null, null), "bar");
assert.equal(usageModeFrom(null, "1"), "bar");
assert.equal(usageModeFrom(null, "0"), "off");
assert.equal(usageModeFrom(null, "false"), "off");
assert.equal(usageModeFrom("ring", "0"), "ring");
assert.equal(usageModeFrom("nonsense", null), "bar");
assert.equal(usageVariant("bar", false), "bar");
assert.equal(usageVariant("bar", true), "ring");
assert.equal(usageVariant("pill", true), "pill");
assert.equal(usageVariant("ring", false), "ring");
assert.equal(usageVariant("off", true), null);

assert.deepEqual(normalizeAccount({ state: "ok", used: 4, limit: 100, remaining: 96, resetAt: "2026-12-08T00:00:00Z" }).used, 4);
assert.equal(normalizeAccount({ state: "ok" }).state, "unavailable");
assert.equal(normalizeAccount({ state: "ok", used: 1, resetAt: "fake-token-SENTINEL-do-not-leak" }).resetAt, null);
assert.equal(normalizeAccount(null).state, "unavailable");

const command = presentTool({
  id: "1",
  title: "Execute `echo hi`",
  status: "completed",
  kind: "execute",
  detail: "echo hi",
  output: "hi\n",
});
assert.equal(command.summary, "echo hi");
assert.equal(command.status, "done");
assert.equal(command.body, "hi");
assert.equal(command.body.includes("{"), false);

const edit = presentTool({
  id: "2",
  title: "Edit file",
  status: "completed",
  kind: "edit",
  detail: "src/main.rs",
  output: "updated src/main.rs",
});
assert.equal(edit.summary, "src/main.rs");
assert.equal(edit.status, "done");
assert.match(edit.body, /updated src\/main.rs/);

const diff = presentTool({
  id: "3",
  title: "Tool",
  status: "in_progress",
  kind: "edit",
  detail: JSON.stringify({ path: "a.rs", old_string: "let x = 1", new_string: "let x = 2" }),
  output: "",
});
assert.equal(diff.title, "edit");
assert.equal(diff.summary, "a.rs");
assert.equal(diff.status, "running");
assert.match(diff.body, /^- let x = 1/m);
assert.match(diff.body, /^\+ let x = 2/m);

const unknown = presentTool({
  id: "4",
  title: "mystery",
  status: "failed",
  kind: "",
  detail: JSON.stringify({ weird: true, n: 1 }),
  output: "",
});
assert.equal(unknown.summary, "");
assert.equal(unknown.status, "failed");
assert.equal(unknown.body, '{"weird":true,"n":1}');

const broken = presentTool({
  id: "5",
  title: "",
  status: "",
  kind: "",
  detail: "{not-json",
  output: "",
});
assert.equal(broken.title, "Tool");
assert.equal(broken.status, "running");
assert.equal(broken.body, "{not-json");

// F-032: an unrecognised product carries grok.com's own name; free text is dropped.
const named = normalizeAccount({
  state: "ok", used: 100, limit: 100, remaining: 0, resetAt: null,
  breakdown: [
    { product: "build", percent: 41 },
    { product: "other", name: "Grok Voice", percent: 50 },
    { product: "other", name: "<b>x</b>", percent: 9 },
  ],
});
const bar = toSegmented(named);
assert.ok(bar);
assert.deepEqual(bar.segments.map((s) => s.label), ["Grok Build", "Grok Voice", "Other"]);

assert.deepEqual(normalizeIdentity({ name: " Ada\u0007 Lovelace ", email: "ada@example.com", token: "x" }), { name: "Ada Lovelace", email: "ada@example.com" });
assert.deepEqual(normalizeIdentity({ name: 3, email: "<x>" }), { name: "", email: "" });
assert.equal(initialsOf("Michael Burk"), "MB");
assert.equal(initialsOf(""), "");

console.log("usage bar checks ok");
