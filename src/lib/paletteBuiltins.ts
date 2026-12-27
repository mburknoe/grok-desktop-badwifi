// The commands the palette ships with (F-061). Other features register their own with
// `registerCommands`; nothing here needs to change for that.
import { agentName, refreshAgents } from "./agents";
import { pluginFolder } from "./ext";
import { targets } from "./handoff";
import { composeSidebar } from "./history/model";
import { clearAppCache, historySnapshot } from "./history/runtime";
import { transcriptMatcher } from "./localSearch";
import { applyTerminal, orgSnapshot, renameOrgItem } from "./org/runtime";
import { registerCommands, type Command } from "./palette";
import { scheduleSnapshot } from "./scheduleRuntime";
import { pageLabel, type PageId } from "./settings/pages";
import { buildIndex, crumb } from "./settings/search";
import { allActions } from "./shortcuts";
import { bindingChips } from "./shortcutStore";
import { targetOf, type SideLink, type Target } from "./sidebarNav";
import { endSession, snapshot, stopTurn } from "./terminal/runtime";
import { sessionName, terminalRefs, type Session } from "./terminal/session";
import { customThemes } from "./theme";

export interface PaletteHost {
  run: (actionId: string) => void | Promise<void>;
  activate: (target: Target, focus: boolean) => void | Promise<void>;
  openSettings: (page: PageId, setting: string | null) => void | Promise<void>;
}

function nameOf(session: Session): string {
  return orgSnapshot().items.find((item) => item.id === session.id)?.customTitle ?? sessionName(session);
}

function sessionCommands(host: PaletteHost): Command[] {
  const { sessions, activeId, permissions } = snapshot();
  const byId = new Map(sessions.map((session) => [session.id, session]));
  let matcher: { query: string; hit: (id: string) => boolean } | null = null;
  const inTranscript = (id: string, query: string) => {
    if (matcher?.query !== query) matcher = { query, hit: transcriptMatcher(sessions, query) };
    return matcher.hit(id);
  };
  return targets(sessions, nameOf).map((target) => {
    const session = byId.get(target.id)!;
    const state = permissions[target.id] ? "needs input" : session.phase === "busy" ? "working" : target.state;
    return {
      id: `session:${target.id}`,
      group: "Sessions",
      icon: "term",
      title: `Switch to “${target.name}”`,
      name: target.name,
      subtitle: [agentName(target.agentId), state, target.id === activeId ? "current" : ""].filter(Boolean).join(" · "),
      textMatch: (query) => inTranscript(target.id, query),
      run: () => host.activate({ type: "session", id: target.id }, true),
    };
  });
}

/** The same local list Ctrl+K used to filter: pins, folders, visited chats and loaded history. */
function chatCommands(host: PaletteHost): Command[] {
  const tree = composeSidebar(orgSnapshot(), historySnapshot(), "", { local: true });
  const items = [
    ...tree.pinned,
    ...tree.folders.flatMap((folder) => folder.items),
    ...tree.recent,
    ...(tree.history ?? []).flatMap((group) => group.items),
  ];
  const seen = new Set<string>();
  return items.flatMap((item): Command[] => {
    const url = item.url;
    if (item.kind !== "chat" || !url || seen.has(url)) return [];
    seen.add(url);
    return [{
      id: `chat:${url}`,
      group: "Chats",
      icon: "chat",
      title: item.title,
      run: () => host.activate({ type: "chat-item", id: item.id, url }, true),
    }];
  });
}

/** Grok Bots and Projects from the sidebar tree. A row opens the same target as its sidebar row. */
export function grokLinkCommands(host: PaletteHost): Command[] {
  const tree = composeSidebar(orgSnapshot(), historySnapshot(), "", { local: true });
  const seen = new Set<string>();
  const list = (links: readonly SideLink[] | undefined, kind: "bot" | "project"): Command[] =>
    (links ?? []).flatMap((link): Command[] => {
      const key = `${kind}:${link.url ?? link.bot ?? link.label.toLowerCase()}`;
      const target = targetOf({ key: link.id, kind, section: "chats", depth: 1, label: link.label, url: link.url, clickIndex: link.clickIndex, bot: link.bot });
      if (!target || seen.has(key)) return [];
      seen.add(key);
      return [{
        id: `${kind}:${link.id}`,
        group: kind === "bot" ? "Bots" : "Projects",
        icon: kind === "bot" ? "bot" : "folder",
        title: link.label,
        run: () => host.activate(target, true),
      }];
    });
  return [...list(tree.bots, "bot"), ...list(tree.projects, "project")];
}

async function agentCommands(host: PaletteHost): Promise<Command[]> {
  const state = await refreshAgents();
  const usable = state.agents.filter((agent) => agent.enabled && agent.approved && agent.found);
  // The default agent first: it is what an empty palette offers.
  usable.sort((a, b) => Number(b.id === state.default) - Number(a.id === state.default));
  return usable.map((agent) => ({
    id: `new:${agent.id}`,
    group: "Agent",
    icon: "plus",
    title: `New session with ${agent.name}`,
    keywords: agent.id,
    run: () => host.activate({ type: "new", agent: agent.id }, true),
  }));
}

function currentCommands(host: PaletteHost): Command[] {
  const { sessions, activeId } = snapshot();
  const session = sessions.find((item) => item.id === activeId);
  if (!session) return [];
  const name = nameOf(session);
  const commands: Command[] = [];
  const add = (command: Omit<Command, "group" | "subtitle">) =>
    commands.push({ ...command, group: "This session", subtitle: name });
  if (session.procId && session.phase === "busy") {
    add({ id: "current:stop", icon: "close", title: "Stop the current turn", run: () => stopTurn(session.id) });
  }
  if (session.procId) {
    add({ id: "current:end", icon: "close", title: "End session", run: () => endSession(session.id) });
  }
  add({
    id: "current:rename",
    icon: "term",
    title: "Rename session…",
    input: {
      label: "Rename session",
      value: name,
      submit: async (text) => {
        if (!text.trim()) return;
        // The sidebar adds sessions to the local store, and it may be collapsed.
        applyTerminal(terminalRefs(snapshot().sessions));
        renameOrgItem(session.id, text.trim());
        await host.activate({ type: "session", id: session.id }, true);
      },
    },
  });
  return commands;
}

/** Pages, then single settings. Shortcut rows are left to the Actions group. */
function settingsCommands(host: PaletteHost): Command[] {
  const index = buildIndex({
    actions: [],
    themes: customThemes().map((theme) => theme.name),
    plugins: pluginFolder().plugins,
    schedules: scheduleSnapshot().schedules,
  });
  return index.map((entry): Command => {
    const page = entry.id.startsWith("page.");
    return {
      id: `settings:${entry.id}`,
      group: "Settings",
      icon: "gear",
      title: page ? `Settings: ${pageLabel(entry.page)}` : entry.title,
      subtitle: page ? undefined : crumb(entry),
      keywords: [...(entry.options ?? []), entry.desc ?? ""].join(" "),
      searchOnly: !page,
      run: () => host.openSettings(entry.page, page ? null : entry.id),
    };
  });
}

function actionCommands(host: PaletteHost): Command[] {
  return allActions()
    .filter((action) => action.id !== "palette.open")
    .map((action) => ({
      id: `action:${action.id}`,
      group: action.id.startsWith("view.") && !action.id.startsWith("view.zoom") ? "Go to" : "Actions",
      icon: "keys",
      title: action.label,
      keys: bindingChips(action.id),
      run: () => host.run(action.id),
    }));
}

function cacheCommands(): Command[] {
  return [{
    id: "app:clear-cache",
    group: "Actions",
    icon: "download",
    title: "Reload and clear app cache",
    keywords: "refresh sidebar reset stale troubleshooting",
    run: () => clearAppCache(),
  }];
}

export function registerBuiltinCommands(host: PaletteHost): () => void {
  const stops = [
    registerCommands("sessions", () => sessionCommands(host)),
    registerCommands("chats", () => chatCommands(host)),
    registerCommands("grok-links", () => grokLinkCommands(host)),
    registerCommands("agents", () => agentCommands(host)),
    registerCommands("current-session", () => currentCommands(host)),
    registerCommands("settings", () => settingsCommands(host)),
    registerCommands("actions", () => actionCommands(host)),
    registerCommands("app-cache", () => cacheCommands()),
  ];
  return () => stops.forEach((stop) => stop());
}
