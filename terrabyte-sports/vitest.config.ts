import { defineConfig } from "vitest/config";

// Sim unit tests run headless (node). Playwright e2e specs live under tests/e2e
// and are excluded here so the two runners never fight over the same files.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/e2e/**", "node_modules/**", "dist/**", "dist-server/**"]
  }
});
