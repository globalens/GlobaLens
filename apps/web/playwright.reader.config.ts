// Run the same reader interactions and accessibility checks with all three engines.
// Firefox supports touch and a narrow viewport without Chromium's mobile-emulation flag.
import {defineConfig} from "@playwright/test";
const port = Number(process.env["GLOBALENS_E2E_PORT"] ?? 4680);
const browsers = ["chromium","firefox","webkit"] as const;
const sizes = [{name:"phone",width:390,height:844},{name:"laptop",width:1280,height:800},{name:"wide",width:1920,height:1080}];
export default defineConfig({
  testDir:"e2e", testMatch:["reader-tools.spec.ts","reader-access.spec.ts"],
  outputDir:"test-results/reader-engines", forbidOnly:true, workers:2, expect:{timeout:15_000},
  use:{baseURL:`http://127.0.0.1:${port}`, timezoneId:"Europe/Kyiv", locale:"en-GB", reducedMotion:"reduce"},
  projects:browsers.flatMap(browserName => sizes.map(({name,width,height}) => ({
    name:browserName+"-"+name, use:{browserName, ...(browserName === "chromium" && {channel:"chrome",launchOptions:{args:["--use-angle=metal"]}}),viewport:{width,height},hasTouch:name==="phone",
      ...(browserName !== "firefox" && {isMobile:name==="phone"})},
  }))),
  webServer:{command:`node e2e/serve-map.ts ${port}`,url:`http://127.0.0.1:${port}/`,reuseExistingServer:false},
});
