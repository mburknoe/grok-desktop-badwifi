# F-082 Agent usage (proposal mockups)

Status: **proposed**, waiting on Mike's OK (Dec 18, 2026). Nothing is built. Spec: F-082 in `FEATURES.md`; notes in `tasks/F-082.md`.

Grok Desktop chrome only, drawn with the DESIGN.md tokens (`tokens.css`, copied from `docs/design/target/`). Agent marks are the F-075 icons already in the app. Numbers, sessions and plans are sample data.

| File | Shows |
| --- | --- |
| `overview.png` | All views on one board, with notes |
| `full-bottom-left.png` | Bottom well, left (default): critical readout with countdown and +3 |
| `full-bottom-center.png` | Bottom well, center: high usage in `warn` |
| `full-bottom-right.png` | Bottom well, right, beside "Send to session…" and the Agent Hub icon |
| `full-top-right.png` | Top bar, right |
| `full-top-center-pill.png` | Top bar, center, with the Grok weekly pill at the right |
| `full-popover.png` | Details popover: providers and windows from ai-usagebar, then live ACP sessions |
| `full-popover-acp.png` | Without ai-usagebar: ACP context and cost, plus the Grok weekly figure |
| `full-settings.png` | Settings › Appearance: the Agent usage card under Usage display (shown switched on) |

The other PNGs are crops used on the overview board. Re-render with `npm i playwright-core && node shots.mjs` (Chrome at `/usr/bin/google-chrome`, or set `CHROME_PATH`).
