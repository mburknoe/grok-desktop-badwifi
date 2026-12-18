// F-082: Global Agent Usage settings. Same local store as the other chrome prefs (see usage/prefs.ts).
export const POSITIONS = [
  { id: "bottom", label: "Bottom well" },
  { id: "top", label: "Top bar" },
] as const;
export const ALIGNS = [
  { id: "left", label: "Left" },
  { id: "center", label: "Center" },
  { id: "right", label: "Right" },
] as const;

export type AgentUsagePosition = (typeof POSITIONS)[number]["id"];
export type AgentUsageAlign = (typeof ALIGNS)[number]["id"];

export interface AgentUsagePrefs {
  enabled: boolean;
  position: AgentUsagePosition;
  align: AgentUsageAlign;
}

export const DEFAULT_PREFS: AgentUsagePrefs = { enabled: false, position: "bottom", align: "left" };

const KEY = "grok-desktop.agent-usage";
const EVENT = "gd-agent-usage";

export function normalizePrefs(raw: unknown): AgentUsagePrefs {
  const record = raw && typeof raw === "object" ? (raw as Partial<Record<keyof AgentUsagePrefs, unknown>>) : {};
  const position = POSITIONS.find((item) => item.id === record.position)?.id ?? DEFAULT_PREFS.position;
  const align = ALIGNS.find((item) => item.id === record.align)?.id ?? DEFAULT_PREFS.align;
  return { enabled: record.enabled === true, position, align };
}

export function loadAgentUsagePrefs(): AgentUsagePrefs {
  try {
    const text = localStorage.getItem(KEY);
    return normalizePrefs(text ? JSON.parse(text) : null);
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function commitAgentUsagePrefs(patch: Partial<AgentUsagePrefs>): AgentUsagePrefs {
  const next = normalizePrefs({ ...loadAgentUsagePrefs(), ...patch });
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // The in-session choice still applies.
  }
  window.dispatchEvent(new CustomEvent<AgentUsagePrefs>(EVENT, { detail: next }));
  return next;
}

export function onAgentUsagePrefs(fn: (prefs: AgentUsagePrefs) => void): () => void {
  const handler = (event: Event) => fn((event as CustomEvent<AgentUsagePrefs>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
