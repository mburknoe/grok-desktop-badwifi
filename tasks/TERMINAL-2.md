# Terminal 2: shared rules for F-056 to F-065

Approved by Mike on 2026-12-10. Mockups and research: `docs/design/terminal-2/` (`01-session.png`, `02-multi-agent.png`, `03-history-palette.png`, `04-plan-review.png`, `terminal-features.md`). The mockups show intent, not pixel specs. DESIGN.md wins on any conflict.

## Rules for every Terminal 2 worker
- Read `CLAUDE.md`, `ARCHITECTURE.md`, `DESIGN.md`, `FEATURES.md`, `docs/architecture/agent-hub.md`, this file, then your `tasks/F-0xx.md`.
- Use tokens only (`src/lib/tokens.css`). Check Grok Dark, Light and Ayu Dark. Use flat 1px borders. No new shadows or gradients. No bubbles. Keep the transcript column and the composer island.
- **Never fake data.** Show a control only when the agent sent the data it needs (ACP `configOptions`, `available_commands_update`, `plan`, `usage_update`, permission options). Hide the control otherwise. This is the F-003 rule.
- **Stay in your own part of the screen.** Several workers edit `src/routes/TerminalView.svelte` at once. Put your UI in a new component and make the smallest possible edit to the view:
  - F-056 and later F-062/F-063: the composer `form.dock` and the row under it.
  - F-059: the `{#if permission}` block.
  - F-064: the `header.bar`.
  - F-065: the plan block and layout.
  - F-061: does not edit TerminalView.
- **Shared files: only add.** In `runtime.ts`, `session.ts`, `protocol.ts`, `hub/mod.rs`, `hub/commands.rs` and `lib.rs`, add new functions and fields. Do not reorder, rename or reformat existing code. Put new logic in new files where you can, for example `src/lib/terminal/config.ts`.
- **Do not touch sidebar files while F-055 is merging:** `Sidebar.svelte`, `SidebarTree.svelte`, `sidebarNav.ts`, `sidebarSections.ts`. This applies to every wave-1 worker.
- **Tests:** unit tests for logic (vitest), component tests where cheap, and hub tests with the fake `Procs` in `src-tauri/src/hub/tests.rs`. All of these must pass: `npm test`, `npm run check`, `node scripts/run-checks.mjs` (if present) and `cargo test --lib` in `src-tauri`.
- **Build environment:** `CARGO_TARGET_DIR=/data/cargo-target-gd-f0xx CARGO_BUILD_JOBS=8`. Wrap any release build as `flock /tmp/gd-build.lock npm run tauri build -- …`.
- **UI check:** spot-check with `scripts/dev/gd-qa` (throwaway profile) and a screenshot in each of the three themes if you can.
- **Safety:**
  - Never sign in, and never start a sign-in flow.
  - Never copy, log, print or commit `auth.json`, session files, tokens or `~/.tauri/grok-desktop.key`.
  - Agent CLIs that are already signed in on gpu1 may be used for a live check. Do not touch their credentials.
  - Do not disturb Mike's running Grok Desktop.
- **Git and reporting:**
  - Work only in your worktree and branch. Commit as `Michael Burk <mburknoe@gmail.com>`. Push your branch.
  - Never merge to main, never force-push main, and never touch `claude/project-thread-*` branches.
  - Write the report at the end of your task file. On your branch, set your FEATURES.md entry to `review` with one line of notes.
  - Devboard: `claim` your card, post an `update` at milestones, and `submit` when done. Use `ask` when you are blocked on a decision.
