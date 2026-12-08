// The OS, window, taskbar and .exe icon is always the default (F-038), generated
// from its 1024 tile into src-tauri/icons, which is not in git.
// Runs on postinstall. A stamp records the source, so icons made from an older
// one are rebuilt. `--force` (npm run icons) always rebuilds.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const SOURCE = "assets/icons/default/icon.png";
const STAMP = "src-tauri/icons/.source-sha256";

const hash = createHash("sha256").update(readFileSync(SOURCE)).digest("hex");
const current =
  existsSync("src-tauri/icons/icon.png") &&
  existsSync("src-tauri/icons/icon.ico") &&
  existsSync(STAMP) &&
  readFileSync(STAMP, "utf8").trim() === hash;

if (process.argv.includes("--force") || !current) {
  const r = spawnSync("npx", ["tauri", "icon", SOURCE], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
  writeFileSync(STAMP, `${hash}\n`);
}
