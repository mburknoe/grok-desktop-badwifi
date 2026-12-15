// F-076: the prompt that asks an agent to install another agent, and where it goes.
// No new data: the command comes from the registry (already per OS, from Rust).
import type { AgentInfo, AgentsState } from "./agents";

export type InstallInfo = Pick<AgentInfo, "name" | "command" | "install" | "docs">;

export function isWindows(): boolean {
  return typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent);
}

/** One self-contained paragraph an agent can act on without more context. */
export function installPrompt(agent: InstallInfo, windows = isWindows()): string {
  const install = agent.install.trim();
  const adapter = install.includes("@agentclientprotocol/");
  const what = adapter ? `the ${agent.name} agent adapter` : agent.name;
  let how: string;
  if (/^see\s/i.test(install)) how = `follow these instructions (${install})`;
  else if (install) how = `run \`${install}\`` + (/^npm\s/.test(install) ? " (install Node.js/npm first if missing)" : "");
  else if (agent.docs) how = `follow the install instructions at ${agent.docs}`;
  else how = "find the official install instructions and follow them";
  const check = windows ? `where ${agent.command}` : `command -v ${agent.command}`;
  const docs = install && agent.docs ? ` Docs: ${agent.docs}.` : "";
  return (
    `Install ${what} for Grok Desktop: ${how}, then confirm the \`${agent.command}\` command is on PATH (\`${check}\`).${docs} ` +
    "Don't sign in or change anything else. Report back when done."
  );
}

interface Target {
  id: string;
  agentId: string;
  phase: string;
  cwd?: string;
}

export type InstallRoute = { kind: "session"; id: string } | { kind: "default"; agent: string } | { kind: "none"; why: string };

const runnable = (agent: AgentInfo | undefined) => !!agent && agent.found && agent.approved;

/**
 * The session's own agent when it can take a prompt now (ready, or a draft that starts on send).
 * Otherwise a new session with the default agent.
 */
export function installRoute(session: Target | null, state: AgentsState): InstallRoute {
  const own = session ? state.agents.find((agent) => agent.id === session.agentId) : undefined;
  if (session && (session.phase === "ready" || session.phase === "draft") && runnable(own)) return { kind: "session", id: session.id };
  const def = state.agents.find((agent) => agent.id === state.default);
  if (def && runnable(def) && def.enabled) return { kind: "default", agent: def.id };
  return { kind: "none", why: "No agent that is installed and approved can take it." };
}

export interface InstallHost {
  session: Target | null;
  agents: AgentsState;
  newSession: (options: { agent: string; folder: string }) => Promise<string | null>;
  sendPrompt: (id: string, text: string) => Promise<boolean>;
}

export type InstallResult = { ok: true; id: string; started: boolean } | { ok: false; why: string };

/** Send the install prompt. It is a normal prompt: the agent's own permission asks apply. */
export async function sendInstall(agent: InstallInfo, host: InstallHost, windows = isWindows()): Promise<InstallResult> {
  const text = installPrompt(agent, windows);
  const route = installRoute(host.session, host.agents);
  if (route.kind === "none") return { ok: false, why: route.why };
  let id: string;
  let started = false;
  if (route.kind === "session") id = route.id;
  else {
    const made = await host.newSession({ agent: route.agent, folder: host.session?.cwd ?? "" });
    if (!made) return { ok: false, why: "Couldn't start a session." };
    id = made;
    started = true;
  }
  if (!(await host.sendPrompt(id, text))) return { ok: false, why: "The agent didn't take the prompt." };
  return { ok: true, id, started };
}

/** Clipboard write that also works where the async API is refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.append(area);
    area.select();
    try {
      return document.execCommand("copy");
    } finally {
      area.remove();
    }
  }
}
