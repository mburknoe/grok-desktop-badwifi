import { fireEvent, render, screen } from "@testing-library/svelte";
import { beforeEach, describe, expect, it } from "vitest";
import ThemePicker from "./ThemePicker.svelte";
import { BUILTINS, loadTheme, setCustomThemes } from "../lib/theme";

const ORIGINAL = ["System", "Grok Dark", "Grok Light", "Ayu Dark"];
const PACK = BUILTINS.slice(4).map((theme) => theme.label);

const names = () => screen.getAllByRole("radio").map((r) => r.textContent?.replace(/\s+/g, " ").trim());
const checked = () => screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true");

describe("ThemePicker", () => {
  beforeEach(() => {
    localStorage.clear();
    setCustomThemes([], true);
  });

  it("shows the built-ins in mockup order with Grok Dark selected", () => {
    render(ThemePicker);
    expect(names()).toEqual([...ORIGINAL, ...PACK]);
    expect(checked().map((r) => r.textContent?.trim())).toEqual(["Grok Dark"]);
    expect(screen.getByRole("button", { name: "Open themes folder" })).toBeTruthy();
  });

  it("paints each card in its own theme and adds custom themes", () => {
    setCustomThemes([{ id: "dusk", name: "Dusk", base: "dark", tokens: { "--accent": "#e0a050" } }], true);
    render(ThemePicker);
    expect(names()).toEqual([...ORIGINAL, ...PACK, "Dusk yours"]);
    const dusk = screen.getByRole("radio", { name: /Dusk/ });
    expect(dusk.dataset.theme).toBe("dark");
    expect(dusk.style.getPropertyValue("--accent").trim()).toBe("#e0a050");
    expect(screen.getByRole("radio", { name: "Grok Light" }).dataset.theme).toBe("light");
    expect(screen.getByRole("radio", { name: "System" }).dataset.theme).toBeUndefined();
  });

  it("switches to a pack theme and remembers it", async () => {
    render(ThemePicker);
    for (const { id, label } of BUILTINS.slice(4)) {
      const card = screen.getByRole("radio", { name: label });
      expect(card.dataset.theme).toBe(id);
      await fireEvent.click(card);
      expect(document.documentElement.dataset.theme).toBe(id);
      expect(loadTheme()).toBe(id);
    }
  });

  it("applies a click and moves by row with the arrow keys", async () => {
    render(ThemePicker);
    await fireEvent.click(screen.getByRole("radio", { name: "System" }));
    expect(checked().map((r) => r.textContent?.trim())).toEqual(["System"]);
    const system = screen.getByRole("radio", { name: "System" });
    system.focus();
    await fireEvent.keyDown(system, { key: "ArrowDown" });
    expect(checked().map((r) => r.textContent?.trim())).toEqual(["Ayu Dark"]);
    expect(document.documentElement.dataset.theme).toBe("ayu-dark");
  });
});
