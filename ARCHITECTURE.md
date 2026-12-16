# ARCHITECTURE.md — Grok Desktop

**Status**: Living document. Lead Architect (Archi) owns updates.  
**Stack**: Tauri 2.13+ (Rust shell) + TypeScript frontend (Svelte preferred for lightness; React acceptable).  
**Goal**: Lightweight, native-feeling desktop client for grok.com Chat + local Terminal (grok CLI / ACP). Agent-maintainable. Avoids Electron heaviness and typical AI-slop UI. Unofficial community client; some jank is expected.

## Design
All visual decisions follow `DESIGN.md` and the target look in `docs/design/target/` (Grok aesthetic: warm near-black, restrained accent, no bubbles, no gradients, token-based theming).  
v1 themes: Grok Dark (default), Ayu-dark, Grok Light. A `system` theme comes later.  
Never hard-code colors. All themes override the token set. The Ayu Dark → token mapping is recorded in `mockups/README.md`.  
DESIGN.md governs native chrome, sidebar, Terminal, Settings, the usage bar, and mockups. We do not reimplement the grok.com chat UI; the WebView is the chat surface.

## High-level shape
- Native window + collapsible sidebar (chats, terminal sessions, projects).
- Main pane: child WebView in the same window loading grok.com as a top-level URL, not an iframe (grok.com sends `X-Frame-Options: SAMEORIGIN`). Needs Tauri's `unstable` multi-webview feature. Fallback if Linux layout proves flaky: Chat in its own stable `WebviewWindow`, sidebar in the main window (decided in F-001; do not block the scaffold on it).
- Login: embedded sign-in must be proven on Windows (WebView2) and Linux (WebKitGTK) early in F-001. Cookies do not transfer from the system browser to the WebView, so the fallback is a non-Google in-app login (email / X), then "open in browser" as a degraded mode. Terminal auth is separate (`grok login`).
- Chat data store: persistent, isolated from the system browser. Per-webview isolation uses `profileIdentifier` on Windows/macOS; on Linux our WebViews share one store (fine for v1).
- Remote grok.com content gets no Tauri IPC permissions. Capabilities use exact window labels, never globs. CSS-only initialization scripts may be injected into the grok.com WebView (no IPC bridge) and must fail safe to the stock layout.
- Terminal mode (first-class, not optional): manages local `grok` CLI sessions via ACP (`grok agent stdio`, newline-delimited JSON-RPC). UI for session list, output, input.
- Always-visible usage bar (stock, enabled by default). v1: CLI/ACP usage, or a clear "unavailable" state. Experiment with surfacing the account's weekly usage (see Reference below); never block on a perfect number.
- Fully customizable keyboard shortcuts (settings + config).
- Local organization: pin, color, rename, folder/container for chats and sessions (SQLite or JSON store). Future cloud sync for metadata. Web chat history comes from grok.com’s own list (F-011, see Native sidebar parity); until then, and as the fallback, chats are tracked locally from visited conversation URLs and titles (F-005).
- Plugin + theme system.
- Auto-updates from GitHub Releases (F-012, F-015): checks on launch and every few hours, downloads quietly, shows a small prompt in the bar, installs on restart or next launch. Settings has "Check for updates" and an "Include test builds" toggle. Signed with the Tauri updater key; the public key is in `tauri.conf.json`.
- Test builds (F-015): the `release` workflow builds Windows (NSIS) and Linux (AppImage, deb) on a pushed `v*` tag and publishes a GitHub Release (prerelease when the tag has a suffix). CI and release builds run on GitHub-hosted runners (`ubuntu-latest` and native `windows-latest`). Prereleases are not "latest" on GitHub, so `latest.json` is also copied to the rolling `updates-test` release, which the test-builds toggle reads.

### Release channels (F-078)
- **Test channel**: `build.yml` on every push to main that passes CI (docs-only pushes skipped) builds signed NSIS and AppImage packages stamped `<next alpha>-dev.<run>`, and job `publish` puts them and `latest.json` on the rolling `updates-test` pre-release, deleting older assets. The feed is only replaced by a newer version (`scripts/test-feed.mjs`), so a late run cannot roll it back. It is never "latest" and never makes a versioned release. Apps with "Include test builds" read it.
- **Public releases**: `release.yml`, run by hand (promote: tag, optional commit and notes) or by a pushed `v*` tag, builds the chosen commit with the tag's version, publishes the GitHub Release and copies its `latest.json` to the test feed. Only Archi runs it, after Mike's OK. The stable endpoint `releases/latest/download/latest.json` only serves a non-prerelease release (none exists yet, all alphas are prereleases).
- **Ordering**: the updater uses a custom comparator (F-052, `updates.rs`): alpha.7 < alpha.8-dev.N < alpha.8, and dev.9 < dev.10. A test build updates to the next public release, and a public release to later test builds.
- Scheduled tasks are done (F-008). Multi-agent Terminal, session messaging and remote terminal control are designed in the Agent hub section below.

## Agent hub (multi-agent Terminal, messaging, remote control)
Design: `docs/architecture/agent-hub.md` (F-040 to F-044).
- Terminal becomes a generic ACP client. An agent registry holds built-ins (Grok, Claude Code, Codex, Gemini, Copilot, Cursor, OpenCode, goose, Qwen, Kimi) and user manifests that run only after the user approves them; New session has an agent picker.
- A Rust session hub owns every ACP connection, with stable `ses_` IDs, an event bus and a per-session JSONL event log. The UI, schedules and the later remote server all use the same commands and events. This is a deliberate exception to "Rust stays thin".
  - Built (F-041): `src-tauri/src/hub/` holds the registry, ACP, the `MAX_LIVE` limit and the log; `terminal.rs` only spawns and moves lines; `src/lib/terminal/runtime.ts` sends commands and renders events through `events.ts`. Tauri command names use `_` (`session_prompt`), with `session_open`, `session_cwd` and `session_delete` added for the UI. `terminal-sessions.json` is metadata only; transcripts are in `<data>/hub/log/`.
  - Built (F-042): `hub/messaging.rs` (chains, queue, approval, Stop), `hub/mcp.rs` (the three tools), `hub/http.rs` (loopback HTTP and the `--mcp-shim` stdio relay). Settings and "Always" pairs are in `<data>/hub/messaging.json`; the UI gets live state on the `hub-messaging` event.
- Sessions message each other through an app-hosted MCP server injected into each ACP session (`list_sessions`, `send_to_session`, `read_session`). Messages are labeled with the sender and capped by a hop limit (default 8 per chain). Busy targets queue, first contact needs approval, and a Stop control is always visible.
- The grok.com chat is bridged only with a person in the loop (xAI terms forbid automated access).
  - Built (F-043): `src-tauri/src/handoff.rs` with two fixed scripts, on the same pull-only path as the history bridge. `handoff_fill.js` takes the text as a JSON literal and only sets the message box; `handoff_read.js` (and the F-035 answer reader) returns text that Rust strips and caps at 32 KB before the `ui` webview shows it. Both need https grok.com. No agent tool reaches these commands.
- Grok Bots are reached through official routine webhooks plus MCP, after the remote hub exists.
- The remote control hub is an opt-in, user-hosted server (LAN or Tailscale) with device pairing and no cloud. It comes later.

## App icons (F-038)

- **Decision (Mike, 2026-12-07):** the default app icon is the bottom-left icon of Mike's first icon sheet: an angular, geometric G-like mark with a slash, on a dark rounded tile with gold outline and accents. Mike's 1024 upscaled master of the default is the solid-gold style and is used as-is as the default.
- **Assets:** `assets/icons/<name>/` holds each variant as `icon.png` (with rounded background) and `mark.png` (no background), 1024. The default is `assets/icons/default/` (Mike's master; `mark-1408.png` is the full-res copy). The source sheets and master are in `assets/icons/source/`, and `assets/icons/icons.json` lists the variants and the default. Ids: `default`, `blue-holo`, `silver`, `spark`, `orbit`, `minimalist`, `gold-outline`, `core-geometry`. Details in `assets/icons/README.md`.
- **OS icon:** fixed at build time. `src-tauri/icons` (ico, icns, png sizes) is generated from `assets/icons/default/icon.png` and used for the window, taskbar and .exe on Windows and Linux. `scripts/ensure-icons.mjs` (postinstall; `npm run icons` forces it) rebuilds them when the source changes. In-app images are 192px WebP copies made by `scripts/gen-app-icons.mjs` and committed.
- **In-app only:** Settings › Appearance › App icon lets the user pick any variant. The choice changes the mark inside the app only: sidebar header, About, empty-state logo and similar places. It is saved with the other settings.
- **Later follow-up:** live OS-level icon switching on Windows or Linux is out of scope for v1 because it is fragile in Tauri.

## Keyboard and focus
- A central action registry holds default bindings and user overrides. The native UI owns global shortcuts.
- When the grok.com child webview has focus, Esc and the other app shortcuts must still reach the app, via a minimal init-script key forwarder or native accelerators. The forwarder sends only key events, never page content. Conflicts with grok.com's own Esc behavior are handled so the app still receives Esc for sidebar focus.

## Native sidebar parity (F-011)
Goal: our sidebar is a superset of grok.com's: its full history and every entry it has, with our pins, colors, folders and keyboard nav on top. Nothing is removed; the stock sidebar stays reachable (F-010 "Show grok.com sidebar").

**History source (tiered; use the first that works, fail safe to the next)**
1. grok.com's own list API, read from inside the chat webview with the user's existing session: `GET /rest/app-chat/conversations?pageSize=60[&pageToken=][&searchQuery=][&workspaceId=]`. Wire fields (camelCase): `conversations[]` with `conversationId`, `title`, `starred`, `createTime`, `modifyTime`, `workspaces[].workspaceId`; `nextPageToken` pages; with `searchQuery` the hits are only in `textSearchMatches[].conversation`. Source: xAI's open-source grok-build client plus several public export tools. Undocumented and may change. Verified so far: the route exists (an unauthenticated GET returns a 401 JSON error). Not yet verified: the live response shape on a signed-in session. F-011 step 1 checks it, logging only field names, never values or headers.
2. Titles and `/c/{id}` links read from grok.com's own (CSS-hidden, still in the DOM) sidebar.
3. The visited-chat list from F-005.

**Bridge: pull only, no page-to-app channel.** The chat webview keeps zero IPC and gets no listener or `postMessage` hook. On the `ui` webview's request, Rust evaluates a fixed script in the chat webview through the native webview handle (`with_webview`, evaluate-with-callback). Phase 1 starts the same-origin credentialed `fetch`; phase 2 returns the sanitized result as a JSON string. The page cannot call us, and cookies, tokens and headers never leave it. Rust treats the string as untrusted: size cap, strict schema with allowlisted fields only (id `^[A-Za-z0-9_-]{8,80}$`, title trimmed to 300 chars with control chars stripped, ISO times, starred, workspace ids), item cap, then forwards to the `ui` webview only. Titles render as text, never HTML. Script parameters are integers or enums, never interpolated strings. Runs only while the chat pane is on the allowlisted grok.com host and signed in. Read-only: no rename, star or delete is sent to grok.com. A cache keeps only id, title, times, starred and workspace ids. Opening an item navigates the pane to `https://grok.com/c/{id}` (allowlist unchanged). Rejected as primary: Rust calling the endpoint with the grok CLI's token (as grok-build does). It needs an OAuth scope and a CLI login on every PC, and it adds token handling; it may return later as a fallback under F-003's token rules.

**Other sidebar elements: parity by inventory, not by hard-coding.** grok.com's sidebar changes often (Imagine, Chat, Automations and Plugins entries came and went in Nov 2026). The stable core gets fixed native entries: New chat, history grouped as Today / Yesterday / Previous 7 days / Previous 30 days / by month, Projects and workspaces (grok.com/project), Library and Files, and the account entries (settings, help, upgrade, sign out). The app also inventories the stock sidebar's labelled entries (`[data-sidebar-item-label]`: label and href only) and gives every entry without a native twin an "Other on grok.com" row. A row with an href on the allowlisted host navigates the pane there. A button-only entry is triggered by a fixed click-by-index script with an integer argument. Anything still unreachable falls back to "Show grok.com sidebar".

**Search (F-079).** Ctrl+K is the command palette: local, instant, and it ranks Bots above Chats (an exact chat title still goes first when no bot has that name). The old sidebar search box and its grok.com mode are gone. Ctrl+Shift+K (`chat.searchGrok`) opens grok.com's own search through a fixed script (`native_search.js`, command `history_native_search`): it presses the Search entry of grok.com's sidebar, or sends grok.com's own Ctrl+K to the page when there is none. Our native key hook consumes app chords, so grok.com's own Ctrl+K never fires alongside the palette. **Hidden bots:** grok.com renders only the first few bots until its "Show more" is pressed. While our layout hides the stock sidebar, each inventory read first presses Show more under Bots (`bot/expand.js`, at most two rounds), so the whole roster reaches the sidebar and the palette. Nothing is pressed while the stock sidebar is visible. Projects come from the workspaces API (up to 50) and chats from the paged list API, so neither relies on the DOM.

**Capabilities.** New commands for history, inventory and click-by-index are listed by name in the `ui` capability. The `chat` webview gets none.

**Bot status (F-074).** Each bot row in the Bots section carries a live status (working, attention, unread, idle, unknown), read from grok.com's sidebar markup. All selectors and labels live in one table, `BOT_SIGNALS` in `src-tauri/src/bot/signals.js`. The URL watcher that already ran every 1.5 s also runs `bot/watch.js`, which leaves a MutationObserver flag in the page (it cannot call the app) and reports only real changes through the `gd-bot-status` event. Status is never cached. Settings > About > Troubleshooting > History diagnostics > "Copy bot row markup" copies sanitized rows for selector fixes.

## Reference: wolfqing/GrokDesktop (Apache-2.0, macOS Swift)
Study for ideas only; it is not portable code. It hosts one persistent WKWebView for grok.com with a domain allowlist (grok.com, x.ai, x.com, Google, Apple) and its Build mode drives `grok` over ACP. Its Chat sidebar lists nothing from grok.com. Its usage readout calls the CLI's account endpoint (`cli-chat-proxy.grok.com/v1/billing`) with the CLI's own token from `~/.grok/auth.json`: undocumented, read-only, may change. If we copy any code, keep the Apache-2.0 notice.

## Folder layout (suggested)
```
mockups/              # Static HTML visual targets (Grok Dark + Ayu-dark)
tasks/                # Short worker task files (F-xxx.md)
src/                  # Frontend (Svelte/TS)
  components/
  routes/             # Chat view, Terminal view, Settings
  lib/                # stores, theme, shortcuts
src-tauri/            # Rust shell
  src/
    main.rs
    commands/         # chat pane commands, updater
    hub/              # session hub: ACP, events, per-session log
  tauri.conf.json
DESIGN.md
ARCHITECTURE.md       # this file
FEATURES.md           # living feature list (source of truth for status)
```

## Agent rules
- Prefer editing existing files over new documentation.
- Keep FEATURES.md high-level. No implementation dumps.
- Rust stays thin (window, hotkeys, process spawn, updater). Most logic in TS.
- After completing a feature: build, launch, spot-check against DESIGN.md, `docs/design/target/`, and the feature description.
- Themes and shortcuts must be data-driven.
- Workers coordinate only through FEATURES.md and `tasks/F-xxx.md`. No contact with other workers.
- Workers run in Herdr on gpu1 (Grok Desktop workspace); see `docs/herdr.md` for the dev view and `gd-worker`.
- The visual north star is `docs/design/target/`; match it when building or reviewing UI (see DESIGN.md).

## Roadmap priority (Archi maintains order in FEATURES.md)
1. Visual mockups in parallel with Tauri 2 + Svelte scaffold, then core shell + WebView Chat + sidebar + design tokens + Ayu-dark.
2. Terminal mode (ACP) + usage bar.
3. Customizable shortcuts + local organization (pin/color/folder/rename).
4. Auto-updates.
5. Plugin/theme extensibility.
6. Scheduled tasks.
7. Agent hub: multi-agent Terminal, session messaging, then remote control (F-040 to F-044).
8. Cloud sync for metadata (F-009).

## Out of scope for now
- Replacing grok.com chat with a fully custom renderer.
- Heavy Electron-style features.
- Direct chat between development workers (all coordination via FEATURES.md and Archi). This is about how we build the app, not the in-app agent hub.
