// Token fallback, theme cycle, and the second validator. Run: node --experimental-strip-types scripts/check-themes.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { acceptPlugins } from "../src/lib/plugins.ts";
import {
  BUILTINS,
  TOKENS,
  applyTheme,
  cycleIds,
  loadTheme,
  nextThemeId,
  schemeOf,
  setCustomThemes,
  splitTokens,
  systemBase,
  validColor,
  validateTheme,
} from "../src/lib/theme.ts";

const names = TOKENS.map((token) => token.name);
assert.equal(new Set(names).size, names.length);
for (const required of ["--canvas", "--pane", "--elevated", "--ink", "--ink-secondary", "--ink-tertiary", "--border", "--border-strong", "--accent", "--danger", "--success", "--warn", "--label-blue", "--label-green", "--label-amber", "--label-red", "--label-slate", "--label-sand", "--usage-build", "--usage-chat", "--usage-imagine", "--usage-app", "--usage-other", "--usage-bot", "--usage-total", "--avatar-1", "--avatar-2", "--avatar-3", "--avatar-4", "--avatar-5", "--avatar-6", "--font-ui", "--font-mono"]) {
  assert.ok(names.includes(required), required);
}
assert.equal(TOKENS.filter((token) => token.kind === "font").length, 2);
const IDS = [
  "dark", "ayu-dark", "light", "system",
  "dracula", "nord", "catppuccin-mocha", "tokyo-night", "gruvbox-dark", "one-dark", "solarized-dark", "github-dark", "rose-pine",
  "catppuccin-latte", "solarized-light", "github-light",
];
assert.deepEqual(BUILTINS.map((theme) => theme.id), IDS);

// Every built-in with a palette has one block in tokens.css, with every color token and a matching scheme.
const css = readFileSync(new URL("../src/lib/tokens.css", import.meta.url), "utf8");
const colorNames = TOKENS.filter((token) => token.kind === "color").map((token) => token.name);
const USAGE_BLUES = {
  "--usage-build": "#1084fe",
  "--usage-chat": "rgba(16, 132, 254, 0.7)",
  "--usage-imagine": "rgba(16, 132, 254, 0.45)",
  "--usage-app": "rgba(16, 132, 254, 0.25)",
  "--usage-other": "rgba(16, 132, 254, 0.35)",
  "--usage-total": "#1084fe",
};
for (const { id, scheme } of BUILTINS) {
  assert.equal(schemeOf(id), scheme ?? "dark", id);
  if (id === "system") continue;
  const block = css.split(`[data-theme="${id}"] {`)[1]?.split("}")[0];
  assert.ok(block, id);
  assert.ok(block.includes(`color-scheme: ${scheme};`), id);
  const set = [...block.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);/gm)];
  assert.deepEqual(set.map((m) => m[1]), colorNames, id);
  for (const [, name, value] of set) assert.ok(validColor(value), `${id} ${name}`);
  // Usage bar: every theme shares grok.com's blue steps. Grok Bot is the exception.
  const value = Object.fromEntries(set.map((m) => [m[1], m[2]]));
  for (const [name, expected] of Object.entries(USAGE_BLUES)) assert.equal(value[name], expected, `${id} ${name}`);
  assert.ok(!value["--usage-bot"].includes("16, 132, 254") && value["--usage-bot"] !== "#1084fe", `${id} --usage-bot`);
  const result = validateTheme({ id, name: "Nope", base: "dark", tokens: {} });
  assert.equal(result.ok ? "" : result.reason, "built-in id");
}

const partial = splitTokens(["--canvas", "--accent", "--nope", "--canvas"]);
assert.deepEqual(partial.inline, ["--canvas", "--accent"]);
assert.ok(partial.fallback.includes("--ink"));
assert.ok(partial.fallback.includes("--font-ui"));
assert.equal(partial.fallback.length, TOKENS.length - 2);
assert.equal(splitTokens([]).fallback.length, TOKENS.length);

assert.deepEqual(cycleIds(["dusk", "amber", "dark", "nope id"]), [...IDS, "amber", "dusk"]);
assert.equal(nextThemeId("light", ["dusk"]), "system");
assert.equal(nextThemeId("system", ["dusk"]), "dracula");
assert.equal(nextThemeId("rose-pine", []), "catppuccin-latte");
assert.equal(nextThemeId("github-light", ["dusk"]), "dusk");
assert.equal(nextThemeId("github-light", []), "dark");
assert.equal(nextThemeId("dusk", ["dusk"]), "dark");
assert.equal(nextThemeId("missing", []), "dark");

const good = validateTheme({
  id: "dusk",
  name: "Dusk",
  base: "dark",
  tokens: { "--canvas": "#112233", "--ink": "rgba(230, 229, 227, 0.65)", "--font-ui": "Iowan Old Style, serif" },
});
assert.equal(good.ok, true);
if (good.ok) {
  assert.equal(good.theme.tokens["--pane"], undefined);
  assert.equal(good.theme.tokens["--ink"], "rgba(230, 229, 227, 0.65)");
}

assert.equal(validateTheme({ id: "dusk", name: "Dusk", base: "dark", tokens: { "--canvas": "expression(ZZHOSTILE)" } }).ok, false);
assert.equal(validateTheme({ id: "dusk", name: "Dusk", base: "dark", tokens: { "--canvas": "#fff;color:red" } }).ok, false);
assert.equal(validateTheme({ id: "dusk", name: "Dusk", base: "dark", tokens: { "--ink": "#fff{}" } }).ok, false);
assert.equal(validateTheme({ id: "dusk", name: "Dusk", base: "dark", tokens: { "--accent": "#fff/*x*/" } }).ok, false);
assert.equal(validateTheme({ id: "dusk", name: "Dusk", base: "dark", tokens: { "--font-ui": "url(https://evil)" } }).ok, false);
assert.equal(validateTheme({ id: "dark", name: "Dusk", base: "dark", tokens: {} }).ok && false, false);
const builtin = validateTheme({ id: "dark", name: "Nope", base: "dark", tokens: {} });
assert.equal(builtin.ok, false);
if (!builtin.ok) assert.equal(builtin.reason, "built-in id");
const unknown = validateTheme({ id: "dusk", name: "Dusk", base: "dark", tokens: { "--nope": "#fff" } });
assert.equal(unknown.ok, false);
if (!unknown.ok) assert.equal(unknown.reason, "unknown token");
const badRgb = validateTheme({ id: "dusk", name: "Dusk", base: "dark", tokens: { "--ink": "rgb(999, 0, 0)" } });
assert.equal(badRgb.ok, false);
if (!badRgb.ok) assert.equal(badRgb.reason, "bad color");
assert.equal(validateTheme({ id: "dusk", name: "Dusk", base: "ayu-dark", tokens: {} }).ok, false);

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  },
});
const props = new Map<string, string>();
const dataset: Record<string, string> = {};
let mediaDark = true;
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: {
    documentElement: {
      dataset,
      style: {
        setProperty: (name: string, value: string) => props.set(name, value),
        removeProperty: (name: string) => props.delete(name),
      },
    },
  },
});
Object.defineProperty(globalThis, "matchMedia", {
  configurable: true,
  value: () => ({ matches: mediaDark, addEventListener() {}, addListener() {} }),
});
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: { dispatchEvent() { return true; } },
});

assert.equal(systemBase(), "dark");
mediaDark = false;
assert.equal(systemBase(), "light");
applyTheme("system");
assert.equal(dataset.theme, "light");
assert.equal(dataset.themeChoice, "system");
assert.equal(props.size, 0);
assert.equal(loadTheme(), "system");

mediaDark = true;
setCustomThemes(
  [
    { id: "dusk", name: "Dusk", base: "dark", tokens: { "--canvas": "#112233" } },
    { id: "evil", name: "Evil", base: "dark", tokens: { "--canvas": "expression(ZZHOSTILE)" } },
  ],
  true,
);
applyTheme("dusk");
assert.equal(dataset.theme, "dark");
assert.equal(dataset.themeChoice, "dusk");
assert.equal(props.get("--canvas"), "#112233");
assert.equal(props.has("--ink"), false);
assert.equal(props.has("--font-ui"), false);
const hostile = [...props.values()].join(" ");
assert.equal(hostile.includes("ZZHOSTILE"), false);

applyTheme("ayu-dark");
assert.equal(props.size, 0);
assert.equal(dataset.theme, "ayu-dark");
assert.equal(loadTheme(), "ayu-dark");

store.set("grok-desktop.theme", "gone-theme");
setCustomThemes([], true);
assert.equal(loadTheme(), "dark");
assert.equal(dataset.theme, "dark");

const plugins = acceptPlugins(
  {
    plugins: [
      {
        id: "sample",
        name: "Sample",
        version: "1.0.0",
        enabled: false,
        themes: [{ id: "sample-dusk", name: "Sample dusk", base: "dark", tokens: { "--accent": "#abc" } }],
        commands: [
          { id: "sample.hello", label: "Say hello", kind: "terminal.prompt", actionId: "", prompt: "Say hello in one sentence." },
          { id: "sample.chat", label: "Open Chat", kind: "registry", actionId: "view.chat", prompt: "" },
        ],
      },
      {
        id: "badact",
        name: "Bad",
        version: "1.0.0",
        enabled: true,
        themes: [],
        commands: [{ id: "badact.run", label: "Run", kind: "registry", actionId: "nope.missing", prompt: "" }],
      },
    ],
  },
  new Set(["dusk"]),
);
assert.equal(plugins.plugins.length, 1);
assert.equal(plugins.plugins[0].commands[0].kind, "terminal.prompt");
assert.equal(plugins.plugins[0].enabled, false);
assert.ok(plugins.notes.some((note) => note.file === "badact" && note.reason === "unknown action"));

console.log("check-themes ok");
