import { fireEvent, render, screen } from "@testing-library/svelte";
import { beforeEach, describe, expect, it } from "vitest";
import ThemePicker from "./ThemePicker.svelte";
import { setCustomThemes } from "../lib/theme";

const names = () => screen.getAllByRole("radio").map((r) => r.textContent?.replace(/\s+/g, " ").trim());
const checked = () => screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true");

describe("ThemePicker", () => {
  beforeEach(() => {
    localStorage.clear();
    setCustomThemes([], true);
  });

  it("shows the built-ins in mockup order with Grok Dark selected", () => {
    render(ThemePicker);
    expect(names()).toEqual(["System", "Grok Dark", "Grok Light", "Ayu Dark"]);
    expect(checked().map((r) => r.textContent?.trim())).toEqual(["Grok Dark"]);
    expect(screen.getByRole("button", { name: "Open themes folder" })).toBeTruthy();
  });

  it("paints each card in its own theme and adds custom themes", () => {
    setCustomThemes([{ id: "dusk", name: "Dusk", base: "dark", tokens: { "--accent": "#e0a050" } }], true);
    render(ThemePicker);
    expect(names()).toEqual(["System", "Grok Dark", "Grok Light", "Ayu Dark", "Dusk yours"]);
    const dusk = screen.getByRole("radio", { name: /Dusk/ });
    expect(dusk.dataset.theme).toBe("dark");
    expect(dusk.style.getPropertyValue("--accent").trim()).toBe("#e0a050");
    expect(screen.getByRole("radio", { name: "Grok Light" }).dataset.theme).toBe("light");
    expect(screen.getByRole("radio", { name: "System" }).dataset.theme).toBeUndefined();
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
