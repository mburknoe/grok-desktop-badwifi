# CLAUDE.md — Grok Desktop

You are the architect and implementer for this unofficial Tauri 2 + Svelte app (Windows and Linux). Read these first, every session: `ARCHITECTURE.md`, `DESIGN.md`, and `FEATURES.md`. The visual north star is `docs/design/target/` (see DESIGN.md).

## Source of truth

`FEATURES.md` is the status board. Keep it high-level: id, name, desc, status, owner, and short one-line notes. No logs, no long implementation dumps. Per-feature detail, acceptance, and worker reports live in `tasks/F-xxx.md`.

## Workflow

1. One branch and worktree per feature, from the main checkout at `~/repos/grok-desktop-badwifi` on gpu1: `git worktree add ~/repos/gd-f0xx -b f0xx-slug main`.
2. Keep tests green: `npm test`, `npm run check`, and `cargo test --lib` (in `src-tauri`). Prefer those over a release build.
3. Cap builds with `CARGO_BUILD_JOBS=8`. Only one release build at a time; check `pgrep cargo` first.
4. Fast-forward merge the feature branch to `main`, then make a docs commit that marks the feature done in `FEATURES.md`. CI (`build.yml` on GitHub-hosted `ubuntu-latest` and `windows-latest`) must pass before you treat it as done.
5. Before marking done: pull, run the app, and spot-check against the feature text, DESIGN.md, and the target mockups.

## Devboard (live status board)

Devboard at http://10.2.2.32:8765 mirrors every feature as a card (project `grok-desktop`, title starts with the F-id). Keep updating `FEATURES.md` as before, and also post to Devboard. Run these on gpu1. The token is read from a file; never print, echo, log or commit it.

```sh
export DEVBOARD_URL=http://10.2.2.32:8765 DEVBOARD_TOKEN="$(cat ~/devboard-data/token)" DEVBOARD_ACTOR=claude-f0xx   # your feature, e.g. claude-f040
cd ~/repos/devboard
python3 board.py list --project grok-desktop                       # find your card number (title F-0xx)
python3 board.py update <card> "what I did / what is next"          # progress note: post when you start, at milestones, and when blocked
python3 board.py ask <card> "question for Mike or Archi"            # blocked: moves the card to Waiting on Reply
python3 board.py submit <card> "what was done (20+ chars)" --verified "tests and checks run" --not-verified none --reviewer-note "<where Mike checks it + what to do and look for>" -r <branch-or-commit>   # finished: moves to Review
```

Use `update` for progress. Use `submit` only when the feature is complete (branch pushed, report written, FEATURES.md status set to review).

**Always add a reviewer note when a card goes to Review** (`--reviewer-note`, 1-2 sentences): the build or version where Mike will see the change (usually the next alpha, installed via the in-app updater) and exactly what to do and look for, e.g. "Update the app to alpha.7, right-click a chat: flat menu, colors fill the row". It is the first thing he reads in the Devboard "Needs your review" tab; cards without one are flagged. Fix or add it later with `python3 board.py reviewer-note <card> "..."`.

**Attach before/after screenshots of any UI change when you submit to Review**: add `--attach before.png --attach after.png --caption "Before" --caption "After"` to `submit` (png, jpg, webp or gif, max 10 MB each), or run `python3 board.py attach <card> before.png after.png --caption "Before" --caption "After"`. Mike sees them under the reviewer note in the "Needs your review" tab.

Use `DEVBOARD_ACTOR=claude-f0xx` for your own feature. A new feature added to `FEATURES.md` needs a Devboard card too: `python3 board.py add "F-0xx <name>" --project grok-desktop`. After merging, Archi approves the card into Done. Only Archi or Mike approve into Done (do not try). If a command fails with exit 8 or 9, skip it, keep working, and mention it in `FEATURES.md`.

## Releases and the test channel

Current version is `1.0.0-alpha.7`. Two channels, both built by GitHub Actions on GitHub-hosted runners:

- **Test channel (automatic).** Every push to `main` that passes CI (`build.yml`; docs-only pushes are skipped) also builds signed Windows (NSIS) and Linux (AppImage) installers, versioned like `1.0.0-alpha.8-dev.230` (above the last release, below the next), and publishes only those to the rolling `updates-test` release (job `publish`). It holds just the newest build, is never marked latest, and creates no versioned release. Mike turns on Settings > Updates > "Include test builds", presses Check for updates, and reviews the cards in Devboard Review against that build. Reviewer notes should say "update to the latest test build" (or the next alpha once it is released).
- **Public release (manual, gated on Mike).** Never tag or promote without Mike's explicit OK. Only Archi runs it: Actions > **release** > Run workflow with `tag` (for example `v1.0.0-alpha.8`), optionally `ref` (the tested commit, default head of main, needs a green build.yml run) and `notes`. Or `gh workflow run release.yml -f tag=v1.0.0-alpha.8 -f notes='...'`. It builds that commit with the tag's version stamped in (no bump commit needed), publishes the GitHub Release (a hyphen in the tag, such as `-alpha`, makes it a prerelease), and copies `latest.json` to `updates-test`. Pushing a `v*` tag by hand still triggers the same workflow. Keep the version in the repo files at the last release (`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `Cargo.lock`, `tauri.conf.json`) so dev versions count from it (`scripts/dev-version.mjs`).
- Without the `TAURI_SIGNING_PRIVATE_KEY` secret, installers build unsigned and nothing is published to the feed. Optional companion secret: `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
- Never print or commit the signing key (`~/.tauri/grok-desktop.key` on gpu1 only).

## Safety

- Never sign in to grok.com in test profiles. Use a throwaway profile (for example `gd-qa`).
- Never copy Mike’s session, `auth.json`, or tokens, and never commit them.
- Never print or commit the signing key.
- No history rewrites or force-push on shared branches (`main`, or any branch already pushed or shared).

## Current state (2026-12-09)

- v1.0.0-alpha.7 was published Dec 15 (features through F-077). Releases are cut only with Mike's explicit OK.
- **F-051** (sidebar bot flicker and extra bot count) is being worked on by another worker. Leave it alone.
- **F-015** (signed in-app updates) is waiting on Mike to add the `TAURI_SIGNING_PRIVATE_KEY` repo secret.
- **F-009** cloud sync and **F-044** remote control hub are deferred until after the alpha. Do not start them unless Mike asks.
