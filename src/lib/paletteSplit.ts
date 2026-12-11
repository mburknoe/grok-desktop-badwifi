// F-065: the split view's commands in the palette.
import { targets } from "./handoff";
import { agentName } from "./agents";
import { orgSnapshot } from "./org/runtime";
import { registerCommands, type Command } from "./palette";
import { snapshot } from "./terminal/runtime";
import { sessionName, type Session } from "./terminal/session";
import type { Split } from "./terminal/panes";

export interface SplitHost {
  split: () => Split | null;
  beside: (id: string) => void | Promise<void>;
  /** Close the pane without focus. */
  close: () => void | Promise<void>;
}

const nameOf = (session: Session) =>
  orgSnapshot().items.find((item) => item.id === session.id)?.customTitle ?? sessionName(session);

export function splitCommands(host: SplitHost): Command[] {
  const { sessions, activeId } = snapshot();
  const split = host.split();
  // Nothing to be beside until a session is open.
  if (!activeId) return [];
  const commands: Command[] = split
    ? [{ id: "split:close", group: "This session", icon: "close", title: "Close split view", run: host.close }]
    : [];
  const shown = new Set(split ? split.ids : [activeId]);
  for (const target of targets(sessions, nameOf)) {
    if (shown.has(target.id)) continue;
    commands.push({
      id: `beside:${target.id}`,
      group: "This session",
      icon: "sidebar",
      title: `Open “${target.name}” beside`,
      subtitle: agentName(target.agentId),
      keywords: "split pane side by side",
      run: () => host.beside(target.id),
    });
  }
  return commands;
}

export const registerSplitCommands = (host: SplitHost) => registerCommands("split", () => splitCommands(host));
