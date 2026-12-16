// F-079: the fixed script that opens grok.com's own search, run in jsdom against mock pages.
import { afterEach, describe, expect, it } from "vitest";
import signals from "../../../src-tauri/src/bot/signals.js?raw";
import script from "../../../src-tauri/src/native_search.js?raw";

const run = () => new Function(`return (function(){try{${signals}${script}}catch(e){return "missing";}})()`)() as string;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("grok.com native search (F-079)", () => {
  it("presses the Search entry of grok.com's sidebar", () => {
    document.body.innerHTML = `<nav><a href="/" data-sidebar-item-label="New chat">New chat</a><button id="s" data-sidebar-item-label="Search">Search</button></nav>`;
    let pressed = 0;
    document.getElementById("s")!.addEventListener("click", () => pressed++);
    expect(run()).toBe("click");
    expect(pressed).toBe(1);
  });

  it("finds a Search button by its label when it has no sidebar attribute", () => {
    document.body.innerHTML = `<aside><button id="s" aria-label="Search"><svg></svg></button></aside>`;
    let pressed = 0;
    document.getElementById("s")!.addEventListener("click", () => pressed++);
    expect(run()).toBe("click");
    expect(pressed).toBe(1);
  });

  it("does not press a Search button outside the sidebar, or a longer name such as DeepSearch", () => {
    document.body.innerHTML = `<nav><button id="d">DeepSearch</button></nav><main><button id="m">Search</button></main>`;
    let pressed = 0;
    for (const id of ["d", "m"]) document.getElementById(id)!.addEventListener("click", () => pressed++);
    const keys: string[] = [];
    document.addEventListener("keydown", (event) => keys.push(`${event.ctrlKey || event.metaKey ? "mod+" : ""}${event.key}`));
    expect(run()).toBe("key");
    expect(pressed).toBe(0);
    expect(keys).toEqual(["mod+k"]);
  });

  it("falls back to grok.com's own Ctrl+K when there is no Search entry", () => {
    document.body.innerHTML = `<nav><a href="/" data-sidebar-item-label="New chat">New chat</a></nav>`;
    let seen: KeyboardEvent | null = null;
    document.addEventListener("keydown", (event) => (seen = event), { once: true });
    expect(run()).toBe("key");
    expect(seen).not.toBeNull();
    expect(seen!.key).toBe("k");
    expect(seen!.shiftKey).toBe(false);
  });

  it("fails safe to missing when the script throws", () => {
    const real = document.querySelectorAll;
    document.querySelectorAll = () => {
      throw new Error("no");
    };
    try {
      expect(run()).toBe("missing");
    } finally {
      document.querySelectorAll = real;
    }
  });
});
