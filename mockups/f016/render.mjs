import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const html = pathToFileURL(path.join(dir, "index.html")).href;

const shots = [
  "overview",
  "a-normal",
  "a-hover",
  "b-normal",
  "b-hover",
  "c-normal",
  "c-hover",
];

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--disable-gpu", "--font-render-hinting=none"],
});

const page = await browser.newPage({
  deviceScaleFactor: 2,
  viewport: { width: 1600, height: 2400 },
});

await page.goto(html, { waitUntil: "networkidle" });
await page.addStyleTag({
  content: `
    body { background: #121110; }
    .shot { display: block; }
  `,
});

// Measure each artboard and screenshot it.
for (const id of shots) {
  const el = page.locator(`[data-shot="${id}"]`);
  await el.waitFor();
  const box = await el.boundingBox();
  if (!box) throw new Error(`no box for ${id}`);
  // Give a little breathing room; element screenshot is tighter and preferred.
  const file = path.join(dir, `${id}.png`);
  await el.screenshot({ path: file, type: "png" });
  console.log(`wrote ${file} (${Math.round(box.width)}x${Math.round(box.height)} css px)`);
}

await browser.close();
