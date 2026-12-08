# Settings pages with direct search (approved)

Status: **approved** (Mike, 2026-12-07: "those settings page mockups look correct"). Build it as F-037; see `tasks/F-037.md`. Mike's decisions: Usage display stays on Appearance; Scheduled is its own page, as drawn.

Open `index.html` in a browser, or re-render the PNGs with `node shots.mjs` (needs `playwright-core` and Chrome; set `CHROME_PATH` if it is not `/usr/bin/google-chrome`). `tokens.css` is a copy of `docs/design/target/tokens.css`. The app sidebar, theme cards, usage tiles and switches are reused from `docs/design/target/`. Sidebar content is sample data.

## Images

| File | Shows |
| --- | --- |
| `01-appearance-grok-dark.png` | Appearance page, Grok Dark, 1280×800 |
| `02-appearance-ayu-dark.png` | Appearance page, Ayu Dark, 1280×800 |
| `03a-search-results-theme.png` | Search "theme": results list with page breadcrumbs, first result opened and highlighted |
| `03b-search-jump-width.png` | Search "width": jump to the Chat page, Chat width card highlighted |
| `04-terminal-and-agents.png` | Terminal & Agents page; agent list (F-040) and session messaging with hop limit (F-042) marked "Coming later" |
| `05-narrow-window.png` | Narrow window (760px): collapsed sidebar rail, settings nav becomes a search row plus a page tab strip |
| `06-app-icon-appearance.png` | F-038: Appearance with a new "App icon" section at the top: tiles for Default (selected, OS icon), Minimalist, Silver and Blue holo, plus a row previewing the chosen mark in the sidebar header, empty state and About |
| `07-app-icon-in-app.png` | F-038: in-app use of the chosen mark: sidebar header and empty state, with an About dialog showing the mark |

## Layout

- The app sidebar stays as it is, with Settings selected in its footer.
- A second column (220px) is the settings nav: back arrow and "Settings", a search field, the page list, and a small key legend at the bottom.
- The page sits on the right in one 680px column (720px for the agent table). The page title is on the left, and a quiet "Settings › Page" breadcrumb is on the right.
- Each page is deep-linkable, for example `#settings/appearance`, `#settings/chat`, `#settings/terminal`. Opening Settings from the sidebar reopens the last page.

## Proposed pages and where today's settings go

| Page | Existing settings (from `SettingsView.svelte` and its parts) | Later |
| --- | --- | --- |
| Appearance | Theme preview cards (System, Grok Dark, Grok Light, Ayu Dark, custom "yours"), Open themes folder, reload themes, theme file notes; Usage display preview cards (Title-bar pill, Sidebar bar, Ring, Off) | |
| Chat | Chat width (Full width / Reading column / grok.com default), Max width (480–4000), Hide grok.com sidebar, Theme the grok.com page | "Send to Chat" handoff (F-043) |
| Terminal & Agents | grok CLI path (Save / Clear), CLI found status | Agent registry: per-agent path, default agent, on/off, plugin agents (F-040); Let sessions message each other, hop limit 1–32 default 8 (F-042) |
| Scheduled | Pause all / Resume, New schedule, schedule list (run now, edit, delete, on/off) | |
| Shortcuts | All shortcut groups (Navigation, Chat, Sidebar, Terminal, View, Plugins), Reset, Reset all | |
| Plugins | Open folder, Reload plugins, per-plugin on/off, Run command, plugin notes | |
| Updates | Automatic updates, Include test builds, Version + status, Check for updates, Restart to update, last checked, channel | |
| About | Troubleshooting › History diagnostics (Refresh, list request, HTTP status, probe, paths) | Version, license, links |

There is no Account page today: the account row lives in the sidebar footer and opens grok.com's account menu. About can show the signed-in state if wanted.

## Search behavior

- `/` focuses the search field while Settings is open (Ctrl+F stays "Find in page").
- Typing filters live across every setting on every page. It matches setting names, descriptions, option labels (for example "Reading column"), shortcut action names, and page names.
- The page list in the nav is replaced by results. Each result shows the setting name with the matched text underlined, and a breadcrumb such as "Chat › Layout".
- The first result is selected. The page on the right opens that result and outlines the matched setting, with a small "Result n of m" tag. ↑ ↓ moves through results and the page follows; Enter keeps it and moves focus to the control.
- Esc clears the search and brings back the page list. A second Esc goes back to chat.
- Keyboard nav outside search: ↑ ↓ move between pages in the nav, Enter or → opens the page, Tab moves into the page controls.

## App icon (F-038)

`06` and `07` add the F-038 icon picker and in-app usage to the approved layout, using the real icons from `assets/icons/`. The picker shows 4 of the 8 variants; the full set is in `assets/icons/icons.json`. `06` and `07` load images from `../../../../assets/icons/`, so keep the folder layout when opening `index.html`.
