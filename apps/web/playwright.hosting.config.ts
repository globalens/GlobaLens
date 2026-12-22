import { defineConfig } from "@playwright/test";
import browser from "./playwright.config";

const baseURL = "http://127.0.0.1:4379";
// The free preview's own Worker, on invented data (hosting/serve-free-preview.ts).
const previewPort = Number(process.env["GLOBALENS_PREVIEW_PORT"] ?? 4380);
const previewURL = `http://127.0.0.1:${previewPort}`;
const env = { CI: "true", WRANGLER_SEND_METRICS: "false", CLOUDFLARE_CF_FETCH_ENABLED: "false", WRANGLER_HIDE_BANNER: "true" };

export default defineConfig({
  ...browser,
  testDir: "hosting",
  outputDir: "test-results/hosting",
  workers: 1,
  projects: [
    { name: "asset responses", testMatch: "routes.spec.ts" },
    { name: "free preview", testMatch: "free-preview.spec.ts", use: { baseURL: previewURL } },
    ...(browser.projects ?? []).map(project => ({ ...project, testMatch: "navigation.spec.ts" })),
  ],
  use: { ...browser.use, baseURL },
  webServer: [{
    command: "wrangler dev --config wrangler.json --local --ip 127.0.0.1 --port 4379 --inspector-port 0 --no-tunnel --no-live-reload --no-show-interactive-dev-session",
    env,
    url: baseURL,
    reuseExistingServer: false,
  }, {
    command: `node hosting/serve-free-preview.ts ${previewPort}`,
    env,
    url: `${previewURL}/data/now.json`,
    reuseExistingServer: false,
  }],
});
