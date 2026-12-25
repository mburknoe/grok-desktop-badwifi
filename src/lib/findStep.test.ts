// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gdFindPaint, gdFindStep } from "./findStep";

type Box = { left: number; top: number; right: number; bottom: number };
const ON_SCREEN: Box = { left: 10, top: 10, right: 60, bottom: 30 };
const OFF_SCREEN: Box = { left: -9999, top: 10, right: -9949, bottom: 30 };

/** jsdom has no layout or window.find: give each text a box, and step the matches in order. */
function page(html: string, boxes: Record<string, Box> = {}) {
  document.body.innerHTML = html;
  Range.prototype.getBoundingClientRect = function () {
    return (boxes[this.startContainer.textContent ?? ""] ?? ON_SCREEN) as DOMRect;
  };
  const texts: Node[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) texts.push(walker.currentNode);
  let at = -1;
  const find = vi.fn((_q: string, _case: boolean, back: boolean) => {
    at = (at + (back ? -1 : 1) + texts.length) % texts.length;
    const range = document.createRange();
    range.selectNodeContents(texts[at]);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    return true;
  });
  vi.stubGlobal("find", find);
  Element.prototype.scrollIntoView = () => {};
  Object.defineProperty(document.documentElement, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 600, configurable: true });
  return find;
}

const found = () => window.getSelection()!.toString();

beforeEach(() => window.getSelection()!.removeAllRanges());
afterEach(() => vi.unstubAllGlobals());

describe("gdFindStep", () => {
  it("skips matches that are off screen, clipped or in a closed details", () => {
    page(
      '<h1>one</h1><p>away</p><div style="overflow: hidden"><span>clipped</span></div><details><summary>s</summary>shut</details><p>two</p>',
      { away: OFF_SCREEN, clipped: { left: 10, top: 10, right: 11, bottom: 11 } },
    );
    const seen = [1, 2, 3, 4].map(() => (gdFindStep("x", false, false), found()));
    expect(seen).toEqual(["one", "s", "two", "one"]);
  });

  it("reports no match, with no selection, when every match is hidden", () => {
    const find = page("<p>a</p><p>b</p>", { a: OFF_SCREEN, b: OFF_SCREEN });
    expect(gdFindStep("x", false, false)).toBe(false);
    expect(window.getSelection()!.rangeCount).toBe(0);
    expect(find).toHaveBeenCalledTimes(3);
  });
});

describe("gdFindPaint", () => {
  it("marks a button that holds the match, and unmarks it", () => {
    document.body.innerHTML = "<button>Reload plugins</button>";
    const button = document.querySelector("button")!;
    const range = document.createRange();
    range.selectNodeContents(button.firstChild!);
    gdFindPaint(range);
    expect(button.hasAttribute("data-gd-find")).toBe(true);
    gdFindPaint(null);
    expect(button.hasAttribute("data-gd-find")).toBe(false);
  });
});
