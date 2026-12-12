import { describe, expect, it } from "vitest";
import { historyHint, historyMessage } from "./model";

const view = (status: "unavailable" | "off_host", reason = "", httpStatus = 0) => ({ status, reason, httpStatus });

describe("historyMessage", () => {
  it("never shows raw codes", () => {
    expect(historyMessage(view("unavailable", "http", 401))).toBe("Sign in to grok.com to see your chats.");
    expect(historyMessage(view("unavailable", "http", 403))).toBe("Sign in to grok.com to see your chats.");
    expect(historyMessage(view("unavailable", "http", 429))).toBe("grok.com is busy. Try again in a moment.");
    expect(historyMessage(view("unavailable", "http", 503))).toBe("grok.com isn't responding right now.");
    expect(historyMessage(view("unavailable", "http", 0))).toBe("Couldn't load your chats.");
    expect(historyMessage(view("off_host"))).toBe("Open grok.com to load your chats.");
    expect(historyMessage(view("unavailable", "request pending"))).toBe("Still loading your chats…");
    expect(historyMessage(view("unavailable", "bad shape"))).toBe("Couldn't load your chats.");
  });
});

import { apiTitle } from "./model";
import { buildRows, defaultFlags } from "../sidebarNav";
import { normalizeAccount, usageMissText } from "../usage/format";

describe("untitled chats", () => {
  it("are named after their start date, as on grok.com", () => {
    expect(apiTitle({ title: "Plan", createTime: "2026-12-06T10:00:00Z" })).toBe("Plan");
    expect(apiTitle({ title: " ", createTime: "2026-12-06T10:00:00Z" })).toMatch(/^Chat on .*2026/);
    expect(apiTitle({ title: "", createTime: "" })).toBe("");
  });
});

describe("terminal sessions", () => {
  it("sit under Terminal, not in Chats › Recent", () => {
    const rows = buildRows(
      { pinned: [], folders: [], recent: [{ id: "t1", title: "", kind: "terminal" }, { id: "c1", title: "Hi", kind: "chat" }] },
      defaultFlags(),
    );
    const term = rows.findIndex((row) => row.key === "terminal");
    const session = rows.findIndex((row) => row.key === "i:t1");
    expect(session).toBeGreaterThan(term);
    expect(rows[session].section).toBe("terminal");
    expect(rows[session].label).toBe("Untitled session");
    expect(rows.findIndex((row) => row.key === "i:c1")).toBeLessThan(term);
  });
});

describe("usage without a figure", () => {
  it("says why in a short line", () => {
    expect(usageMissText(normalizeAccount({ state: "unavailable", reason: "expired" })).short).toBe("grok CLI sign-in expired");
    expect(usageMissText(normalizeAccount({ state: "not signed in", reason: "no-login" })).short).toBe("Run grok login for usage");
    expect(usageMissText(normalizeAccount({ state: "unavailable", reason: "offline" })).short).toBe("Usage offline");
    expect(normalizeAccount({ state: "unavailable", reason: "<script>" }).reason).toBeUndefined();
  });
});

describe("historyHint", () => {
  it("adds a next step and never shows a status code or raw phase", () => {
    const signedOut = "You're signed out of grok.com. Sign in to see your chats.";
    expect(historyHint(view("unavailable", "http", 401))).toBe(signedOut);
    expect(historyHint(view("unavailable", "http", 403))).toBe(signedOut);
    expect(historyHint(view("unavailable", "http", 503))).toBe("grok.com isn't responding right now. Use Retry to try again.");
    expect(historyHint(view("unavailable", "bad shape"))).toBe("Couldn't load your chats. Use Retry to try again.");
    expect(historyHint(view("unavailable", "http", 429))).toBe("grok.com is busy. Try again in a moment.");
    expect(historyHint(view("off_host"))).toBe("Open grok.com to load your chats.");
    expect(historyHint(view("unavailable", "request pending"))).toBe("Still loading your chats…");
  });
});
