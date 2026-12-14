import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// F-052: short commit of a CI test build, shown after the version. Empty elsewhere.
const commit = (process.env.GD_COMMIT ?? "").slice(0, 7);

// F-070: stamps persisted caches, so an upgraded app ignores older ones.
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  plugins: [svelte()],
  define: { __GD_COMMIT__: JSON.stringify(/^[0-9a-f]{7}$/.test(commit) ? commit : ""), __GD_VERSION__: JSON.stringify(version) },
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "127.0.0.1" },
  build: { outDir: "dist-ui", emptyOutDir: true, target: "es2022" },
});
