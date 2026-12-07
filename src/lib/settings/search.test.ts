import { describe, expect, it } from "vitest";
import { ACTIONS } from "../shortcuts";
import { buildIndex, crumb, markParts, search, type Entry } from "./search";

const index = buildIndex({
  actions: ACTIONS,
  themes: ["Dusk"],
  plugins: [{ id: "demo", name: "Demo pack", commands: [{ label: "Summarize repo" }] }],
  schedules: [{ id: "s1", name: "Morning triage", prompt: "List failing builds" }],
});
const titles = (query: string) => search(index, query).map((entry) => entry.title);
const found = (query: string) => search(index, query).map((entry) => `${entry.title} | ${crumb(entry)}`);

describe("settings search", () => {
  it("matches the mockup searches, name matches first and in page order", () => {
    expect(found("theme").slice(0, 4)).toEqual([
      "Theme | Appearance › Theme",
      "Open themes folder | Appearance › Theme",
      "Theme the grok.com page | Chat › grok.com page",
      "Cycle theme | Shortcuts › View",
    ]);
    // The Plugins intro mentions themes: a description match, so it comes last.
    expect(titles("theme").slice(4)).toEqual(["Plugins"]);
    expect(found("width")).toEqual(["Chat width | Chat › Layout", "Max width | Chat › Layout"]);
  });

  it("finds option labels, shortcuts, pages and the user's own items", () => {
    expect(titles("reading column")).toEqual(["Chat width"]);
    expect(titles("ayu")).toEqual(["Theme"]);
    expect(titles("dusk")).toEqual(["Theme"]);
    expect(titles("title-bar pill")).toEqual(["Usage display"]);
    expect(found("copy last code")).toEqual(["Copy last code block | Shortcuts › Chat"]);
    expect(found("appearance")[0]).toBe("Appearance | Settings › Appearance");
    expect(titles("summarize")).toEqual(["Demo pack"]);
    expect(titles("failing builds")).toEqual(["Morning triage"]);
    expect(titles("hop")).toEqual(["Hop limit"]);
  });

  it("ranks a name above an option and an option above a description", () => {
    const entries: Entry[] = [
      { id: "d", page: "chat", section: "", title: "Third", desc: "zebra" },
      { id: "o", page: "chat", section: "", title: "Second", options: ["zebra"] },
      { id: "t", page: "about", section: "", title: "Zebra" },
    ];
    expect(search(entries, "zebra").map((entry) => entry.id)).toEqual(["t", "o", "d"]);
  });

  it("needs every word and returns nothing for blank input", () => {
    expect(search(index, "  ")).toEqual([]);
    expect(search(index, "width zebra")).toEqual([]);
  });

  it("offers Restart to update only when there is one", () => {
    expect(titles("restart")).toEqual([]);
    const ready = buildIndex({ actions: [], canRestart: true });
    expect(search(ready, "restart").map((entry) => entry.title)).toEqual(["Restart to update"]);
  });

  it("covers every page and keeps ids unique", () => {
    expect(new Set(index.map((entry) => entry.page)).size).toBe(8);
    expect(new Set(index.map((entry) => entry.id)).size).toBe(index.length);
  });

  it("marks the matched text", () => {
    expect(markParts("Open themes folder", "theme")).toEqual([
      { text: "Open ", hit: false },
      { text: "theme", hit: true },
      { text: "s folder", hit: false },
    ]);
  });
});
