# Grok Desktop Terminal: feature research and priorities

Prepared Dec 10, 2026 for Mike's review. Nothing here has been added to FEATURES.md or the repo yet.
Mockups: `01-session.png`, `02-multi-agent.png`, `03-history-palette.png`, `04-plan-review.png` (same folder).

**Legend.** Have = shipped in main (F-0xx). Partial = something exists but thin. New = not there.
**Source** = the product that does it best, so the idea is credible and you can go look at it.

## What we have today (baseline)

| Area | Status |
|---|---|
| Agent picker + registry: Grok, Claude Code, Codex, Gemini, Copilot, Cursor, OpenCode, goose, Qwen, Kimi, user manifests (F-040) | Have |
| Agent badge on each session, agent table in Settings | Have |
| Session list in sidebar, names, rename/delete, survive restart, Resume/Continue (F-036) | Have |
| Stable session IDs, hub, sessions message each other with Allow once / Always / Deny, chain pause (F-041, F-042) | Have |
| Send to Chat / Chat handoff (F-043) | Have |
| Plain transcript, markdown, collapsed Thinking, flat tool cards, Stop, per-session drafts, queued-message handling | Have |
| Permission prompt (ACP request_permission) as a flat card | Have, basic |
| Token counts + context used/size in the usage bar | Partial (no per-session meter) |
| Plan block | Partial (plain text, no progress) |
| Diff text inside tool card | Partial (raw text, no review) |
| Scheduled tasks (F-008) | Have (could drive background agents later) |

What ACP already hands us for free, which we do not render yet: `configOptions` (mode, model, thought level, speed), `available_commands_update` (slash commands), `plan` entries with status, `usage_update`, context compaction notices, subagent sessions, `session/list`, `session/load`, `session/resume`, `session/close`, diff content inside tool calls. Most "Next" items below are mostly UI work on data the agents already send.

---

## NEXT RELEASE (recommended, in this order)

### 1. Switching and control

| # | Feature | Status | Inspiration |
|---|---|---|---|
| N1 | **Chips under the composer: agent, model, mode, effort.** Built from ACP `configOptions`; change mid-session. Mode names come from the agent (Ask / Accept edits / Plan / Auto...), so no hard-coding. | New | Claude Desktop (mode + model row under the prompt), Zed (selectors from the agent), Codex (/model, /permissions) |
| N2 | **Agent switcher in the composer + "Hand off to...".** One click starts a new session in another agent in the same folder, seeded with a summary of this one (the old session stays, linked). Real mid-session agent swap is not possible over ACP, so handoff is the honest version. | New (picker exists for new sessions only) | Zed "New from summary", Amp "Handoff", Cursor local/cloud handoff |
| N3 | **Command palette (Ctrl+K).** Switch session, new session with agent X, set mode/model, stop, rename, open settings, jump to message. | New | Zed, Warp, Cursor (Cmd+Shift+P), Codex slash popup |
| N4 | **Slash commands + @-mentions.** `/` lists the agent's own commands (ACP available_commands); `@` picks files from the session folder. | New | Codex, Claude Code, Gemini CLI, Zed |

### 2. Seeing and trusting what agents do

| # | Feature | Status | Inspiration |
|---|---|---|---|
| N5 | **Approval card v2.** Shows the actual diff or command, then Allow once / Allow for this session / Deny, with keyboard keys (Y / A / N). Shows which mode is active. | Partial | Claude Desktop (accept/reject per change), Zed (per-tool permission), Codex approvals |
| N6 | **Changes summary + review pane.** "3 files, +42 -7" chip under each turn; opens a per-file diff; accept or revert a hunk; line comments go back to the agent as the next prompt. First cut: read-only diff + revert file. | Partial | Zed Review Changes, Codex diff pane with inline comments, Conductor diff viewer, Claude Desktop diff view |
| N7 | **Context meter + cost per session.** Ring in the composer (used / window), tokens and cost in a tooltip, one-click Compact when it passes ~80%. | Partial | Claude Code /context + /compact, Codex /status, Gemini CLI /stats |
| N8 | **Plan / to-do panel.** Render ACP `plan` entries as a checklist with pending / running / done; collapses to "3 of 7" in the header. | Partial | Codex task sidebar, Claude Desktop Plan pane, Cursor plan mode |

### 3. Many sessions at once

| # | Feature | Status | Inspiration |
|---|---|---|---|
| N9 | **Status on every session: working / needs input / done / error, with an unread dot.** Sidebar and tab strip; "needs input" floats to the top. | New | Herdr (blocked / working / done roll-up), Warp (tab status icons), Codex (review queue), Amp (Running / Waiting groups) |
| N10 | **Notifications.** OS notification + in-app toast when a background session needs input or finishes. Click jumps to it. Per-session mute. | New | Warp agent notifications (+ mailbox), Claude Desktop, Herdr |
| N11 | **Side-by-side split (2 panes).** Open any session next to the current one; focused pane is bright, the other is dimmed. | New | Claude Desktop split view, iTerm2 dimmed inactive pane, Herdr |

### 4. Quick wins (small, ship with the above)

- Esc once = Stop; Esc Esc on empty composer = rewind picker (when checkpoints land). Source: Claude Code.
- Up arrow recalls previous prompts; Ctrl+R searches them. Source: every shell, Claude Code, Codex.
- Copy button on code blocks and per-message; "Copy transcript". Source: Warp blocks, ChatGPT/Claude.
- Search inside the transcript (Ctrl+F, already in app for chat). Source: iTerm2, WezTerm, Ghostty.
- Jump to previous / next prompt (Ctrl+Up / Down). Source: iTerm2 / Ghostty shell integration marks.
- Rename session from the header; auto-title from first prompt (rename exists). Source: Claude Desktop.
- Type while the agent works: message is sent as a steer (already partly there with queue). Source: Claude Desktop, Codex.

---

## LATER (after the next release)

| Feature | Status | Inspiration |
|---|---|---|
| **Git worktree per session** (toggle on New session: Local / Worktree), branch name shown in header, open PR / merge / archive from the app | New | Conductor, Codex app (Local / Worktree / Cloud), Superset, Claude Code `--worktree`, Cursor |
| **Checkpoints + rewind.** Snapshot the working tree to a private git ref before each prompt; Rewind: code only / conversation only / both. Agent-agnostic, works for all 10 agents. | New | Conductor checkpoints, Claude Code /rewind, Gemini CLI checkpointing, Cline per-tool-call checkpoints, Aider /undo |
| **Session grid / dashboard.** Cards for every live session: agent, branch, status, last line, usage; click to focus. | New | Herdr agents list, Warp Agent Management panel, Codex command-center, Cursor Agents window |
| **Fork session** (branch a conversation from any message) | New | Codex /fork, Claude Desktop side chats |
| **History search + resume across all agents** (full text, filter by agent / folder / date) | Partial | Amp thread search, Gemini /resume browser, Codex /resume, Claude Code /resume |
| **Side chat** (ask a question using the session's context without polluting it) | New | Claude Desktop /btw |
| **Background tasks / subagents pane** (list, open output, stop) | New | Claude Desktop Background tasks, Amp subagents, ACP subagent sessions |
| **MCP / tools panel** (what's connected to this session, per-tool allow / deny, loopback hub tools visible) | New | Zed profiles + per-tool permissions, Claude Desktop connectors, Cline |
| **Integrated shell pane** in the session folder (real PTY) | New | Claude Desktop terminal pane, Superset, Zed Terminal Threads |
| **Per-agent profiles**: default mode, model, folder, env, allowed tools; "Reviewer" = Claude in Plan mode | New | Zed profiles, Roo/Cline modes |
| **Suggested next prompt** (ghost text, Tab to accept) | New | Claude Desktop |
| **Git bar**: branch, dirty count, commit / push / PR buttons | New | Warp charms, Codex git tools, Conductor |
| **Schedule an agent run** (hook F-008 into Terminal; results land in a review queue) | Partial | Codex Automations + review queue |
| **Usage dashboard per agent** (tokens, cost, time) | Partial | Warp management panel, Codex /status |
| **Remote control from phone** (F-044) | Planned | Claude Dispatch, Cursor mobile, Conductor |

## MAYBE (interesting, uncertain fit)

| Feature | Why maybe | Inspiration |
|---|---|---|
| Raw TUI mode: run an agent's own CLI in a real PTY inside a session | Covers agents with no ACP adapter; loses the structured UI | Zed Terminal Threads, Superset, Herdr |
| Browser / preview pane for the running app | Big; useful for web projects | Claude Desktop Browser pane, Cursor |
| Cloud agents on a remote machine / SSH sessions | Needs F-044 first | Claude Desktop (Cloud / SSH), Conductor Cloud, Cursor |
| Shared session links / multiplayer | Needs accounts and privacy rules | Conductor, Amp, Warp |
| Architect + editor two-model flow | Agent-side; we'd only expose the toggle | Aider /architect, Cursor plan with one model and build with another |
| AI comments in files (`// AI!`) watch mode | Editor-side workflow | Aider --watch-files |
| Voice input in the composer | Chat already has voice | Warp |
| Computer use | Agent-side feature | Claude Desktop |

---

## Design rules these must follow (DESIGN.md)

- Tokens only; Grok Dark default, Ayu Dark and all themes must work. No hard-coded colors.
- Flat cards with 1px borders; no shadows except popovers; no gradients, no purple.
- No chat bubbles; transcript stays a single ~800px column; composer is the rounded island at the bottom.
- Status uses the existing palette: success = done, warn = needs input, danger = error, accent = focus only.
- Chips are small 12px outlined controls; primary action is solid ink.

## Feasibility notes

- N1, N4, N8, N7 are UI over ACP data we already receive (`configOptions`, `available_commands_update`, `plan`, `usage_update`).
- N5, N6 use diff content inside ACP tool calls; reverting a file needs the app to write files (fs capability) or run `git checkout` in the folder.
- N9, N10 need only the hub's per-session state (idle / busy / queued / stopped) plus a "waiting on permission" flag the hub already knows about.
- N2 handoff = summarize transcript (ask the old agent for a handoff note) then start a new session with it as the first prompt. Agents cannot be swapped inside one ACP session.
- Checkpoints (Later) can be done by the app with `git stash create` / private refs, so it works with every agent.
- Per-agent differences are real: some agents expose no model list, no plan, or no usage. The UI must hide controls the agent does not offer, never fake them (same rule as F-003).

## Sources

Claude Code Desktop docs (code.claude.com/docs/en/desktop, /checkpointing, /worktrees); Codex app (openai.com/index/introducing-the-codex-app, Codex app features docs, Codex slash commands); Zed Agent Panel and External Agents docs, ACP registry; Conductor docs (workspaces, checkpoints, diff viewer); Warp docs (Terminal and Agent modes, Agent Notifications, Managing cloud agents); Cursor 2.0 changelog + Agents Window; Herdr docs (Agents, state roll-ups); Superset/Paradev README; Gemini CLI docs (checkpointing, session management, plan mode); Amp docs (threads, handoff, subagents); Aider docs (git, /undo, repo map); Cline cheat sheet (checkpoints, plan/act); iTerm2, WezTerm and Ghostty feature pages; Agent Client Protocol docs (overview, session config options). Roo Code was shut down in May 2026, so it is not used as a reference.
