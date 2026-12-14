import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { svelteTesting } from "@testing-library/svelte/vite";

export default defineConfig({
  plugins: [svelte(), svelteTesting()],
  define: { __GD_VERSION__: '"test"', __GD_COMMIT__: '""' },
  test: { environment: "jsdom", include: ["src/**/*.test.ts"] },
});
