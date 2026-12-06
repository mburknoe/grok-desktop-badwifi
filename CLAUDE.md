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

## Releases

Current version is `1.0.0-alpha.2`. A tag like `v1.0.0-alpha.N` triggers `.github/workflows/release.yml` (`on: push: tags: v*`). You can also run the **release** workflow by hand and pass that tag name (it is created on the branch head if missing).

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

## Current state (2026-12-05)

- Alpha features through F-018, plus follow-up F-017b, are done.
- **F-015** (signed in-app updates) is waiting on Mike to add the `TAURI_SIGNING_PRIVATE_KEY` repo secret (the key has an empty password).
- **F-009** cloud sync is deferred (“later is fine”). Do not start it unless Mike asks.
- Known gaps vs the mockups: theme and usage pickers are radio rows, not preview cards; signed-out history copy is the raw “History unavailable http 401” line; bot tinting is flattened by theme overrides; the theme fail-safe probes only a few grok.com variables.
- Mike still wants a signed-in look at pins, bots, projects, the named account row, and themed messages, code blocks, and menus. Do not use his session for that.

Start with `tasks/REVIEW-001.md` (audit first, then implement the top findings you can do without waiting on Mike).
