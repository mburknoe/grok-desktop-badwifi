import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
import { DEFAULT_CHAT_LAYOUT, READING_WIDTH, chatWidthMode, withChatWidthMode } from "./chatLayout";

describe("chat width mode", () => {
  it("defaults to full width", () => {
    expect(chatWidthMode(DEFAULT_CHAT_LAYOUT)).toBe("full");
  });
  it("maps each choice to the layout prefs and back", () => {
    const reading = withChatWidthMode(DEFAULT_CHAT_LAYOUT, "reading");
    expect(reading).toMatchObject({ fullWidth: true, maxWidth: READING_WIDTH });
    expect(chatWidthMode(reading)).toBe("reading");
    const stock = withChatWidthMode(reading, "stock");
    expect(stock.fullWidth).toBe(false);
    expect(chatWidthMode(stock)).toBe("stock");
    expect(withChatWidthMode(reading, "full")).toMatchObject({ fullWidth: true, maxWidth: null });
  });
  it("keeps a custom max width under full width", () => {
    const custom = { ...DEFAULT_CHAT_LAYOUT, maxWidth: 1400 };
    expect(chatWidthMode(custom)).toBe("full");
    expect(withChatWidthMode(withChatWidthMode(custom, "stock"), "full").maxWidth).toBe(1400);
  });
});
