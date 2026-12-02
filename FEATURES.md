# FEATURES.md — Grok Desktop

Source of truth for status. Keep entries short.  
Schema: id, name, desc, status, owner, human comments, architect comments, date.

## F-001 Core shell + Chat WebView
- **Status**: todo
- **Owner**: unassigned
- **Desc**: Tauri window, collapsible sidebar, system WebView loading grok.com with isolated store. Apply DESIGN.md tokens. Ship Grok Dark (default) + Ayu-dark + Grok Light.
- **Human**: Match Grok aesthetic. No AI-slop UI.
- **Architect**: 
- **Updated**: 2026-12-02

## F-002 Terminal mode
- **Status**: todo
- **Owner**: unassigned
- **Desc**: First-class Terminal view. Spawn/manage local grok CLI sessions via ACP. Session list, output streaming, input. Persists across restarts.
- **Human**: Not optional. Agent should implement basic path immediately and refine.
- **Architect**: 
- **Updated**: 2026-12-02

## F-003 Usage bar
- **Status**: todo
- **Owner**: unassigned
- **Desc**: Always-visible stock usage bar (tokens / rate limits). Enabled by default. Works across Chat and Terminal.
- **Human**: Prefer stock over plugin.
- **Architect**: 
- **Updated**: 2026-12-02

## F-004 Customizable keyboard shortcuts
- **Status**: todo
- **Owner**: unassigned
- **Desc**: All major actions have shortcuts. Fully editable in Settings. Persist to config.
- **Human**: 
- **Architect**: 
- **Updated**: 2026-12-02

## F-005 Local organization
- **Status**: todo
- **Owner**: unassigned
- **Desc**: Pin, colorize, rename, and folder/container chats and terminal sessions. Local store only at first.
- **Human**: Colored chat won’t show on official web or other PCs until sync exists.
- **Architect**: 
- **Updated**: 2026-12-02

## F-006 Auto-updates
- **Status**: todo
- **Owner**: unassigned
- **Desc**: Quiet updates from GitHub Releases. Background check/download. No modal popups. Status via bar or next-launch install.
- **Human**: Non-pesky.
- **Architect**: 
- **Updated**: 2026-12-02

## F-007 Plugin + theme system
- **Status**: todo
- **Owner**: unassigned
- **Desc**: Support additional themes (token overrides) and simple plugins (extra panels/commands). Ayu-dark already built-in.
- **Human**: Robust theming required.
- **Architect**: 
- **Updated**: 2026-12-02

## F-008 Scheduled tasks
- **Status**: todo
- **Owner**: unassigned
- **Desc**: Schedule Terminal sessions or prompts (local cron-style).
- **Human**: 
- **Architect**: 
- **Updated**: 2026-12-02

## F-009 Cloud sync + remote terminal
- **Status**: todo
- **Owner**: unassigned
- **Desc**: Sync organization metadata (pins, colors, folders) across devices. Remote control of Terminal sessions. Design interface early; implement after core is solid.
- **Human**: Later is fine, but keep on roadmap.
- **Architect**: 
- **Updated**: 2026-12-02
