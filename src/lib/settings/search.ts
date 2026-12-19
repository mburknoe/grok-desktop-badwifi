// The Settings search index and matching (F-037). No Tauri imports.
import { APP_ICONS } from "../appIcon";
import type { Action } from "../shortcuts";
import { BUILTINS } from "../theme";
import { USAGE_MODES } from "../usage/prefs";
import { SETTINGS_PAGES, pageLabel, type PageId } from "./pages";

export interface Entry {
  /** Matches data-setting (outline) and data-title (underline) in the page. */
  id: string;
  page: PageId;
  section: string;
  title: string;
  /** Option and button labels. */
  options?: string[];
  desc?: string;
  /** Outlined instead when `id` is not on screen (Max width outside Full width). */
  fallback?: string;
}

export interface IndexSources {
  actions: readonly Action[];
  themes?: readonly string[];
  plugins?: readonly { id: string; name: string; commands: readonly { label: string }[] }[];
  schedules?: readonly { id: string; name: string; prompt: string }[];
  canRestart?: boolean;
}

/** Page intros that are not part of any one setting. */
const PAGE_HINTS: Partial<Record<PageId, string>> = {
  scheduled: "A schedule starts a normal Terminal session with this prompt. It runs while the app is open. Nothing is approved for you.",
  shortcuts: "Keyboard shortcuts. Click a row, then press the new combination. Esc cancels. Typing keys are refused.",
  plugins: "Off until you turn one on. A plugin can add themes and commands. It does not run its own code.",
  updates: "New builds come from GitHub Releases for Windows and Linux.",
};

export function buildIndex(sources: IndexSources): Entry[] {
  const entries: Entry[] = [
    {
      id: "appearance.icon",
      page: "appearance",
      section: "App icon",
      title: "App icon",
      options: APP_ICONS.map((icon) => icon.label),
      desc: "Pick the mark shown inside the app: sidebar header, About and the empty state. The window, taskbar and .exe icon stays Default.",
    },
    {
      id: "appearance.theme",
      page: "appearance",
      section: "Theme",
      title: "Theme",
      options: [...BUILTINS.map((theme) => theme.label), ...(sources.themes ?? [])],
      desc: "Grok Dark is the default. System follows this device. Your choice is saved here.",
    },
    {
      id: "appearance.folder",
      page: "appearance",
      section: "Theme",
      title: "Open themes folder",
      options: ["Reload themes"],
      desc: "Drop a .json file in that folder. A bad file is skipped.",
    },
    {
      id: "appearance.usage",
      page: "appearance",
      section: "",
      title: "Usage display",
      options: USAGE_MODES.map((mode) => mode.label),
      desc: "Weekly limit. The sidebar bar becomes a ring while the sidebar is collapsed.",
    },
    {
      id: "appearance.agentUsage",
      page: "appearance",
      section: "",
      title: "Global Agent Usage",
      options: ["Bottom well", "Top bar", "Left", "Center", "Right", "Compact (+N)", "All providers", "Install", "Copy install prompt"],
      desc: "Agent usage: plan limits and reset times for your coding agents, from ai-usagebar. Off by default.",
    },
    {
      id: "chat.width",
      page: "chat",
      section: "Layout",
      title: "Chat width",
      options: ["Full width", "Reading column", "grok.com default"],
      desc: "Wide tables and code use the whole pane. Text in a column, as in the mockups. grok.com's own layout, unchanged.",
    },
    {
      id: "chat.maxWidth",
      page: "chat",
      section: "Layout",
      title: "Max width",
      options: ["Fill pane"],
      desc: "Optional. Empty fills the pane. A number caps the column, in pixels.",
      fallback: "chat.width",
    },
    {
      id: "chat.hideSidebar",
      page: "chat",
      section: "grok.com page",
      title: "Hide grok.com sidebar",
      desc: "Our sidebar already has its chats, projects and account entries. Turn this off to see grok.com's own sidebar too.",
    },
    {
      id: "chat.themePage",
      page: "chat",
      section: "grok.com page",
      title: "Theme the grok.com page",
      desc: "The chat page follows the app theme. Turn off if grok.com looks wrong after one of its updates.",
    },
    {
      id: "terminal.cli",
      page: "terminal",
      section: "Terminal",
      title: "grok CLI path",
      options: ["Save", "Clear", "Search PATH"],
      desc: "Optional. Leave empty to search PATH. Use the full path to the grok program.",
    },
    {
      id: "terminal.notify",
      page: "terminal",
      section: "Terminal",
      title: "Notify when an agent needs input or finishes",
      desc: "For sessions you are not looking at. A system notification too while the window is in the background.",
    },
    {
      id: "terminal.agents",
      page: "terminal",
      section: "Agents",
      title: "Agents",
      options: ["Grok Build", "Claude Code", "Codex CLI", "Gemini CLI", "GitHub Copilot CLI", "Cursor CLI", "OpenCode", "goose", "Qwen Code", "Kimi Code", "Default agent", "Agent path", "Add agent", "Reload agents"],
      desc: "Agents found on this computer. The app never installs them; a missing one shows its install hint.",
    },
    {
      id: "terminal.messaging",
      page: "terminal",
      section: "Sessions talking to each other",
      title: "Let sessions message each other",
      desc: "Each first contact between two sessions still asks you.",
    },
    {
      id: "terminal.hops",
      page: "terminal",
      section: "Sessions talking to each other",
      title: "Hop limit",
      desc: "Messages agents may exchange in one chain before it pauses. 1–32, default 8.",
    },
    {
      id: "scheduled.pause",
      page: "scheduled",
      section: "",
      title: "Pause all scheduled tasks",
      options: ["Resume scheduled tasks"],
    },
    {
      id: "scheduled.new",
      page: "scheduled",
      section: "",
      title: "New schedule",
      options: ["Name", "Prompt", "Folder", "Every", "Daily", "Weekly"],
    },
    ...(sources.schedules ?? []).map((item): Entry => ({
      id: `schedule.${item.id}`,
      page: "scheduled",
      section: "Schedules",
      title: item.name,
      options: ["Run now", "Edit", "Delete"],
      desc: item.prompt,
    })),
    { id: "shortcuts.resetAll", page: "shortcuts", section: "", title: "Reset all", desc: "Restore the default keyboard shortcuts." },
    ...sources.actions.map((action): Entry => ({
      id: `shortcut.${action.id}`,
      page: "shortcuts",
      section: action.group,
      title: action.label,
    })),
    { id: "plugins.folder", page: "plugins", section: "", title: "Open folder", desc: "Plugins folder." },
    { id: "plugins.reload", page: "plugins", section: "", title: "Reload plugins" },
    ...(sources.plugins ?? []).map((plugin): Entry => ({
      id: `plugin.${plugin.id}`,
      page: "plugins",
      section: "Installed",
      title: plugin.name,
      options: plugin.commands.map((command) => command.label),
    })),
    {
      id: "updates.auto",
      page: "updates",
      section: "",
      title: "Automatic updates",
      desc: "Checks on launch and every few hours, downloads in the background, and shows a small prompt at the bottom of the window. An update also installs the next time you open the app.",
    },
    {
      id: "updates.test",
      page: "updates",
      section: "",
      title: "Include test builds",
      desc: "Alpha and beta milestone builds. Turn off to follow stable releases only.",
    },
    { id: "updates.version", page: "updates", section: "", title: "Version", options: ["Update available"] },
    { id: "updates.check", page: "updates", section: "", title: "Check for updates" },
    ...(sources.canRestart
      ? [{ id: "updates.restart", page: "updates", section: "", title: "Restart to update" } satisfies Entry]
      : []),
    { id: "updates.channel", page: "updates", section: "", title: "Last checked", options: ["Channel", "stable", "test builds"] },
    { id: "about.app", page: "about", section: "", title: "Grok Desktop", options: ["Version"], desc: "Unofficial desktop client for grok.com and the grok CLI" },
    {
      id: "about.reload",
      page: "about",
      section: "Troubleshooting",
      title: "Reload and clear app cache",
      desc: "Reads the sidebar again and reloads grok.com. You stay signed in, and your settings and pins are kept.",
    },
    {
      id: "about.history",
      page: "about",
      section: "Troubleshooting",
      title: "History diagnostics",
      options: ["Refresh", "List request", "HTTP status", "Probe", "Conversations list path", "Resource paths", "Copy bot row markup"],
      desc: "Labels only. No chat titles and no request bodies.",
    },
  ];

  const pages: Entry[] = SETTINGS_PAGES.map((page) => ({
    id: `page.${page.id}`,
    page: page.id,
    section: "",
    title: page.label,
    desc: PAGE_HINTS[page.id],
  }));
  const order = (entry: Entry) => SETTINGS_PAGES.findIndex((page) => page.id === entry.page);
  return [...pages, ...entries].sort((a, b) => order(a) - order(b));
}

export function crumb(entry: Entry): string {
  if (entry.id.startsWith("page.")) return `Settings › ${entry.title}`;
  return entry.section ? `${pageLabel(entry.page)} › ${entry.section}` : pageLabel(entry.page);
}

function words(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * Every word must appear. A name match ranks above an option label, then a
 * description, then the page or section name. Ties keep page order.
 */
export function search(entries: readonly Entry[], query: string): Entry[] {
  const wanted = words(query);
  if (wanted.length === 0) return [];
  const hits: { entry: Entry; tier: number }[] = [];
  for (const entry of entries) {
    let text = "";
    const layers = [
      entry.title,
      (entry.options ?? []).join(" "),
      entry.desc ?? "",
      `${pageLabel(entry.page)} ${entry.section}`,
    ];
    const tier = layers.findIndex((layer) => {
      text += ` ${layer.toLowerCase()}`;
      return wanted.every((word) => text.includes(word));
    });
    if (tier >= 0) hits.push({ entry, tier });
  }
  return hits.sort((a, b) => a.tier - b.tier).map((hit) => hit.entry);
}

/** Split a title around the matched words, for underlining. */
export function markParts(title: string, query: string): { text: string; hit: boolean }[] {
  const lower = title.toLowerCase();
  const marked = new Array<boolean>(title.length).fill(false);
  for (const word of words(query)) {
    for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + word.length)) {
      marked.fill(true, at, at + word.length);
    }
  }
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < title.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === marked[i]) last.text += title[i];
    else parts.push({ text: title[i], hit: marked[i] });
  }
  return parts;
}
