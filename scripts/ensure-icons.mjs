// Icons are generated from assets/app-icon.svg so no binaries live in git.
// Runs on postinstall; no-op if icons already exist.
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

if (!existsSync("src-tauri/icons/icon.png") || !existsSync("src-tauri/icons/icon.ico")) {
  const r = spawnSync("npx", ["tauri", "icon", "assets/app-icon.svg"], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  process.exit(r.status ?? 1);
}
