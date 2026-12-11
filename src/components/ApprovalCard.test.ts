// F-059: permission parsing, the approval card and its keys.
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalButtons, shortPath } from "../lib/terminal/approval";
import { permissionFromRequest, type PermissionAsk } from "../lib/terminal/protocol";
import ApprovalCard from "./ApprovalCard.svelte";

afterEach(cleanup);

// The shapes below were captured from claude-agent-acp; paths are made up.
const always = (scope = "session") => ({
  kind: "allow_always",
  name: "Always Allow",
  optionId: "allow_always",
  _meta: { permission: { version: 1, changes: [{ description: "Allow all Edit calls", lifetime: { scope } }] } },
});
const options = [
  { kind: "reject_once", name: "Deny", optionId: "reject" },
  { kind: "allow_once", name: "Allow Once", optionId: "allow" },
  always(),
];
const ask = (toolCall: unknown, opts: unknown[] = options): PermissionAsk =>
  permissionFromRequest({ id: 1, method: "session/request_permission", params: { toolCall, options: opts } })!;

const edit = {
  title: "Edit notes.txt",
  kind: "edit",
  rawInput: { file_path: "/w/notes.txt", old_string: "blue", new_string: "green", replace_all: false },
  content: [{ type: "diff", path: "/w/notes.txt", oldText: "the colour is blue", newText: "the colour is green" }],
  locations: [{ path: "/w/notes.txt" }],
};
const bash = {
  title: "touch made.txt",
  kind: "execute",
  rawInput: { command: "touch made.txt", description: "Create made.txt" },
  content: [{ type: "content", content: { type: "text", text: "Create made.txt" } }],
};

const card = (permission: PermissionAsk) => {
  const onanswer = vi.fn();
  const view = render(ApprovalCard, { permission, cwd: "/w", onanswer });
  return { onanswer, ...view };
};
const press = (key: string, target: Element = document.body, extra: KeyboardEventInit = {}) =>
  fireEvent.keyDown(target, { key, ...extra });

describe("permissionFromRequest", () => {
  it("keeps a snippet diff without inventing a line", () => {
    const parsed = ask(edit);
    expect(parsed).toMatchObject({ kind: "edit", paths: ["/w/notes.txt"] });
    expect(parsed.diffs![0]).toMatchObject({ path: "/w/notes.txt", startLine: null, diff: { added: 1, removed: 1 } });
  });
  it("numbers a snippet from the agent's line, and a whole file from 1", () => {
    expect(ask({ ...edit, locations: [{ path: "/w/notes.txt", line: 41 }] }).diffs![0].startLine).toBe(41);
    expect(ask({ ...edit, rawInput: {} }).diffs![0].startLine).toBe(1);
  });
  it("keeps the command, its cwd and the text", () => {
    expect(ask(bash)).toMatchObject({ command: "touch made.txt", notes: ["Create made.txt"] });
    expect(ask({ kind: "execute", rawInput: { command: ["ls", "-l"], workdir: "/tmp" } })).toMatchObject({
      command: "ls -l",
      cwd: "/tmp",
    });
  });
  it("adds nothing to a title-only request", () => {
    const parsed = ask({ title: "Do it" }, [{ optionId: "a", name: "OK" }]);
    expect(parsed).toEqual({ rpcId: 1, title: "Do it", detail: "", options: [{ optionId: "a", name: "OK", kind: "" }] });
  });
  it("redacts secrets in diffs and commands, line by line", () => {
    const parsed = ask({
      ...edit,
      rawInput: {},
      content: [{ type: "diff", path: "/w/.env", oldText: "a=1\nAPI_KEY=old", newText: "a=1\nAPI_KEY=new" }],
    });
    expect(parsed.diffs![0].diff.lines.map((l) => l.text)).toEqual(["a=1", "[redacted]", "[redacted]"]);
    expect(JSON.stringify(parsed)).not.toMatch(/API_KEY=/);
    const run = ask({ kind: "execute", rawInput: { command: "curl -H 'Authorization: Bearer abc123'" } });
    expect(JSON.stringify(run)).not.toContain("abc123");
  });
  it("hides everything for a sensitive file or a match across lines", () => {
    const file = (path: string, newText: string) =>
      ask({ kind: "edit", content: [{ type: "diff", path, newText }] }).diffs![0].diff.lines.map((l) => l.text);
    expect(file("/h/.grok/auth.json", '{"key":"s3cret"}')).toEqual(["[redacted]"]);
    expect(file("/w/a.txt", "bearer\ns3cret")).toEqual(["[redacted]", "[redacted]"]);
  });
});

describe("approvalButtons", () => {
  const labels = (opts: unknown[]) => approvalButtons(ask({}, opts).options).map((b) => `${b.label}|${b.key}`);

  it("keeps the agent's order and keys by kind", () => {
    expect(labels(options)).toEqual(["Deny|N", "Allow Once|Y", "Allow for this session|A"]);
  });
  it("does not call a lasting or specific rule a session one", () => {
    expect(labels([always("persistent")])).toEqual(["Always Allow|A"]);
    expect(labels([{ optionId: "a", name: "Always allow", kind: "allow_always" }])).toEqual(["Always allow|A"]);
    expect(labels([{ optionId: "a", name: "Yes, and auto-accept edits", kind: "allow_always" }])).toEqual([
      "Yes, and auto-accept edits|A",
    ]);
    expect(labels([{ optionId: "a", name: "Allow", kind: "allow_always" }])).toEqual(["Allow for this session|A"]);
  });
  it("gives no A key when there are several 'always' choices", () => {
    const two = [
      { optionId: "1", name: "Bypass", kind: "allow_always" },
      { optionId: "2", name: "Auto", kind: "allow_always" },
    ];
    expect(labels(two)).toEqual(["Bypass|", "Auto|"]);
  });
  it("falls back to position only without kinds", () => {
    const bare = (n: number) => Array.from({ length: n }, (_, i) => ({ optionId: `${i}`, name: `o${i}` }));
    expect(labels(bare(3))).toEqual(["o0|Y", "o1|A", "o2|N"]);
    expect(labels(bare(2))).toEqual(["o0|Y", "o1|N"]);
  });
});

describe("ApprovalCard", () => {
  it("shows the diff of an edit", () => {
    const { container } = card(ask({ ...edit, rawInput: {} }));
    expect(screen.getByText("Permission · Edit file")).toBeTruthy();
    expect(screen.getByText("Waiting for you")).toBeTruthy();
    expect(screen.getByText("notes.txt")).toBeTruthy();
    expect(screen.getByText("@@ -1,1 +1,1 @@")).toBeTruthy();
    expect([...container.querySelectorAll(".line")].map((l) => l.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "1 − the colour is blue",
      "1 + the colour is green",
    ]);
  });
  it("hides line numbers for a snippet of unknown position", () => {
    const { container } = card(ask(edit));
    expect(container.querySelectorAll(".line")).toHaveLength(2);
    expect(container.querySelector(".no")).toBeNull();
    expect(container.textContent).not.toContain("@@");
  });
  it("shows a command once", () => {
    card(ask(bash));
    expect(screen.getAllByText("touch made.txt")).toHaveLength(1);
    expect(screen.getByText("Create made.txt")).toBeTruthy();
  });
  it("caps a long diff behind Show all", async () => {
    const newText = Array.from({ length: 500 }, (_, i) => `row ${i}`).join("\n");
    const { container } = card(ask({ kind: "edit", content: [{ type: "diff", path: "/w/big", newText }] }));
    expect(container.querySelectorAll(".line").length).toBeLessThan(200);
    await fireEvent.click(screen.getByRole("button", { name: /Show all/ }));
    expect(container.querySelectorAll(".line")).toHaveLength(500);
  });
  it("answers by click and by Y, A and N", async () => {
    const { onanswer } = card(ask(edit));
    await press("y");
    await press("A", document.body, { shiftKey: true });
    await press("n");
    await fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onanswer.mock.calls.map(([id]) => id)).toEqual(["allow", "allow_always", "reject", "reject"]);
  });
  it("ignores keys while typing, with modifiers, held down or under a dialog", async () => {
    const { onanswer } = card(ask(edit));
    for (const html of ["<textarea></textarea>", "<input>", "<div contenteditable='true'></div>", "<div role='menu'><button></button></div>"]) {
      const host = document.body.appendChild(document.createElement("div"));
      host.innerHTML = html;
      await press("y", host.querySelector("button") ?? host.firstElementChild!);
      host.remove();
    }
    await press("y", document.body, { ctrlKey: true });
    await press("y", document.body, { repeat: true });
    const modal = document.body.appendChild(document.createElement("div"));
    modal.setAttribute("aria-modal", "true");
    await press("y");
    modal.remove();
    expect(onanswer).not.toHaveBeenCalled();
  });
  it("has no key for a kind the agent did not offer", async () => {
    const { onanswer } = card(ask(edit, [options[1]]));
    await press("a");
    await press("n");
    expect(onanswer).not.toHaveBeenCalled();
  });
});

it("shortens only paths inside the session folder", () => {
  expect(shortPath("/w/src/a.ts", "/w/")).toBe("src/a.ts");
  expect(shortPath("/ws/a.ts", "/w")).toBe("/ws/a.ts");
});
