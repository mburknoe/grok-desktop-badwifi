import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
const dir = path.dirname(fileURLToPath(import.meta.url));
mkdirSync(path.join(dir, "hires"), { recursive: true });
const only = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-gpu", "--font-render-hinting=none"] });
const names = { "main-dark": "01-main-dark", "main-light": "02-main-light", "main-ayu": "03-main-ayu-dark", "collapsed-ring": "04-collapsed-ring", "settings": "05-settings", "sidebar-full": "06-sidebar-detail", "overview": "00-overview" };
for (const scale of [1, 2]) {
  const page = await browser.newPage({ deviceScaleFactor: scale, viewport: { width: 2100, height: 1400 } });
  await page.goto(pathToFileURL(path.join(dir, "index.html")).href, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  for (const [id, name] of Object.entries(names)) {
    if (only.length && !only.includes(id)) continue;
    const el = page.locator(`[data-shot="${id}"]`);
    const out = scale === 1 ? path.join(dir, `${name}.png`) : path.join(dir, "hires", `${name}@2x.png`);
    await el.screenshot({ path: out });
  }
  await page.close();
}
await browser.close();
