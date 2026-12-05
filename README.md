# Grok Desktop

Unofficial, lightweight desktop client (Tauri 2 + Svelte/TypeScript) that embeds grok.com Chat and adds a local Terminal mode for the grok CLI. See `ARCHITECTURE.md`, `DESIGN.md`, and `FEATURES.md`.

**Unofficial:** this project is not affiliated with or endorsed by xAI. Your grok.com session stays in the local webview on your machine.

## Install and updates

Linux (AppImage, deb) and Windows (NSIS) builds are on the [Releases](https://github.com/mburknoe/grok-desktop-badwifi/releases) page. Installed copies check GitHub for updates automatically (every 6 hours) and from Settings → "Check for updates". Stable builds use the latest GitHub Release; the "Include test builds" toggle also reads the rolling `updates-test` feed.

## Build from source

Linux prerequisites: Rust stable, Node 20+, and WebKitGTK 4.1 plus the usual desktop build packages (`libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev build-essential` on Debian/Ubuntu; `webkit2gtk-4.1 base-devel rust nodejs npm` on Arch/CachyOS).

```
npm install        # also generates src-tauri/icons from assets/app-icon.svg
npm run tauri dev
npm run tauri build
```

If the window renders blank on some Linux GPU/driver setups, try `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
