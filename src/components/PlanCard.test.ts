import { cleanup, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import PlanCard from "./PlanCard.svelte";

afterEach(cleanup);

const entries = [
  { content: "Read `orders`", status: "completed" as const, priority: "high" },
  { content: "Write tests", status: "in_progress" as const, priority: "" },
  { content: "Run them", status: "pending" as const, priority: "" },
];

describe("plan card", () => {
  it("is a checklist with a count and a progress bar, updated in place", async () => {
    const { container, getByRole, rerender } = render(PlanCard, { entries });
    expect(container.textContent).toContain("1 of 3 done");
    expect([...container.querySelectorAll("li")].map((li) => li.dataset.status)).toEqual(["completed", "in_progress", "pending"]);
    expect(container.querySelector("code")?.textContent).toBe("orders");
    expect(getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");
    await rerender({ entries: entries.map((entry) => ({ ...entry, status: "completed" as const })) });
    expect(container.textContent).toContain("3 of 3 done");
    expect((getByRole("progressbar").firstElementChild as HTMLElement).style.width).toBe("100%");
  });

  it("shows the saved text of a block without entries", () => {
    const { container, queryByRole } = render(PlanCard, { text: "completed Read\npending Write" });
    expect(container.querySelector("pre")?.textContent).toBe("completed Read\npending Write");
    expect(queryByRole("progressbar")).toBeNull();
    expect(container.textContent).not.toContain("done");
  });
});
