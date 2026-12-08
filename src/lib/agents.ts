// F-040: the agent registry as the UI sees it. Rust detects, validates and launches;
// this keeps the latest list and the few words each surface needs.
import { invoke } from "@tauri-apps/api/core";

export const GROK = "grok";

export interface AgentInfo {
  id: string;
  name: string;
  builtin: boolean;
  command: string;
  args: string[];
  /** Literal `NAME=value` pairs from a manifest. */
  env: string[];
  envPassthrough: string[];
  found: boolean;
  /** The file that would run. */
  resolved: string;
  /** Why something that is there cannot run. */
  problem: string;
  enabled: boolean;
  approved: boolean;
  path: string;
  install: string;
  docs: string;
  signIn: string;
  hash: string;
}

export interface AgentsState {
  default: string;
  agents: AgentInfo[];
  notes: { file: string; reason: string }[];
}

/** Names and sign-in hints to use before the list has loaded. Rust has the same ones. */
const BUILTIN: Record<string, { name: string; mark: string; signIn: string }> = {
  grok: { name: "Grok Build", mark: "G", signIn: "run `grok login` in a terminal" },
  claude: { name: "Claude Code", mark: "C", signIn: "run `claude` once in a terminal to sign in" },
  codex: { name: "Codex CLI", mark: "X", signIn: "run `codex login` in a terminal" },
  gemini: { name: "Gemini CLI", mark: "Ge", signIn: "run `gemini` once in a terminal to sign in" },
  copilot: { name: "GitHub Copilot CLI", mark: "P", signIn: "run `copilot` in a terminal and use /login" },
  cursor: { name: "Cursor CLI", mark: "U", signIn: "run `cursor-agent login` in a terminal" },
  opencode: { name: "OpenCode", mark: "O", signIn: "run `opencode auth login` in a terminal" },
  goose: { name: "goose", mark: "go", signIn: "run `goose configure` in a terminal" },
  qwen: { name: "Qwen Code", mark: "Q", signIn: "run `qwen` once in a terminal to sign in" },
  kimi: { name: "Kimi Code", mark: "K", signIn: "run `kimi login` in a terminal" },
};

let state: AgentsState = { default: GROK, agents: [], notes: [] };
const listeners = new Set<() => void>();

export function agentsSnapshot(): AgentsState {
  return state;
}

export function watchAgents(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function apply(payload: unknown): AgentsState {
  const next = payload as Partial<AgentsState> | null | undefined;
  if (next && Array.isArray(next.agents) && typeof next.default === "string") {
    state = { default: next.default, agents: next.agents, notes: next.notes ?? [] };
    for (const listener of listeners) listener();
  }
  return state;
}

/** Look again. Detection is a few file checks, so surfaces call this as they open. */
export async function refreshAgents(): Promise<AgentsState> {
  try {
    return apply(await invoke("agents_list"));
  } catch {
    return state;
  }
}

/** A change in Settings. Throws Rust's short reason. */
export async function changeAgent(
  command: "agents_set_default" | "agents_set_enabled" | "agents_set_path" | "agents_approve",
  args: Record<string, unknown>,
): Promise<AgentsState> {
  return apply(await invoke(command, args));
}

export function agentInfo(id: string): AgentInfo | null {
  return state.agents.find((agent) => agent.id === id) ?? null;
}

export function agentName(id: string): string {
  return agentInfo(id)?.name ?? BUILTIN[id]?.name ?? id;
}

/** One or two letters for the badge. */
export function agentMark(id: string, name = agentName(id)): string {
  return BUILTIN[id]?.mark ?? (name.match(/[A-Za-z0-9]/)?.[0].toUpperCase() || "?");
}

/** How to sign in, which is always the agent's own job. `offered` is from `initialize`. */
export function signInHint(id: string, offered = ""): string {
  if (BUILTIN[id]) return BUILTIN[id].signIn;
  return offered || "sign in with the agent's own CLI, then try again";
}

/** The launch command as one line, for showing only. */
export function launchLine(agent: Pick<AgentInfo, "command" | "args">): string {
  return [agent.command, ...agent.args].join(" ");
}
