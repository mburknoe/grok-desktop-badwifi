# DESIGN: ACP Factory (Workspace / Area / Lead / Council)

Draft v0.1 for design review, Dec 18, 2026. Design only, no app code.
Mockups: `01-workspace-overview`, `02-area-view`, `03-devboard`, `04-flow-editor`, `05-council-view` (HTML and PNG, 1600x1000) in this folder.

Direction: utilitarian. Factory's workstream UI, Postman's sidebar density, VS Code chrome. This overrides DESIGN.md's "generous negative space" for these surfaces. Tokens, type scale and rules come from the root `DESIGN.md` unchanged: canvas `#1E1D1D`, pane `#282726`, elevated `#191919`, ink `#E6E5E3`, ink-secondary, ink-tertiary, border `#383836`, border-strong `#5F5E59`, accent `#1084FE`, danger `#FF263C`, success `#00C972`, warn `#FF9800`; Inter UI, IBM Plex Mono for IDs and code; sentence case. No gradients, glows, heavy shadows or rounded islands. Corners are square, or 2px on badges, buttons and inputs.

## Stack & architecture decisions

Decided by Mike on Dec 18, 2026: stay on Tauri 2 + Svelte/TypeScript. The permanent grok.com WebView is removed by default. Any Grok Bot / grok.com surface is opt-in, off by default, and when enabled opens in an isolated WebView or the system browser, never resident in the main app window. Pure Rust UI or C++/Qt is deferred until measurement shows the remaining system WebView cost is still a problem. Details and constraints: [`ARCHITECTURE-acp-factory.md`](ARCHITECTURE-acp-factory.md).

Decided by Mike on Dec 27, 2026: the ACP hub is the main way to run and orchestrate agents. A full internal multi-provider harness is out of scope for the core. Any API-based path (for example, a thin Grok API harness) remains optional and secondary.

Design consequence: no mockup in this folder shows an embedded grok.com pane, and none needs one.

## Names

| Term | Meaning |
|---|---|
| Workspace | L1: a project, business or idea (example: Spacegame). Has a Workspace Lead and a master concept. |
| Area | L2: a part of a Workspace (examples: Graphics, Multiplayer, Economy). One Area is the primary ("General"). |
| Lead | The coordinator agent of an Area. The Workspace Lead coordinates the whole Workspace. A Lead is a Grok Bot or a local ACP session. |
| Council | A multi-provider joint session: a Lead session runs parallel ACP sessions across selected providers. |

## Layout hierarchy

Sizes are for a 1600x1000 window.

| Zone | Size | Contents |
|---|---|---|
| Title bar | 32px | Sidebar toggle, menus, centered context path, panel toggles, window controls. |
| Left activity rail | 44px | VS Code-style icons: Workspaces, Devboard, Flows, Council, Sessions; Settings at the bottom. Active item: ink icon with a 2px ink bar on the left edge. |
| Left sidebar | 256px, resizable edge, collapsible to the rail | Postman-style tabs (Workspaces, Sessions, Files), filter field, Workspace tree with Areas nested, sessions under an Area, "Pinned agents" for the current context. 32px rows, 20px indent per level. |
| Main pane | Remaining width | Editor tab bar (34px), breadcrumb (26px), context-sensitive content on `pane`. |
| Right activity pane | 392px (440px for card detail) | Panel header with tabs (32px), then the panel body. |
| Right activity rail | 40px | Factory-style icon rail: Tasks, Agents, Devboard, Sessions, Files. Active item: 2px ink bar on the right edge. |
| Status bar | 24px | Context, counts, Search, Console, Agent Hub, Send to session; right side: Global Agent Usage, notifications, layout toggles. |
| Bottom panel | Optional, VS Code-style | Console or session output, toggled from the status bar. |

Main pane by context:
- **Workspace overview:** title row, flat Workspace Lead card, master concept strip, Areas as a dense table (List) or Grid, recent activity rows.
- **Area view:** the Area Lead session transcript (Factory: orchestrator chat on the left), handoff cards for agent messages, plan checklist, composer.
- **Devboard:** filter bar, kanban columns or list, card detail in the right pane.
- **Flow editor:** toolbar, ordered step list, selected step config, previous runs; live Lead session on the right.
- **Council view:** settings strip, brief, one lane per provider, merged result; Lead session and usage guardrail on the right.

## Component inventory

| Component | Spec |
|---|---|
| Sidebar row | 32px, 13px text, twisty, optional icon or status dot, meta on the right (count, provider badge, status dot). Hover `rgba(230,229,227,.05)`, selected `rgba(230,229,227,.09)`. |
| Status mark | Default view, 7px dot: accent ring = working, warn = waiting on you, hollow = idle, danger = error. Square outline accent = in review, hollow circle = to do, success check = done. |
| Badge | 16px high, 1px border, 11px, 2px radius. Agents, PR count, file or mockup count. Warn outline = question, plan or config required. Accent outline = human gate or Review. |
| Provider badge | Same as badge, provider name in `ink-secondary`. |
| Tabs | 12px text, `ink-secondary`; active `ink` with 1px ink underline. Used in sidebar, right pane header and panel tabs. |
| Editor tab | 34px, active tab on `pane` with 1px top rule. |
| Group header | 26px, 12px/650, twisty, name, count; Done and Canceled start folded. |
| Task row | 40px, two lines: status mark, mono ID, title; badges below; last-changed date on the right. |
| Board column | 1px border on canvas, 30px header with column color square, name and count; flat cards on `pane` with ID, title, Area and agent badges. |
| Lead card | Flat box, 1px border, header strip (label, elected date, flow), identity row (status dot, name, provider badge, address, actions), key-value lines: status, latest, waiting on you, staffing. |
| Area table | Dense table, 30px rows: Area, Lead, agents, open, in review, waiting on you (warn when > 0), last activity. |
| Activity row | 28px: time, Area badge, actor in mono, description. |
| Task context block | Key-value list for the selected task: title, status, files, mockups, transcript link, PR. |
| Flow step | 32px row: drag handle, number, step, type, "Runs on" provider badge, flags, enable toggle. Disabled steps dim to `ink-tertiary`. |
| Toggle | 22x12px switch, 1px `border-strong`; on = ink knob. |
| Council lane | Flat column, 1px border: provider header with status dot and role, status and context line, answer, activity log pinned at the bottom, open session or permission buttons. |
| Card detail | Right pane: ID, column badge, Workspace/Area, title, metadata, description, result, verified, not verified (warn), reviewer note, files and mockups, Approve / Send back / Comment. |
| Status bar | 24px, 12px, segments divided by 1px borders. |
| Buttons | 24px, 1px border, 12px. Primary = ink fill with canvas text. Destructive text in danger. |

## Armada visual mode

Decided by Mike on Dec 27, 2026. The optional gamified mode is called **"Armada mode"** or **"Fleet mode"** (not "NSFW mode"). It is **opt-in and off by default**; the default view uses plain icons and spinners.

- Tasks use low-poly ships as icons: small, medium or large according to model tier.
- Ships use light animations only while a task is actively running. Idle ships stay static.
- A keybind or setting toggles back to plain icons and spinners.
- A hard limit caps the number of simultaneously animated ships. The numeric limit is not yet decided.
- When the mode is off, no heavy 3D canvas may keep running.

## States

- **Agent:** working, waiting on you, idle, error.
- **Task / card:** Devboard columns Inbox, To Do, In Progress, Waiting on Reply, Review, Done. Right-pane Tasks groups: Waiting on you, In review, In progress, To do, Done (folded), Canceled (folded).
- **Flow step:** enabled, disabled, config required, human gate, running, done, waiting.
- **Flow run:** running, paused (config or gate), completed, failed.
- **Council lane:** queued, working, waiting on permission, answered, failed. Merged result: pending, ready for review.
- **Usage guardrail:** normal, warn at 75%, ask before starting above 90%.
- **Empty:** a pane with no items shows one line of `ink-tertiary` hint text and the primary action, no illustration.

## Density rules

- Sidebar and tree rows 32px; table and activity rows 28–30px; task rows 40px; flow steps 32px.
- Pane padding 8–16px. Gaps between boxes 8–12px.
- 1px borders only. Separate zones with borders, not shadows or background tints beyond `canvas` / `pane`.
- Accent only for active states, links, selection marks and focus. Status colors only for status.
- Counts and IDs in 11–12px mono or hint text.
- No decorative icons; outline icons, 1.5px stroke, monochrome. The opt-in [Armada visual mode](#armada-visual-mode) is the exception for task icons.

## Keyboard notes

- Ctrl+K command palette (from Grok Desktop) reaches Workspaces, Areas, cards, sessions, flows.
- Ctrl+B toggles the left sidebar; Ctrl+Alt+B toggles the right activity pane; Ctrl+J toggles the bottom panel.
- Up/Down move through trees, lists and task rows; Left/Right fold and unfold; Enter opens; Space toggles a flow step.
- Ctrl+1..5 switch right-pane tabs; Ctrl+Shift+R opens Review.
- In Review: A approve, S send back (with note).
- All shortcuts follow Grok Desktop's customizable shortcut registry.

## Open design questions

1. Should the right activity rail stay visible when the right pane is collapsed, as in the mockups?
2. Should Area Lead sessions open in the main pane (mockups) or in the right pane next to the Workspace Lead?
3. Areas as a table (mockups) or a dense grid on the Workspace overview?
