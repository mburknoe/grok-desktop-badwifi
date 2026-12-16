// F-079: bots behind grok.com's "Show more" reach the sidebar roster. The two fixed scripts run in
// jsdom against a mock sidebar whose Show more adds a row, the way a collapsed list does.
import { beforeEach, describe, expect, it } from "vitest";
import { composeSidebar, emptyHistory, mergeInventory, parseInventory } from "./model";
import { emptyStore } from "../org/model";
import signals from "../../../src-tauri/src/bot/signals.js?raw";
import expand from "../../../src-tauri/src/bot/expand.js?raw";
import history from "../../../src-tauri/src/history.rs?raw";

const inventory = /const INVENTORY_SCRIPT: &str = concat!\(\s*"[^"]*",\s*include_str!\("bot\/signals\.js"\),\s*r#"(.*?)"#,\s*\);/s.exec(history)![1];

const runExpand = () => new Function(`return (function(){try{${signals}${expand}}catch(e){return "0";}})()`)() as string;
const runInventory = () => new Function(`return (function(){try{${signals}${inventory}`)() as string;

const row = (name: string) => `<a href="/bot/${name.toLowerCase()}00000" data-sidebar-item-label="${name}">${name}</a>`;

function sidebar(extra = "") {
  document.documentElement.setAttribute("data-gd-hide-sidebar", "1");
  document.body.innerHTML = `<nav>
    <button data-panel-open="">Bots</button>
    <div id="bots">${["James", "Archi", "Spock"].map(row).join("")}<button id="more" data-sidebar-item-label="Show more">Show more</button></div>
    <button data-panel-open="">Chats</button>
    <div>${extra}<button id="chatmore" data-sidebar-item-label="Show more">Show more</button></div>
  </nav>`;
  const more = document.getElementById("more")!;
  more.addEventListener("click", () => {
    more.insertAdjacentHTML("beforebegin", row("CeeBee"));
    more.textContent = "Show less";
    more.setAttribute("data-sidebar-item-label", "Show less");
  });
}

// What history_inventory returns: the script's rows, after Rust's validation (sections lower case), wrapped.
const read = () => {
  const rows = (JSON.parse(runInventory()) as { section: string }[]).map((row) => ({ ...row, section: row.section.toLowerCase() }));
  return parseInventory(JSON.stringify({ status: "ok", entries: rows }));
};
const bots = (entries: ReturnType<typeof read>) => entries.filter((entry) => entry.section === "bots").map((entry) => entry.label);

describe("bots hidden behind Show more (F-079)", () => {
  beforeEach(() => {
    document.documentElement.removeAttribute("data-gd-hide-sidebar");
    document.body.innerHTML = "";
  });

  it("reads only the first three until Show more is pressed", () => {
    sidebar();
    expect(bots(read())).toEqual(["James", "Archi", "Spock"]);
  });

  it("presses Show more under Bots once, leaves Chats alone, and then the roster has four", () => {
    sidebar();
    expect(runExpand()).toBe("1");
    expect(document.getElementById("chatmore")!.textContent).toBe("Show more");
    expect(bots(read())).toEqual(["James", "Archi", "Spock", "CeeBee"]);
    // Now it reads "Show less": a second round presses nothing.
    expect(runExpand()).toBe("0");
  });

  it("does nothing while the stock sidebar is visible to the user", () => {
    sidebar();
    document.documentElement.removeAttribute("data-gd-hide-sidebar");
    expect(runExpand()).toBe("visible");
    expect(document.getElementById("more")!.textContent).toBe("Show more");
  });

  it("merges the extra bot into the roster and the Bots count", () => {
    sidebar();
    const before = read();
    runExpand();
    const after = mergeInventory(before, read());
    const tree = composeSidebar(emptyStore(), { ...emptyHistory(), entries: after }, "");
    expect(tree.bots?.map((link) => link.label)).toEqual(["James", "Archi", "Spock", "CeeBee"]);
  });
});
