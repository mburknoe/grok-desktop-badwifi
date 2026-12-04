// Asks Rust to pull history. The grok.com page is never given a way to call us.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { emptyHistory, parseHistoryPayload, parseInventory, type HistoryView } from "./model";

const listeners = new Set<() => void>();
let view: HistoryView = emptyHistory();
let chain: Promise<void> = Promise.resolve();
let search = "";

export function watchHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function historySnapshot(): HistoryView {
  return view;
}

export type { HistoryView };

export function refreshHistory(nextSearch: string, pageToken = "", reason = "startup"): Promise<void> {
  search = nextSearch;
  return enqueue(async () => {
    try {
      const raw = await invoke<string>("history_list", { search: nextSearch, pageToken, reason });
      if (!raw) return;
      if (nextSearch !== search) return;
      const parsed = parseHistoryPayload(raw);
      view = { ...view, ...parsed };
      emit();
      if (reason === "startup" || reason === "route" || (parsed.status === "ok" && reason !== "page")) {
        await pullInventory();
      }
    } catch {
      if (nextSearch !== search) return;
      view = {
        ...view,
        status: "unavailable",
        source: "none",
        reason: "error",
        httpStatus: 0,
        items: pageToken ? view.items : [],
        groups: pageToken ? view.groups : [],
        nextPageToken: "",
      };
      emit();
    }
  });
}

async function pullInventory(): Promise<void> {
  try {
    const raw = await invoke<string>("history_inventory");
    view = { ...view, entries: parseInventory(raw) };
    emit();
  } catch {
    // Fixed entries still show. A miss falls back to Show grok.com sidebar.
  }
}

export function loadMoreHistory(): Promise<void> {
  if (!view.nextPageToken) return Promise.resolve();
  return refreshHistory(search, view.nextPageToken, "page");
}

export function reloadHistory(): Promise<void> {
  return refreshHistory(search, "", "retry");
}

let retryListening = false;

/** Rust emits this only when the retry policy wants a pull. */
export function listenForHistoryRetry(): void {
  if (retryListening) return;
  retryListening = true;
  void listen("gd-history-retry", (event) => {
    const reason = typeof event.payload === "string" ? event.payload : "ready";
    void refreshHistory(search, "", reason);
  }).catch(() => {
    retryListening = false;
  });
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const job = chain.then(task, task);
  chain = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}

function emit(): void {
  for (const listener of listeners) listener();
}
