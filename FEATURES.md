# FEATURES.md — Grok Desktop

Source of truth for status. Keep entries short.  
Schema: id, name, desc, status, owner, human comments, architect comments, date.

## F-000 Visual mockups
- **Status**: assigned
- **Owner**: Cursor
- **Desc**: Static HTML in `mockups/` for empty state + sidebar, active chat, and Terminal view, each in Grok Dark and Ayu-dark, using only DESIGN.md tokens. PNG renders if easy.
- **Human**: Early visual target. Follow DESIGN.md exactly. No AI-slop.
- **Architect**: First task; start in parallel with F-001 scaffold. Acceptance: six HTML views (3 screens × 2 themes) open in a browser and use only DESIGN.md tokens; Chat screens show native chrome around a grok.com pane, not a custom chat renderer. Map official Ayu Dark onto the token names and record that mapping in the mockup CSS.
- **Updated**: 2026-12-02

## F-001 Core shell + Chat WebView
- **Status**: assigned
- **Owner**: grok-cli
- **Desc**: Tauri 2.13+ window, collapsible sidebar, system WebView loading grok.com with isolated store. Apply DESIGN.md tokens. Ship Grok Dark (default) + Ayu-dark + Grok Light.
- **Human**: Match Grok aesthetic. No AI-slop UI.
- **Architect**: Scaffold (Tauri 2 + Svelte) starts in parallel with F-000. Then child WebView (top-level grok.com, not an iframe) and a signed-in session check on Windows and Linux. After mockups land, Cursor takes sidebar, tokens, and themes. Acceptance: app builds and launches on Linux; sidebar + Chat WebView show grok.com; Grok Dark, Ayu-dark, and Grok Light switch without hard-coded colors.
- **Updated**: 2026-12-02

## F-002 Terminal mode
- **Status**: assigned
- **Owner**: grok-cli
- **Desc**: First-class Terminal view. Spawn/manage local grok CLI sessions via ACP (stdio JSON-RPC). Session list, output streaming, input. Persists across restarts.
- **Human**: Not optional. Agent should implement basic path immediately and refine.
- **Architect**: Starts after F-001 scaffold exists (can overlap Chat polish). Cursor owns the Terminal UI once F-000 is done, against grok-cli ACP commands. Acceptance: user can start a local grok CLI session, send a prompt, and see streamed output; session list survives a restart.
- **Updated**: 2026-12-02

## F-003 Usage bar
- **Status**: assigned
- **Owner**: Cursor
- **Desc**: Always-visible stock usage bar (tokens / rate limits). Enabled by default. Works across Chat and Terminal.
- **Human**: Prefer stock over plugin.
- **Architect**: After F-000; needs a visible shell from F-001. Data source is still open: ACP `_meta` for Terminal; consumer Chat usage has no documented API. Acceptance: bar is always visible in Chat and Terminal, uses DESIGN.md tokens, and shows a real figure or a clear unavailable state — no fake numbers.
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
