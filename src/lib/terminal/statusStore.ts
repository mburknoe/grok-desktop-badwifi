// The status of every Terminal session, as a small store (F-057). The sidebar and
// header read it; notifications (F-058) and split panes (F-065) can too.
import { sameMap } from "../sameMap";
import { messaging, watchMessaging } from "./messaging";
import { snapshot, watch } from "./runtime";
import { statusesOf, type Status } from "./status";

type Statuses = Readonly<Record<string, Status>>;

let current: Record<string, Status> = {};
let told = current;
const listeners = new Set<(statuses: Statuses) => void>();
let stop: (() => void) | null = null;

/** Current status by session id. The same object until something changes. */
export function sessionStatuses(): Statuses {
  const { sessions, permissions } = snapshot();
  const next = statusesOf(sessions, permissions, messaging().asks);
  if (!sameMap(current, next)) current = next;
  return current;
}

export function sessionStatus(id: string): Status {
  return sessionStatuses()[id] ?? "idle";
}

function refresh(): void {
  // Runs on every streamed event; listeners only hear about real changes.
  const next = sessionStatuses();
  if (next === told) return;
  told = next;
  for (const listener of listeners) listener(next);
}

/** Called after a change, not on subscribe: read `sessionStatuses()` for the start value. */
export function watchStatuses(listener: (statuses: Statuses) => void): () => void {
  if (!stop) {
    told = sessionStatuses();
    const stopRuntime = watch(refresh);
    const stopMessaging = watchMessaging(refresh);
    stop = () => {
      stopRuntime();
      stopMessaging();
    };
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stop?.();
    stop = null;
  };
}
