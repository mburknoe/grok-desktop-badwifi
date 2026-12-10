#!/usr/bin/env node
// F-052: version for CI test builds (build.yml). Prints "<next>-dev.<run>".
//
// The next-release base is the highest vX.Y.Z-alpha.N tag + 1 (alpha.5 when the
// last tag is v1.0.0-alpha.4). If tauri.conf.json already carries a higher
// version (bumped ahead of the tag), that one is used instead. Release builds
// (release.yml) never call this, so a release keeps the committed version.
//
// Usage: node scripts/dev-version.mjs <run_number>
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const run = process.argv[2] ?? "";
if (!/^[0-9]+$/.test(run)) {
  console.error("usage: dev-version.mjs <run_number>");
  process.exit(1);
}

const ALPHA = /^v?(\d+\.\d+\.\d+)-alpha\.(\d+)$/;

let best = null; // [core, n]
const consider = (core, n) => {
  if (!best || cmpCore(core, best[0]) > 0 || (core === best[0] && n > best[1])) best = [core, n];
};
const cmpCore = (a, b) => {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

const tags = execFileSync("git", ["tag", "--list", "v*"], { encoding: "utf8" }).split("\n");
for (const tag of tags) {
  const m = ALPHA.exec(tag.trim());
  if (m) consider(m[1], Number(m[2]) + 1);
}
const committed = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")).version;
const c = ALPHA.exec(committed ?? "");
if (c) consider(c[1], Number(c[2]));

if (!best) {
  console.error("no vX.Y.Z-alpha.N tag or version found");
  process.exit(1);
}
console.log(`${best[0]}-alpha.${best[1]}-dev.${run}`);
