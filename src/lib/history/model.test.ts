import { describe, expect, it } from "vitest";
import { historyMessage } from "./model";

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
