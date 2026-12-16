# DESIGN.md — Grok Desktop

Stark, technical, quiet, a little irreverent.  
The interface should feel like infrastructure, not a marketing site. High contrast, generous negative space, minimal chrome. Dark is the natural default.

**Mood words**: void, precise, confident, unadorned, direct.

---

## 1. Color Tokens

### Default — Grok Dark (recommended out-of-box)

| Token | Hex | Use |
|-------|-----|-----|
| `canvas` | `#1E1D1D` | Main background, sidebar, chrome |
| `pane` | `#282726` | Raised surfaces, composer fill, cards |
| `elevated` | `#191919` | Menus, popovers |
| `ink` | `#E6E5E3` | Primary text |
| `ink-secondary` | `rgba(230,229,227,0.65)` | Meta, captions |
| `ink-tertiary` | `rgba(230,229,227,0.47)` | Placeholders |
| `border` | `#383836` | Dividers, card edges |
| `border-strong` | `#5F5E59` | Focus, strong outlines |
| `accent` | `#1084FE` | Links, selection, rare accent actions |
| `danger` | `#FF263C` | Destructive |
| `success` | `#00C972` | Positive diffs, success |
| `warn` | `#FF9800` | Warnings |

Primary buttons use `ink` fill with `canvas` text. Reserve blue for true interactive accents only.

### Grok Light

| Token | Hex |
|-------|-----|
| `canvas` | `#F9F8F7` |
| `pane` | `#FEFEFC` |
| `ink` | `#2C2C2B` |
| `border` | `#E6E5E3` |
| `accent` | `#1084FE` (same) |

### Ayu Dark (built-in alternative)
Map Ayu Dark palette onto the tokens above (or extend as needed). Must be selectable out of the box.

### Theme system
- Support at minimum: `system`, `dark` (Grok Dark), `light`, `ayu-dark`. The launch pack adds 12 more built-ins (F-045, credits in `THEME-CREDITS.md`).
- Additional themes must override the tokens above (full CSS variable set).
- Never hard-code colors outside the token layer.
- Accent color can be user-swappable later; default remains the restrained blue.
- Fallback fonts: `"Inter", ui-sans-serif, system-ui, sans-serif`. Code: `IBM Plex Mono` (bundled). `universalSans` is optional if installed.

---

## 2. Typography

Primary UI: geometric grotesque (Inter / Geist / system).  
Code / data: `IBM Plex Mono`.

| Role | Size | Weight | Line-height |
|------|------|--------|-------------|
| Display / greeting | 28px | 525 | normal |
| Title | 20px | 525 | 26px |
| Body (answers) | 15px | 425 | 24px |
| UI chrome / buttons | 14px | 425–525 | 20px |
| Labels / section | 13px | 650 | 16px |
| Hint | 12px | 425 | 16px |

- Sentence case for almost all UI.
- Avoid weight 700. Hierarchy comes from size + 525/650.
- Answers live in a single ~800px column, unboxed.

---

## 3. Layout Principles

- Dark-first. Light is a first-class theme, not an afterthought.
- Left sidebar is collapsible and quiet (recent chats, projects, library).
- Empty state: large centered greeting + large rounded composer island (≈22px radius).
- Once a conversation starts, the composer docks to the bottom.
- No chat bubbles. Messages are plain text in the column.

Exception (F-081, Mike chose Option A): in Terminal sessions, the person's own messages are right-aligned blue bubbles (`accent` fill). Messages between sessions are flat handoff cards, not bubbles.
- Minimal top chrome. Window controls or a thin title bar only.
- Max content width ~800–900px for reading comfort.

---

## 4. Components

- **Composer**: Large, rounded, auto-growing. Contains model/mode chips, attach, voice, send. Send button is circular and uses ink/accent.
- **Mark**: The app icon the user picked in Settings › Appearance (F-038, default: Mike's gold G), drawn by `AppMark.svelte`. Use in sidebar, empty state, about. This replaces the flat single-color symbol; see `tasks/F-038.md`.
- **Buttons**: Primary = solid ink. Secondary = ghost or border. No gradients, no soft glows.
- **Cards / tool results**: Flat or very subtle elevation. Prefer 1px borders over heavy shadows.
- **Icons**: Simple outline, 1.5–2px stroke, monochrome.

---

## 5. Anti-patterns (do not do)

- Inter as the only font with no pairing or hierarchy.
- Purple, indigo, or blue-to-purple gradients anywhere.
- Soft drop shadows on every element.
- Three identical feature cards.
- Chat bubbles or heavily boxed messages.
- Decorative gradient orbs, glassmorphism, or sparkle icons.
- Bold 700+ display type.
- Pure black (`#000000`) for the app canvas (reserve for brand site / icon backgrounds). Use the warm near-black.

---

## 6. Logo / Mark usage

In-app, use the chosen F-038 mark (`assets/icons/`) as drawn. Do not recolor it, turn it into a spinner, or add effects. The OS icon is always the default.

---

---

## 7. Target look (north star)

The current design target is [`docs/design/target/00-overview.png`](docs/design/target/00-overview.png). Workers should match it. Source and a short index are in [`docs/design/target/`](docs/design/target/).

Default usage is the sidebar bar, which becomes a ring when the sidebar is collapsed. The title-bar pill remains an option.

Adopted in F-014 / F-018 / F-020: 32px sidebar rows, the collapsed-sidebar icon rail, the two-column View settings section (formerly Appearance), and theme and usage pickers as preview cards.

Settings is paged, with a left nav and cross-page search (F-037); match [`docs/design/target/settings-pages/`](docs/design/target/settings-pages/), which replaces the two-column view above.

Open proposals in these mockups:

- grok.com's own user message bubble is allowed in the themed chat pane

Chat width is a user setting (F-030): Full width (default, Mike's choice), Reading column (860px, as in the mockups), or grok.com default. Mockups show the reading column.


*Derived from observed Grok / xAI product surfaces. Not an official xAI brand guide. Corrected for implementation (fonts, Ayu-dark, token rules).*
