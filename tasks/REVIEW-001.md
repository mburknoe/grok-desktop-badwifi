# Task REVIEW-001 — Full-app audit

**Read first**: `CLAUDE.md`, `ARCHITECTURE.md`, `DESIGN.md`, `FEATURES.md`, and `docs/design/target/`.

## Goal

Cross-check the current app (code and a running build) against DESIGN.md, FEATURES.md, and the target mockups. Find bugs, regressions, rough edges, and performance or security issues. Do not start a new feature until this audit is written up.

## How to review

- Use a throwaway profile (for example `gd-qa`). Never sign in to grok.com in a test profile, and never copy or open Mike’s session, `auth.json`, or tokens.
- Walk the running app in Grok Dark, Ayu Dark, and Grok Light: shell, sidebar, Chat pane, Terminal, Settings, usage bar/ring, shortcuts, and theme switching (including a change made while Settings is open, then returning to Chat).
- Compare chrome and layout to `docs/design/target/` and DESIGN.md. Compare behavior to each done feature’s acceptance notes.
- Read the code for regressions, error handling, and security (no secrets in logs or the repo; plugin/theme loading stays untrusted).
- Prefer `npm test`, `npm run check`, and `cargo test --lib` over a release build. `CARGO_BUILD_JOBS=8`, and only one release build at a time.

## Already known (confirm, do not rediscover as new)

- Theme and usage pickers are radio rows, not the proposed preview cards.
- Signed-out history copy is the raw “History unavailable http 401” line.
- Bot tinting is flattened by theme overrides.
- The theme fail-safe probes only a few grok.com variables.
- F-015 waits on Mike’s `TAURI_SIGNING_PRIVATE_KEY` secret; unsigned alpha.2 has no in-app updater feed.
- F-009 cloud sync is deferred.
- Signed-in checks still open (Mike): pins, bots, projects, the named account row, and themed messages, code blocks, and menus. Note gaps you can see signed-out, but do not use his session.

## Deliverables

1. A prioritized findings list in the Findings section below. For each item: severity (blocker / high / medium / low), where (file, UI, or flow), and a suggested fix. Keep FEATURES.md high-level; put detail here.
2. Add the top actionable items as new `F-xxx` entries in `FEATURES.md` (status `todo`, short desc, one-line notes) and create matching `tasks/F-xxx.md` files. Number from F-019 upward. Do not add F-009 work, and do not add “wait for Mike’s secret” as a new feature.
3. Do **not** fix issues during the audit unless a change is truly trivial (typo, obvious one-line copy). Otherwise leave a finding and a feature entry.

## Findings

Audited 2026-12-06 on `main` at 7c513b8. Checks: `npm run check` (0 errors), `npm test` (28 passed), `cargo test --lib` (86 passed, 1 ignored), all seven `scripts/check-*.ts` pass. App: debug build in Xvfb + openbox with throwaway XDG dirs, never signed in. grok.com was unreachable from that machine, which made it a good bad-network test; it also means the chat-pane theme and history checks below are from code, not from a live page.

### New findings (by priority)

1. **High: blank white chat pane when grok.com is slow or unreachable.** `layout.rs` (chat `WebviewBuilder`), no load-failure path anywhere. The chat webview has no background color, so in Grok Dark and Ayu Dark the pane is a bright white block until grok.com paints, and stays white forever if the network fails. There is no message, no retry, and no "open in browser". Fix: give the chat webview the theme's canvas as its background (at build and on every theme change), track page-load progress, and show a native "Can't reach grok.com" state in the slot with Retry once a load fails or stalls. → **F-021**
2. **High: chat theming has no off switch.** `chat_theme.js`, `SettingsView.svelte`. Layout (F-010) has toggles, but the F-017 page theme cannot be turned off, and `__gdSetChatTheme` ignores anything that would clear it. If grok.com renames variables and the theme half-applies on a signed-in page, the only escape is editing config files. The Chat pane hint ("Off returns the stock grok.com layout") implies otherwise. The known thin probe is already in flight in the other thread's F-019 (branch `claude/project-thread-8wrnfx`). Fix here: a "Theme the grok.com page" switch (on by default) that removes the style and flag live, and re-probe after SPA navigations so a theme that stops matching is dropped. Lands after that F-019, since both touch `chat_theme.js`. → **F-022**
3. **Medium: regression checks are not run by `npm test` or CI.** `scripts/check-*.ts` (history, org, schedule, shortcuts, terminal protocol, themes, usage bar) all pass today, but nothing runs them, so they can rot silently. Also one compiler warning: `history::validate_dom` is dead outside tests. Fix: `npm run checks` that runs all seven, call it from `build.yml` on Linux, mark `validate_dom` `#[cfg(test)]`. → **F-023**
4. **Medium: signed-out sidebar is cluttered and off the mockups.** `sidebarNav.ts`, `history/model.ts`, `OrgList.svelte`. Signed out, the list shows a lone "Chat" row with a hint, then "Files", then an "Account" group (Settings, Help, Upgrade, Sign out). "Settings" duplicates our own Settings row a few lines lower, "Sign out" shows while signed out, "New folder" sits 10px left of every other row, and Bots/Projects show as empty headers. None of these rows are in `06-sidebar-detail.png`. The raw "History unavailable http 401" copy is already in flight in the other thread's F-019. Fix here: when signed out, keep that one quiet line and add a Sign in action; move the account entries into a menu on the footer account row; label grok.com's settings "grok.com settings"; hide empty Bots/Projects; align New folder. → **F-024**
5. **Medium (known): theme and usage pickers are radio rows.** `ThemePicker.svelte`, `SettingsView.svelte`. New detail: in dark themes the usage radios render as solid white WebKitGTK circles while the theme rows use our own radios, so the two pickers in one section look different. Already in flight: the preview-cards thread (branch `claude/project-thread-7m9v4l`, waiting on Mike's look). Its review should check the dark-theme radios are gone. No new item.
6. **Low: Terminal rough edges.** `TerminalView.svelte`, `terminal.rs`. "New session" opens a ready-looking view; "grok is not on PATH" only appears after the first Send. The round Send button holds the word "Send", which overflows the circle (DESIGN.md: circular send with an icon). `find_grok` only searches `PATH`, which is short for an AppImage launched from a desktop menu, and it skips Windows `.cmd` shims. Fix: check for the CLI when the view opens, use an arrow icon, and add an optional "grok CLI path" setting validated in Rust. → **F-025**
7. **Low: two document-wide MutationObservers on grok.com.** `chat_layout.js` and `chat_theme.js` each watch the whole subtree, so every streamed token schedules two timers. Debounced and cheap, but worth merging when F-022 touches the theme script.
8. **Low: stale test release.** `v1.0.0-alpha.1-ci.1` is still published as a prerelease next to alpha.2. Mike's call whether to delete it.
9. **Low: docs drift.** `tasks/F-015.md` described the old self-hosted gpu1 runner and cross-compiled Windows. Fixed in this audit commit to match `build.yml` (GitHub-hosted, native Windows).
10. **Info, no action: security review.** The `chat` webview has no capability; every `ui` permission is named; nothing logs tokens (`usage.rs` tests cover this); cwd, store and theme input is validated in Rust; terminal lines are capped. Two accepted trade-offs: `on_navigation` lets frame hosts (Stripe, gstatic, reCAPTCHA) load top-level because WebKitGTK reports frames without a flag, and grok.com page script can call `__gdSetChatTheme` / `__gdSetChatLayout`, which only restyle its own page.

### Known items, confirmed

- Radio-row pickers: confirmed (item 5), in flight in the preview-cards thread.
- "History unavailable http 401": confirmed in code and `Sidebar.test.ts`; in flight in the other F-019.
- Bot tinting flattened: confirmed in code. `chat_theme.js` sets every mapped variable to `inherit` on any `[class*="grok-"]` element, which overrides per-bot colors. In flight in the other F-019; its fix still needs Mike's signed-in look.
- Fail-safe probes few variables: confirmed; in flight in the other F-019.
- F-015 secret and F-009 deferral: unchanged, not re-filed.

### Proposed order

F-021 (offline pane), F-023 (wire the checks, small), F-022 (theme off switch, after the other F-019 merges), F-024 (signed-out sidebar), F-025 (Terminal). The F-019 and preview-card branches are owned by other threads; bot tints and the signed-in visual checks wait for Mike. Note for Archi: both other branches call themselves F-019, so one needs renumbering at merge (the preview cards could take F-020).
