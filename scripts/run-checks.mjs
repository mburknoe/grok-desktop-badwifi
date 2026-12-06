// Runs every scripts/check-*.ts regression check (F-023). Stops at the first failure.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const checks = readdirSync(dir).filter((name) => /^check-.*\.ts$/.test(name)).sort();
if (checks.length === 0) {
  console.error("no checks found");
  process.exit(1);
}
for (const name of checks) {
  const run = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(dir, name)], {
    stdio: "inherit",
  });
  if (run.status !== 0) {
    console.error(`${name} failed`);
    process.exit(run.status ?? 1);
  }
}
console.log(`${checks.length} checks passed`);
