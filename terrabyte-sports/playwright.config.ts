import { defineConfig, devices } from "@playwright/test";

// The e2e test drives TWO real browser clients against the built server,
// proving the whole loop: client boot → WS session → authoritative sim →
// snapshot/event propagation. Build first (`npm run build`); the webServer
// just runs the compiled server which serves dist/.
const PORT = 3210;

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: { baseURL: `http://localhost:${PORT}`, headless: true },
  webServer: {
    command: "node dist-server/server/index.js",
    port: PORT,
    env: { PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 30_000
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }]
});
