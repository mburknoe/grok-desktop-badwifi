import { cleanup, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { hideAgentTags } from "../lib/markdown";
import Markdown from "./Markdown.svelte";
import source from "./Markdown.svelte?raw";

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

  // jsdom does no layout, so this checks the two rules that keep a wide table readable.
  it("keeps words in table cells whole and scrolls a wide table in its own box", () => {
    expect(html("| Column0 |\n|---|\n| value-0 |").querySelector(".wide > table")).not.toBeNull();
    expect(source).toMatch(/th, td \{ overflow-wrap: normal; \}/);
    expect(source).toMatch(/\.wide \{ overflow: auto; \}/);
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

  it("hides next_action blocks, whole or still streaming", () => {
    const reply = "Done **now**.\n\n<next_action>\nAsk the user to `run grok login`.\n</next_action>\n\nBye.";
    const box = html(reply);
    expect(box.textContent).not.toMatch(/next_action|grok login/);
    expect(box.textContent).toContain("Done now.");
    expect(box.textContent).toContain("Bye.");
    // Every prefix of the stream, wherever a chunk boundary falls.
    for (let end = "Done **now**.\n\n<n".length; end <= reply.length; end += 1) {
      expect(hideAgentTags(reply.slice(0, end))).not.toMatch(/<|next_action|grok login/);
    }
    expect(hideAgentTags("Ok.<next_action>go</next_action> Fine.")).toBe("Ok. Fine.");
    expect(hideAgentTags("Ok.<next_action>\nstill typing")).toBe("Ok.");
    expect(hideAgentTags("tail only\n</next_action>")).toBe("tail only\n");
  });

  it("keeps next_action where it is part of the reply", () => {
    for (const text of [
      "Use `<next_action>` for that.",
      "```xml\n<next_action>x</next_action>\n```",
      "~~~\n<next_action>\nunclosed fence",
      "The <next_action> tag is internal.",
      "if a < b and <nav> too",
    ]) {
      expect(hideAgentTags(text)).toBe(text);
    }
  });

  it("survives deep nesting", () => {
    expect(html("> ".repeat(200) + "deep").textContent).toContain("deep");
  });
});
