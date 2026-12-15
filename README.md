# Grok Desktop

Unofficial, lightweight desktop client (Tauri 2 + Svelte/TypeScript) that embeds grok.com Chat and adds a local Terminal mode for the grok CLI. See `ARCHITECTURE.md`, `DESIGN.md`, and `FEATURES.md`.

**Unofficial:** this project is not affiliated with or endorsed by xAI. Your grok.com session stays in the local webview on your machine.

## Install and updates

Linux (AppImage, deb) and Windows (NSIS) builds are on the [Releases](https://github.com/mburknoe/grok-desktop-badwifi/releases) page. Installed copies check GitHub for updates automatically (every 6 hours) and from Settings → "Check for updates". Stable builds use the latest GitHub Release; the "Include test builds" toggle also reads the rolling `updates-test` feed.

## Terminal agents

Terminal can run any agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com) over stdio. The arrow next to **New session** picks one; Settings → Terminal & Agents sets the default, turns agents on or off, and overrides where each program is.

The app only looks for these programs on `PATH` (or at the path you set). It never installs them, never runs `npx`, and never handles their sign-in: sign in with the agent's own CLI.

| Agent | Launch | Install |
| --- | --- | --- |
| Grok Build | `grok agent --no-leader stdio` | `curl -fsSL https://x.ai/cli/install.sh \| bash` (Windows: `irm https://x.ai/cli/install.ps1 \| iex`) |
| Claude Code | `claude-agent-acp` | `npm i -g @agentclientprotocol/claude-agent-acp` |
| Codex CLI | `codex-acp` | `npm i -g @agentclientprotocol/codex-acp` |
| Gemini CLI | `gemini --acp` | `npm i -g @google/gemini-cli` |
| GitHub Copilot CLI | `copilot --acp` | `npm i -g @github/copilot` |
| Cursor CLI | `cursor-agent acp` | `curl https://cursor.com/install -fsS \| bash` |
| OpenCode | `opencode acp` | `npm i -g opencode-ai` |
| goose | `goose acp` | [goose install guide](https://goose-docs.ai/docs/getting-started/installation) |
| Qwen Code | `qwen --acp` | `npm i -g @qwen-code/qwen-code` |
| Kimi Code | `kimi acp` | `npm i -g @moonshot-ai/kimi-code` |

Grok and Claude Code are the two the project targets first; the others are launched the same way and are less tried.

On Windows, npm installs these as `.cmd` shims. The app does not run the shim: it reads it and starts `node <script>` directly, with no `cmd.exe`. A shim that is not npm's standard layout is refused. The "grok CLI path" setting still takes only `grok.exe`.

### Your own agents

Put a `.json` file in the app config folder's `agents/` directory (**Add agent…** opens it), press **Reload**, then approve it. A manifest runs a program with your account's access, so it stays off until you approve its command, arguments and variables, and any edit to the file asks again.

```json
{
  "schema": 1,
  "id": "auggie",
  "name": "Auggie",
  "command": "auggie",
  "args": ["--acp"],
  "env": { "NO_COLOR": "1" },
  "envPassthrough": ["AUGMENT_SESSION_AUTH"],
  "install": "npm i -g @augmentcode/auggie",
  "docs": "https://docs.augmentcode.com"
}
```

- `schema`, `id` (`a-z`, `0-9`, `-`, up to 40, not a built-in's), `name` and `command` are required.
- `command` is a program name found on `PATH`, or a full path. `args` is passed as written: no shell, no expansion.
- `env` holds fixed, non-secret values. `envPassthrough` names variables the agent reads from your environment; the app never shows or logs their values. Like grok, every agent inherits the app's environment.

## Keyboard shortcuts

Every shortcut can be changed in Settings → Keyboard shortcuts. They also work while the grok.com page has focus.

| Shortcut | Action |
| --- | --- |
| Ctrl+N | New chat |
| Ctrl+K | Command palette: sessions, chats (titles and Terminal transcripts), new session, settings and actions |
| Ctrl+Shift+K | Search your chats with grok.com's own search (matches message text) |
| Alt+Up / Alt+Down | Previous / next chat in the sidebar |
| Shift+Esc | Focus the message box |
| Ctrl+F | Find in page |
| Ctrl+R or F5 | Reload the chat |
| Ctrl+Shift+C | Copy the last answer |
| Ctrl+Shift+; | Copy the last code block |
| Ctrl+Shift+E | Send the last chat answer to a Terminal session… |
| Ctrl+= / Ctrl+- / Ctrl+0 | Zoom in / zoom out / reset |
| Ctrl+/ | Show all shortcuts (Settings) |
| Ctrl+1 / Ctrl+2 | Open Chat / Open Terminal |
| Ctrl+, | Open Settings |
| Ctrl+B / Ctrl+Shift+B | Toggle sidebar / Toggle grok.com sidebar |
| Esc, arrows, Enter, Tab | Focus and move around the sidebar, open an item, open it and focus its input |
| Ctrl+Shift+N | New Terminal session |
| Ctrl+PgDn / Ctrl+PgUp | Next / previous Terminal session |
| Ctrl+Shift+L | Focus Terminal composer |
| Ctrl+Shift+S | Pause all scheduled tasks |
| Ctrl+Shift+Y | Cycle theme |
| Ctrl+Shift+U | Hide or show usage |

## Themes

Sixteen themes are built in (Settings › Appearance), and you can add your own. Palette sources and licenses are in [THEME-CREDITS.md](THEME-CREDITS.md).

The UI font is [Inter](https://github.com/rsms/inter), bundled under the SIL Open Font License 1.1 ([license](public/fonts/Inter-OFL.txt)). The code font is [IBM Plex Mono](https://github.com/IBM/plex), bundled under the same license ([license](public/fonts/IBMPlexMono-OFL.txt)).

The agent marks beside terminal sessions are the monochrome glyphs from [LobeHub Icons](https://github.com/lobehub/lobe-icons) (MIT), inlined as path data. See [ICON-CREDITS.md](ICON-CREDITS.md).

## Build from source

Linux prerequisites: Rust stable, Node 20+, and WebKitGTK 4.1 plus the usual desktop build packages (`libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev build-essential` on Debian/Ubuntu; `webkit2gtk-4.1 base-devel rust nodejs npm` on Arch/CachyOS).

```
npm install        # also generates src-tauri/icons from assets/icons/default/icon.png
npm run tauri dev
npm run tauri build
```

If the window renders blank on some Linux GPU/driver setups, try `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
