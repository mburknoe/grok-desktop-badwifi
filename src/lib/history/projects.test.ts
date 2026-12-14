// F-070: projects never show under Bots, with grok.com's Projects section open or closed.
import { afterEach, describe, expect, it } from "vitest";
import { composeSidebar, dropProjectBots, emptyHistory, mergeInventory, parseInventory, type InventoryEntry, type ProjectItem } from "./model";
import { emptyStore } from "../org/model";
import rust from "../../../src-tauri/src/history.rs?raw";
import signals from "../../../src-tauri/src/bot/signals.js?raw";

// The script Rust evaluates in the grok.com pane, run against a mock sidebar.
// Rust joins an opening line, bot/signals.js and the body.
const body = /const INVENTORY_SCRIPT: &str = concat!\([\s\S]*?r#"([\s\S]*?)"#,\s*\);/.exec(rust)![1];
const script = `(function(){try{${signals}${body}`;

const item = (label: string, href = "") =>
  href ? `<a href="${href}"><span data-sidebar-item-label="${label}">${label}</span></a>` : `<button><span data-sidebar-item-label="${label}">${label}</span></button>`;
// An open section's header carries data-panel-open; a closed one does not. Closed rows stay in the DOM.
const section = (name: string, open: boolean, rows: string) =>
  `<div><button ${open ? "data-panel-open" : ""} aria-expanded="${open}">${name}</button><div ${open ? "" : "hidden"}>${rows}</div></div>`;

function read(projectsOpen: boolean, headerAttrs = true): [string, string][] {
  const projects = item("Untitled Project") + item("Game Spell Fox") + item("Coding", "/project/ws_12345678");
  let html = section("Bots", true, item("James") + item("CeeBee")) + section("Projects", projectsOpen, projects);
  if (!headerAttrs) html = html.replace(/ aria-expanded="\w+"/g, "");
  document.body.innerHTML = `<nav data-sidebar>${item("Imagine", "/imagine")}${html}</nav>`;
  const rows = JSON.parse((0, eval)(script) as string) as { label: string; section: string }[];
  return rows.map((row) => [row.label, row.section]);
}

afterEach(() => (document.body.innerHTML = ""));

describe("the sidebar read", () => {
  it("reports a status for bot rows only (F-074)", () => {
    const busy = `<li><a href="/bot/abc"><span data-grok-state="thinking"></span><span data-sidebar-item-label="James">James</span></a></li>`;
    const calm = `<li><a href="/bot/def"><span data-sidebar-item-label="CeeBee">CeeBee</span></a></li>`;
    document.body.innerHTML = `<nav data-sidebar>${item("Imagine", "/imagine")}${section("Bots", true, `<ul>${busy}${calm}</ul>`)}</nav>`;
    const rows = JSON.parse((0, eval)(script) as string) as { label: string; status: string }[];
    expect(rows.map((row) => [row.label, row.status])).toEqual([["Imagine", ""], ["James", "working"], ["CeeBee", "unknown"]]);
  });

  it.each([
    ["expanded", true, true],
    ["collapsed", false, true],
    ["collapsed, with no aria-expanded", false, false],
  ])("files project rows under Projects when that section is %s", (_name, open, attrs) => {
    expect(read(open, attrs)).toEqual([
      ["Imagine", ""],
      ["James", "Bots"],
      ["CeeBee", "Bots"],
      ["Untitled Project", "Projects"],
      ["Game Spell Fox", "Projects"],
      ["Coding", "Projects"],
    ]);
  });
});

const bot = (label: string, href = ""): InventoryEntry => ({ index: 1, label, href, section: "bots" });
const project = (name: string): ProjectItem => ({ id: `ws_${name.length}`, name, kind: "", lastUseTime: "", icon: "", color: "" });
// What an older read saved: projects filed as bots.
const stale = [bot("James"), bot("CeeBee"), bot("Untitled Project"), bot("Game Spell Fox"), bot("Coding", "https://grok.com/project/ws_12345678")];
const bots = (entries: InventoryEntry[]) => entries.filter((e) => e.section === "bots").map((e) => e.label);
const projects = [project(""), project("Game Spell Fox")];

describe("stale bot rows that are projects", () => {
  it("are dropped by the project list and by project links", () => {
    expect(bots(dropProjectBots(stale, projects))).toEqual(["James", "CeeBee"]);
  });

  it("keeps a real bot that shares a project's name", () => {
    const named = [bot("Coding", "https://grok.com/bot/abcdefgh1234")];
    expect(dropProjectBots(named, [project("Coding")])).toBe(named);
  });

  it("go on the next read that files them under Projects, not after several", () => {
    const fresh = parseInventory(
      JSON.stringify({
        entries: [
          { index: 0, label: "James", section: "bots" },
          { index: 1, label: "Untitled Project", section: "projects" },
          { index: 2, label: "Game Spell Fox", section: "projects" },
          { index: 3, label: "Coding", href: "https://grok.com/project/ws_12345678", section: "projects" },
        ],
      }),
    );
    expect(bots(mergeInventory(stale, fresh, 0))).toEqual(["James", "CeeBee"]);
  });

  it("never reach the Bots section", () => {
    const tree = composeSidebar(emptyStore(), { ...emptyHistory(), entries: stale, projects }, "");
    expect(tree.bots!.map((link) => link.label)).toEqual(["James", "CeeBee"]);
  });
});
