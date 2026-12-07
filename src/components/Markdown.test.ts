import { cleanup, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import Markdown from "./Markdown.svelte";

afterEach(cleanup);

const html = (text: string) => render(Markdown, { text }).container;

describe("markdown", () => {
  it("renders bold, code, lists and headings", () => {
    const box = html(
      "# Title\n\nYou are on **Windows 11 Pro**, version **26H2** (`winver`).\n\n- one\n- *two*\n\n1. first\n\n```ps1\nGet-ComputerInfo <x>\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |",
    );
    expect(box.querySelector("h2")?.textContent?.trim()).toBe("Title");
    expect([...box.querySelectorAll("strong")].map((n) => n.textContent)).toEqual(["Windows 11 Pro", "26H2"]);
    expect(box.querySelector("p code")?.textContent).toBe("winver");
    expect(box.querySelectorAll("ul li")).toHaveLength(2);
    expect(box.querySelector("ol li")?.textContent).toBe("first");
    expect(box.querySelector("pre code")?.textContent).toBe("Get-ComputerInfo <x>");
    expect(box.querySelectorAll("td")).toHaveLength(2);
    expect(box.textContent).not.toContain("**");
  });

  it("shows raw HTML as text and creates no elements from it", () => {
    const box = html('<img src=x onerror="alert(1)">\n\nhi <script>alert(2)</script> <a href="javascript:x">y</a> &lt;b&gt;');
    expect(box.querySelector("img, script, a, b, iframe")).toBeNull();
    expect(box.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(box.textContent).toContain("<script>");
    expect(box.textContent).toContain("<b>");
  });

  it("prints link and image addresses without navigating or loading", () => {
    const box = html("[docs](https://example.com/a) [bad](javascript:alert(1)) ![pic](https://example.com/p.png) https://x.ai");
    expect(box.querySelector("a, img")).toBeNull();
    expect(box.textContent).toContain("docs (https://example.com/a)");
    expect(box.textContent).toContain("bad (javascript:alert(1))");
    expect(box.textContent).toContain("[image: pic] (https://example.com/p.png)");
    expect(box.textContent?.match(/x\.ai/g)).toHaveLength(1);
  });

  it("survives deep nesting", () => {
    expect(html("> ".repeat(200) + "deep").textContent).toContain("deep");
  });
});
