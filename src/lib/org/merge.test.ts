import { describe, expect, it } from "vitest";
import { emptyStore, mergeStores, serializeStore, setPinned, type OrgStore } from "./model";

function pinnedAll(): OrgStore {
  const s = emptyStore();
  s.items = ["alpha", "bravo", "charlie"].map((id) => ({
    id,
    kind: "terminal",
    title: id,
    pinned: true,
    lastOpened: "2026-12-26T00:00:00.000Z",
  }));
  return s;
}

function pins(s: OrgStore): Record<string, boolean> {
  return Object.fromEntries(s.items.map((i) => [i.id, i.pinned]));
}

describe("#191 stale window save", () => {
  it("keeps a pin change made in the other window", () => {
    const base = pinnedAll();
    const disk = setPinned(pinnedAll(), "alpha", false); // second window unpinned Alpha
    const ours = setPinned(pinnedAll(), "bravo", false); // stale first window unpins Bravo
    const merged = mergeStores(base, ours, disk);
    expect(pins(merged)).toEqual({ alpha: false, bravo: false, charlie: true });
  });

  it("writes this window's copy unchanged when the file did not change", () => {
    const base = pinnedAll();
    const ours = setPinned(pinnedAll(), "bravo", false);
    expect(serializeStore(mergeStores(base, ours, pinnedAll()))).toBe(serializeStore(ours));
  });

  it("keeps the other window's rename, folder, and new rows", () => {
    const base = pinnedAll();
    const disk = pinnedAll();
    disk.items[2] = { ...disk.items[2], customTitle: "Cee", folderId: "f1" };
    disk.folders = [{ id: "f1", name: "Work", collapsed: false }];
    disk.items.unshift({ id: "delta", kind: "terminal", title: "delta", pinned: false, lastOpened: "" });
    const ours = setPinned(pinnedAll(), "bravo", false);
    const merged = mergeStores(base, ours, disk);
    expect(merged.folders.map((f) => f.name)).toEqual(["Work"]);
    expect(merged.items.map((i) => i.id)).toEqual(["delta", "alpha", "bravo", "charlie"]);
    expect(merged.items.find((i) => i.id === "charlie")).toMatchObject({ customTitle: "Cee", folderId: "f1" });
    expect(pins(merged).bravo).toBe(false);
  });

  it("applies this window's removal and keeps its own additions", () => {
    const base = pinnedAll();
    const ours = pinnedAll();
    ours.items = ours.items.filter((i) => i.id !== "charlie");
    ours.dismissed = ["charlie"];
    ours.items.unshift({ id: "echo", kind: "terminal", title: "echo", pinned: false, lastOpened: "" });
    const disk = setPinned(pinnedAll(), "alpha", false);
    const merged = mergeStores(base, ours, disk);
    expect(merged.items.map((i) => i.id)).toEqual(["echo", "alpha", "bravo"]);
    expect(merged.dismissed).toEqual(["charlie"]);
    expect(pins(merged).alpha).toBe(false);
  });
});
