# ARCHITECTURE.md — Grok Desktop

**Status**: Living document. Lead Architect (Archi) owns updates.  
**Stack**: Tauri 2.13+ (Rust shell) + TypeScript frontend (Svelte preferred for lightness; React acceptable).  
**Goal**: Lightweight, native-feeling desktop client for grok.com Chat + local Terminal (grok CLI / ACP). Agent-maintainable. Avoids Electron heaviness and typical AI-slop UI.

## Design
All visual decisions follow `DESIGN.md` (Grok aesthetic: warm near-black, restrained accent, no bubbles, no gradients, token-based theming).  
Ayu-dark ships as a built-in theme alongside default Grok Dark and Grok Light.  
Never hard-code colors. All themes override the token set.  
DESIGN.md governs native chrome, sidebar, Terminal, Settings, and the usage bar. It does not mean we replace grok.com's chat UI (still out of scope).

## High-level shape
- Native window + collapsible sidebar (chats, terminal sessions, projects).
- Main pane: system child WebView loading grok.com as a top-level URL, not an iframe (grok.com sends `X-Frame-Options: SAMEORIGIN`). Isolated store where the platform allows (Tauri 2.13+ `profileIdentifier`; not available on Linux).
- Terminal mode (first-class, not optional): manages local `grok` CLI sessions via ACP (stdio JSON-RPC). UI for session list, output, input.
- Always-visible usage bar (stock, enabled by default) — token / rate-limit info.
- Fully customizable keyboard shortcuts (settings + config).
- Local organization: pin, color, rename, folder/container for chats and sessions (SQLite or JSON store). Future cloud sync for metadata.
- Plugin + theme system.
- Quiet auto-updates from GitHub Releases (no popups; status in bar or on next launch).
- Scheduled tasks and remote terminal control are on the roadmap (after core Terminal is solid).

## Folder layout (suggested)
```
mockups/              # Static HTML visual targets (Grok Dark + Ayu-dark)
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
