# Grok Desktop

Unofficial, lightweight desktop client (Tauri 2 + Svelte/TypeScript) that embeds grok.com Chat and adds a local Terminal mode for the grok CLI. See `ARCHITECTURE.md`, `DESIGN.md`, and `FEATURES.md`.

**Unofficial:** this project is not affiliated with or endorsed by xAI. Your grok.com session stays in the local webview on your machine.

## Install and updates

Linux (AppImage, deb) and Windows (NSIS) builds are on the [Releases](https://github.com/mburknoe/grok-desktop-badwifi/releases) page. Installed copies check GitHub for updates automatically (every 6 hours) and from Settings → "Check for updates". Stable builds use the latest GitHub Release; the "Include test builds" toggle also reads the rolling `updates-test` feed.

## Keyboard shortcuts

Every shortcut can be changed in Settings → Keyboard shortcuts. They also work while the grok.com page has focus.

| Shortcut | Action |
| --- | --- |
| Ctrl+N | New chat |
| Ctrl+K | Search chat titles and Terminal transcripts on this computer (instant, works offline) |
| Ctrl+Shift+K | Search your chats with grok.com's own search (matches message text) |
| Alt+Up / Alt+Down | Previous / next chat in the sidebar |
| Shift+Esc | Focus the message box |
| Ctrl+F | Find in page |
| Ctrl+R or F5 | Reload the chat |
| Ctrl+Shift+C | Copy the last answer |
| Ctrl+Shift+; | Copy the last code block |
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

## Build from source

Linux prerequisites: Rust stable, Node 20+, and WebKitGTK 4.1 plus the usual desktop build packages (`libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev build-essential` on Debian/Ubuntu; `webkit2gtk-4.1 base-devel rust nodejs npm` on Arch/CachyOS).

```
npm install        # also generates src-tauri/icons from assets/app-icon.svg
npm run tauri dev
npm run tauri build
```

If the window renders blank on some Linux GPU/driver setups, try `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
