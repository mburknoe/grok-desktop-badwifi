# Grok Desktop

Unofficial, lightweight desktop client (Tauri 2 + Svelte/TypeScript) that embeds grok.com Chat and adds a local Terminal mode for the grok CLI. See `ARCHITECTURE.md`, `DESIGN.md`, and `FEATURES.md`.

## Develop

Linux prerequisites: Rust stable, Node 20+, `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev build-essential`.

```
npm install        # also generates src-tauri/icons from assets/app-icon.svg
npm run tauri dev
npm run tauri build
```

If the window renders blank on some Linux GPU/driver setups, try `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
