// #101: right-clicking inside the sidebar list must never fall through to WebKitGTK's Back/Reload menu.
import { afterEach, describe, expect, it, vi } from "vitest";

const chats = [{ id: "conv00000", title: "Talk 0" }];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    if (cmd === "history_list")
      return JSON.stringify({ status: "ok", source: "api", conversations: chats, groups: [{ id: "today", label: "Today", ids: ["conv00000"] }] });
    if (cmd === "history_inventory") return JSON.stringify({ status: "ok", entries: [] });
    if (cmd === "history_pinned") return JSON.stringify({ status: "ok", conversations: [] });
    if (cmd === "history_projects") return JSON.stringify({ status: "ok", projects: [] });
    throw new Error("no backend");
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

let unmount = () => {};
afterEach(() => unmount());

describe("sidebar right-click", () => {
  it("is taken by the app on empty space, labels and rows, but not on text fields", async () => {
    const { default: OrgList } = await import("./OrgList.svelte");
    const { render, cleanup } = await import("@testing-library/svelte");
    unmount = cleanup;
    const { container } = render(OrgList, { props: { view: "chat" } });
    await vi.waitFor(() => expect(container.textContent).toContain("Talk 0"));

    const prevented = (el: Element) => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const tree = container.querySelector('[role="tree"]')!;
    expect(prevented(tree)).toBe(true); // empty space
    const label = container.querySelector(".group-label");
    if (label) expect(prevented(label)).toBe(true);
    expect(prevented(container.querySelector('[role="treeitem"]')!)).toBe(true);
    const field = document.createElement("input");
    tree.appendChild(field);
    expect(prevented(field)).toBe(false); // rename/search fields keep their edit menu
  });
});
