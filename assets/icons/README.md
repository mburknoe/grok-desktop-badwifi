# App icons (F-038)

Mike's icon set for Grok Desktop. See `tasks/F-038.md` and the "App icons (F-038)" section of `ARCHITECTURE.md`.

## Layout

```
assets/icons/
  icons.json              manifest: ids, labels, files, sheet position, the default
  source/
    default-master.png    Mike's upscaled master of the default (1408x1408, transparent)
    sheet-transparent.png variant sheet, 2x4 rounded tiles on transparency (1792x1008)
    sheet-labeled.jpg     same layout on a dark background with labels
  default/                the default (sheet row 2, column 2: solid-gold G with slash)
    icon.png              1024x1024, mark on the dark rounded tile (the OS / window / taskbar / .exe icon source)
    mark.png              1024x1024, the mark alone on transparency (in-app use)
    mark-1408.png         full-resolution copy of the master
  <variant>/
    icon.png              1024x1024, the variant with its rounded tile
    mark.png              1024x1024, the variant with the tile removed (transparent)
```

`icon.png` = with background (rounded tile). `mark.png` = without background.

## Variants

Sheet order, top row then bottom row:

| id | label | sheet |
| --- | --- | --- |
| `blue-holo` | Blue holo | row 1, column 1 |
| `silver` | Silver | row 1, column 2 |
| `spark` | Spark | row 1, column 3 |
| `orbit` | Orbit | row 1, column 4 |
| `minimalist` | Minimalist | row 2, column 1 |
| `default` | Default | row 2, column 2 (Mike's master) |
| `gold-outline` | Gold outline | row 2, column 3 |
| `core-geometry` | Core Geometry | row 2, column 4 |

The labeled sheet puts "Minimalist" under column 1, "Subtle Gold" between columns 2 and 3 and "Core Geometry" under column 4. Row 2 column 2 is the default, so column 3 is named `gold-outline`.

## How they were made

- **Default:** `mark.png` is the master trimmed to the mark and centred on a transparent square with a 4% margin. `icon.png` puts that mark, scaled so its longer side is about 70% of the canvas, on a generated rounded-square tile: vertical gradient from about #23262e (top) to #161920 (bottom), a subtle lighter border (about #50545c, 4–5 px at 1024) and a corner radius of 22%, matching the sheet tiles.
- **Variants, `icon.png`:** each tile was cropped from the transparent sheet by its alpha bounds (about 346–352 × 341–362 px, so slightly off square), upscaled 4× with Real-ESRGAN `realesr-animevideov3` (ncnn, CPU via the lavapipe Vulkan driver), then scaled uniformly onto a 1024×1024 transparent square. The top-row tiles are slightly taller than wide and the bottom-row ones slightly wider, so there is a few px of transparent padding on two sides. `realesrgan-x4plus` was also tried; the animevideov3 model gave cleaner edges on these flat, graphic marks.
- **Variants, `mark.png`:** the tile background was modelled per tile with a cubic polynomial fitted to background pixels (the tile border and everything near the mark excluded), and alpha was derived from how much brighter or more coloured each pixel is than that background. Pixels darker than the background (drop shadows) are dropped. The result is trimmed and centred on a 1024 square with a 4% margin.

## Known rough spots (best effort)

- `spark/mark.png`: the soft glow and the darker disc behind the star are partly kept as a grey haze on light backgrounds, and the disc is partly lost on dark ones.
- `orbit/mark.png`: the thin orbit rings and dots are kept but faint; a little background haze remains at the lower right on light backgrounds.
- `minimalist/mark.png`: the band between the two gold outlines is slightly lighter than the tile, so it shows as a light-grey fill on light backgrounds.
- `blue-holo`, `silver`, `gold-outline`, `core-geometry`: clean on both light and dark.
- In-app use on dark themes (Grok Dark, Ayu Dark) looks fine for all eight.

## Use

- OS icon (fixed at build time): `default/icon.png`. `scripts/ensure-icons.mjs` regenerates `src-tauri/icons` from it on `npm install`.
- In-app (sidebar header, About, empty state): the chosen variant's `mark.png`, as the 192px `mark-192.webp` copy (the picker uses `icon-192.webp`).
- After changing any `icon.png` or `mark.png`, run `node scripts/gen-app-icons.mjs` (needs ImageMagick) and commit the WebP copies.
