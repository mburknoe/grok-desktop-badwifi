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

_(fill in during the audit)_
