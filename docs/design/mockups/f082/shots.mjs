import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";
const dir = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-gpu", "--font-render-hinting=none"] });
const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 2100, height: 1500 } });
await page.goto(pathToFileURL(path.join(dir, "index.html")).href, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
for (const id of ["overview", "bottom-left", "bottom-center", "bottom-right", "top-right", "top-center-pill", "popover", "settings", "popover-acp"]) {
  await page.locator('[data-shot="' + id + '"]').screenshot({ path: path.join(dir, id + ".png") });
}
// Full windows for the detail frames.
for (const f of ["popover", "settings", "bottom-left", "bottom-center", "bottom-right", "top-right", "top-center-pill", "popover-acp"]) {
  await page.locator('[data-frame="' + f + '"] > .win').screenshot({ path: path.join(dir, "full-" + f + ".png") });
}
await browser.close();
