// #166: "Move to folder > New folder…" from an item's menu moves that item into the new folder.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});
afterEach(() => unmount());

async function setup() {
  const { default: OrgList } = await import("./OrgList.svelte");
  const { orgSnapshot } = await import("../lib/org/runtime");
  const { render, cleanup, fireEvent } = await import("@testing-library/svelte");
  unmount = cleanup;
  const { container } = render(OrgList, { props: { view: "chat" } });
  await vi.waitFor(() => expect(container.textContent).toContain("Talk 0"));
  const openMenu = async () => {
    await fireEvent.contextMenu([...container.querySelectorAll('[role="treeitem"]')].find((e) => e.textContent?.includes("Talk 0"))!);
    const mi = await vi.waitFor(() => {
      const el = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.includes("New folder"));
      expect(el).toBeTruthy();
      return el!;
    });
    await fireEvent.click(mi);
  };
  return { container, orgSnapshot, fireEvent, openMenu };
}

describe("New folder from an item menu", () => {
  it("creates the folder and moves the item into it on Enter", async () => {
    const { container, orgSnapshot, fireEvent, openMenu } = await setup();
    await openMenu();
    const input = await vi.waitFor(() => {
      const el = container.querySelector<HTMLInputElement>(".folder-draft");
      expect(el).toBeTruthy();
      return el!;
    });
    await fireEvent.input(input, { target: { value: "Work" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    const store = orgSnapshot();
    expect(store.folders.map((f) => f.name)).toEqual(["Work"]);
    const item = store.items.find((i) => i.id.includes("conv00000") || i.title === "Talk 0");
    expect(item?.folderId).toBe(store.folders[0].id);
  });

  it("creates nothing and moves nothing on Esc or an empty name", async () => {
    const { container, orgSnapshot, fireEvent, openMenu } = await setup();
    await openMenu();
    const input = await vi.waitFor(() => {
      const el = container.querySelector<HTMLInputElement>(".folder-draft");
      expect(el).toBeTruthy();
      return el!;
    });
    await fireEvent.input(input, { target: { value: "Nope" } });
    await fireEvent.keyDown(window, { key: "Escape" });
    await fireEvent.blur(input);
    expect(orgSnapshot().folders).toEqual([]);
    expect(orgSnapshot().items.every((i) => !i.folderId)).toBe(true);
  });
});
