# ARCHITECTURE.md — Grok Desktop

**Status**: Living document. Lead Architect (Archi) owns updates.  
**Stack**: Tauri 2.13+ (Rust shell) + TypeScript frontend (Svelte preferred for lightness; React acceptable).  
**Goal**: Lightweight, native-feeling desktop client for grok.com Chat + local Terminal (grok CLI / ACP). Agent-maintainable. Avoids Electron heaviness and typical AI-slop UI. Unofficial community client; some jank is expected.

## Design
All visual decisions follow `DESIGN.md` (Grok aesthetic: warm near-black, restrained accent, no bubbles, no gradients, token-based theming).  
v1 themes: Grok Dark (default), Ayu-dark, Grok Light. A `system` theme comes later.  
Never hard-code colors. All themes override the token set. The Ayu Dark → token mapping is recorded in `mockups/README.md`.  
DESIGN.md governs native chrome, sidebar, Terminal, Settings, the usage bar, and mockups. We do not reimplement the grok.com chat UI; the WebView is the chat surface.

## High-level shape
- Native window + collapsible sidebar (chats, terminal sessions, projects).
- Main pane: child WebView in the same window loading grok.com as a top-level URL, not an iframe (grok.com sends `X-Frame-Options: SAMEORIGIN`). Needs Tauri's `unstable` multi-webview feature. Fallback if Linux layout proves flaky: Chat in its own stable `WebviewWindow`, sidebar in the main window (decided in F-001; do not block the scaffold on it).
- Login: embedded sign-in must be proven on Windows (WebView2) and Linux (WebKitGTK) early in F-001. Cookies do not transfer from the system browser to the WebView, so the fallback is a non-Google in-app login (email / X), then "open in browser" as a degraded mode. Terminal auth is separate (`grok login`).
- Chat data store: persistent, isolated from the system browser. Per-webview isolation uses `profileIdentifier` on Windows/macOS; on Linux our WebViews share one store (fine for v1).
- Remote grok.com content gets no Tauri IPC permissions. Capabilities use exact window labels, never globs. CSS-only initialization scripts may be injected into the grok.com WebView (no IPC bridge) and must fail safe to the stock layout.
- Terminal mode (first-class, not optional): manages local `grok` CLI sessions via ACP (`grok agent stdio`, newline-delimited JSON-RPC). UI for session list, output, input.
- Always-visible usage bar (stock, enabled by default). v1: CLI/ACP usage, or a clear "unavailable" state. Experiment with surfacing the account's weekly usage (see Reference below); never block on a perfect number.
- Fully customizable keyboard shortcuts (settings + config).
- Local organization: pin, color, rename, folder/container for chats and sessions (SQLite or JSON store). Future cloud sync for metadata. There is no known grok.com chat-history API; web chats would be tracked locally from visited conversation URLs and titles.
- Plugin + theme system.
- Quiet auto-updates from GitHub Releases (no popups; status in bar or on next launch).
- Scheduled tasks and remote terminal control are on the roadmap (after core Terminal is solid).

## Keyboard and focus
- A central action registry holds default bindings and user overrides. The native UI owns global shortcuts.
- When the grok.com child webview has focus, Esc and the other app shortcuts must still reach the app, via a minimal init-script key forwarder or native accelerators. The forwarder sends only key events, never page content. Conflicts with grok.com's own Esc behavior are handled so the app still receives Esc for sidebar focus.

## Reference: wolfqing/GrokDesktop (Apache-2.0, macOS Swift)
Study for ideas only; it is not portable code. It hosts one persistent WKWebView for grok.com with a domain allowlist (grok.com, x.ai, x.com, Google, Apple) and its Build mode drives `grok` over ACP. Its Chat sidebar lists nothing from grok.com. Its usage readout calls the CLI's account endpoint (`cli-chat-proxy.grok.com/v1/billing`) with the CLI's own token from `~/.grok/auth.json`: undocumented, read-only, may change. If we copy any code, keep the Apache-2.0 notice.

## Folder layout (suggested)
```
mockups/              # Static HTML visual targets (Grok Dark + Ayu-dark)
tasks/                # Short worker task files (F-xxx.md)
src/                  # Frontend (Svelte/TS)
  components/
  routes/             # Chat view, Terminal view, Settings
  lib/                # stores, theme, shortcuts
src-tauri/            # Rust shell
  src/
    main.rs
    commands/         # ACP / CLI process management, updater
  tauri.conf.json
DESIGN.md
ARCHITECTURE.md       # this file
FEATURES.md           # living feature list (source of truth for status)
```

## Agent rules
- Prefer editing existing files over new documentation.
- Keep FEATURES.md high-level. No implementation dumps.
- Rust stays thin (window, hotkeys, process spawn, updater). Most logic in TS.
- After completing a feature: build, launch, spot-check against DESIGN.md and the feature description.
- Themes and shortcuts must be data-driven.
- Workers coordinate only through FEATURES.md and `tasks/F-xxx.md`. No contact with other workers.

## Roadmap priority (Archi maintains order in FEATURES.md)
1. Visual mockups in parallel with Tauri 2 + Svelte scaffold, then core shell + WebView Chat + sidebar + design tokens + Ayu-dark.
2. Terminal mode (ACP) + usage bar.
3. Customizable shortcuts + local organization (pin/color/folder/rename).
4. Auto-updates.
5. Plugin/theme extensibility.
6. Scheduled tasks.
7. Cloud sync for metadata + remote terminal control.

## Out of scope for now
- Replacing grok.com chat with a fully custom renderer.
- Heavy Electron-style features.
- Direct multi-agent chat between workers (all coordination via FEATURES.md and Archi).
