// F-047: fail if the Windows installer loses its icon or the shortcut-refresh hook.
import { readFileSync } from "node:fs";

const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const nsis = conf.bundle?.windows?.nsis ?? {};
const errors: string[] = [];
if (nsis.installerIcon !== "icons/icon.ico") errors.push("bundle.windows.nsis.installerIcon must be icons/icon.ico");
if (!conf.bundle?.icon?.includes("icons/icon.ico")) errors.push("bundle.icon must include icons/icon.ico");
if (typeof nsis.installerHooks !== "string") {
  errors.push("bundle.windows.nsis.installerHooks is missing");
} else {
  const hooks = readFileSync(`src-tauri/${nsis.installerHooks}`, "utf8");
  if (!hooks.includes("NSIS_HOOK_POSTINSTALL")) errors.push("hooks must define NSIS_HOOK_POSTINSTALL");
  if (!hooks.includes("SHChangeNotify")) errors.push("hooks must call SHChangeNotify");
}
if (errors.length) {
  for (const e of errors) console.error(e);
  process.exit(1);
}
console.log("installer icon config ok");
