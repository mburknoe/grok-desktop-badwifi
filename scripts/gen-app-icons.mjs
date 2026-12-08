// Small in-app copies of the F-038 icons, so the UI bundle does not carry the
// 1024 PNGs. Run by hand after changing assets/icons (needs ImageMagick) and
// commit the result.
import { mkdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

// Largest on-screen use is about 80px, so this covers a 2x display.
const SIZE = 192;
const { icons } = JSON.parse(readFileSync("assets/icons/icons.json", "utf8"));

for (const entry of icons) {
  mkdirSync(`assets/icons/${entry.id}`, { recursive: true });
  for (const kind of ["icon", "mark"]) {
    const r = spawnSync(
      "magick",
      [`assets/icons/${entry[kind]}`, "-resize", `${SIZE}x${SIZE}`, "-strip", "-quality", "90", `assets/icons/${entry.id}/${kind}-192.webp`],
      { stdio: "inherit" },
    );
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
