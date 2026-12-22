// Browser checks on the built static export (ADR-0018): the first paint, the plain states, the
// story link rule, the CSP and headers, no third-party request, axe, and the owner's screenshots.
//
//   pnpm build && pnpm e2e        (mise run web:e2e does both)
//
// The browser is the installed Google Chrome unless GLOBALENS_BROWSER_CHANNEL says otherwise
// (CI may install Playwright's own Chromium and set it to "chromium").
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env["GLOBALENS_E2E_PORT"] ?? 4321);
const channel = process.env["GLOBALENS_BROWSER_CHANNEL"] ?? "chrome";

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  // The second one chooses the tests of a CI part (--shard=i/n). On GitHub, a failure is also
  // written on the run's summary page.
  reporter: [["list"], ["./e2e/parts-reporter.ts"], ...(process.env["GITHUB_ACTIONS"] ? [["github"] as const] : [])],
  // Compatibility checks include software WebGL initialization on hosted runners.
  expect: {timeout:15_000, toHaveScreenshot: {pathTemplate: "{testDir}/screenshots/{arg}{ext}"}},
  forbidOnly: true,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    ...(channel === "chromium" ? {} : { channel }),
    timezoneId: "Europe/Kyiv",
    locale: "en-GB",
    colorScheme: "dark",
    // The camera glides for up to 2.4 seconds. Checks of where it ends cut straight there;
    // motion.spec.ts and the specs that ask for motion cover the way.
    contextOptions: { reducedMotion: "reduce" },
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 } },
  ],
  webServer: {
    command: `node e2e/serve-map.ts ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
  },
});
