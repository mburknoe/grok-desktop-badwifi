// #165: the scheduled task form opens with the keyboard in Name.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => "") }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import ScheduleSettings from "./ScheduleSettings.svelte";

afterEach(() => cleanup());

describe("schedule form", () => {
  it("focuses Name when New schedule opens the form", async () => {
    render(ScheduleSettings);
    await fireEvent.click(screen.getByRole("button", { name: "New schedule" }));
    const name = await screen.findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(document.activeElement).toBe(name));
  });
});
