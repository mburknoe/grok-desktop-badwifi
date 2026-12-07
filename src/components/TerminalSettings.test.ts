import { fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";

const calls: Array<[string, unknown]> = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: { path?: string }) => {
    calls.push([cmd, args]);
    if (cmd === "terminal_cli_path_get") return "";
    if (cmd === "terminal_cli_found") return false;
    if (cmd === "terminal_cli_path_set") {
      if (args?.path === "grok") throw "Use a full path, starting from the drive or /.";
      return args?.path ?? "";
    }
    return null;
  }),
}));

import TerminalSettings from "./TerminalSettings.svelte";

const flush = async () => {
  for (let i = 0; i < 5; i++) await tick();
};

describe("TerminalSettings", () => {
  it("says when the CLI is missing and shows Rust's reason for a bad path", async () => {
    render(TerminalSettings);
    await flush();
    expect(screen.getByText(/grok CLI not found/)).toBeTruthy();
    const input = screen.getByLabelText("grok CLI path") as HTMLInputElement;
    await fireEvent.input(input, { target: { value: "grok" } });
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await flush();
    expect(screen.getByRole("status").textContent).toBe("Use a full path, starting from the drive or /.");
    await fireEvent.input(input, { target: { value: "/opt/grok/bin/grok" } });
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await flush();
    expect(screen.getByRole("status").textContent).toMatch(/^Saved/);
    expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
    expect(calls.some(([cmd, args]) => cmd === "terminal_cli_path_set" && (args as { path: string }).path === "/opt/grok/bin/grok")).toBe(true);
  });
});
