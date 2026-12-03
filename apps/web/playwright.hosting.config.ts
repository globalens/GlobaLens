import { defineConfig } from "@playwright/test";
import browser from "./playwright.config";

const baseURL = "http://127.0.0.1:4379";

export default defineConfig({
  ...browser,
  testDir: "hosting",
  outputDir: "test-results/hosting",
  workers: 1,
  projects: [
    { name: "asset responses", testMatch: "routes.spec.ts" },
    ...(browser.projects ?? []).map(project => ({ ...project, testMatch: "navigation.spec.ts" })),
  ],
  use: { ...browser.use, baseURL },
  webServer: {
    command: "wrangler dev --config wrangler.json --local --ip 127.0.0.1 --port 4379 --inspector-port 0 --no-tunnel --no-live-reload --no-show-interactive-dev-session",
    env: { CI: "true", WRANGLER_SEND_METRICS: "false", CLOUDFLARE_CF_FETCH_ENABLED: "false", WRANGLER_HIDE_BANNER: "true" },
    url: baseURL,
    reuseExistingServer: false,
  },
});
