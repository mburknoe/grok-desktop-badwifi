#!/usr/bin/env node
// Test channel helper for build.yml's publish job. Never prints a secret (it only reads .sig files).
//
//   node scripts/test-feed.mjs newer <ours> <feed latest.json>
//       exit 0 when <ours> should replace what the feed carries, 1 to skip (feed is same or newer,
//       for example a release landed meanwhile, or a later push already published).
//   node scripts/test-feed.mjs manifest <version> <artifacts dir> <out dir> <repo> <notes>
//       copies the AppImage and NSIS installer (and .sig) to <out dir> under fixed names and
//       writes <out dir>/latest.json for the "updates-test" release.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Same ordering as the app (src-tauri updates.rs, F-052): alpha.7 < alpha.8-dev.N < alpha.8.
export function parse(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(String(v).trim());
  if (!m) return null;
  let pre = m[4] ? m[4].split(".") : [];
  let dev = null;
  const n = pre.length;
  if (n >= 2 && /^\d+$/.test(pre[n - 1]) && /^\d+-dev$/.test(pre[n - 2])) {
    dev = Number(pre[n - 1]);
    pre = [...pre.slice(0, n - 2), pre[n - 2].slice(0, -4)];
  }
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre, dev };
}

const idCmp = (a, b) => {
  const an = /^\d+$/.test(a);
  const bn = /^\d+$/.test(b);
  if (an && bn) return Number(a) - Number(b);
  if (an) return -1;
  if (bn) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

export function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) throw new Error("bad version: " + (x ? b : a));
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] - y.nums[i];
  if (!x.pre.length !== !y.pre.length) return x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const c = idCmp(x.pre[i], y.pre[i]);
    if (c) return c;
  }
  if (x.pre.length !== y.pre.length) return x.pre.length - y.pre.length;
  if (x.dev === null && y.dev === null) return 0;
  if (x.dev === null) return 1;
  if (y.dev === null) return -1;
  return x.dev - y.dev;
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function run(argv) {
  const [cmd, ...a] = argv;
  if (cmd === "newer") {
    const [ours, feedPath] = a;
    let theirs = null;
    try {
      theirs = JSON.parse(readFileSync(feedPath, "utf8")).version ?? null;
    } catch {
      /* no feed yet */
    }
    if (theirs && parse(theirs) && compare(ours, theirs) <= 0) {
      console.log("skip: feed has " + theirs + ", this build is " + ours);
      return 1;
    }
    console.log("publish: " + ours + " replaces " + (theirs ?? "(empty feed)"));
    return 0;
  }
  if (cmd === "manifest") {
    const [version, artifacts, out, repo, notes] = a;
    mkdirSync(out, { recursive: true });
    const files = walk(artifacts);
    const pick = (suffix) => {
      const f = files.find((p) => p.endsWith(suffix));
      if (!f) throw new Error("missing artifact: " + suffix);
      return f;
    };
    const sets = {
      linux: { src: pick(".AppImage"), name: "Grok.Desktop_" + version + "_amd64.AppImage" },
      windows: { src: pick("-setup.exe"), name: "Grok.Desktop_" + version + "_x64-setup.exe" },
    };
    const entry = (s) => {
      copyFileSync(s.src, join(out, s.name));
      copyFileSync(s.src + ".sig", join(out, s.name + ".sig"));
      return {
        signature: readFileSync(s.src + ".sig", "utf8").trim(),
        url: "https://github.com/" + repo + "/releases/download/updates-test/" + s.name,
      };
    };
    const linux = entry(sets.linux);
    const windows = entry(sets.windows);
    const manifest = {
      version,
      notes,
      pub_date: new Date().toISOString(),
      platforms: {
        "linux-x86_64": linux,
        "linux-x86_64-appimage": linux,
        "windows-x86_64": windows,
        "windows-x86_64-nsis": windows,
      },
    };
    writeFileSync(join(out, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
    console.log("manifest for " + version + ": " + Object.keys(manifest.platforms).join(", "));
    return 0;
  }
  console.error("usage: test-feed.mjs newer|manifest ...");
  return 2;
}

if (process.argv[1]?.endsWith("test-feed.mjs")) {
  process.exit(run(process.argv.slice(2)));
}
