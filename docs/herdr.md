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

## Headless QA (`gd-qa`)

`scripts/dev/gd-qa` starts Xvfb on a free display (1400x900), runs openbox, and launches one build with throwaway `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, and `XDG_CACHE_HOME` under `/tmp/gd-qa-f012`. `shot` is `import -window root`. `click` is window-relative. `key` and `type` focus the window, then send XTest events. WebKit ignores XSendEvent (`xdotool --window`), so text never lands if `type` targets the window id. `type` requires `--native` and is only for the app's own fields. Do not type into the grok.com composer. `key` allows an app chord, or Esc, Tab, Return, and the arrow keys.

On Xvfb, WebKitGTK's dmabuf renderer has nowhere to scan out. Measured on gpu1 (WebKitGTK 2.54.3), same binary:

- `gd-qa start --stock-repaint` omits the flags. The client area was still a blank light surface at 10 seconds. Sidebar and grok.com had both painted by about 40 seconds. The log is a DRI3/EGL fallback warning.
- `gd-qa start` sets the flags below. A shot around 2 seconds can still be blank. Both webviews had painted by about 10 seconds.

After that first paint, opening Settings showed the native page. The chat view did not stay on top of it, with or without the flags. Leave the flags unset on the gpu1 desktop (niri / Wayland), where the dmabuf path is the normal one.

```
GDK_BACKEND=x11
WEBKIT_DISABLE_DMABUF_RENDERER=1
WEBKIT_DISABLE_COMPOSITING_MODE=1
LIBGL_ALWAYS_SOFTWARE=1
```
