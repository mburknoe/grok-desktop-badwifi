# Target look (north star)

These mockups are the design target for Grok Desktop. Workers should match this look; see the Target look section in `DESIGN.md`.

## Images

- `00-overview.png` — All six views on one board, with captions and a short status key.
- `01-main-dark.png` — Main window in Grok Dark: default sidebar usage bar, full sidebar, themed chat pane (the chat theming is aspirational, F-017).
- `02-main-light.png` — The same window in Grok Light.
- `03-main-ayu-dark.png` — The same window in Ayu Dark.
- `04-collapsed-ring.png` — Collapsed sidebar: the default sidebar bar becomes a ring, with a proposed icon rail.
- `05-settings.png` — Settings with a proposed two-column View section (theme cards and the usage picker; Sidebar bar selected) and the Updates section from F-015.
- `06-sidebar-detail.png` — Full sidebar list: pins, bots, projects, grouped chats, and Show more.

`hires/` has the same frames at 2×, used when re-rendering.

## Sample data

Chat titles, bots, projects, and usage numbers are sample data. The account name Michael Burk is real; Mike chose to show it.

## Re-render

Needs Node, `playwright-core`, and Chrome or Chromium at `/usr/bin/google-chrome` (or set `CHROME_PATH` if you update `shots.mjs`).

```bash
npm i
node shots.mjs
```

That writes the 1× PNGs in this folder and the `@2x` files in `hires/`.

## Settings pages

`settings-pages/` holds the approved mockups for Settings split into pages with direct search (F-037). They replace the two-column Settings layout in `05-settings.png`; the theme and usage preview cards carry over unchanged.
