import { fireEvent, render, screen } from "@testing-library/svelte";
import { beforeEach, describe, expect, it } from "vitest";
import UsagePicker from "./UsagePicker.svelte";

const KEY = "grok-desktop.usage-display";
const checked = () => screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true");

describe("UsagePicker", () => {
  beforeEach(() => localStorage.clear());

  it("shows four preview cards with Sidebar bar selected by default", () => {
    render(UsagePicker);
    expect(screen.getAllByRole("radio").map((r) => r.textContent?.trim())).toEqual([
      "Title-bar pill",
      "Sidebar bar",
      "Ring",
      "Off",
    ]);
    expect(checked().map((r) => r.textContent?.trim())).toEqual(["Sidebar bar"]);
  });

  it("saves a click and moves with the arrow keys", async () => {
    render(UsagePicker);
    await fireEvent.click(screen.getByRole("radio", { name: "Ring" }));
    expect(localStorage.getItem(KEY)).toBe("ring");
    const ring = screen.getByRole("radio", { name: "Ring" });
    ring.focus();
    await fireEvent.keyDown(ring, { key: "ArrowRight" });
    expect(localStorage.getItem(KEY)).toBe("off");
    expect(checked().map((r) => r.textContent?.trim())).toEqual(["Off"]);
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Off" }));
  });
});
