import { describe, expect, it } from "vitest";
import { mount } from "svelte";
import AgentBadge from "./AgentBadge.svelte";
import { AGENT_ICONS } from "../lib/agentIcons";

function render(id: string, name?: string) {
  const target = document.createElement("div");
  document.body.append(target);
  mount(AgentBadge, { target, props: { id, name } });
  return target;
}

describe("AgentBadge (F-075)", () => {
  it("draws the brand mark for each built-in agent", () => {
    for (const id of ["grok", "claude", "codex", "gemini", "copilot", "cursor", "opencode", "goose", "qwen", "kimi"]) {
      const el = render(id);
      const svg = el.querySelector("svg.mark");
      expect(svg, id).not.toBeNull();
      expect(svg!.getAttribute("fill")).toBe("currentColor");
      expect(svg!.querySelectorAll("path").length).toBe(AGENT_ICONS[id].length);
      expect(el.querySelector(".badge")).toBeNull();
    }
  });

  it("falls back to the letter badge for an unknown agent", () => {
    const el = render("my-agent", "Zed Agent");
    expect(el.querySelector("svg")).toBeNull();
    expect(el.querySelector(".badge")!.textContent).toBe("Z");
  });

  it("is not fooled by object prototype names", () => {
    const el = render("constructor", "Constructor");
    expect(el.querySelector("svg")).toBeNull();
    expect(el.querySelector(".badge")).not.toBeNull();
  });

  it("keeps an accessible name and size", () => {
    const el = render("claude", "Claude Code");
    const svg = el.querySelector("svg")!;
    expect(svg.getAttribute("aria-label")).toBe("Claude Code");
    expect(svg.getAttribute("width")).toBe("16");
  });
});
