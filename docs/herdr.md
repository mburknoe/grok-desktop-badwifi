# Dev view and workers (Herdr)

Workers (grok-cli and Claude Code) run in [Herdr](https://herdr.dev) on gpu1 (no more tmux). All helpers live in `scripts/dev/` and are symlinked into `~/.local/bin`.

## Watch it live
- At the gpu1 desktop, in any terminal: `gd-dev open`
- Over SSH: `ssh -t mburk@10.2.2.32 gd-dev open`

This attaches Herdr on the **Grok Desktop** workspace, tab **Dev**: the left column has `status` (main commits, features, worker worktrees, disk; refreshes every 45s) over `app-log` (tail of the running app); each worker gets its own titled pane on the right. Detach with Herdr's detach key; workers keep running.

## Launch and talk to workers
| Command | What it does |
|---|---|
| `gd-worker <id> <worktree> <branch> <promptfile> [title]` | New titled pane in the Dev tab, grok-cli started with `--always-approve --cwd <worktree>` and the prompt. `<id>` is lowercase (`f012`) and is the Herdr agent name. Env: `CARGO_TARGET_DIR=/data/cargo-target-gd-<id>`, `WAYLAND_DISPLAY=wayland-1`, `XDG_RUNTIME_DIR=/run/user/1000`, `CARGO_BUILD_JOBS=8` (gpu1 has 16 GB; unbounded parallel builds OOM-killed the desktop session on Dec 3). Creates the worktree from `origin/main` if missing. |
| `gd-claude <id> <worktree> <branch> <promptfile> [title]` | Same as `gd-worker` but starts Claude Code (`claude --dangerously-skip-permissions`, cwd = worktree). Use it to load-balance with grok-cli. |
| `gd-send <id> <message>` | Follow-up prompt to a worker. |
| `gd-capture <id> [lines]` | State (`working`/`idle`/`done`/`blocked`) plus the visible pane text. |
| `gd-dev` | Create the workspace if missing and list pane ids. `gd-dev reset` rebuilds it (kills its panes). |
| `gd-mirror <tmux-session>` | Show a still-running legacy tmux worker read-only in the Dev tab. |
| `herdr agent list` | All workers with live state. |

`gd-send` and `gd-capture` also work on legacy `gd-<id>` tmux sessions until those finish.
Workers still report only through `tasks/F-xxx.md` and FEATURES.md.
