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

Use `DEVBOARD_ACTOR=claude-f0xx` for your own feature. A new feature added to `FEATURES.md` needs a Devboard card too: `python3 board.py add "F-0xx <name>" --project grok-desktop`. After merging, Archi approves the card into Done. Only Archi or Mike approve into Done (do not try). If a command fails with exit 8 or 9, skip it, keep working, and mention it in `FEATURES.md`.

## Releases

Current version is `1.0.0-alpha.7`. A tag like `v1.0.0-alpha.N` triggers `.github/workflows/release.yml` (`on: push: tags: v*`). You can also run the **release** workflow by hand and pass that tag name (it is created on the branch head if missing).

How alpha.2 was cut, and how the next one should work:

1. Bump `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json` to the same version, update the release-notes blurb in `release.yml` if needed, and commit to `main`.
2. Push the tag (`git tag v1.0.0-alpha.N` then `git push origin v1.0.0-alpha.N`). A hyphen in the tag (`-alpha`, `-beta`, `-rc`) publishes a GitHub **prerelease** named `Grok Desktop v…`.
3. The workflow’s `meta` job validates the tag and checks for the `TAURI_SIGNING_PRIVATE_KEY` repo secret. Builds then run **one at a time**: Linux AppImage + deb on `ubuntu-latest`, then Windows NSIS on `windows-latest`, with `CARGO_BUILD_JOBS=8`, via `tauri-apps/tauri-action`.
4. If the signing secret is set, the build also publishes signed updater packages and `latest.json`, and a `feed` job copies that file to the rolling `updates-test` release (the “Include test builds” feed). Without the secret, installers still publish unsigned and there is no updater feed; Windows SmartScreen may warn. Optional companion secret: `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
5. Never print or commit the signing key (`~/.tauri/grok-desktop.key` on gpu1 only). Do not tag a signed release until Mike has added the secret.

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
