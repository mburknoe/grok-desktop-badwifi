// Renders each artboard in index.html to a 1x PNG. Needs playwright-core and Chrome/Chromium.
//   npm i playwright-core && CHROME_PATH=/usr/bin/google-chrome node shots.mjs
import { chromium } from "playwright-core";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
const dir = path.dirname(fileURLToPath(import.meta.url));
const shots = {
  "appearance-dark": "01-appearance-grok-dark",
  "appearance-ayu": "02-appearance-ayu-dark",
  "search-theme": "03a-search-results-theme",
  "search-width": "03b-search-jump-width",
  "terminal-agents": "04-terminal-and-agents",
  "narrow": "05-narrow-window",
  "appicon-appearance": "06-app-icon-appearance",
  "appicon-inapp": "07-app-icon-in-app",
};
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-gpu", "--font-render-hinting=none"] });
const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1400, height: 1000 } });
await page.goto(pathToFileURL(path.join(dir, "index.html")).href, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
for (const [id, name] of Object.entries(shots)) {
  await page.locator(`[data-shot="${id}"]`).screenshot({ path: path.join(dir, `${name}.png`) });
}
await browser.close();
