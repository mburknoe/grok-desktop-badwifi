# FEATURES.md — Grok Desktop

Source of truth for status. Keep entries short. Visual north star: `docs/design/target/` (see DESIGN.md).  
Schema: id, name, desc, status, owner, human comments, architect comments, date.

## F-000 Visual mockups
- **Status**: done
- **Owner**: Cursor
- **Desc**: Static HTML in `mockups/` for empty state + sidebar, active chat, and Terminal view, each in Grok Dark and Ayu-dark, using only DESIGN.md tokens. PNG renders if easy.
- **Human**: Early visual target. Follow DESIGN.md exactly. No AI-slop. DESIGN.md covers our chrome only; the grok.com chat UI is not redrawn.
- **Architect**: Task: `tasks/F-000.md`. The living visual target is now `docs/design/target/` (see DESIGN.md). The early HTML mockups were a starting point and are no longer the north star.
- **Updated**: 2026-12-05

## F-001 Core shell + Chat WebView
- **Status**: done
- **Owner**: grok-cli
- **Desc**: Tauri 2.13+ window, collapsible sidebar, system WebView loading grok.com with isolated store. Apply DESIGN.md tokens. Ship Grok Dark (default) + Ayu-dark + Grok Light.
- **Human**: Match Grok aesthetic. No AI-slop UI. Prove a signed-in grok.com session on Windows and Linux early; a fallback login path is fine for v1. Same-window sidebar preferred. System theme later.
- **Architect**: Task: `tasks/F-001.md`. Verified grok.com sign-in plus persistence across restart on Linux (gpu1) and Windows (gopc, CI NSIS build), Dec 2. Same-window layout kept. Open polish: grok.com's own sidebar shows beside ours (tracked in F-010).
  Worker: Same-window shell, themes, and Windows CI build delivered.
- **Updated**: 2026-12-02

## F-002 Terminal mode
- **Status**: done
- **Owner**: grok-cli
- **Desc**: First-class Terminal view. Spawn/manage local grok CLI sessions via ACP (stdio JSON-RPC). Session list, output streaming, input. Persists across restarts.
- **Human**: Not optional. Agent should implement basic path immediately and refine.
- **Architect**: Task: `tasks/F-002.md` (branch `f002-terminal`). grok-cli builds the ACP backend and a working Terminal UI to DESIGN.md; Cursor may restyle it against the F-000 mockups afterwards. Acceptance: user can start a local grok CLI session, send a prompt, and see streamed output; session list survives a restart.
  Worker: Terminal view streams a local grok CLI session over ACP; the session list is kept across restarts.
  Architect review (Dec 2): Verified on gpu1: session starts, prompt streams with flat tool cards, session list and transcript survive restart. Live permission prompt not yet observed (CLI is in always-approve here).
- **Updated**: 2026-12-02

## F-003 Usage bar
- **Status**: done
- **Owner**: grok-cli
- **Desc**: Always-visible stock usage bar (tokens / rate limits). Enabled by default. Works across Chat and Terminal. Also: Terminal tool calls render as readable cards instead of raw JSON.
- **Human**: Prefer stock over plugin. v1 shows CLI/ACP usage or a clear "unavailable" state; try surfacing grok.com weekly usage, but a perfect number is not required.
- **Architect**: Task: `tasks/F-003.md` (branch `f003-usage-bar`). Reassigned from Cursor to grok-cli so it keeps moving; Cursor can restyle against the F-000 mockups later. Data: ACP token counts first, then the CLI account usage endpoint using the CLI's own login, read only in Rust and never logged. Acceptance: bar always visible in Chat and Terminal, DESIGN.md tokens, a real figure or a clear unavailable state, no fake numbers; tool-call cards readable (found in F-002 review).
  Architect review (Dec 3): Verified on gpu1 and CI green on Linux and Windows. The bar showed a real weekly figure (1 / 100, resets 10 Dec) plus session token counts in Terminal, the Settings toggle hid and restored it, tool calls are flat cards, and no token reached the log. Merged as 3fb0a27.
  Worker: Usage bar shows the CLI weekly figure, plus ACP token counts while a Terminal session is active, or a quiet unavailable state. Tool calls are flat cards.
- **Updated**: 2026-12-03

## F-004 Customizable keyboard shortcuts
- **Status**: done
- **Owner**: grok-cli
- **Desc**: Every app action is rebindable in Settings. Full Teams-style keyboard navigation of the sidebar, plus a shortcut that opens the highlighted session and focuses its chat input.
- **Human**: Completely configurable shortcuts for everything. Navigate the sidebar entirely from the keyboard, like Teams: Esc focuses the sidebar, arrows move between items, and another shortcut returns to the chat box of the highlighted session.
- **Architect**: Task: `tasks/F-004.md` (branch `f004-shortcuts`). One data-driven action registry replaces the placeholder keys. Acceptance: every app action has a default shortcut and can be rebound in Settings (applies live, conflict checks, overrides persist). Sidebar keyboard nav (Teams-style): Esc focuses the sidebar; Up/Down move across Chats and Terminal items; Left/Right collapse or expand sections; Enter opens the item; a configurable shortcut (default Enter or Tab) opens the highlighted session and focuses its chat input (the grok.com prompt, or the Terminal input). Visible focus ring per DESIGN.md. App shortcuts, including Esc, still work when the grok.com pane has focus.
  Worker: Shortcuts are rebindable in Settings and the sidebar moves from the keyboard, including Esc while grok.com is focused.
  Architect review (Dec 2): Verified on gpu1 with a signed-in grok.com pane: Esc focuses the sidebar, arrows move, Enter opens, Tab focuses the grok.com prompt or Terminal input.
  Dec 7: added `chat.new` (Ctrl+N), same as the sidebar's New chat, in the existing pane. More chat shortcuts in F-035. Defaults are listed in README.
- **Updated**: 2026-12-07

## F-005 Local organization
- **Status**: done
- **Owner**: grok-cli
- **Desc**: Pin, colorize, rename, and folder/container chats and terminal sessions. Local store only at first.
- **Human**: Colored chat won’t show on official web or other PCs until sync exists.
- **Architect**: Task: `tasks/F-005.md` (branch `f005-local-org`). No known grok.com chat-list source, so visited conversations (URL + title) are tracked locally and shown beside Terminal sessions. Acceptance: pin, rename, color, and folders work for both kinds and survive restart; removing a folder never deletes items. F-011 extends this with the full grok.com history.
  Worker: Pins, folders, and colors stay on this device, and those rows are in the sidebar keyboard list.
  Architect review (Dec 3): Verified on gpu1 after rebase onto F-003, CI green on Linux and Windows. Pin, color, rename, folders and folder collapse work for Terminal and visited chats and survive restart; Esc, arrows, Enter and Tab walk the pinned, folder and recent rows; no keystrokes reached the grok.com composer. Merged as edcc3f8.
- **Updated**: 2026-12-03

## F-006 Auto-updates
- **Status**: done
- **Owner**: grok-cli
- **Desc**: Quiet updates from GitHub Releases. Background check/download. No modal popups. Status via bar or next-launch install.
- **Human**: Non-pesky.
- **Architect**: Task: `tasks/F-006.md` (branch `f006-auto-updates`). Quiet updates from GitHub Releases: background check and download, no modal popups, status in the bar or install on next launch.
  Worker: Quiet updates stay in the bar. AppImage and NSIS install on the next launch.
  Architect review (Dec 3): First CI failure was a double-encoded updater pubkey; fixed. Reviewed on gpu1 and merged with current main (tests and svelte-check clean on the combined tree): Quiet updates switch persists, bar stays silent with no release, updater commands exposed to the ui webview only, only AppImage and NSIS install, and PR builds skip updater artifacts while the tag workflow refuses to run without the signing key. Merged as e0f657c. Human step: set the Actions secret TAURI_SIGNING_PRIVATE_KEY before tagging the first release.
- **Updated**: 2026-12-03

## F-007 Plugin + theme system
- **Status**: done
- **Owner**: grok-cli
- **Desc**: Support additional themes (token overrides) and simple plugins (extra panels/commands). Ayu-dark already built-in.
- **Human**: Robust theming required.
- **Architect**: Task: `tasks/F-007.md` (branch `f007-themes`). Token-driven theming per DESIGN.md: a `system` theme, user theme files validated in Rust, then declarative plugin manifests (themes and commands only, no plugin code). Acceptance: a dropped-in theme applies live and survives restart, hostile files are rejected quietly, built-in themes unchanged, no color literals outside `tokens.css`.
  Worker: Themes are token files, system follows the OS, and plugins add themes and commands without running code.
  Architect review (Dec 3): Verified on gpu1 with CI green. A user theme (Dusk) applies live and survives restart, System and the built-ins switch cleanly, a theme with url() and a broken file are skipped with quiet notes, a plugin with a path escape and an unknown action is rejected, plugins stay off until enabled and their Run button is disabled while off, and Sample dusk plus Say hello appear and run. No plugin code runs. Merged as 0024e27.
- **Updated**: 2026-12-03

## F-008 Scheduled tasks
- **Status**: done
- **Owner**: grok-cli
- **Desc**: Schedule Terminal sessions or prompts (local cron-style).
- **Human**: 
- **Architect**: Task: `tasks/F-008.md` (branch `f008-scheduled`). v1 runs while the app is open: daily, weekly or every-N-minutes schedules start a normal Terminal session with a fixed prompt. Quiet, no popups; permission requests wait for the user and are never auto-approved. Acceptance: fires on time, missed runs run at most once, pause all, survives restart, bad files ignored.
  Worker: Scheduled tasks start a normal Terminal session on a timer, wait for permission, and stay quiet.
  Architect review (Dec 3): Merged as da47ab7 (PR 10, CI green). Verified on gpu1: the Scheduled section in Settings lists schedules with switch and Pause all, in DESIGN tokens; commands are ui-only and nothing is auto-approved. The live "waiting for approval" badge moves to F-012.
- **Updated**: 2026-12-03

## F-009 Cloud sync + remote terminal
- **Status**: todo
- **Owner**: unassigned
- **Desc**: Sync organization metadata (pins, colors, folders) across devices. Remote control of Terminal sessions. Design interface early; implement after core is solid.
- **Human**: Later is fine, but keep on roadmap.
- **Architect**: Remote terminal control moved to F-044 (agent hub); this item keeps metadata sync.
- **Updated**: 2026-12-02

## F-010 Full-width chat + single sidebar
- **Status**: done
- **Owner**: grok-cli
- **Desc**: Conversation expands to the full WebView width by default. Settings toggle "Full-width chat" (on by default), with an optional max-width. Also a Settings option (on by default) to hide grok.com's own sidebar inside the pane so only our native sidebar shows; its nav stays reachable.
- **Human**: Wide tables shouldn't need horizontal scroll when there's spare screen space.
- **Architect**: Task: `tasks/F-010.md` (branch `f010-full-width`). After F-001 loads grok.com. Inject a CSS-only user stylesheet at document start (Tauri init script, no IPC). Use resilient selectors, re-apply on SPA navigation (MutationObserver), and fail safe to the stock layout if the DOM changes. Acceptance: wide markdown tables and code blocks use the available width with no horizontal scroll when the window is wide enough; toggling takes effect without a restart; the stock grok.com layout returns when it's off; with the sidebar option on, grok.com's nav is still reachable (via our sidebar or a toggle).
  Worker: Full-width chat and hide-grok.com-sidebar, both on by default, CSS-only and fail-safe.
  Architect review (Dec 2): Verified signed-in on gpu1: full-width table fills the pane, grok.com sidebar hidden with a working "Show grok.com sidebar" path, live toggles, persists across restart.
- **Updated**: 2026-12-02

## F-011 Native sidebar parity
- **Status**: done
- **Owner**: grok-cli
- **Desc**: The native sidebar reaches parity with grok.com's own: full conversation history and every element grok.com's sidebar has. Our pins, colors, folders and keyboard nav apply on top. Nothing is removed.
- **Human**: "Yes, we want it to include the elements from the existing sidebar - the goal is not to remove features, we want to enhance the overall experience, while still being true to what's existing."
- **Architect**: Task: `tasks/F-011.md` (branch `f011-sidebar-parity`). Started after F-005 merged; it extends F-005's store and sidebar. Design: `ARCHITECTURE.md` (Native sidebar parity). Acceptance: (1) the full history appears, with paging and search; (2) every grok.com sidebar element is reachable natively; (3) pins, colors, folders and keyboard nav apply to history items; (4) no features are removed; (5) it fails safe to the visited list or the "Show grok.com sidebar" path. Also carries one F-004 fix: Esc and the app chords must work from the Terminal composer (see task).
  Worker: History evals run off the main thread, so startup paints immediately. Failures still append one sanitized line, the hidden sidebar stays full size, and the list is pulled again after load or a route change.
  Architect review (Dec 3): Merged as d8ac7be. Verified on gpu1: fixed entries, org rows and keyboard walk over them, fail-safe to the visited list, and Esc and Ctrl+1 from the Terminal composer all work. On the real signed-in profile the history list still says unavailable, so history is not done. Follow-up on branch f011b-history-fix: show the failure reason and find the real endpoint.
  Architect review (Dec 3, PR 11): on the real signed-in profile it still says "History unavailable · error", so both the list request and the hidden-sidebar read fail. Not merged. Follow-up 2 in the task.
  Architect review (Dec 4, PR 11): Merged as 751f3e0. The real cause of "error" was a main-thread deadlock in the history evals; they now run off the main thread. Verified on gpu1 (throwaway profile): the window paints within 15s, same as main; signed out, the sidebar shows "History unavailable · http 401" and the page itself calls /rest/app-chat/conversations. Still open: history on a real signed-in session (check after Mike logs in).
  Architect review (Dec 4, evening): Verified on Mike's real signed-in gpu1 session. The native sidebar shows full grok.com history (pinned, previous 7 days, previous 30 days), plus search, new chat, and the "Show grok.com sidebar" fail-safe. No "History unavailable".
- **Updated**: 2026-12-04

## F-012 1.0 alpha hardening
- **Status**: done
- **Owner**: grok-cli
- **Desc**: Acceptance sweep and small fixes across the done features, the live F-008 approval badge, and release prep for 1.0.0-alpha.1 (no tag yet).
- **Human**: 
- **Architect**: Task: `tasks/F-012.md` (branch `f012-alpha-hardening`). Acceptance: every done feature passes its acceptance on Linux in the three stock themes; a headless QA script exists; version and release notes ready; signing secret listed as Mike's step.
- **Worker**: Headless gd-qa paints Xvfb in about 10s with the WebKit software flags. A scheduled session showed waiting for approval and was not approved. Version is 1.0.0-alpha.1. Signing the tag is still Mike's step.
  Architect review (Dec 4): Merged as 324c7bb (PR 12, CI green). Verified on gpu1 with gd-qa: paints by 12s; Settings (Ctrl+,) and Terminal (Ctrl+2) open; version is 1.0.0-alpha.1 in all three manifests; prerelease follows hyphen tags. No tag cut.
- **Updated**: 2026-12-04

## F-013 History retry backoff
- **Status**: done
- **Owner**: grok-cli
- **Desc**: When history can't load, stop pulling grok.com every few seconds: back off on errors, and wait for a navigation, focus or Retry when signed out.
- **Human**: 
- **Architect**: Task: `tasks/F-013.md` (branch `f013-history-backoff`). Follow-up from the PR 11 review: a signed-out profile pulled 7 times in 70 s. Acceptance: at most 2 idle attempts in 2 minutes when signed out, then none until a navigation, focus or Retry; tests; CI green.
  Worker: The first pull waits until grok.com is ready, then backs off. A signed-out session gets the 401 and does not retry on a timer.
  Architect review (Dec 4): Merged as 5061772 (PR 13, CI green). Verified on gpu1 with gd-qa (throwaway profile): paints by 12s with a quiet Retry beside History unavailable; signed out, 2 history attempts (error, then 401) and none after that through 132s. Follow-up: the first pull after startup always fails with a TypeError, which delays a signed-in list by the 30s backoff (branch f013b-first-pull).
  Architect review (Dec 4, PR 14): Merged as dff3ab7 (CI green). Verified on gpu1 with gd-qa: the only dump line by 5s was the real HTTP 401 (no TypeError), and it was still the only line at 94s.
- **Updated**: 2026-12-04

## F-014 Sidebar parity with grok.com
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Make the native sidebar match the grok.com web sidebar: Imagine and Library entries, a Bots section (Grok Bot conversations, kept out of Chats), a Projects section, a Chats section with all pinned chats (the web "pin" is grok.com's `starred` flag) then recents, 32px rows, and a "Show more" so long lists stay short. Bots, Projects and Chats collapse with a chevron and stay that way across restarts. Search and "Show grok.com sidebar" stay.
- **Human**: Mike (t70u): bots aren't navigated as bots, Imagine/Library/Projects are missing, chats are cramped, only one pin shows where the web shows four, and counts need a "Show more". t92u: Bots, Projects and Chats should be collapsible.
- **Architect**: Task: `tasks/F-014.md`. Merged in #15: starred pins, Bots/Projects/Imagine/Library, Show more, 32px rows, and collapsible Bots/Projects/Chats that persist.
- **Updated**: 2026-12-05

## F-015 Test builds and in-app updates
- **Status**: in progress
- **Owner**: Archi
- **Desc**: GitHub builds Windows (installer) and Linux (AppImage, deb) test releases when a milestone tag is pushed, and the app updates itself from GitHub: automatic checks with a small "restart to update" prompt, a "Check for updates" button in Settings, and an "Include test builds" toggle.
- **Human**: Mike (t72u): compiling by hand is a pain; wants auto-update and direct update from GitHub so new builds are easy to try.
- **Architect**: Task: `tasks/F-015.md`. Built on the F-012 updater: Settings has "Check for updates", "Include test builds" and automatic checks every 6 hours; the bar shows "Update X ready. Restart to install." Release workflow verified on a test tag (v1.0.0-alpha.1-ci.1, prerelease with Linux AppImage + deb and Windows installer). Public-prep (Dec 4): full-history secret scan was clean; MIT license and unofficial README note added; CI now uses GitHub-hosted `ubuntu-latest` / `windows-latest` (native Windows, no self-hosted runner) so a public repo has free Actions minutes and pull requests cannot run on gpu1. Remaining for Mike: add the `TAURI_SIGNING_PRIVATE_KEY` secret (key has an empty password).
- **Releases**: v1.0.0-alpha.2 (Dec 5), v1.0.0-alpha.3 (Dec 7) and v1.0.0-alpha.4 (Dec 8) were unsigned pre-releases. v1.0.0-alpha.5 published Dec 10 from main a896e3c (F-047 to F-052) as a signed pre-release: the signing secret was added, the Windows setup.exe, AppImage and .deb have .sig files, and latest.json is on the release and the updates-test feed. v1.0.0-alpha.6 (Dec 15, F-053 to F-075 plus the #78 Shortcuts Reset fix) is a signed pre-release, tagged with Mike's OK after a Windows build check on GOPC. v1.0.0-alpha.7 (Dec 15, F-076 install prompt and F-077 chat menu and colors) is a signed pre-release, tagged with Mike's OK.
- **Updated**: 2026-12-09

## F-016 Compact usage bar
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Like grok.com's Settings > Usage: the weekly limit segmented by category, with only the overall percentage as text and tooltips for each segment and the reset time. Styles: sidebar bar (default; becomes a ring when the sidebar is collapsed), title-bar pill, ring, or off.
- **Human**: Mike: no extra text beyond the overall percentage.
- **Architect**: Task: `tasks/F-016.md`. Mike chose all three mockup styles (`mockups/f016/`). Merged after review. Default updated: the sidebar bar, which becomes a ring when the sidebar is collapsed; the title-bar pill stays as an option. Settings > Appearance picks the style or Off. 82 cargo tests and 18 npm tests passed; Windows xwin check was clean; the pill, bar, and collapsed ring were spot-checked on gpu1.
- **Updated**: 2026-12-05

## F-017 Themed grok.com chat
- **Status**: done
- **Owner**: Claude Code
- **Desc**: The grok.com chat page itself (background, message bubbles, composer, menus, code blocks) follows the app's active theme, so Ayu, Light and user themes look consistent end to end, and switching themes updates it live.
- **Human**: Mike (t79u): the main page and UI of the grok chat window should match the applied theme. Next after alpha if it's difficult.
- **Architect**: Task: `tasks/F-017.md`. Merged after review. Signed-out chat pane follows Grok Dark, Ayu Dark, and Grok Light and updates live with the app theme. F-010 full-width and hide-sidebar still work. Signed-in messages, code blocks, and menus still need a look. Fail-safe only probes a few grok.com variables. Follow-up: `tasks/F-017b.md` — first theme change from Settings can miss the hidden chat pane; apply it on the first try.
- **Follow-up F-017b**: done. A theme change in Settings applies to the chat pane on the first return; live updates while the pane is visible still work.
- **Updated**: 2026-12-05


## F-018 North-star chrome polish
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Native chrome matches the target mockups: sidebar rows, icons, chevrons, New chat, pins, account footer, collapsed icon rail, and Settings "View".
- **Human**: 
- **Architect**: Merged after review. Icons, chevrons, New chat, collapsed rail, and Settings View match the target; theme/usage preview cards stay a proposal. Account row shows signed-in/out only (no name/plan API). Signed-in check of pins, bots, and the named account still needed.
- **Updated**: 2026-12-05

## F-019 History copy, bot tints, wider theme fail-safe
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Friendly signed-out history line instead of "History unavailable http 401"; themed chat pane keeps per-bot and inline accent tints; theme fail-safe checks 8 core variables plus half of the mapped --grok-* set.
- **Human**: 
- **Architect**: Task: `tasks/F-019.md`. Merged after mock-page and sidebar checks; CI green. Signed-in bot tint check pending on the next test build.
- **Updated**: 2026-12-06

## F-020 Theme and usage preview cards
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Settings > View shows themes as preview cards and the usage display as small window previews, as in `docs/design/target/05-settings.png`.
- **Human**: 
- **Architect**: Task: `tasks/F-020.md`; PR 17, CI green. Checked headless in all built-in themes plus a custom theme; Mike reviews in the next test build. Guesses are listed in the task file.
- **Updated**: 2026-12-06

## F-021 Chat pane offline state
- **Status**: done
- **Owner**: Claude Code
- **Desc**: When grok.com is slow or unreachable, the chat pane shows the theme's background and a quiet "Can't reach grok.com" state with Retry, instead of a blank white block.
- **Human**: 
- **Architect**: Task: `tasks/F-021.md` (branch `f021-offline-pane`). REVIEW-001 item 1 (high). Merged after review (PR 18, CI green). Hanging and refused connections verified headless in Grok Dark and Light; a normal load and Windows runtime get checked in the next test build.
- **Updated**: 2026-12-06

## F-022 Chat theme off switch
- **Status**: done
- **Owner**: Claude Code
- **Desc**: A Settings switch turns the grok.com page theme off and back on live; a theme that stops matching after navigation is dropped.
- **Human**: 
- **Architect**: Task: `tasks/F-022.md`. REVIEW-001 item 2. F-019 fail-safe is merged; build on it.
- **Updated**: 2026-12-06

## F-023 Run all checks in CI
- **Status**: done
- **Owner**: Claude Code
- **Desc**: The seven `scripts/check-*.ts` regression checks run from one npm script and in CI; the one Rust dead-code warning is gone.
- **Human**: 
- **Architect**: Task: `tasks/F-023.md`. REVIEW-001 item 3. Merged (PR 19, CI green, checks ran in the Linux job).
- **Updated**: 2026-12-06

## F-024 Signed-out sidebar cleanup
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Signed out, the sidebar matches the mockups: no stray Chat/Files/Account rows, account entries in the footer account menu, a Sign in action, no empty sections.
- **Human**: 
- **Architect**: Task: `tasks/F-024.md`. REVIEW-001 item 4. Merged (PR 21, CI green). Account entries live in the footer account menu; no Sign in action yet.
- **Updated**: 2026-12-06

## F-025 Terminal polish
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Terminal says up front when the grok CLI is missing, the Send button uses an icon, and an optional CLI path setting covers desktop launches and Windows shims.
- **Human**: 
- **Architect**: Task: `tasks/F-025.md`. REVIEW-001 item 6 (low). Merged (PR 20, CI green). CLI path setting left for later.
- **Updated**: 2026-12-06

## F-026 Settings layout parity
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Settings matches `05-settings.png`: the version card shows an "Update available" badge and Restart to update; a "Last checked" line with the update channel; the themes-folder path folds into the Open themes folder tile; Plugins, Scheduled and Shortcuts use the same card style and width; History diagnostics sits under a collapsed Troubleshooting section.
- **Human**: 
- **Architect**: Task: `tasks/F-026.md`. Round 2 audit (2026-12-07). Merged; checked headless in Dark and Light. Badge shows once a newer build is published.
- **Updated**: 2026-12-07

## F-027 Sign in from the sidebar
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Signed out, the account menu starts with Sign in and the empty Chats hint links to it; it loads grok.com's own sign-in in the pane.
- **Human**: 
- **Architect**: Task: `tasks/F-027.md`. Leftover from F-024. Merged; opens accounts.x.ai sign-in in the pane. Real page checked in the next test build.
- **Updated**: 2026-12-07

## F-028 Quieter usage-unavailable state
- **Status**: done
- **Owner**: Claude Code
- **Desc**: With no usage figure, the sidebar bar and collapsed ring stop showing a bare dash and empty track; they go quiet and say why on hover.
- **Human**: 
- **Architect**: Task: `tasks/F-028.md`. Round 2 audit. Merged; checked headless in bar and ring.
- **Updated**: 2026-12-07

## F-029 Terminal CLI path
- **Status**: done
- **Owner**: Claude Code
- **Desc**: A "grok CLI path" setting (validated in Rust) for desktop launches and installs off PATH; the composer is disabled with one clear line while the CLI is missing; ACP reports the real app version.
- **Human**: 
- **Architect**: Task: `tasks/F-029.md`. Leftover from F-025. Merged; shims stay refused on purpose.
- **Updated**: 2026-12-07

## F-030 Chat reading width
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Chat width is a setting: Full width (default), Reading column (860px, as in the mockups), or grok.com default.
- **Human**: 
- **Architect**: Task: `tasks/F-030.md`. Mike: an option, full width by default. Merged; checked headless.
- **Updated**: 2026-12-07


## F-031 Windows click freeze
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Every click froze the Windows app for seconds and flashed a console: the usage fetch ran curl.exe synchronously on the main thread on every window focus. Now async, single-flight, throttled, and windowless.
- **Human**: Reported 2026-12-07 on the CI test build.
- **Architect**: Task: `tasks/F-031.md`. Merged 0d09010, CI green (run 47863955607); Mike to confirm on his PC.
- **Updated**: 2026-12-07

## F-032 Sidebar parity with grok.com
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Sidebar matches grok.com's: row padding and hover boxes, real chat titles, usage that refreshes quietly with a refresh icon and opens grok.com's Usage settings, named usage products, a Settings cog, the account name and initials, and grok.com's bots.
- **Human**: Mike's seven points, 2026-12-07.
- **Architect**: Task: `tasks/F-032.md`. grok.com's sidebar labels moved from the attribute to the text, which hid bots. Merged; checked headless and in the real app offline. Bots and the account name need Mike's signed-in look.
- **Updated**: 2026-12-07

## F-033 Steady sidebar and page theme
- **Status**: done
- **Owner**: Claude Code
- **Desc**: The sidebar keeps its last good list through page loads and network blips (cached for instant start), bots stay put, date groups no longer fold, the grok.com page theme works again, and replaced loads no longer show "Can't reach grok.com".
- **Human**: Mike's feedback on the F-032 build, 2026-12-07.
- **Architect**: Task: `tasks/F-033.md`. Theme cause: grok.com's wrapper now has inline layout variables. Merged; Mike to confirm on his PC.
- **Updated**: 2026-12-07

## F-034 Linux fixes from the GPU1 run
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Bots show on slow pages, the usage bar says why it has no figure, the account row stops borrowing the CLI name when grok.com isn't confirmed, a ring with no CLI login hides, Terminal sessions list under Terminal, untitled chats read "Chat on <date>".
- **Human**: Mike, 2026-12-07: "buggy in linux", checked on GPU1 (CachyOS, niri, webkit2gtk 2.54.4).
- **Architect**: Task: `tasks/F-034.md`. Bots and usage causes are best guesses (late websocket bot list; expired CLI token on GPU1); the new usage line will confirm.
- **Updated**: 2026-12-07

## F-035 Chat keyboard shortcuts
- **Status**: done
- **Owner**: Claude Code
- **Desc**: Ctrl+/ shortcut list, Alt+Up/Down previous/next chat, Shift+Esc message box, Ctrl+F find bar, Ctrl+R/F5 reload, Ctrl+Shift+C / Ctrl+Shift+; copy last answer / code block, Ctrl+= / - / 0 zoom, Ctrl+K local search (titles and Terminal transcripts, offline), Ctrl+Shift+K grok.com search.
- **Human**: Mike, 2026-12-07: "all of them please" (the recommended list after Ctrl+N).
- **Architect**: Task: `tasks/F-035.md`. Merged. Copy reads grok.com's DOM with guessed selectors; needs Mike's signed-in check.
- **Updated**: 2026-12-07

## F-036 Terminal sessions: sidebar list, persistence, names, clean transcript
- **Status**: done
- **Owner**: Claude Code (Herdr worker f036)
- **Desc**: Terminal sessions show in the sidebar Terminal section with their name, survive an app restart and reopen with their history, and can be renamed and deleted. Agent stderr/log lines stop appearing in the transcript, and agent messages render markdown (bold, code, lists).
- **Human**: Mike, 2026-12-07 (Windows): "terminal sessions are not persistent and not being named in the app". The Terminal header showed "Identify current Windows version", but the sidebar Terminal section listed only New session.
- **Architect**: Task: `tasks/F-036.md`. Related: F-034 (done) moved unpinned sessions under Terminal on Linux; F-041 (todo) will give sessions hub IDs, so keep IDs stable. Merged to main. Windows and Linux verified Dec 7; earlier empty sessions without the flag are still pruned.
- **Updated**: 2026-12-07

## F-037 Settings pages with direct search
- **Status**: done
- **Owner**: Claude Code (Herdr worker f037)
- **Desc**: Settings becomes pages with a left nav (Appearance, Chat, Terminal & Agents, Scheduled, Shortcuts, Plugins, Updates, About) and a search field that filters every setting across pages, shows results with breadcrumbs, and jumps to and outlines the match. Pages are deep-linkable (`#settings/<page>`); narrow windows get a tab strip. No setting is removed.
- **Human**: Mike, 2026-12-07: "Let's break the settings page down into multiple navigable pages with direct search." Approved the mockups the same day. Usage display stays on Appearance; Scheduled is its own page.
- **Architect**: Task: `tasks/F-037.md`. Mockups: `docs/design/target/settings-pages/`. Terminal & Agents shows inert "Coming later" sections for F-040 and F-042. Merged Dec 7: all 8 pages, search, deep links and narrow tabs verified; the Chat pane copy cleanup is covered here.
- **Updated**: 2026-12-07

## F-038 In-app icon selection
- **Status**: done
- **Owner**: claude-f038
- **Desc**: Choose the app mark inside the app (Settings › Appearance › App icon) from the icon variants Mike made. The chosen mark is used in-app: sidebar header, About, empty-state logo and similar places. The system, window, taskbar and .exe icon stays fixed to the default.
- **Human**: Mike, 2026-12-07: default is the bottom-left icon of sheet 1, an angular geometric G-like mark with a slash, dark background with gold outline and accents. Mike's upscaled 1024 master of the default is the solid-gold style. No live OS-level icon switching in v1.
- **Architect**: Task: `tasks/F-038.md`. Depends on F-037 (Settings pages, done). Assets ready in `assets/icons/` (Dec 7): Mike's master as `default`, plus 7 variants from the sheets. Mockups: `docs/design/target/settings-pages/06-app-icon-appearance.png`, `07-app-icon-in-app.png`.
- **Architect review**: 2026-12-08, passed at `5edcad1` (on main `c31bb5e`, no rebase needed): OS icon regenerated from `assets/icons/default/icon.png` (fresh `npm ci`: gold G in .png/.ico; hash stamp rebuilds stale icons); Settings › Appearance App icon picker shows all 8 tiles, Default badged "OS icon", plus the "Shown in the app as" row; choice persisted (`grok-desktop.app-icon`) across an app restart; chosen mark in sidebar header, new About card, Terminal empty states and chat loading/offline placeholders; nothing injected into grok.com, no runtime OS icon change (title-bar icon stayed the gold G with Blue holo chosen); tests npm 147, cargo 121, CI Linux/Windows green (run 48006098596). Follow-ups: Minimalist and Silver marks are faint on light themes (asset, as supplied); About card has the repo address as text, no links.
- **Updated**: 2026-12-08

## F-039 Stable alpha polish
- **Status**: done
- **Owner**: Claude Code (Herdr worker f039)
- **Desc**: Small fixes before the stable alpha: the sidebar history line's hover tooltip no longer shows the raw "History unavailable: http 401" and uses friendly copy with a sign-in hint instead, and agent thinking text in the Terminal transcript is collapsed or dimmed instead of mixed into the reply. The confusing Chat pane text in Settings is handled in the F-037 review.
- **Human**: 
- **Architect**: Task: `tasks/F-039.md`. Branch `f039-alpha-polish`. Merged Dec 7 (a4e2281): friendly history tooltip with sign-in hint, and collapsed, dimmed, keyboard-accessible Thinking blocks in Terminal, verified in the Linux app.
- **Updated**: 2026-12-07

## F-040 Multi-agent Terminal
- **Status**: done
- **Owner**: claude-f040
- **Desc**: Terminal starts sessions with any ACP agent: built-ins for Grok, Claude Code, Codex, Gemini, Copilot, Cursor, OpenCode, goose, Qwen and Kimi, plus user agent manifests. New session gets an agent picker, and each session shows its agent.
- **Human**: Mike, 2026-12-07: support other ACP agents in Terminal; test Claude here; users can add their own as plugins.
- **Architect**: Task: `tasks/F-040.md`. Phase 1 of `docs/architecture/agent-hub.md`. Grok and Claude tested; others detected on PATH, no auto-install. Mike, 2026-12-07: on Windows, `.cmd` adapter shims may run via node (resolve the shim to `node <script>`). This overrides F-029's shim refusal only for agents in the registry.
- **Worker**: 2026-12-07: built on `f040-agent-launch`, CI green, tested with stub agents only. Real Grok and Claude runs still needed; see the report.
- **Architect review**: 2026-12-07, passed at `1a7a4d0` (rebased on main `75c9289`): the New session menu fix keeps the picker inside the sidebar in the chat and Terminal views, right-click, Menu key and Shift+F10 open it, the collapsed rail has no control; F-045 themes coexist; tests (npm 128, cargo 121) and CI Linux/Windows green (run 47990689302). Minor: the row's hover tooltip can cover the first menu item after a right-click. Follow-up: real Grok and Claude end-to-end run (stubs only so far).
- **Updated**: 2026-12-07

## F-041 Session hub and IDs
- **Status**: done
- **Owner**: claude-f041
- **Desc**: Every Terminal session gets a stable ID and runs in one in-app hub with an event log, so sessions keep working when the view is hidden and later features can attach.
- **Human**: Mike, 2026-12-07: each session should have an id; the hub is the foundation for remote control.
- **Architect**: Task: `tasks/F-041.md`. Phase 2; after F-040. Same behavior as before, no new UI. Worker brief with checklist added; branch `f041-session-hub`, Devboard card #42.
- **Worker**: Built on `f041-session-hub`; Linux and Windows CI green. Review point: prompts mentioning keys read `[redacted]` after restart. See report.
- **Architect review**: 2026-12-08, passed and merged: checklist met, no new crates, old transcripts migrate losslessly (stub run with renamed, pinned, filed and colored sessions), hidden-view replay, schedules, MAX_LIVE and the 16 MB log cap checked; CI Linux/Windows green (run 48007955340). Accepted: key-like prompts read `[redacted]` after restart; downgrade to alpha.3 loses transcript display. Not yet run with real agents.
- **Updated**: 2026-12-08

## F-042 Sessions talk to each other
- **Status**: done
- **Owner**: claude-f042
- **Desc**: A session can list, message, and read other sessions (for example Grok asks a Claude tab to do something, and they talk), with labeled messages, a hop limit (default 8, configurable), a busy queue, first-contact approval, and a visible Stop.
- **Human**: Mike, 2026-12-07: user-configurable hop limit with a good default; queue when busy; permission prompts.
- **Architect**: Task: `tasks/F-042.md` (branch `f042-session-messaging`). Phase 3 of `docs/architecture/agent-hub.md`; after F-041. Devboard card #43.
- **Worker**: Report in `tasks/F-042.md`. CI green on Linux and Windows; checked with stub agents only. Not merged.
- **Architect review**: 2026-12-08, passed and merged at tip `687a71e`: all three transports (acp, loopback http, stdio shim) run with stub agents under Xvfb; first contact Deny / Allow once / Always / revoke / 5 min timeout, hop limit pause + Continue (+8) + Stop (setting survives restart), busy queue with the person first, cycle guard, Ctrl+Shift+. stop all. Loopback HTTP binds 127.0.0.1 only and needs the per-session token (no token 401, wrong Host or any Origin 403); approvals exist only as UI-webview commands, so a session cannot approve itself. CI green on Linux and Windows (run 48024325852). No new crates. Follow-ups: say why a saved target cannot start when all live slots are used; show a message preview in the first-contact bar.
- **Updated**: 2026-12-08

## F-043 Web chat and bot bridge
- **Status**: done (web chat handoff; bot bridge half deferred to F-044)
- **Owner**: claude-f043
- **Desc**: Hand messages between Terminal sessions and the grok.com chat with one click (you press Send), and later let a Terminal session message a Grok Bot through its routine webhook.
- **Human**: Mike, 2026-12-07: asked whether a Claude session could talk directly to a Grok bot.
- **Architect**: Task: `tasks/F-043.md` (branch `f043-chat-handoff`). Phase 4; this round is the one-click web chat handoff only (you press Send). Bot bridge half deferred to F-044. No automated grok.com chat (xAI terms forbid bot access). See doc section 6. Devboard card #44.
- **Worker**: Handoff both ways is built; report in `tasks/F-043.md`. CI green on Linux and Windows; checked against a stub chat page and stub agents only, so the real grok.com composer is untested. Not merged.
- **Architect review**: 2026-12-08, passed at tip `7038d94` (main `b723969`, fast-forward, no rebase). Fixed bridge script only fills the grok.com composer (never Send, Enter, click or submit) and appends after a blank line to an existing draft; text goes in as a JSON string literal and survived quotes, backticks, `</script>`, unicode, emoji and control characters; textarea, contenteditable div, TipTap, paste fallback fine, ProseMirror-only page and offline or signed-out pane give a note and no fill. Chat webview gets no new IPC (new commands are UI-webview only), MCP has no handoff tool (agents got `unknown tool`). Send to session defaults to Put in input (draft, nothing sent); Send now is a human prompt with the chip "from grok.com chat (sent by you)", which survives restart; 32 KB cap with a note; hub `handoff` events carry counts only. Light theme checked. F-041 replay and F-042 messaging still work. CI green on Linux and Windows (run 48044579796). No new crates. Follow-ups: try a real grok.com composer (stub only so far, Mike to verify signed in); Send to Chat sends the visible (clipped) text of huge blocks; Windows hands-on.
- **Updated**: 2026-12-08

## F-044 Remote control hub
- **Status**: todo (post-alpha / horizon, not an alpha feature)
- **Owner**: unassigned
- **Desc**: A "Remote control hub" toggle starts a small server in the app so your own devices on your LAN or Tailscale can watch and drive sessions after pairing (QR code). Your data stays on your machine; no cloud.
- **Human**: Mike, 2026-12-07: the user runs the server; Tailscale or VPN; toggle in the app.
- **Architect**: Post-alpha / horizon: Mike, 2026-12-07, keep it on the horizon, not an alpha feature. Phase 5 (later). Design in `docs/architecture/agent-hub.md` section 7. Takes over the remote-terminal half of F-009.
- **Updated**: 2026-12-07

## F-045 Launch theme pack
- **Status**: done
- **Owner**: Claude Code (Herdr worker)
- **Desc**: 12 new built-in themes: Dracula, Nord, Catppuccin Mocha, Catppuccin Latte, Tokyo Night, Gruvbox Dark, One Dark, Solarized Light, Solarized Dark, GitHub Light, GitHub Dark, Rosé Pine. Existing built-ins stay as they are: Grok Dark, Ayu Dark, Grok Light and System.
- **Human**: Mike (t120u/t121u): add a pack of popular themes for launch.
- **Architect**: Task: `tasks/F-045.md`. Reviewed 2026-12-07: palettes match upstream, all 12 have the full token set and preview cards, chat pane gets light scheme for the 3 light themes, tests and Linux/Windows CI green, headless screenshots checked. Credits in `THEME-CREDITS.md`. Not tried: packaged app on Windows, signed-in grok.com page.
- **Updated**: 2026-12-07

## F-046 Sidebar bots stay during conversation switch
- **Status**: done
- **Owner**: Claude Code (Herdr worker)
- **Desc**: Switching conversations never blanks or reloads the sidebar, and bots, pins and history stay visible and update in place.
- **Human**: Mike (t122u): "When switching conversations, the side bar appears to reload, the bots go away for a minute and return."
- **Architect**: Task: `tasks/F-046.md`. Branch `f046-sidebar-steady`. Seen in v1.0.0-alpha.3 (74effdc). Closely related to F-033, which was supposed to keep the last good list through page loads, cache it for an instant start, and keep bots in place.
- **Architect review**: 2026-12-07, passed at `d414ec2` (rebased on main `338840c`): cause confirmed, a partial bot read replaced the whole roster and button-only bots were dropped by reads with no bots. Headless Chrome with stubbed data, 12 conversation switches: fixed build kept all bots, pins and chats (linked and button-only bots); main lost bots on partial and no-bot reads. One pull of each kind per switch. F-033 cache kept. Tests added (npm 137, cargo 121) and CI Linux/Windows green (run 47993295653). Caveat: a bot deleted on grok.com can linger about 3 min. Mike to verify signed in on Windows.
- **Updated**: 2026-12-07

## F-047 Windows app icon and installer icon
- **Status**: done
- **Owner**: claude-f047
- **Desc**: After installing or upgrading on Windows, the installer, desktop shortcut, Start menu and taskbar all show the gold G right away.
- **Human**: Mike, 2026-12-09 (alpha.4): the desktop and taskbar icon had not changed.
- **Architect**: Task: `tasks/F-047.md` (branch `f047-win-icon`). Audit: the alpha.4 app exe has the gold G; the installer exe has the stock NSIS icon, and an upgrade keeps the old cached shortcut icons.
- **Worker**: Installer icon and shortcut-refresh hook added, with a config check and a CI icon check. Report in `tasks/F-047.md`; not built on Windows locally.
- **Architect review**: 2026-12-09, passed. Installer icon set, post-install hook refreshes existing shortcuts and the shell icon cache; CI windows job checks setup and app exe icons (green). Manual cache reset: `docs/windows-icon-cache.md`. Mike to confirm on Windows (pinned taskbar item may need re-pin).
- **Updated**: 2026-12-09

## F-048 Agent process cleanup and lighter background work
- **Status**: done
- **Owner**: claude-f048
- **Desc**: Terminal agents always stop when the app closes or crashes, the session log writes less, and background checks pause while the window is hidden.
- **Human**: Mike, 2026-12-09: scrub alpha.4 for performance issues, inefficiencies and bugs.
- **Architect**: Task: `tasks/F-048.md` (branch `f048-lean-runtime`). Audit found a stub agent still running 21 hours after its app exited.
  Worker: Agents die with the app (PDEATHSIG, Windows job object), one held log handle per session, watchers idle at 10 s while hidden. Whole-app CPU numbers and Windows build not verified.
- **Architect review**: 2026-12-09, passed. Agents die with the app (Linux parent-death signal, Windows job object), one held hub log handle per session, watchers slow to 10 s while hidden. CI Linux/Windows green. Not yet seen with real agents.
- **Updated**: 2026-12-09

## F-049 Alpha polish follow-ups
- **Status**: done
- **Owner**: claude-f049
- **Desc**: Light marks readable on light themes, no tooltip over the agent picker, clearer "session not running" text, a message preview on first contact, a working About link, and deleted bots leave the sidebar sooner.
- **Human**: Mike, 2026-12-09: one more round of coding before the first alpha goes live.
- **Architect**: Task: `tasks/F-049.md` (branch `f049-alpha-polish`). Follow-ups from the F-038, F-040, F-042 and F-046 reviews.
- **Architect review**: 2026-12-09, passed. All six follow-ups in; plates checked on Grok Light, others by tests. CI Linux/Windows green.
- **Updated**: 2026-12-09

## F-050 Code hygiene and front-end efficiency
- **Status**: done
- **Owner**: claude-f050
- **Desc**: Cleanup with no visible change: dead and duplicate code removed, warnings fixed, fewer wasted renders and calls, a smaller UI bundle, startup measured.
- **Human**: Mike, 2026-12-09: scrub alpha.4 for inefficiencies.
- **Architect**: Task: `tasks/F-050.md` (branch `f050-hygiene`).
- **Architect review**: 2026-12-09, passed. Clippy 18 to 3, dead helpers gone, shared chat-script observer, Settings and Terminal load on first use (entry JS 353 to 222 kB), fewer history emits. No visible change (spot-checked). CI Linux/Windows green.
- **Updated**: 2026-12-09

## F-051 Sidebar bots steady and exact
- **Status**: done
- **Owner**: claude-f051
- **Desc**: Bots in the sidebar no longer flicker or show extras. Each bot is one row no matter how its label varies, API bot conversations do not add bot rows, and a single transient sign-in error no longer wipes the list.
- **Human**: Mike, 2026-12-09: bots are intermittent and there are more than the three he has.
- **Architect**: Task: `tasks/F-051.md` (branch `f051-bots-exact`). Live gpu1 data showed exactly 3 stable bots, so the fault is in identity and merge logic.
  Worker: One bot identity, roster-only Bots rows, 401/403 needs a repeat, diagnostics line. Not run signed in or on Windows.
- **Architect review**: 2026-12-09, passed. One bot row per bot however its label varies, API bot conversations add no Bots rows, a bot is dropped on a full list only if that list named it before, and the first 401/403 keeps the list and re-pulls (sign-out needs a repeat). Settings > History diagnostics has a Bots line. CI Linux/Windows green. Not seen on Mike's gpu1 data, so the trigger on Windows is inferred.
- **Cross-check**: 2026-12-09 9:00 PM CT, main ce0f7c4 on gpu1: sidebar showed 3 bots (James, Archi, CeeBee) against 3 on grok.com; steady for about 3 minutes across 4 page changes, no flicker, duplicates or ghosts. Diagnostics Bots line: 3 in roster, 3 cached, 0 API bot chats, no drops.
- **Cross-check 2**: 2026-12-09 10:00 PM CT, main b7b66d6 (same app code as ce0f7c4): sidebar 3 bots against 3 on grok.com, identical in 85 samples over about 3 minutes and 4 page changes; no flicker, duplicates or ghosts. Diagnostics: 3 in roster, 3 cached, 0 API bot chats, no drops. Two matching runs in a row.
- **Cross-check 3**: 2026-12-09 11:00 PM CT, main 56eb0bd (no app code change since ce0f7c4): sidebar 3 bots against 3 on grok.com, identical in 85 samples over about 3 minutes and 4 page changes; no flicker, duplicates or ghosts. Diagnostics: 3 in roster, 3 cached, 0 API bot chats, no drops. Three matching runs in a row.
- **Updated**: 2026-12-09

## F-052 Dev version stamping
- **Status**: done
- **Owner**: Archi
- **Desc**: CI test builds from main show which build they are, like `1.0.0-alpha.5-dev.222 (8879e53)`, in About and Settings > Updates. The updater treats a dev build as older than the release it leads to and newer than the previous release. Release builds are unchanged.
- **Architect**: Task: `tasks/F-052.md` (branch `f052-dev-version`). Next-release base = highest alpha tag + 1 (or the committed version if higher).
- **Architect review**: 2026-12-10, passed. CI build.yml on 0f266c2 green on Linux and Windows; both logged `Dev version: 1.0.0-alpha.5-dev.223 (0f266c2)`, and the deb, AppImage and NSIS setup.exe carry that version. Release workflow unchanged.
- **Updated**: 2026-12-10


## F-053 Instant chat switch
- **Status**: review
- **Owner**: Archi
- **Desc**: Clicking a chat moves the highlight at once and the pane changes at once. Chats open inside grok.com's own app instead of reloading the whole page; the old chat is hidden immediately and a quiet loading bar appears if the new one takes more than 150 ms.
- **Human**: Mike, 2026-12-10: the active highlight can take a second to move, nothing seems to happen after a click, and pages load faster in Chrome, much faster on a slow connection.
- **Architect**: Task: `tasks/F-053.md` (branch `f053-fastswitch`). Cause: every switch was a full grok.com page load, and the highlight waited for the page to report back. Measured on gpu1 (signed in): first messages 3.6 s → 2.1 s on a normal line, 10.2 s → 2.8 s on a slow link; highlight and old-chat hide now under 10 ms. Windows not yet measured.
- **Updated**: 2026-12-10

## F-054 Cached chat on reopen
- **Status**: review
- **Owner**: Archi
- **Desc**: Reopening a chat viewed earlier this session shows its last view at once, read-only with the quiet loading bar, and swaps to the live page when it lands. Up to 8 recent chats, kept in memory only. Chats with no copy use the F-053 blank view.
- **Human**: Mike, 2026-12-10: switch to cached content with a quiet background refresh.
- **Architect**: Task: `tasks/F-054.md` (branch `f054-snapshot`). Hover preloading was tested and made no difference, so it was dropped. gpu1: a reopened chat shows its copy about 0.1 s after the click and goes live in 0.3–2.6 s; first opens unchanged. Not run on Windows.

## F-055 Sidebar sections: Chats cap and no chat dates
- **Status**: done-awaiting-review
- **Owner**: Archi
- **Desc**: The sidebar's Chats list shows at most 6 chats, pinned ones included, with Show more / Show less underneath, and remembers Show more between restarts. The date labels inside Chats (Today, Yesterday, Previous 7 days, ...) are gone; chats stay in date order. This leaves more room for Terminal at the bottom. Bots, Projects, Chats and Terminal are now clearly separated, using Mike's chosen mockup E: a divider and extra space above each section, and a slightly larger, brighter header with an icon and item count, with no added color. "New folder" moved into the Terminal header.
- **Human**: Mike, 2026-12-10: limit Chats so Terminal is less squeezed at the bottom, and remove the dates on chats. Mockups for section separation.
- **Architect**: Mike picked variant E on 2026-12-10. Built and merged to main (d2c5768, CI green on Linux and Windows); awaiting Mike's sign-off. Mockups: box `/workspace/sidebar-mockups/`.
- **Updated**: 2026-12-15

## F-056 Session controls: mode, model and effort
- **Status**: done
- **Notes**: Chips built from the agent's `configOptions`; Grok and Claude both send them. Report in `tasks/F-056.md`.
- **Owner**: claude-f056
- **Desc**: Small chips under the Terminal composer show the session's mode (for example Ask, Accept edits, Plan), model and effort, exactly as the agent reports them, and change them mid-session. Anything the agent does not offer is hidden, never faked. First of the Terminal 2 set.
- **Human**: Mike, 2026-12-10: approved all 10 Terminal 2 features and mockups 01-04 ("the terminal window needs a lot more features and options, agent switching etc.").
- **Architect**: Task: `tasks/F-056.md` (branch `f056-session-controls`, Devboard #57). Wave 1. Also stores the agent's session settings for F-062 and F-063. Mockup 01. Merged Dec 11 (CI run 48725981552, Linux+Windows green). Live on gpu1 with Claude (mode/model/effort chips) and Grok (model/effort). Not yet tried on Windows.
- **Updated**: 2026-12-10

## F-057 Session status and attention
- **Status**: done
- **Owner**: claude-f057
- **Desc**: Every Terminal session shows whether it is working, needs input, done (not yet seen) or has an error, in the sidebar Terminal list and the session header. Sessions that need you sort to the top.
- **Human**: Mike, 2026-12-10: approved (Terminal 2, item 3).
- **Architect**: Task: `tasks/F-057.md` (branch `f057-session-status`, Devboard #58). Wave 2: starts after F-055 (sidebar) is merged, since it touches the sidebar list. Mockups 01, 02. Merged Dec 11 (CI run 48728375663, Linux+Windows green). Sidebar and header status marks, attention sorting. Checked with a fake agent; Windows not tried.
- **Worker**: Done on `f057-session-status`; checked with a fake agent in a throwaway profile. Report in `tasks/F-057.md`.
- **Updated**: 2026-12-11

## F-058 Agent notifications
- **Status**: done
- **Owner**: claude-f058
- **Desc**: When a session you are not looking at needs input or finishes, a system notification and a small in-app toast say so; clicking either opens that session. Mute per session, and a switch in Settings.
- **Human**: Mike, 2026-12-10: approved (Terminal 2, item 4).
- **Architect**: Task: `tasks/F-058.md` (branch `f058-notifications`, Devboard #59). Wave 3, needs F-057. Mockup 02. Merged Dec 11 (CI run 48733702778, Linux+Windows green). Toasts, OS notifications, per-session mute and a Settings switch. OS notifications not tried on Windows.
- **Notes**: On `f058-notifications`; checked on Linux with a fake agent and a test notification server. Real desktop daemon and Windows not tried.
- **Updated**: 2026-12-11

## F-059 Approval card v2
- **Status**: done
- **Owner**: claude-f059
- **Desc**: When an agent asks permission, the card shows the actual change or command, with Allow once, Allow for this session and Deny (keys Y, A, N), and which mode the session is in. Adds the diff view the review pane reuses.
- **Human**: Mike, 2026-12-10: approved (Terminal 2, item 5).
- **Architect**: Task: `tasks/F-059.md` (branch `f059-approval-v2`, Devboard #60). Wave 1. Mockup 01. In review: checked live with Claude Code, not with grok. Merged Dec 11 (CI run 48725981552). Live edit/command cards with Claude on gpu1; Grok permission shape untested (its config is always-approve).
- **Updated**: 2026-12-10

## F-060 Changes review pane
- **Status**: done
- **Owner**: claude-f060
- **Desc**: Each agent turn shows "N files +x −y". A side panel lists the changed files with diffs; you can keep or revert a file or hunk and leave line comments that go back to the agent as one prompt.
- **Human**: Mike, 2026-12-10: approved (Terminal 2, item 6).
- **Architect**: Task: `tasks/F-060.md` (branch `f060-review-pane`, Devboard #61). Wave 2, needs F-059's diff view. Mockup 04. Merged Dec 11 (CI run 48733702778, Linux+Windows green). Side panel with per-file diff, revert, hunk revert and line comments. Windows review test made CRLF-safe.
  Worker: summary line, Changes panel, revert file and hunk, line comments done; no Split view. Not tried with a real agent or on Windows.
- **Updated**: 2026-12-11

## F-061 Command palette
- **Status**: done
- **Owner**: claude-f061
- **Desc**: Ctrl+K opens a palette over the app to switch sessions or chats, start a session with any agent, stop, rename, open settings and run any shortcut action. Later features add their own commands to it. Local chat search moves into the palette.
- **Human**: Mike, 2026-12-10: approved (Terminal 2, item 7).
- **Architect**: Task: `tasks/F-061.md` (branch `f061-command-palette`, Devboard #62). Wave 1. Ctrl+K was "Search chats on this computer"; that search is now part of the palette. Mockup 03. Merged Dec 11 (CI run 48725981552). Ctrl+K palette now replaces local chat search; top result selected so Enter runs it (Devboard #67, Mike to re-check).
- **Notes**: Built on branch `f061-command-palette`; tests green, checked in a throwaway profile. Chat switching not tried live (signed out).
- **Updated**: 2026-12-10

## F-062 Slash commands and @-file mentions
- **Status**: done
- **Owner**: claude-f062
- **Desc**: Typing "/" in the composer lists the agent's own commands; typing "@" picks a file from the session folder and adds it to the prompt.
- **Human**: Mike, 2026-12-10: approved (Terminal 2, item 8).
- **Architect**: Task: `tasks/F-062.md` (branch `f062-slash-mentions`, Devboard #63). Wave 2, after F-056 (same composer). Mockup 01. Merged Dec 11 (CI run 48733702778, Linux+Windows green). Slash commands and @-file mentions in the composer.
- **Notes**: Built on `f062-slash-mentions`; tests green, checked live with Claude Code on Linux. Not run on Windows.
- **Updated**: 2026-12-11

## F-063 Context meter and Compact
- **Status**: done
- **Owner**: claude-f063
- **Desc**: A small ring under the composer shows how full the session's context is; hover for tokens and cost. When it gets full and the agent supports it, a Compact action frees space.
- **Human**: Mike, 2026-12-10: approved (Terminal 2, item 9).
- **Architect**: Task: `tasks/F-063.md` (branch `f063-context-meter`, Devboard #64). Wave 3, after F-056 and F-062. Mockups 01, 04. Merged Dec 11 (CI run 48741226815, Linux+Windows green). Context ring with tooltip and cost, Compact button from 80% when the agent lists compact. Claude shows the ring; Grok sends no usage so it gets none (possible follow-up). Not tried on Windows.
- **Notes**: Built on `f063-context-meter`; works with Claude Code on Linux. Grok sends no `usage_update`, so it gets no ring. Windows not tried.
- **Updated**: 2026-12-11

## F-064 Agent switcher and handoff
- **Status**: done
- **Owner**: claude-f064
- **Desc**: The agent name in the session header opens a menu: start a new session with another agent, or hand this one off to it. Handoff opens a new session in the same folder with a summary and the changed files ready to send; the old session stays and both link to each other.
- **Human**: Mike, 2026-12-10: approved (Terminal 2, item 2).
- **Architect**: Task: `tasks/F-064.md` (branch `f064-agent-handoff`, Devboard #65). Wave 1. Agents cannot be swapped inside one ACP session, so handoff is a linked new session. Mockup 01. Merged Dec 11 (CI run 48725981552). Live Claude to Grok handoff on gpu1, note pre-filled not sent. Windows not tried.
- **Notes**: Built; checked live on Linux (Claude Code to Grok Build handoff, three themes). Not run on Windows.
- **Updated**: 2026-12-10

## F-065 Plan panel and split view
- **Status**: done
- **Owner**: claude-f065
- **Desc**: The agent's plan shows as a live checklist with a "Plan 3/7" pill in the header. Two sessions can sit side by side; the focused one is bright and the other dimmed.
- **Human**: Mike, 2026-12-10: approved (Terminal 2, item 10).
- **Architect**: Task: `tasks/F-065.md` (branch `f065-plan-split`, Devboard #66). Wave 2. Mockups 02, 04. Merged Dec 11 (CI run 48733702778, Linux+Windows green). Plan panel and split view.
- **Notes**: Built on `f065-plan-split`; tests green, checked in a throwaway profile with a fake agent. Not tried with a real agent or on Windows.
- **Updated**: 2026-12-11

## F-066 Sidebar keys: Up/Down after Esc
- **Status**: done
- **Owner**: claude-f066
- **Desc**: After Esc puts focus in the sidebar, Up and Down move a visible highlight between chats and Enter opens one, from Chat, Terminal and Settings.
- **Human**: Mike, 2026-12-10: "esc does focus the sidebar but down/up arrow is not highlighting new chats/allowing navigation."
- **Architect**: Task: `tasks/F-066.md` (branch `f066-sidebar-keys`, Devboard #68, bug). Seen on Windows alpha.5. Fixed and checked on Linux; Windows not tested. Merged Dec 11 (CI run 48735679594, Linux+Windows green). Fixed on Linux: the Esc key hook went dead after the first press, plus a stale active flag and an invisible highlight (likely the Windows causes, inferred). Mike to confirm on Windows.
- **Updated**: 2026-12-11

## F-067 Palette session actions
- **Status**: done
- **Owner**: claude-f067
- **Desc**: The Ctrl+K palette gets commands for the current session: change mode, model and effort, hand off to another agent, open the changes or plan panel, and Compact context. Each shows only when the session offers it.
- **Human**: Follow-up to F-061 (palette), F-056, F-063 and F-064; not yet reviewed by Mike.
- **Architect**: Task: `tasks/F-067.md` (branch `f067-palette-actions`, Devboard #69). Wave 3, starts after F-063 merges. Merged Dec 11 (CI run 48750226996, Linux+Windows green). Ctrl+K lists mode/model/effort, hand off, show changes/plan and Compact for the active session. Checked with fake agents under Xvfb; not tried with real agents or Windows.
- **Notes**: Built on `f067-palette-actions`; tests green, checked with fake agents on Linux. Not tried with real agents or on Windows.
- **Updated**: 2026-12-11

## F-068 Palette: Grok Bots and Projects
- **Status**: done
- **Owner**: claude-f068
- **Desc**: Ctrl+K also finds Grok Bots and Projects, from the sidebar data already in memory (no extra loading), and opens them exactly as a sidebar click does.
- **Human**: Mike, 2026-12-11: bots and projects are missing from Ctrl+K search.
- **Architect**: Task: `tasks/F-068.md` (branch `f068-palette-bots-projects`, Devboard #70). Merged Dec 11 with F-069 (CI run 48933886269, Linux+Windows green). Ctrl+K has Bots and Projects groups that open the same target as the sidebar row. Not tried in the running app or on Windows.
- **Updated**: 2026-12-11

## F-069 Terminal: Accept all button
- **Status**: done
- **Owner**: claude-f069
- **Desc**: A one-click Accept all toggle in the Terminal composer bar, shown in the danger style while on. It switches the agent to its bypass mode when it has one and auto-approves permission prompts for that session; off restores the earlier mode. Per session, off by default. Also a Ctrl+K command.
- **Human**: Mike, 2026-12-11: terminal permissions are a problem; wants an easily accessible accept-all mode button.
- **Architect**: Task: `tasks/F-069.md` (branch `f069-terminal-accept-all`, Devboard #71). Merged Dec 11 with F-068 (CI run 48933886269, Linux+Windows green). Accept all chip in the composer bar (danger style when on); on a bypass-capable agent it switches mode and restores it on off, otherwise permission prompts are auto-approved (allow_always, else allow_once). Per session, off on new sessions. Not tried live or on Windows.
- **Updated**: 2026-12-11

## F-070 Sidebar cache refresh and projects under Bots
- **Status**: done
- **Owner**: claude-f070
- **Desc**: Projects no longer show under Bots, and the sidebar cache is versioned so upgrades drop stale data. A new "Reload and clear app cache" action in Settings and Ctrl+K refreshes the app without signing out.
- **Human**: Mike, 2026-12-14: after upgrading on Windows, old cached items show in the sidebar and there is no app-wide refresh; projects also appear under Bots.
- **Architect**: Task: `tasks/F-070.md` (branch `f070-sidebar-cache`, Devboard #72).
- **Notes**: Built on `f070-sidebar-cache`; tests green. Not tried signed in or on Windows.
- **Architect**: Reviewed and merged Dec 14 (branch CI run 49344262028, Linux+Windows green). Collapsed Projects rows now file under Projects; known projects are dropped from Bots; sidebar cache is stamped with a schema number and app version, so older caches are discarded while theme, zoom and pins stay; "Reload and clear app cache" is in Settings > About > Troubleshooting and Ctrl+K, and leaves cookies and sign-in alone. Spot-checked in a signed-out Linux release build. Limits: a linkless bot with a project's exact name is hidden, and truncated labels are matched only by the cache version and the reload action.

## F-071 Bundle Inter font and local assets audit
- **Status**: done
- **Owner**: claude-f071
- **Desc**: Ship the Inter font inside the app so Windows no longer falls back to Segoe UI, and check that nothing else the UI needs is loaded remotely or depends on installed fonts. Current font weights, sizes and bold headers stay the same.
- **Human**: Mike, 2026-12-14: keep the weights and bolding; the font family feels generic, so bundle the correct font in the app, and look for anything else that should be bundled. Performance is a feature.
- **Architect**: Task: `tasks/F-071.md` (branch `f071-bundle-fonts`, Devboard #73). Inter bundled (+136 KB); mono and italic left for Mike/Archi. Not tried on Windows.
- **Architect**: Reviewed and merged Dec 14 (CI on the branch run 49344277103 and on the rebase onto F-070 run 49346175317, Linux+Windows green). Inter variable latin (47 KB, preloaded) and latin-ext (83 KB, loaded only when needed) with font-display swap and the OFL license. Weights, sizes, colors and headers unchanged. Only the latin file loads at startup, and no remote requests. Audit: no CDN, Google Fonts or remote images; the mono font (IBM Plex Mono / Geist Mono) is not bundled, which is left for Mike.
- **Updated**: 2026-12-14

## F-072 Bundle the code (mono) font
- **Status**: done
- **Owner**: claude-f072
- **Desc**: Ship IBM Plex Mono, the first font in the code font stack, inside the app so code, diffs and paths look the same on every machine. Remove Geist Mono from the stack. No other visual changes.
- **Architect**: Task: `tasks/F-072.md` (branch `f072-mono-font`, Devboard #74).
- **Architect**: Reviewed and merged Dec 14 (branch CI run 49353315728, Linux+Windows green). IBM Plex Mono latin 400 and 600 (about 30 KB) plus its OFL license; font-display swap, not preloaded, and the mono files are not fetched at startup. Geist Mono removed from the stack. No other visual changes.
- **Updated**: 2026-12-14

## F-073 Focus the chat box after opening from Ctrl+K
- **Status**: done
- **Owner**: claude-f073
- **Desc**: After opening a chat, bot, project or new chat from Ctrl+K, the cursor goes straight into the grok.com message box so you can type right away. Sidebar Tab ("Open and focus input") does the same.
- **Human**: Mike, 2026-12-14: opened Archi from Ctrl+K and the cursor was not put in the chat window.
- **Architect**: Task: `tasks/F-073.md` (branch `f073-palette-focus`, Devboard #75).
- **Notes**: Fixed on the branch. Seen working for New chat in the real app (signed out); a real bot or project not tried, nor Windows.
- **Updated**: 2026-12-14
- **Architect**: Reviewed and merged Dec 14 (branch CI run 49376403553, Linux+Windows green). Ctrl+K bot, project, chat, New chat, Open Chat and Previous/Next now put the cursor in the grok.com message box, retrying for up to 3 s while the page loads and stopping if you click or type elsewhere. Sidebar Tab does the same; sidebar click and Enter still keep focus in the sidebar. Ctrl+N now focuses the message box too. Seen for New chat in a signed-out Linux release build; a real bot, project or chat not tried, nor Windows.

## F-074 Bot status dot and working ring
- **Status**: done
- **Owner**: claude-f074
- **Desc**: In the sidebar Bots section, keep the colored circle with the initial. Add a small status dot (needs you or unread) and a spinning ring around the circle while the bot is working. Status is read from grok.com's own sidebar and never persisted. Settings > About > Troubleshooting gets "Copy bot row markup" to help fix selectors.
- **Human**: Mike, 2026-12-14: stick with circle and color; add a status indicator and a spinning circle while the bot is working.
- **Architect**: Task: `tasks/F-074.md` (branch `f074-bot-status`, Devboard #76).
- **Notes**: Built on the branch; selectors are inferred and not tried on a signed-in page or Windows. Report in the task file.
- **Architect**: Reviewed and merged Dec 14 (branch CI run 49383239879, Linux+Windows green; an earlier run hit an unrelated flaky Windows hub test that passed on rerun). Working ring (about 1 s CSS rotation, static under reduced motion) and an accent dot for Needs you or Unread; no JS animation loop. Status comes from grok.com's own sidebar markup (data-grok-state and the Working / Needs you / Unread labels), refreshed by a MutationObserver flag on the existing 1.5 s watcher, never cached. "Copy bot row markup" added under History diagnostics. Selectors are inferred from grok.com's code and need a signed-in check by Mike.
- **Updated**: 2026-12-14
## F-075 Agent brand icons for terminal sessions
- **Status**: done
- **Owner**: archi
- **Desc**: Terminal sessions show the agent's own mark (Grok, Claude Code, Codex, Gemini, Copilot, Cursor, OpenCode, goose, Qwen, Kimi) instead of a plain letter, in the sidebar, session header, agent switcher, send-to-session list, toasts and Settings. Marks are monochrome and follow the theme's text color. Unknown agents keep the lettered badge.
- **Human**: Mike, 2026-12-15: yes to LobeHub icons.
- **Architect**: Branch `f075-agent-icons`, Devboard #77. Marks are inlined path data (about 8 KB source, no library or font) from LobeHub Icons, MIT; credit in `ICON-CREDITS.md` and README.
- **Architect**: Reviewed and merged Dec 15 (branch CI run 49574088529, Linux+Windows green). Release build in a throwaway Linux profile with ten stub agents: marks crisp and aligned at 16 px in the sidebar, agent menu and session header, in Grok Dark and Grok Light. Added about 8 KB of source, 4 KB gzipped in the main JS bundle, no new files loaded at startup. Fallback letter badge covered by a unit test; Windows not run.
- **Updated**: 2026-12-15

## F-076 Install a missing agent by prompt
- **Status**: done
- **Owner**: archi
- **Desc**: In the header agent menu, an agent that is not found gets two buttons instead of a docs link: "Install" sends a ready-made install prompt to this session's agent (or to the default agent in a new session when this one can't take it), and "Copy install prompt" puts the same prompt on the clipboard. The install command still shows underneath. The agent asks for approval as usual; nothing is auto-approved. Reopening the menu re-detects the agent.
- **Human**: Mike, 2026-12-15: send the install prompt to the grok terminal or default agent, and add a second button to copy it.
- **Architect**: Branch `f076-install-prompt`, Devboard #98. Tab now walks the menu's buttons (Esc closes). No new assets or timers beyond a 1.5 s "Copied" label.
- **Architect**: Reviewed and merged Dec 15 after the alpha.6 tag (branch CI run 49663245964, Linux+Windows green). Checked in a Linux release build with a stub agent: both buttons per missing agent, focus rings, Copied label, Install put the prompt into the open session, and with that session ended it started a new default-agent session. Windows not run.
- **Updated**: 2026-12-15

## F-077 Chat menu and stronger chat colors
- **Status**: done
- **Owner**: archi
- **Desc**: The right-click menu on chats and folders is one flat list with icons: Pin, Rename, a row of filled color swatches (check on the current one, None), the folders to move to, New folder, and a red Forget. No submenus, no gray button blocks, and the arrow keys, Home, End and Esc work with a visible focus. A colored chat or folder shows as a tinted block with a thin outline and a dot, stronger on hover and when selected; Slate is lightened in each theme so it can be seen.
- **Human**: Mike, 2026-12-15: the menu was ugly and the color tag too subtle. Picked Menu B and Color C from the mockups.
- **Architect**: Branch `f077-chat-menu-3`, Devboard #99. Pure CSS on the existing label tokens; no new assets. Fill strength is a theme token, lowered in themes where text would fall under AA.
- **Architect**: Reviewed and merged Dec 15 (branch CI run 49666793016, Linux+Windows green; vitest 467, svelte-check, cargo test). Release build in a throwaway Linux profile: the menu opens from the Menu key, Shift+F10 or the row button, with arrow keys, Home, End and Esc and a visible focus; colors, tinted rows and the folder menu checked in Grok Dark and Grok Light. Also fixed: the Menu key on a chat row opened WebKit's Back/Reload menu. Windows not tried by hand.
- **Updated**: 2026-12-15


## F-078 Test builds through the in-app updater
- **Status**: review
- **Owner**: Archi
- **Desc**: Every change merged to main (after CI passes) becomes a signed Windows and Linux test build on the update channel automatically. With Settings > Updates > "Include test builds" on, Mike updates with Check for updates, reviews the Devboard cards in Review, and approves. A public release is a separate manual step that promotes the tested commit, and only after Mike's OK.
- **Human**: Mike, 2026-12-15: wants to review through the in-app updater instead of downloading installers by hand, then approve for public release.
- **Architect**: Workflows only (build.yml publish job, release.yml promote inputs), no app code. See ARCHITECTURE.md, Release channels.
- **Updated**: 2026-12-15


## F-079 Ctrl+K search fixes
- **Status**: review
- **Owner**: Claude (worker)
- **Desc**: In the Ctrl+K palette, bots now rank above chats. The old sidebar search box (and its Local/grok.com toggle) is gone; Ctrl+Shift+K opens grok.com's own search in the chat pane instead. Bots hidden behind grok.com's "Show more" now show in the sidebar Bots list and count and in the palette.
- **Human**: Mike, 2026-12-15 (Devboard #116): bots should rank over chats; remove the clunky old search and bind Ctrl+Shift+K to grok native search; bots hidden by "Show more" should be in the local index.
- **Architect**: Task: `tasks/F-079.md`. Branch `f079-search-fixes`. Hidden-bots expansion and native-search trigger are unit-tested against mock DOMs only; not checked on a signed-in grok.com page.
- **Updated**: 2026-12-15


## F-080 Agent Hub
- **Status**: proposed (waiting on Mike's review)
- **Owner**: unassigned
- **Desc**: An optional, per-desktop "Agent Hub" that gives every Terminal session a hub-qualified address and lets Grok Desktop sessions and Grok Bots message each other safely. Builds on F-042 (sessions talking to each other) and the F-043 bot bridge idea.
  - **Setting**: off by default, turned on per desktop. Enabling it needs a unique hub name, pre-filled from the computer's hostname when available (e.g. `RYZEN-9900X`). Letters, digits and hyphens only; names match without regard to case. A hub won't turn on if another hub it can see already uses that name.
  - **Addresses**: `{hub}::{name}`, e.g. `RYZEN-9900X::sarah`. A bare name still works within the same hub. Session names are unique within a hub. No UUID suffix; the app routes by the session's internal ID, so addresses keep working after a rename. Grok Bots get addresses like `grokbot::Archi`.
  - **Grok Bot link**: sessions send messages to a bot through that bot's webhook routine, so the bot receives them clearly marked as coming from a session, never as coming from Mike. The bot lists sessions, sends messages and reads output through the hub's token-protected local API over Tailscale or the LAN. The existing "Hop limit" (F-042) applies to bot messages too. Everything lives in this repo; the Grok Bot side is only a webhook routine, with no separate repo.
  - **Footer icon**: an Agent Hub icon in the footer status line, next to "Send to session…". Grey when off; clicking it opens the Agent Hub setting. Shows an active state when the hub is on. Kept light per DESIGN.md: no animation loops, minimal added assets.
  - **Session right-click menu**: the session's full address (e.g. `RYZEN-9900X::sarah`) appears as a header at the top of the menu; clicking it copies the address, so Mike can give bots explicit directions.
  - **Security**: off by default; the API requires a token; messages from sessions never carry Mike's authority; the hub never exposes auth or session files.
- **Human**: Mike, 2026-12-16: named it "Agent Hub"; wants an explicit per-desktop setting with a unique hub name from the system name; address format `{hub}::{name}` (no UUID suffix); footer icon next to Send to session, grey when inactive, active when on, click opens the setting; right-click on a session shows its address and lets him copy it.
- **Architect**: Proposed spec for Mike's review; no work starts until he approves. Open points: whether turning the hub on also needs "Let sessions message each other" on; where the bot webhook URL and key are stored (keychain suggested in `docs/architecture/agent-hub.md` section 6).
- **Updated**: 2026-12-16

## F-081 Session message bubbles and handoff cards
- **Status**: in review (test build)
- **Owner**: Archi
- **Desc**: In Terminal sessions, Mike's own messages show as right-aligned blue bubbles. Messages between sessions show as handoff cards (Option A): a header with Received / Sent / Reply / Not delivered, sender → receiver with agent marks and session names, and the hop count. Incoming cards are solid; sent ones are dashed and muted. Uses today's session names; bot styling comes with F-080.
- **Human**: Mike, 2026-12-16: messages he sends to a terminal session should show as his own blue chat bubble, and inter-agent messages should have their own clear format. He picked Option A.
- **Updated**: 2026-12-16

## F-082 Agent usage
- **Status**: proposed (waiting on Mike's OK)
- **Owner**: unassigned
- **Desc**: A small, native "Agent usage" readout, inspired by the Noctalia "AI Usage" plugin. It shows plan limits and reset times for each agent or provider. Off by default.
  - **Placement**: Settings › Appearance, in a new card under Usage display. Position: **Bottom well** (default), the bottom status line next to "Send to session…" and the future Agent Hub icon (F-080), or **Top bar** (the title strip). Alignment: left (default), center or right, chosen separately for each position.
  - **Compact display**: the agent mark, the headline % and "+N" for the other providers. At 90% or more it adds the reset countdown. Normal usage uses `ink-secondary`, high (75–89%) uses `warn`, and critical (90% or more) uses `danger`.
  - **Details**: hover shows a short summary. Click or Enter opens a popover with each provider's quota windows and reset countdowns, then the live ACP context and cost of open sessions.
  - **Data**: plan limits come from `ai-usagebar usage --json` when that tool is installed; the tool keeps the provider logins. Without it, the readout shows the live ACP context and cost we already get (F-063). The Grok weekly figure (F-003/F-016) keeps working as it does today.
- **Human**: Mike, 2026-12-18: liked the Noctalia AI Usage plugin and asked for something similar in Grok Desktop. "Write it up as a native feature in that case, make it so that you can also configure it's position in settings, and it should be disabled by default. I would personally would like it in the bottom well with send to session and the future agent hub., I think the top bar is a good alternative option, and you ought to be able to assign it left/right/center."
- **Architect**: Proposal only; nothing is built until Mike approves. Mockups: `docs/design/mockups/f082/` (`overview.png` plus full-window shots). Technical notes: `tasks/F-082.md`. Acceptance:
  - Off by default. When off, nothing is drawn, `ai-usagebar` is never run, and there is no timer.
  - When on, the readout appears in the chosen position and alignment, and the choice survives a restart. Settings search finds it.
  - With `ai-usagebar` installed, it shows real plan limits and reset times. Without it, it shows ACP context and cost, with a quiet note in the popover. No made-up numbers.
  - Rust runs the tool in the background, one run at a time, at most every 5 minutes while the window is visible, plus on Refresh. No console window flashes on Windows. The output is size-capped and checked, and credentials and raw output are never logged.
  - The bottom well shows even when it would otherwise be empty. The F-080 Agent Hub icon fits beside it.
  - No JS animation loops and no new assets beyond one small gauge icon. The Grok weekly display is unchanged. Checked on Linux and Windows (GOPC).
  - Open: default alignment (left proposed); whether the Grok weekly figure also appears in this popover.
- **Updated**: 2026-12-18
