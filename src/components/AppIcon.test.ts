import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => "9.9.9") }));

import manifest from "../../assets/icons/icons.json";
import { APP_ICONS, DEFAULT_APP_ICON, OS_APP_ICON, chooseAppIcon, findAppIcon, loadAppIcon } from "../lib/appIcon";
import { buildIndex, search } from "../lib/settings/search";
import TerminalView from "../routes/TerminalView.svelte";
import AboutCard from "./AboutCard.svelte";
import AppIconPicker from "./AppIconPicker.svelte";
import AppMark from "./AppMark.svelte";

const KEY = "grok-desktop.app-icon";
const IDS = ["default", "blue-holo", "silver", "spark", "orbit", "minimalist", "gold-outline", "core-geometry"];

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const marks = (root: HTMLElement) => [...root.querySelectorAll<HTMLImageElement>("img.app-mark")];
const checked = () => screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true");

describe("app icon manifest", () => {
  it("loads all eight ids, default first, each with its own images", () => {
    expect(APP_ICONS.map((icon) => icon.id)).toEqual(IDS);
    expect(DEFAULT_APP_ICON).toBe("default");
    expect(OS_APP_ICON).toBe(manifest.osIcon);
    expect(APP_ICONS.every((icon) => icon.icon && icon.mark)).toBe(true);
    expect(new Set(APP_ICONS.flatMap((icon) => [icon.icon, icon.mark])).size).toBe(IDS.length * 2);
  });
});

describe("saved choice", () => {
  it("falls back to default when missing or unknown", () => {
    expect(loadAppIcon()).toBe("default");
    localStorage.setItem(KEY, "neon");
    expect(loadAppIcon()).toBe("default");
    expect(findAppIcon("neon").id).toBe("default");
  });

  it("persists a pick, and never saves an unknown id", () => {
    chooseAppIcon("silver");
    expect(localStorage.getItem(KEY)).toBe("silver");
    expect(loadAppIcon()).toBe("silver");
    chooseAppIcon("neon");
    expect(localStorage.getItem(KEY)).toBe("default");
  });

  it("flags only the faint marks for a plate on light themes", () => {
    const flagged = manifest.icons.filter((icon) => "lightNeedsPlate" in icon).map((icon) => icon.id);
    expect(flagged).toEqual(["silver", "minimalist"]);
    for (const icon of manifest.icons) {
      chooseAppIcon(icon.id);
      const { container, unmount } = render(AppMark);
      expect(container.querySelector(".app-mark-frame")!.classList.contains("plate")).toBe(flagged.includes(icon.id));
      unmount();
    }
    chooseAppIcon("default");
  });

  it("still shows a pick that storage refused", () => {
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    chooseAppIcon("orbit");
    refuse.mockRestore();
    const { container } = render(AppMark);
    expect(marks(container)[0].getAttribute("src")).toBe(findAppIcon("orbit").mark);
    chooseAppIcon("default");
  });
});

describe("AppIconPicker", () => {
  it("shows eight tiles with the default selected and badged", () => {
    render(AppIconPicker);
    expect(screen.getAllByRole("radio").map((r) => r.textContent?.replace(/\s+/g, " ").trim())).toEqual(
      manifest.icons.map((icon) => (icon.id === "default" ? "Default OS icon" : icon.label)),
    );
    expect(checked().map((r) => r.textContent?.trim().startsWith("Default"))).toEqual([true]);
  });

  it("restores the saved choice", () => {
    localStorage.setItem(KEY, "spark");
    render(AppIconPicker);
    expect(checked()[0].textContent?.trim()).toBe("Spark");
  });

  it("updates every in-app mark on click and arrow keys", async () => {
    const elsewhere = render(AppMark);
    const { container } = render(AppIconPicker);
    const mark = () => marks(elsewhere.container)[0].getAttribute("src");
    expect(mark()).toBe(findAppIcon("default").mark);

    await fireEvent.click(screen.getByRole("radio", { name: "Silver" }));
    expect(mark()).toBe(findAppIcon("silver").mark);
    // The three "Shown in the app as" samples follow too.
    expect(marks(container).map((img) => img.getAttribute("src"))).toEqual(Array(3).fill(findAppIcon("silver").mark));

    const silver = screen.getByRole("radio", { name: "Silver" });
    silver.focus();
    await fireEvent.keyDown(silver, { key: "ArrowRight" });
    expect(checked()[0].textContent?.trim()).toBe("Spark");
    expect(mark()).toBe(findAppIcon("spark").mark);
    expect(loadAppIcon()).toBe("spark");
  });
});

describe("About, empty state and search", () => {
  it("shows the chosen mark on the Terminal empty state", () => {
    chooseAppIcon("core-geometry");
    const noop = () => {};
    const { container } = render(TerminalView, {
      session: null,
      onsend: () => false,
      onstop: noop,
      onend: noop,
      onanswer: noop,
      oncwd: noop,
      onnew: noop,
    });
    expect(marks(container)[0].getAttribute("src")).toBe(findAppIcon("core-geometry").mark);
  });

  it("shows the chosen mark and the version", async () => {
    chooseAppIcon("gold-outline");
    const { container } = render(AboutCard);
    expect(await screen.findByText("Version 9.9.9")).toBeTruthy();
    expect(marks(container)[0].getAttribute("src")).toBe(findAppIcon("gold-outline").mark);
  });

  it("finds the picker by name and by variant", () => {
    const index = buildIndex({ actions: [] });
    expect(search(index, "app icon")[0].id).toBe("appearance.icon");
    expect(search(index, "blue holo")[0].id).toBe("appearance.icon");
  });
});
