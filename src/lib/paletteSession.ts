// F-067: the active session's features in the palette. Each command does what its
// chip, button or menu does, and is there only when that control would work.
// Compact is F-063's own command (components/ContextRing.svelte).
import { refreshAgents } from "./agents";
import { registerCommands, type Command } from "./palette";
import { collectChanges } from "./terminal/changes";
import { currentName } from "./terminal/config";
import { planProgress } from "./terminal/plan";
import { closeReview, review } from "./terminal/review.svelte";
import { setAcceptAll, setConfig, snapshot } from "./terminal/runtime";
import type { Session } from "./terminal/session";

export interface SessionHost {
  /** The Terminal view, with the changes panel open. */
  showChanges: () => void | Promise<void>;
  /** The Terminal view, scrolled to the newest plan. */
  showPlan: () => void | Promise<void>;
  handoff: (sessionId: string, agentId: string) => void | Promise<void>;
}

/** Mode, model and effort. */
const CATEGORIES: readonly string[] = ["mode", "model", "thought_level"];

const GROUP = "This session";

function activeSession(): Session | null {
  const { sessions, activeId } = snapshot();
  return sessions.find((session) => session.id === activeId) ?? null;
}

export function panelCommands(host: SessionHost): Command[] {
  const session = activeSession();
  if (!session) return [];
  const commands: Command[] = [];
  const add = (command: Omit<Command, "group" | "listed">) => commands.push({ ...command, group: GROUP, listed: true });
  if (review.open) {
    add({ id: "review:toggle", icon: "page", title: "Close the changes panel", keywords: "review diff files side panel", run: closeReview });
  } else if (collectChanges(session.blocks, session.cwd).length > 0) {
    add({ id: "review:toggle", icon: "page", title: "Show changes", keywords: "review diff files revert side panel", run: host.showChanges });
  }
  const plan = planProgress(session.blocks);
  if (plan) {
    add({ id: "session:plan", icon: "page", title: "Show plan", subtitle: `${plan.done} of ${plan.total} done`, keywords: "checklist steps", run: host.showPlan });
  }
  return commands;
}

/** F-069: needs a live agent, like the button. */
export function acceptAllCommands(): Command[] {
  const session = activeSession();
  if (!session || (session.phase !== "ready" && session.phase !== "busy")) return [];
  const on = !!snapshot().acceptAll[session.id];
  return [
    {
      id: "session:accept-all",
      group: GROUP,
      listed: true,
      icon: "gear",
      title: on ? "Turn off Accept all" : "Turn on Accept all",
      subtitle: on ? "Permission requests ask again" : "Approve every permission request in this session",
      keywords: "permissions approve allow bypass yolo auto",
      run: () => setAcceptAll(session.id, !on),
    },
  ];
}

/** The same conditions as the header's agent menu (AgentSwitcher). */
export async function handoffCommands(host: SessionHost): Promise<Command[]> {
  const before = activeSession();
  if (!before) return [];
  const { agents } = await refreshAgents();
  // Read again: the session may have moved on while the agents were looked up.
  const session = activeSession();
  if (!session || session.phase === "busy" || session.phase === "starting") return [];
  if (!session.blocks.some((block) => block.kind === "user" || block.kind === "agent")) return [];
  return agents
    .filter((agent) => agent.id !== session.agentId && agent.enabled && agent.approved && agent.found)
    .map((agent) => ({
      id: `handoff:${agent.id}`,
      group: GROUP,
      listed: true,
      icon: "plus",
      title: `Hand off to ${agent.name}`,
      subtitle: "New session in this folder, with a note ready to send",
      keywords: `switch agent ${agent.id}`,
      run: () => host.handoff(session.id, agent.id),
    }));
}

/** One command for each value the session is not on, in the agent's words. */
export function configCommands(): Command[] {
  const session = activeSession();
  // The chips are disabled without a live agent.
  if (!session || (session.phase !== "ready" && session.phase !== "busy")) return [];
  return (session.config ?? []).flatMap((option) => {
    if (option.type !== "select" || !CATEGORIES.includes(option.category)) return [];
    return option.groups.flatMap((group) =>
      group.choices
        .filter((choice) => choice.value !== option.current)
        .map((choice): Command => ({
          id: `config:${option.id}:${choice.value}`,
          group: GROUP,
          listed: true,
          icon: "gear",
          title: `${option.name}: ${choice.name}`,
          subtitle: `Currently ${currentName(option)}`,
          keywords: `switch change set ${option.category === "thought_level" ? "effort thinking" : option.category} ${group.name}`,
          run: () => setConfig(session.id, option.id, choice.value),
        })),
    );
  });
}

export function registerSessionCommands(host: SessionHost): () => void {
  const stops = [
    registerCommands("session-panels", () => panelCommands(host)),
    registerCommands("session-handoff", () => handoffCommands(host)),
    registerCommands("session-config", configCommands),
    registerCommands("session-accept-all", acceptAllCommands),
  ];
  return () => stops.forEach((stop) => stop());
}
