import { describe, expect, it } from "vitest";
import { transcriptMatcher, transcriptText } from "./localSearch";
import { composeSidebar, emptyHistory, type HistoryView } from "./history/model";
import { emptyStore } from "./org/model";

describe("Ctrl+K local search", () => {
  it("matches user and agent transcript text, not tool output", () => {
    const blocks = [
      { key: "1", kind: "user" as const, text: "Fix the Rust build" },
      { key: "2", kind: "agent" as const, text: "The linker needs libxdo" },
      { key: "3", kind: "status" as const, text: "secret-ish status" },
    ];
    expect(transcriptText(blocks)).toContain("libxdo");
    expect(transcriptText(blocks)).not.toContain("status");
    const hit = transcriptMatcher([{ id: "t1", blocks }], "LIBXDO");
    expect(hit("t1")).toBe(true);
    expect(hit("t2")).toBe(false);
    expect(transcriptMatcher([{ id: "t1", blocks }], "  ")("t1")).toBe(false);
  });

  it("filters an API list by title only in local mode", () => {
    const history: HistoryView = {
      ...emptyHistory(),
      status: "ok",
      source: "api",
      items: [
        { id: "aaaaaaaa1", title: "Tauri zoom", starred: false, createTime: "2026-12-07T10:00:00Z", modifyTime: "2026-12-07T10:00:00Z", workspaceIds: [] },
        { id: "bbbbbbbb2", title: "Dinner ideas", starred: false, createTime: "2026-12-07T10:00:00Z", modifyTime: "2026-12-07T10:00:00Z", workspaceIds: [] },
      ],
      groups: [{ id: "today", label: "Today", ids: ["aaaaaaaa1", "bbbbbbbb2"] }],
    };
    const titles = (local: boolean) =>
      (composeSidebar(emptyStore(), history, "zoom", { local }).history ?? []).flatMap((group) => group.items.map((item) => item.title));
    expect(titles(true)).toEqual(["Tauri zoom"]);
    // grok.com already filtered an API search result, so the app shows it as is.
    expect(titles(false)).toEqual(["Tauri zoom", "Dinner ideas"]);
  });
});
