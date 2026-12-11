// One derived status per Terminal session (F-057). Pure: no Tauri, no DOM.
// The live store that views subscribe to is `statusStore.ts`.
import type { Session } from "./session";

export type Status = "working" | "needs" | "done" | "error" | "idle";

export const STATUS_LABEL: Record<Status, string> = {
  working: "Working",
  needs: "Waiting for you",
  done: "Done",
  error: "Stopped",
  idle: "",
};

export interface Pending {
  /** An agent permission request is open for this session. */
  permission?: boolean;
  /** Another session's request to message or read it waits for an answer (F-042). */
  ask?: boolean;
}

export function statusOf(session: Pick<Session, "phase" | "unseen" | "crashed">, pending: Pending = {}): Status {
  if (pending.permission || pending.ask) return "needs";
  if (session.phase === "busy" || session.phase === "starting") return "working";
  // `crashed`: the agent process went away without anyone ending the session.
  if (session.phase === "error" || session.crashed) return "error";
  return session.unseen ? "done" : "idle";
}

export function statusesOf(
  sessions: readonly Pick<Session, "id" | "phase" | "unseen" | "crashed">[],
  permissions: Readonly<Record<string, unknown>> = {},
  asks: readonly { to: { id: string } }[] = [],
): Record<string, Status> {
  const asked = new Set(asks.map((ask) => ask.to.id));
  return Object.fromEntries(
    sessions.map((session) => [session.id, statusOf(session, { permission: !!permissions[session.id], ask: asked.has(session.id) })]),
  );
}

export type Group = "needs" | "running" | "recent";

export const GROUP_LABEL: Record<Group, string> = { needs: "Needs you", running: "Running", recent: "Recent" };

export function groupOf(status: Status | undefined): Group {
  return status === "needs" ? "needs" : status === "working" ? "running" : "recent";
}

/** Sessions that need you first, then running ones, then the rest. Order inside a group is kept. */
export function byAttention<T>(items: readonly T[], status: (item: T) => Status | undefined): T[] {
  const rank: Record<Group, number> = { needs: 0, running: 1, recent: 2 };
  return [...items].sort((a, b) => rank[groupOf(status(a))] - rank[groupOf(status(b))]);
}
